import type { DatabaseSync } from 'node:sqlite';
import type {
  FoStatus,
  HkStatus,
  RoomOperationalState,
  TraceAlertRecord,
  TraceKind,
  TriggerArea,
} from '../../core/operations/types.ts';

export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function loadRoomOperationalState(
  db: DatabaseSync,
  roomId: number,
  startDate: string,
  endDate: string
): RoomOperationalState {
  const row = db
    .prepare(
      `SELECT r.id, r.room_number, r.room_type_id, r.fo_status, r.hk_status, r.is_active,
              EXISTS (
                SELECT 1 FROM room_blocks_ooo b
                WHERE b.room_id = r.id AND b.block_type = 'OOO'
                  AND b.end_date >= ? AND b.start_date <= ?
              ) AS is_ooo
       FROM rooms r WHERE r.id = ?`
    )
    .get(startDate, endDate, roomId) as
    | {
        id: number;
        room_number: string;
        room_type_id: number;
        fo_status: FoStatus;
        hk_status: HkStatus;
        is_active: number;
        is_ooo: number;
      }
    | undefined;

  if (!row) throw new Error(`ROOM_NOT_FOUND: chambre ${roomId} introuvable.`);
  return {
    id: row.id,
    roomNumber: row.room_number,
    roomTypeId: row.room_type_id,
    foStatus: row.fo_status,
    hkStatus: row.hk_status,
    isActive: row.is_active === 1,
    isOoo: row.is_ooo === 1,
  };
}

export function ensureFolioAndWindows(
  db: DatabaseSync,
  reservationId: number,
  guestProfileId: number,
  companyProfileId: number | null,
  propertyId?: number
): { folioId: number; windowCount: number } {
  const existingFolio = db
    .prepare(`SELECT id FROM folios WHERE reservation_id = ?`)
    .get(reservationId) as { id: number } | undefined;

  let folioId: number;
  if (existingFolio) {
    folioId = existingFolio.id;
  } else {
    const hasFolioProp = (
      db.prepare(`PRAGMA table_info(folios)`).all() as Array<{ name: string }>
    ).some((c) => c.name === 'property_id');
    if (hasFolioProp) {
      let resolvedPropId = propertyId;
      if (resolvedPropId === undefined) {
        const resProp = db
          .prepare(`SELECT property_id FROM reservations WHERE id = ?`)
          .get(reservationId) as { property_id?: number } | undefined;
        resolvedPropId = resProp?.property_id ?? 1;
      }
      folioId = Number(
        db
          .prepare(`INSERT INTO folios (property_id, reservation_id, status) VALUES (?, ?, 'OPEN')`)
          .run(resolvedPropId, reservationId).lastInsertRowid
      );
    } else {
      folioId = Number(
        db.prepare(`INSERT INTO folios (reservation_id, status) VALUES (?, 'OPEN')`).run(reservationId)
          .lastInsertRowid
      );
    }
  }

  db.prepare(
    `INSERT OR IGNORE INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 1, ?)`
  ).run(folioId, guestProfileId);

  let windowCount = 1;
  if (companyProfileId !== null) {
    const company = db
      .prepare(`SELECT direct_bill_enabled FROM profiles WHERE id = ?`)
      .get(companyProfileId) as { direct_bill_enabled: number } | undefined;

    if (company?.direct_bill_enabled === 1) {
      db.prepare(
        `INSERT OR IGNORE INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 2, ?)`
      ).run(folioId, companyProfileId);
      windowCount = 2;
    } else {
      db.prepare(
        `DELETE FROM folio_windows
         WHERE folio_id = ? AND window_no = 2
           AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.folio_window_id = folio_windows.id)`
      ).run(folioId);
    }
  }

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM folio_windows WHERE folio_id = ?`)
    .get(folioId) as { cnt: number };
  return { folioId, windowCount: Math.max(windowCount, countRow.cnt) };
}

export function fetchActiveCheckInAlerts(
  db: DatabaseSync,
  reservationId: number
): TraceAlertRecord[] {
  const rows = db
    .prepare(
      `SELECT id, reservation_id, kind, trigger_area, target_date, message,
              resolved_at, resolved_by, created_by, created_at
       FROM traces_alerts
       WHERE reservation_id = ? AND trigger_area = 'CHECK_IN' AND resolved_at IS NULL
       ORDER BY id ASC`
    )
    .all(reservationId) as Array<{
    id: number;
    reservation_id: number;
    kind: TraceKind;
    trigger_area: TriggerArea;
    target_date: string | null;
    message: string;
    resolved_at: string | null;
    resolved_by: number | null;
    created_by: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    reservationId: r.reservation_id,
    kind: r.kind,
    triggerArea: r.trigger_area,
    targetDate: r.target_date,
    message: r.message,
    resolvedAt: r.resolved_at,
    resolvedBy: r.resolved_by,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}
