import type { DatabaseSync } from 'node:sqlite';
import { readHotelStateSummary } from './auth-extensions.ts';
import type { PropertyStructureMode } from './auth-extensions.ts';

export interface PropertySummary {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly propertyType: string;
  readonly wilaya: string;
  readonly city: string;
  readonly stars: number;
  readonly isActive: boolean;
  readonly currentBusinessDate: string;
  readonly roomsCount: number;
}

const MULTI_GROUP_SEEDS: ReadonlyArray<{
  readonly code: string;
  readonly name: string;
  readonly wilaya: string;
  readonly city: string;
  readonly stars: number;
  readonly propertyType: string;
  readonly touristTaxMinor: number;
}> = [
  {
    code: 'HTL-ORN',
    name: 'Hôtel Royal Corniche · Oran',
    wilaya: '31 - Oran',
    city: 'Oran',
    stars: 5,
    propertyType: 'RESORT',
    touristTaxMinor: 60000,
  },
  {
    code: 'HTL-ALG2',
    name: 'Résidence El Bahia · Alger',
    wilaya: '16 - Alger',
    city: 'Alger',
    stars: 4,
    propertyType: 'APARTHOTEL',
    touristTaxMinor: 50000,
  },
];

export function ensureMultiPropertiesSeeded(db: DatabaseSync): void {
  const rows = db
    .prepare(`SELECT id, code, name FROM properties WHERE is_active = 1 ORDER BY id ASC`)
    .all() as Array<{ id: number; code: string; name: string }>;
  if (rows.length >= 2) return;

  const state = readHotelStateSummary(db);
  const users = db.prepare(`SELECT id, role FROM users`).all() as Array<{ id: number; role: string }>;
  const linkStmt = db.prepare(
    `INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (?, ?, ?)`
  );

  for (const seed of MULTI_GROUP_SEEDS) {
    if (!rows.some((r) => r.code === seed.code || r.name === seed.name)) {
      const ins = db
        .prepare(
          `INSERT INTO properties (
             organization_id, code, name, property_type, star_rating, wilaya, city,
             currency_code, vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
             current_business_date, is_active
           ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 900, 1900, ?, ?, 1)`
        )
        .run(
          seed.code,
          seed.name,
          seed.propertyType,
          seed.stars,
          seed.wilaya,
          seed.city,
          state.currencyCode,
          seed.touristTaxMinor,
          state.currentBusinessDate
        );
      const propId = Number(ins.lastInsertRowid);
      for (const u of users) {
        linkStmt.run(u.id, propId, u.role);
      }
    }
  }
}

export function listOrganizationProperties(
  db: DatabaseSync,
  userId?: number
): {
  organizationName: string;
  structureMode: PropertyStructureMode;
  activePropertyId: number;
  properties: PropertySummary[];
} {
  const state = readHotelStateSummary(db);

  const orgRow = db
    .prepare(`SELECT name, mode FROM organizations ORDER BY id ASC LIMIT 1`)
    .get() as { name: string; mode: string } | undefined;

  const orgMode: PropertyStructureMode =
    orgRow?.mode === 'MULTI' || state.structureMode === 'MULTI' ? 'MULTI' : 'SINGLE';

  let selectedFromUser: number | undefined;
  if (userId) {
    const hasUap = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_active_property'`)
      .get() as { name?: string } | undefined;
    if (hasUap?.name) {
      const uap = db
        .prepare(`SELECT property_id FROM user_active_property WHERE user_id = ?`)
        .get(userId) as { property_id?: number } | undefined;
      selectedFromUser = uap?.property_id ? Number(uap.property_id) : undefined;
    }
  }

  const allRows = (
    userId
      ? db
          .prepare(
            `SELECT p.id, p.code, p.name, p.property_type, p.wilaya, p.city, p.star_rating,
                    p.current_business_date,
                    (SELECT COUNT(*) FROM rooms r WHERE r.property_id = p.id AND r.is_active = 1) AS rooms_count
             FROM properties p
             JOIN user_properties up ON up.property_id = p.id
             WHERE up.user_id = ? AND p.is_active = 1
             ORDER BY p.id ASC`
          )
          .all(userId)
      : db
          .prepare(
            `SELECT p.id, p.code, p.name, p.property_type, p.wilaya, p.city, p.star_rating,
                    p.current_business_date,
                    (SELECT COUNT(*) FROM rooms r WHERE r.property_id = p.id AND r.is_active = 1) AS rooms_count
             FROM properties p
             WHERE p.is_active = 1
             ORDER BY p.id ASC`
          )
          .all()
  ) as Array<{
    id: number;
    code: string;
    name: string;
    property_type: string;
    wilaya: string;
    city: string;
    star_rating: number;
    current_business_date: string;
    rooms_count: number;
  }>;

  const selectedId =
    allRows.find((r) => r.id === selectedFromUser)?.id ?? allRows[0]?.id ?? 1;

  const visibleRows =
    orgMode === 'MULTI'
      ? allRows
      : allRows.filter((r) => r.id === selectedId).slice(0, 1);

  return {
    organizationName: orgRow?.name ?? state.hotelName,
    structureMode: orgMode === 'MULTI' && allRows.length > 1 ? 'MULTI' : orgMode,
    activePropertyId: selectedId,
    properties: visibleRows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      propertyType: r.property_type,
      wilaya: r.wilaya,
      city: r.city,
      stars: r.star_rating,
      isActive: r.id === selectedId,
      currentBusinessDate: r.current_business_date,
      roomsCount: r.rooms_count,
    })),
  };
}

export function readOpenCashierShiftSummary(
  db: DatabaseSync,
  propertyId?: number
): { id: number; openedAt: string; businessDate: string } | null {
  try {
    const row = (
      propertyId
        ? db
            .prepare(
              `SELECT id, opened_at, business_date
               FROM cashier_sessions
               WHERE status = 'OPEN' AND property_id = ?
               ORDER BY id DESC LIMIT 1`
            )
            .get(propertyId)
        : db
            .prepare(
              `SELECT id, opened_at, business_date
               FROM cashier_sessions
               WHERE status = 'OPEN'
               ORDER BY id DESC LIMIT 1`
            )
            .get()
    ) as { id: number; opened_at: string; business_date: string } | undefined;
    if (!row) return null;
    return { id: row.id, openedAt: row.opened_at, businessDate: row.business_date };
  } catch {
    return null;
  }
}
