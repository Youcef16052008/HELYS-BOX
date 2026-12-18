import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PropertyFiscalIdentity, TaxRegime } from '../../core/fiscal/dz-fiscal.ts';

const confirmedSchemaCache = new WeakMap<DatabaseSync, Set<string>>();

function getCache(db: DatabaseSync): Set<string> {
  let set = confirmedSchemaCache.get(db);
  if (!set) {
    set = new Set<string>();
    confirmedSchemaCache.set(db, set);
  }
  return set;
}

export function hasTable(db: DatabaseSync, table: string): boolean {
  const key = `T:${table}`;
  const cache = getCache(db);
  if (cache.has(key)) return true;
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name?: string } | undefined;
  if (row?.name) {
    cache.add(key);
    return true;
  }
  return false;
}

export function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const key = `C:${table}.${column}`;
  const cache = getCache(db);
  if (cache.has(key)) return true;
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (rows.some((r) => r.name === column)) {
    cache.add(key);
    return true;
  }
  return false;
}

const txDepth = new WeakMap<DatabaseSync, number>();

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  if (depth > 0) {
    const sp = `sp_helys_${depth}`;
    txDepth.set(db, depth + 1);
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // Ignore rollback error if transaction already aborted
      }
      throw err;
    } finally {
      txDepth.set(db, depth);
    }
  }

  txDepth.set(db, 1);
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already aborted by SQLite
    }
    throw err;
  } finally {
    txDepth.set(db, 0);
  }
}

export function insertAuditLog(
  db: DatabaseSync,
  entry: {
    readonly propertyId?: number;
    readonly entityType: string;
    readonly entityId: number;
    readonly action: string;
    readonly userId: number;
    readonly payload: Record<string, unknown>;
  }
): void {
  if (hasColumn(db, 'audit_logs', 'property_id')) {
    db.prepare(
      `INSERT INTO audit_logs (property_id, entity_type, entity_id, action, user_id, payload)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      entry.propertyId ?? 1,
      entry.entityType,
      entry.entityId,
      entry.action,
      entry.userId,
      JSON.stringify(entry.payload)
    );
    return;
  }

  db.prepare(
    `INSERT INTO audit_logs (entity_type, entity_id, action, user_id, payload)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    entry.entityType,
    entry.entityId,
    entry.action,
    entry.userId,
    JSON.stringify(entry.payload)
  );
}

export function generateConfirmationNo(businessDate: string): string {
  const compactDate = businessDate.replaceAll('-', '');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `HLY-${compactDate}-${suffix}`;
}

export function getCurrentBusinessDate(db: DatabaseSync, propertyId = 1): string {
  if (hasTable(db, 'properties')) {
    const propRow = db
      .prepare(`SELECT current_business_date FROM properties WHERE id = ?`)
      .get(propertyId) as { current_business_date: string } | undefined;
    if (propRow?.current_business_date) {
      return propRow.current_business_date;
    }
  }

  const row = db
    .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
    .get() as { current_business_date: string } | undefined;
  if (!row) {
    throw new Error('HOTEL_STATE_MISSING: hotel_state(id=1) introuvable.');
  }
  return row.current_business_date;
}

export function resolveReservationPropertyId(db: DatabaseSync, reservationId: number): number {
  if (!hasColumn(db, 'reservations', 'property_id')) return 1;
  const row = db
    .prepare(`SELECT property_id FROM reservations WHERE id = ?`)
    .get(reservationId) as { property_id?: number } | undefined;
  return row?.property_id ?? 1;
}

export function resolveRoomPropertyId(db: DatabaseSync, roomId: number): number {
  if (!hasColumn(db, 'rooms', 'property_id')) return 1;
  const row = db
    .prepare(`SELECT property_id FROM rooms WHERE id = ?`)
    .get(roomId) as { property_id?: number } | undefined;
  return row?.property_id ?? 1;
}

export function resolveFolioWindowPropertyId(db: DatabaseSync, folioWindowId: number): number {
  if (!hasColumn(db, 'reservations', 'property_id')) return 1;
  const row = db
    .prepare(
      `SELECT r.property_id
       FROM folio_windows fw
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       WHERE fw.id = ?`
    )
    .get(folioWindowId) as { property_id?: number } | undefined;
  return row?.property_id ?? 1;
}

/**
 * FIN-026: property resolution is strictly membership-based.
 *
 * An authenticated user must hold an explicit `user_properties` link for the
 * resolved property. Otherwise the request is denied (FORBIDDEN_PROPERTY_ACCESS
 * -> HTTP 403) instead of silently falling back to the active/default hotel.
 * Legacy schemas without the `user_properties` table keep single-property mode.
 */
export function resolveAuthorizedPropertyId(
  db: DatabaseSync,
  actorUserId: number,
  requestedPropertyId?: number
): number {
  if (!hasTable(db, 'properties')) return 1;

  const links: readonly number[] | null = hasTable(db, 'user_properties')
    ? (db
        .prepare(`SELECT property_id FROM user_properties WHERE user_id = ? ORDER BY property_id ASC`)
        .all(actorUserId) as Array<{ property_id: number }>).map((row) => Number(row.property_id))
    : null;

  if (links !== null && links.length === 0) {
    throw new Error(
      `FORBIDDEN_PROPERTY_ACCESS: utilisateur #${actorUserId} sans autorisation sur aucun etablissement.`
    );
  }

  let targetId = requestedPropertyId;
  if (!targetId) {
    let activePropertyId: number | undefined;
    if (hasTable(db, 'user_active_property')) {
      const uap = db
        .prepare(`SELECT property_id FROM user_active_property WHERE user_id = ?`)
        .get(actorUserId) as { property_id?: number } | undefined;
      activePropertyId = uap?.property_id ? Number(uap.property_id) : undefined;
    } else if (hasColumn(db, 'hotel_state', 'active_property_id')) {
      // Legacy fallback uniquement pour les schemas unitaires sans table user_active_property
      const hs = db.prepare(`SELECT active_property_id FROM hotel_state WHERE id = 1`).get() as
        | { active_property_id?: number }
        | undefined;
      activePropertyId = hs?.active_property_id ? Number(hs.active_property_id) : undefined;
    }

    if (activePropertyId && (links === null || links.includes(activePropertyId))) {
      targetId = activePropertyId;
    } else if (links !== null && links.length > 0) {
      // Never fall outside the membership: use the first linked property.
      targetId = links[0];
    } else {
      targetId = activePropertyId ?? 1;
    }
  }

  if (links !== null && !links.includes(targetId)) {
    throw new Error(
      `FORBIDDEN_PROPERTY_ACCESS: utilisateur #${actorUserId} non autorise sur etablissement #${targetId}.`
    );
  }

  return targetId;
}

export function getPropertyFiscalContext(
  db: DatabaseSync,
  propertyId = 1
): PropertyFiscalIdentity & {
  readonly hotelName: string;
  readonly currencyCode: string;
  readonly businessDate: string;
} {
  if (hasTable(db, 'properties')) {
    const hasRegime = hasColumn(db, 'properties', 'tax_regime');
    const row = db
      .prepare(
        `SELECT name, currency_code, current_business_date,
                COALESCE(nif, '') AS nif, COALESCE(nis, '') AS nis,
                COALESCE(rc, '') AS rc, COALESCE(ai, '') AS ai,
                vat_accommodation_bps, vat_fb_bps, tourist_tax_minor
                ${hasRegime ? `, COALESCE(tax_regime, 'REEL') AS tax_regime` : `, 'REEL' AS tax_regime`}
         FROM properties WHERE id = ?`
      )
      .get(propertyId) as
      | {
          name: string;
          currency_code: string;
          current_business_date: string;
          nif: string;
          nis: string;
          rc: string;
          ai: string;
          vat_accommodation_bps: number;
          vat_fb_bps: number;
          tourist_tax_minor: number;
          tax_regime: string;
        }
      | undefined;
    if (row) {
      const taxRegime: TaxRegime = row.tax_regime === 'IFU' ? 'IFU' : 'REEL';
      return {
        hotelName: row.name,
        currencyCode: row.currency_code,
        businessDate: row.current_business_date,
        taxRegime,
        nif: row.nif,
        nis: row.nis,
        rc: row.rc,
        ai: row.ai,
        vatAccommodationBps: row.vat_accommodation_bps,
        vatFbBps: row.vat_fb_bps,
        touristTaxMinor: row.tourist_tax_minor,
      };
    }
  }

  const hs = db
    .prepare(`SELECT hotel_name, currency_code, current_business_date FROM hotel_state WHERE id = 1`)
    .get() as { hotel_name: string; currency_code: string; current_business_date: string } | undefined;
  if (!hs) throw new Error('HOTEL_STATE_MISSING: hotel_state introuvable.');

  return {
    hotelName: hs.hotel_name,
    currencyCode: hs.currency_code,
    businessDate: hs.current_business_date,
    taxRegime: 'REEL',
    nif: '',
    nis: '',
    rc: '',
    ai: '',
    vatAccommodationBps: 900,
    vatFbBps: 1900,
    touristTaxMinor: 0,
  };
}
