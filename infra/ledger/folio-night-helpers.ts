import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/ledger/types.ts';
import { hasColumn } from '../inventory/db-tx.ts';
import { postAdjustmentOrVoid } from './folio-adjustment-service.ts';
import { loadFolioWindows, loadReservationFolio } from './folio-query-service.ts';

const VAT_AUTRE_CODE = 'TVA_AUTRE';
const NIGHT_REFERENCE_RE = /^(?:STAY|NA):(?:ROOM|TOURIST_TAX):\d{4}-\d{2}-\d{2}$/;

function ensureVatAutreCode(db: DatabaseSync): number {
  const existing = db
    .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ? AND category = 'TAX' LIMIT 1`)
    .get(VAT_AUTRE_CODE) as { id: number } | undefined;
  if (existing) return existing.id;
  const ins = db
    .prepare(
      `INSERT INTO transaction_codes (code, label, category, default_tax_bps, is_system_only)
       VALUES (?, ?, 'TAX', 0, 1)`
    )
    .run(VAT_AUTRE_CODE, 'TVA Autre taux (voir snapshot)');
  return Number(ins.lastInsertRowid);
}

export function resolveVatTxCodeId(
  db: DatabaseSync,
  effectiveTaxBps: number,
  explicitTaxCodeId?: number
): number | null {
  if (explicitTaxCodeId !== undefined) return explicitTaxCodeId;
  const preferredCode =
    effectiveTaxBps === 900 ? 'TVA9' : effectiveTaxBps === 1900 ? 'TVA19' : null;
  if (preferredCode) {
    const exact = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ? AND category = 'TAX' LIMIT 1`)
      .get(preferredCode) as { id: number } | undefined;
    if (exact) return exact.id;
  }
  // Taux non standard : on n'utilise jamais TVA9/TVA19 par defaut. Un code dedie
  // TVA_AUTRE evite de fausser la ventilation 9%/19% de la declaration.
  return ensureVatAutreCode(db);
}

export function ensureLocalFolioAndWindow1(
  db: DatabaseSync,
  reservationId: number,
  guestProfileId: number,
  propertyId: number
): void {
  let folio = db.prepare(`SELECT id FROM folios WHERE reservation_id = ?`).get(reservationId) as
    | { id: number }
    | undefined;
  if (!folio) {
    const hasProp = hasColumn(db, 'folios', 'property_id');
    const ins = hasProp
      ? db
          .prepare(`INSERT INTO folios (property_id, reservation_id, status) VALUES (?, ?, 'OPEN')`)
          .run(propertyId, reservationId)
      : db.prepare(`INSERT INTO folios (reservation_id, status) VALUES (?, 'OPEN')`).run(reservationId);
    folio = { id: Number(ins.lastInsertRowid) };
  }
  const win1 = db
    .prepare(`SELECT id FROM folio_windows WHERE folio_id = ? AND window_no = 1`)
    .get(folio.id) as { id: number } | undefined;
  if (!win1) {
    db.prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 1, ?)`).run(
      folio.id,
      guestProfileId
    );
  }
}

export function hasActiveNightEntry(
  db: DatabaseSync,
  folioId: number,
  stayRef: string,
  naRef: string
): boolean {
  const row = db
    .prepare(
      `SELECT le.id FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       WHERE fw.folio_id = ? AND le.reference IN (?, ?)
         AND NOT EXISTS (
           SELECT 1 FROM ledger_entries v WHERE v.parent_entry_id = le.id AND v.entry_type = 'VOID'
         ) LIMIT 1`
    )
    .get(folioId, stayRef, naRef);
  return row !== undefined;
}

/**
 * Annule les écritures de nuit deja publiees pour une reservation (revenus et
 * taxes), en laissant une trace d'audit immuable. Utilise par le check-out
 * anticipé (nuits apres la date du jour) et par le no-show (toutes les nuits).
 * Les enfants TVA/Taxe de sejour sont annules en cascade par le moteur.
 */
export function reversePostedNights(
  db: DatabaseSync,
  reservationId: number,
  opts: {
    readonly fromDateExclusive: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly reasonCode: string;
  }
): { readonly reversedEntryIds: readonly number[]; readonly reversedMinor: number } {
  const folio = loadReservationFolio(db, reservationId);
  const windows = loadFolioWindows(db, folio.folio_id);
  if (windows.length === 0) return { reversedEntryIds: [], reversedMinor: 0 };

  const placeholders = windows.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id, transaction_code_id, amount_minor, reference
       FROM ledger_entries
       WHERE folio_window_id IN (${placeholders}) AND entry_type = 'POSTING' AND reference IS NOT NULL`
    )
    .all(...windows.map((w) => w.id)) as Array<{ id: number; transaction_code_id: number; amount_minor: number; reference: string }>;

  const targets = rows.filter((r) => {
    if (!NIGHT_REFERENCE_RE.exec(r.reference)) return false;
    const stayDate = /(\d{4}-\d{2}-\d{2})$/.exec(r.reference)?.[1];
    return stayDate !== undefined && stayDate > opts.fromDateExclusive;
  });

  const reversedEntryIds: number[] = [];
  let reversedMinor = 0;
  for (const target of targets) {
    const voided = postAdjustmentOrVoid(db, {
      parentEntryId: target.id,
      entryType: 'VOID',
      transactionCodeId: target.transaction_code_id,
      reasonCode: opts.reasonCode,
      actorUserId: opts.actorUserId,
      actorRole: opts.actorRole,
    });
    reversedEntryIds.push(voided.id);
    reversedMinor += target.amount_minor;
  }

  return { reversedEntryIds, reversedMinor };
}
