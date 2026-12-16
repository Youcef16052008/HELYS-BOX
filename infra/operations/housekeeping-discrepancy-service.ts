import type { DatabaseSync } from 'node:sqlite';
import { evaluateRoomDiscrepancy } from '../../core/operations/discrepancies-and-rules.ts';
import type {
  PhysicalOccupancyStatus,
  RoomDiscrepancyResult,
} from '../../core/operations/discrepancies-and-rules.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { insertManagerNotification } from '../ledger/ledger-helpers.ts';

export interface ReportPhysicalRoomCheckInput {
  readonly roomId: number;
  readonly reportedOccupancy: PhysicalOccupancyStatus;
  readonly reportedPersons?: number | null;
  readonly actorUserId: number;
  readonly now?: Date;
}

export interface ReportPhysicalRoomCheckResult {
  readonly roomId: number;
  readonly roomNumber: string;
  readonly propertyId: number;
  readonly hkReportedOccupancy: PhysicalOccupancyStatus;
  readonly hkReportedPersons: number | null;
  readonly hkReportedAt: string;
  readonly discrepancy: RoomDiscrepancyResult | null;
  readonly notificationId: number | null;
}

/**
 * Règle R7 (Spec v1.1) : enregistre le constat physique étages (VACANT/OCCUPIED + nb personnes)
 * sur une chambre, détecte les écarts SLEEP / SKIP / PERSONS, journalise dans audit_logs
 * et émet automatiquement une notification Direction en cas d'écart.
 */
export function reportPhysicalRoomCheck(
  db: DatabaseSync,
  input: ReportPhysicalRoomCheckInput
): ReportPhysicalRoomCheckResult {
  if (input.reportedOccupancy !== 'VACANT' && input.reportedOccupancy !== 'OCCUPIED') {
    throw new Error(`INVALID_OCCUPANCY: reportedOccupancy doit etre VACANT ou OCCUPIED.`);
  }
  const persons =
    input.reportedOccupancy === 'VACANT'
      ? 0
      : input.reportedPersons !== undefined && input.reportedPersons !== null
        ? Number(input.reportedPersons)
        : null;

  if (persons !== null && (!Number.isSafeInteger(persons) || persons < 0 || persons > 20)) {
    throw new Error(`INVALID_PERSONS_COUNT: reportedPersons doit etre un entier entre 0 et 20.`);
  }

  return withTransaction(db, () => {
    const hasProp = hasColumn(db, 'rooms', 'property_id');
    const room = db
      .prepare(
        `SELECT id, ${hasProp ? 'property_id, ' : ''}room_number, fo_status, is_active
         FROM rooms WHERE id = ?`
      )
      .get(input.roomId) as
      | {
          id: number;
          property_id?: number;
          room_number: string;
          fo_status: PhysicalOccupancyStatus;
          is_active: number;
        }
      | undefined;

    if (!room) throw new Error(`ROOM_NOT_FOUND: chambre ${input.roomId} introuvable.`);
    if (room.is_active !== 1) throw new Error(`ROOM_INACTIVE: chambre ${room.room_number} inactive.`);

    const propertyId = room.property_id ?? 1;
    const reportedAt = nowAlgiersIso(input.now);

    if (hasColumn(db, 'rooms', 'hk_reported_occupancy')) {
      db.prepare(
        `UPDATE rooms
         SET hk_reported_occupancy = ?, hk_reported_persons = ?,
             hk_reported_at = ?, hk_reported_by = ?
         WHERE id = ?`
      ).run(input.reportedOccupancy, persons, reportedAt, input.actorUserId, room.id);
    }

    const activeStay = db
      .prepare(
        `SELECT adults, children FROM reservations
         WHERE room_id = ? AND status = 'CHECKED_IN'
         ORDER BY id DESC LIMIT 1`
      )
      .get(room.id) as { adults: number; children: number } | undefined;

    const discrepancy = evaluateRoomDiscrepancy({
      roomId: room.id,
      roomNumber: room.room_number,
      foStatus: room.fo_status,
      pmsAdults: activeStay?.adults ?? 0,
      pmsChildren: activeStay?.children ?? 0,
      hkReportedOccupancy: input.reportedOccupancy,
      hkReportedPersons: persons,
    });

    let notificationId: number | null = null;
    if (discrepancy) {
      notificationId = insertManagerNotification(db, {
        propertyId,
        eventType: 'ROOM_DISCREPANCY',
        severity: discrepancy.severity,
        actorUserId: input.actorUserId,
        entityType: 'rooms',
        entityId: room.id,
        message: discrepancy.message,
      });
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'rooms',
      entityId: room.id,
      action: 'HK_PHYSICAL_CHECK',
      userId: input.actorUserId,
      payload: {
        roomNumber: room.room_number,
        foStatus: room.fo_status,
        hkReportedOccupancy: input.reportedOccupancy,
        hkReportedPersons: persons,
        discrepancyType: discrepancy?.discrepancyType ?? null,
        notificationId,
      },
    });

    return {
      roomId: room.id,
      roomNumber: room.room_number,
      propertyId,
      hkReportedOccupancy: input.reportedOccupancy,
      hkReportedPersons: persons,
      hkReportedAt: reportedAt,
      discrepancy,
      notificationId,
    };
  });
}

/**
 * Liste les écarts physiques étages en cours (SLEEP / SKIP / PERSONS) pour un ou plusieurs établissements.
 */
export function listHousekeepingDiscrepancies(
  db: DatabaseSync,
  propertyIds?: number | readonly number[]
): RoomDiscrepancyResult[] {
  if (!hasColumn(db, 'rooms', 'hk_reported_occupancy')) return [];

  const hasProp = hasColumn(db, 'rooms', 'property_id');
  const ids =
    propertyIds === undefined
      ? null
      : Array.isArray(propertyIds)
        ? propertyIds
        : [propertyIds];

  const whereProp =
    hasProp && ids && ids.length > 0
      ? `AND r.property_id IN (${ids.map(() => '?').join(', ')})`
      : '';
  const params = hasProp && ids && ids.length > 0 ? [...ids] : [];

  const rows = db
    .prepare(
      `SELECT r.id AS room_id, r.room_number, r.fo_status,
              r.hk_reported_occupancy, r.hk_reported_persons,
              COALESCE(res.adults, 0) AS pms_adults,
              COALESCE(res.children, 0) AS pms_children
       FROM rooms r
       LEFT JOIN reservations res
              ON res.room_id = r.id
             AND res.status = 'CHECKED_IN'
       WHERE r.is_active = 1
         AND r.hk_reported_occupancy IS NOT NULL
         ${whereProp}
       ORDER BY r.room_number ASC`
    )
    .all(...params) as Array<{
    room_id: number;
    room_number: string;
    fo_status: PhysicalOccupancyStatus;
    hk_reported_occupancy: PhysicalOccupancyStatus;
    hk_reported_persons: number | null;
    pms_adults: number;
    pms_children: number;
  }>;

  const discrepancies: RoomDiscrepancyResult[] = [];
  for (const row of rows) {
    const found = evaluateRoomDiscrepancy({
      roomId: row.room_id,
      roomNumber: row.room_number,
      foStatus: row.fo_status,
      pmsAdults: row.pms_adults,
      pmsChildren: row.pms_children,
      hkReportedOccupancy: row.hk_reported_occupancy,
      hkReportedPersons: row.hk_reported_persons,
    });
    if (found) discrepancies.push(found);
  }
  return discrepancies;
}
