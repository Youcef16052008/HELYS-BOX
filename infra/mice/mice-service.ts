import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { withTransaction } from '../inventory/db-tx.ts';

export type MiceEventType = 'CONFERENCE' | 'WEDDING' | 'SEMINAR' | 'BANQUET' | 'HACKATHON';
export type MicePipelineStage =
  | 'PROSPECT'
  | 'VISIT'
  | 'OPTION'
  | 'CONTRACT_SIGNED'
  | 'EXECUTED'
  | 'INVOICED'
  | 'CANCELLED';

function parseIsoMs(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new Error(`INVALID_DATETIME: date/heure invalide (${iso}).`);
  }
  return ms;
}

export function createFunctionSpace(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly code: string;
    readonly name: string;
    readonly parentSpaceId?: number | null;
    readonly capacityTheater?: number;
    readonly capacityBanquet?: number;
    readonly capacityU?: number;
    readonly capacityClassroom?: number;
    readonly setupMinutes?: number;
    readonly teardownMinutes?: number;
    readonly baseRateMinor?: number;
  }
) {
  const ins = db
    .prepare(
      `INSERT INTO function_spaces (
         property_id, code, name, parent_space_id,
         capacity_theater, capacity_banquet, capacity_u, capacity_classroom,
         setup_minutes, teardown_minutes, base_rate_minor, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      input.propertyId,
      input.code.toUpperCase(),
      input.name,
      input.parentSpaceId ?? null,
      input.capacityTheater ?? 0,
      input.capacityBanquet ?? 0,
      input.capacityU ?? 0,
      input.capacityClassroom ?? 0,
      input.setupMinutes ?? 60,
      input.teardownMinutes ?? 60,
      input.baseRateMinor ?? 0
    );
  return { id: Number(ins.lastInsertRowid), code: input.code.toUpperCase(), name: input.name };
}

export function createMiceEvent(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly title: string;
    readonly eventType: MiceEventType;
    readonly organizerProfileId: number;
    readonly linkedGroupId?: number | null;
    readonly startDatetime: string;
    readonly endDatetime: string;
    readonly guaranteedPax: number;
    readonly securityDepositMinor?: number;
    readonly parkingVehiclesExpected?: number;
    readonly beo?: Record<string, unknown>;
    readonly actorUserId: number;
  }
) {
  const eventCode = `MICE-${randomBytes(3).toString('hex').toUpperCase()}`;
  const createdAt = nowAlgiersIso();
  // Verrou zéro alcool hérité de l'établissement (règle métier stricte)
  const ins = db
    .prepare(
      `INSERT INTO mice_events (
         property_id, event_code, title, event_type, pipeline_stage,
         organizer_profile_id, linked_group_id, start_datetime, end_datetime,
         guaranteed_pax, security_deposit_minor, no_alcohol_enforced,
         parking_vehicles_expected, beo_json, created_by, created_at
       ) VALUES (?, ?, ?, ?, 'PROSPECT', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      eventCode,
      input.title,
      input.eventType,
      input.organizerProfileId,
      input.linkedGroupId ?? null,
      input.startDatetime,
      input.endDatetime,
      input.guaranteedPax,
      input.securityDepositMinor ?? 0,
      input.parkingVehiclesExpected ?? 0,
      JSON.stringify(input.beo ?? {}),
      input.actorUserId,
      createdAt
    );
  return { id: Number(ins.lastInsertRowid), eventCode, noAlcoholEnforced: true };
}

/**
 * Réserve une salle modulaire en vérifiant atomiquement (`BEGIN IMMEDIATE`)
 * l'absence de chevauchement avec :
 * - la salle elle-même,
 * - son parent direct (salle plénière),
 * - ses enfants (salles de sous-commission),
 * en incluant les tampons `setup_minutes` et `teardown_minutes`.
 */
export function bookFunctionSpace(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly eventId: number;
    readonly spaceId: number;
    readonly startDatetime: string;
    readonly endDatetime: string;
    readonly setupStyle?: string;
  }
) {
  const reqStart = parseIsoMs(input.startDatetime);
  const reqEnd = parseIsoMs(input.endDatetime);
  if (reqEnd <= reqStart) {
    throw new Error('INVALID_DATES: endDatetime doit etre > startDatetime.');
  }

  return withTransaction(db, () => {
    const space = db
      .prepare(
        `SELECT id, parent_space_id, setup_minutes, teardown_minutes
         FROM function_spaces WHERE id = ? AND property_id = ? AND is_active = 1`
      )
      .get(input.spaceId, input.propertyId) as
      | { id: number; parent_space_id: number | null; setup_minutes: number; teardown_minutes: number }
      | undefined;
    if (!space) {
      throw new Error(`SPACE_NOT_FOUND: salle #${input.spaceId} introuvable.`);
    }

    const children = db
      .prepare(`SELECT id FROM function_spaces WHERE property_id = ? AND parent_space_id = ?`)
      .all(input.propertyId, space.id) as Array<{ id: number }>;

    const relatedIds = [
      space.id,
      ...(space.parent_space_id ? [space.parent_space_id] : []),
      ...children.map((c) => c.id),
    ];
    const placeholders = relatedIds.map(() => '?').join(', ');

    const existing = db
      .prepare(
        `SELECT b.id, b.space_id, b.start_datetime, b.end_datetime,
                s.setup_minutes, s.teardown_minutes
         FROM mice_space_bookings b
         JOIN function_spaces s ON s.id = b.space_id
         WHERE b.property_id = ?
           AND b.space_id IN (${placeholders})
           AND b.status IN ('OPTION', 'CONFIRMED')`
      )
      .all(input.propertyId, ...relatedIds) as Array<{
      id: number;
      space_id: number;
      start_datetime: string;
      end_datetime: string;
      setup_minutes: number;
      teardown_minutes: number;
    }>;

    const reqStartWithSetup = reqStart - space.setup_minutes * 60_000;
    const reqEndWithTeardown = reqEnd + space.teardown_minutes * 60_000;

    for (const row of existing) {
      const exStart = parseIsoMs(row.start_datetime) - row.setup_minutes * 60_000;
      const exEnd = parseIsoMs(row.end_datetime) + row.teardown_minutes * 60_000;
      const overlaps = reqStartWithSetup < exEnd && reqEndWithTeardown > exStart;
      if (overlaps) {
        throw new Error(
          `SPACE_CONFLICT: conflit horaire (parent/enfant ou tampon montage/demontage) avec reservation #${row.id}.`
        );
      }
    }

    const ins = db
      .prepare(
        `INSERT INTO mice_space_bookings (
           property_id, event_id, space_id, start_datetime, end_datetime, setup_style, status
         ) VALUES (?, ?, ?, ?, ?, ?, 'CONFIRMED')`
      )
      .run(
        input.propertyId,
        input.eventId,
        input.spaceId,
        input.startDatetime,
        input.endDatetime,
        input.setupStyle ?? 'THEATER'
      );

    return { id: Number(ins.lastInsertRowid), status: 'CONFIRMED' as const };
  });
}

export function createMiceInstallments(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly eventId: number;
    readonly installments: readonly {
      readonly label: string;
      readonly percentageBps: number;
      readonly amountMinor: number;
      readonly dueDate: string;
      readonly payerProfileId: number;
    }[];
  }
) {
  return withTransaction(db, () => {
    const createdIds: number[] = [];
    const stmt = db.prepare(
      `INSERT INTO mice_installments (
         property_id, event_id, label, percentage_bps, amount_minor, due_date, payer_profile_id, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`
    );
    for (const it of input.installments) {
      const ins = stmt.run(
        input.propertyId,
        input.eventId,
        it.label,
        it.percentageBps,
        it.amountMinor,
        it.dueDate,
        it.payerProfileId
      );
      createdIds.push(Number(ins.lastInsertRowid));
    }
    return { createdIds };
  });
}

export function recordPostEventInspection(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly eventId: number;
    readonly checklist: Record<string, unknown>;
    readonly damageMinor: number;
    readonly depositAction: 'RELEASE' | 'PARTIAL_RETAIN' | 'FULL_RETAIN';
    readonly signedByOrganizerName: string;
    readonly inspectedBy: number;
  }
) {
  const inspectedAt = nowAlgiersIso();
  const ins = db
    .prepare(
      `INSERT INTO mice_post_event_inspections (
         property_id, event_id, checklist_json, damage_minor, deposit_action,
         signed_by_organizer_name, inspected_by, inspected_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.eventId,
      JSON.stringify(input.checklist),
      input.damageMinor,
      input.depositAction,
      input.signedByOrganizerName,
      input.inspectedBy,
      inspectedAt
    );
  return { id: Number(ins.lastInsertRowid), inspectedAt };
}

export function updateMicePipelineStage(
  db: DatabaseSync,
  propertyId: number,
  eventId: number,
  stage: MicePipelineStage
) {
  db.prepare(`UPDATE mice_events SET pipeline_stage = ? WHERE id = ? AND property_id = ?`).run(
    stage,
    eventId,
    propertyId
  );
  return { ok: true, stage };
}
