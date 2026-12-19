import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { PaymentMethod } from '../../core/operations/types.ts';
import { hasColumn, hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createReservation } from './reservation-service.ts';

export type GroupType = 'FAMILY' | 'CORPORATE' | 'AGENCY' | 'EVENT';
export type GroupStatus = 'OPTION' | 'CONFIRMED' | 'IN_HOUSE' | 'CHECKED_OUT' | 'CANCELLED';

const VALID_GROUP_TYPES = new Set<GroupType>(['FAMILY', 'CORPORATE', 'AGENCY', 'EVENT']);
const VALID_MEAL_PLANS = new Set(['RO', 'BB', 'HB', 'FB', 'AI']);

export interface GroupRoomRequest {
  readonly guestProfileId: number;
  readonly roomTypeId: number;
  readonly roomId?: number | null;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly adults?: number;
  readonly children?: number;
  readonly ratePlanId?: number;
  readonly fixedRateMinor?: number | null;
  readonly paymentMethod?: PaymentMethod;
  readonly mealPlanCode?: string;
}

export interface CreateGroupInput {
  readonly propertyId: number;
  readonly groupName: string;
  readonly groupType: GroupType;
  readonly payerProfileId: number;
  readonly notes?: string | null;
  readonly rooms: readonly GroupRoomRequest[];
  readonly actorUserId: number;
  readonly now?: Date;
}

function generateGroupCode(): string {
  return `GRP-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export function createReservationGroupAtomic(db: DatabaseSync, input: CreateGroupInput) {
  if (!hasTable(db, 'reservation_groups')) {
    throw new Error('MIGRATION_REQUIRED: table reservation_groups absente.');
  }
  const groupName = input.groupName.trim();
  if (!groupName) throw new Error('INVALID_GROUP_NAME: nom de groupe obligatoire.');
  if (!VALID_GROUP_TYPES.has(input.groupType)) {
    throw new Error(`INVALID_GROUP_TYPE: type invalide (${input.groupType}).`);
  }
  if (!Array.isArray(input.rooms) || input.rooms.length === 0) {
    throw new Error('INVALID_GROUP_ROOMS: au moins une chambre requise.');
  }

  return withTransaction(db, () => {
    const payer = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(input.payerProfileId);
    if (!payer) throw new Error(`PROFILE_NOT_FOUND: payeur #${input.payerProfileId} introuvable.`);

    const groupCode = generateGroupCode();
    const createdAt = nowAlgiersIso(input.now);
    const ins = db
      .prepare(
        `INSERT INTO reservation_groups (
           property_id, group_code, group_name, group_type, payer_profile_id,
           status, notes, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?)`
      )
      .run(
        input.propertyId,
        groupCode,
        groupName,
        input.groupType,
        input.payerProfileId,
        input.notes?.trim() || null,
        input.actorUserId,
        createdAt
      );
    const groupId = Number(ins.lastInsertRowid);

    const createdReservations: Array<{ id: number; confirmationNo: string }> = [];
    for (const r of input.rooms) {
      const created = createReservation(db, {
        propertyId: input.propertyId,
        guestProfileId: r.guestProfileId,
        companyProfileId: input.payerProfileId !== r.guestProfileId ? input.payerProfileId : null,
        arrivalDate: r.arrivalDate,
        departureDate: r.departureDate,
        adults: r.adults ?? 1,
        children: r.children ?? 0,
        roomTypeId: r.roomTypeId,
        roomId: r.roomId ?? null,
        ratePlanId: r.ratePlanId ?? 1,
        fixedRateMinor: r.fixedRateMinor ?? null,
        paymentMethod: r.paymentMethod ?? 'DIRECT_BILL',
        createdByUserId: input.actorUserId,
      });

      const rawMeal = (r.mealPlanCode ?? 'RO').trim().toUpperCase();
      const mealPlan = VALID_MEAL_PLANS.has(rawMeal) ? rawMeal : 'RO';
      if (hasColumn(db, 'reservations', 'group_id')) {
        db.prepare(`UPDATE reservations SET group_id = ?, meal_plan_code = ? WHERE id = ?`).run(
          groupId,
          mealPlan,
          created.id
        );
      }
      createdReservations.push({ id: created.id, confirmationNo: created.confirmationNo });
    }

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservation_groups',
      entityId: groupId,
      action: 'GROUP_CREATED',
      userId: input.actorUserId,
      payload: { groupCode, roomsCount: createdReservations.length },
    });

    return {
      id: groupId,
      groupCode,
      groupName,
      groupType: input.groupType,
      payerProfileId: input.payerProfileId,
      status: 'CONFIRMED' as GroupStatus,
      reservations: createdReservations,
    };
  });
}

export function listReservationGroups(db: DatabaseSync, propertyId: number) {
  if (!hasTable(db, 'reservation_groups')) return [];
  const rows = db
    .prepare(
      `SELECT g.id, g.group_code, g.group_name, g.group_type, g.payer_profile_id,
              TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
              g.status, g.notes, g.created_at,
              COUNT(r.id) AS rooms_count,
              COALESCE((
                SELECT SUM(le.amount_minor)
                FROM reservations r2
                JOIN folios f ON f.reservation_id = r2.id
                JOIN folio_windows fw ON fw.folio_id = f.id
                JOIN ledger_entries le ON le.folio_window_id = fw.id
                WHERE r2.group_id = g.id
              ), 0) AS total_balance_minor
       FROM reservation_groups g
       JOIN profiles p ON p.id = g.payer_profile_id
       LEFT JOIN reservations r ON r.group_id = g.id
       WHERE g.property_id = ?
       GROUP BY g.id
       ORDER BY g.id DESC`
    )
    .all(propertyId) as Array<{
    id: number;
    group_code: string;
    group_name: string;
    group_type: GroupType;
    payer_profile_id: number;
    payer_name: string;
    status: GroupStatus;
    notes: string | null;
    created_at: string;
    rooms_count: number;
    total_balance_minor: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    groupCode: r.group_code,
    groupName: r.group_name,
    groupType: r.group_type,
    payerProfileId: r.payer_profile_id,
    payerName: r.payer_name,
    status: r.status,
    notes: r.notes,
    createdAt: r.created_at,
    roomsCount: Number(r.rooms_count),
    totalBalanceMinor: Number(r.total_balance_minor),
  }));
}

export function getReservationGroupDetail(db: DatabaseSync, propertyId: number, groupId: number) {
  const grp = db
    .prepare(
      `SELECT g.id, g.group_code, g.group_name, g.group_type, g.payer_profile_id,
              TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
              g.status, g.notes, g.created_at
       FROM reservation_groups g
       JOIN profiles p ON p.id = g.payer_profile_id
       WHERE g.id = ? AND g.property_id = ?`
    )
    .get(groupId, propertyId) as
    | {
        id: number;
        group_code: string;
        group_name: string;
        group_type: GroupType;
        payer_profile_id: number;
        payer_name: string;
        status: GroupStatus;
        notes: string | null;
        created_at: string;
      }
    | undefined;
  if (!grp) throw new Error(`GROUP_NOT_FOUND: groupe #${groupId} introuvable.`);

  const rooms = db
    .prepare(
      `SELECT r.id, r.confirmation_no, r.status, r.arrival_date, r.departure_date,
              r.adults, r.children, COALESCE(r.meal_plan_code, 'RO') AS meal_plan_code,
              rt.code AS room_type_code, rm.room_number,
              TRIM(COALESCE(gp.first_name, '') || ' ' || gp.last_name) AS guest_name,
              COALESCE((SELECT SUM(rn.rate_minor) FROM reservation_nights rn WHERE rn.reservation_id = r.id AND rn.status != 'CANCELLED'), 0) AS est_total_minor,
              COALESCE((SELECT SUM(le.amount_minor) FROM folios f JOIN folio_windows fw ON fw.folio_id = f.id JOIN ledger_entries le ON le.folio_window_id = fw.id WHERE f.reservation_id = r.id), 0) AS balance_minor
       FROM reservations r
       JOIN profiles gp ON gp.id = r.guest_profile_id
       JOIN room_types rt ON rt.id = r.room_type_id
       LEFT JOIN rooms rm ON rm.id = r.room_id
       WHERE r.group_id = ? AND r.property_id = ?
       ORDER BY r.id ASC`
    )
    .all(groupId, propertyId) as Array<{
    id: number;
    confirmation_no: string;
    status: string;
    arrival_date: string;
    departure_date: string;
    adults: number;
    children: number;
    meal_plan_code: string;
    room_type_code: string;
    room_number: string | null;
    guest_name: string;
    est_total_minor: number;
    balance_minor: number;
  }>;

  const totalEstimatedMinor = rooms.reduce((acc, x) => acc + Number(x.est_total_minor), 0);
  const totalBalanceMinor = rooms.reduce((acc, x) => acc + Number(x.balance_minor), 0);

  return {
    id: grp.id,
    groupCode: grp.group_code,
    groupName: grp.group_name,
    groupType: grp.group_type,
    payerProfileId: grp.payer_profile_id,
    payerName: grp.payer_name,
    status: grp.status,
    notes: grp.notes,
    createdAt: grp.created_at,
    totalEstimatedMinor,
    totalBalanceMinor,
    rooms: rooms.map((x) => ({
      reservationId: x.id,
      confirmationNo: x.confirmation_no,
      status: x.status,
      arrivalDate: x.arrival_date,
      departureDate: x.departure_date,
      adults: x.adults,
      children: x.children,
      mealPlanCode: x.meal_plan_code,
      roomTypeCode: x.room_type_code,
      roomNumber: x.room_number,
      guestName: x.guest_name,
      estimatedTotalMinor: Number(x.est_total_minor),
      balanceMinor: Number(x.balance_minor),
    })),
  };
}

export function importGroupRoomingCsv(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly groupId: number;
    readonly csv: string;
    readonly arrivalDate: string;
    readonly departureDate: string;
    readonly actorUserId: number;
  }
) {
  const grp = getReservationGroupDetail(db, input.propertyId, input.groupId);
  const lines = input.csv
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('INVALID_CSV: le fichier rooming list doit contenir un en-tete et au moins 1 ligne.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name);
  const seenDocs = new Set<string>();

  return withTransaction(db, () => {
    const imported: Array<{ reservationId: number; confirmationNo: string; guestName: string }> = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      const lastName = cols[idx('last_name')] ?? '';
      const firstName = cols[idx('first_name')] ?? '';
      const docNo = (cols[idx('id_doc_number')] ?? '').toUpperCase();
      const roomTypeCode = (cols[idx('room_type_code')] ?? '').toUpperCase();
      const adults = Math.max(1, Number(cols[idx('adults')] || 1));
      const children = Math.max(0, Number(cols[idx('children')] || 0));
      const mealPlan = (cols[idx('meal_plan_code')] || 'RO').toUpperCase();

      if (!lastName || !roomTypeCode) {
        throw new Error(`INVALID_CSV_ROW: ligne ${i + 1} incomplete (last_name et room_type_code requis).`);
      }
      if (docNo) {
        if (seenDocs.has(docNo)) {
          throw new Error(`DUPLICATE_ROOMING_DOC: piece d identite dupliquee (${docNo}) dans la rooming list.`);
        }
        seenDocs.add(docNo);
      }

      const rt = db
        .prepare(
          `SELECT id, max_adults, max_children FROM room_types WHERE property_id = ? AND UPPER(code) = ? LIMIT 1`
        )
        .get(input.propertyId, roomTypeCode) as
        | { id: number; max_adults: number; max_children: number }
        | undefined;
      if (!rt) {
        throw new Error(`ROOM_TYPE_NOT_FOUND: categorie ${roomTypeCode} introuvable (ligne ${i + 1}).`);
      }
      if (adults > rt.max_adults || children > rt.max_children) {
        throw new Error(`CAPACITY_EXCEEDED: capacite depassee pour ${roomTypeCode} (ligne ${i + 1}).`);
      }

      const hasProfProp = hasColumn(db, 'profiles', 'property_id');
      const pIns = hasProfProp
        ? db
            .prepare(
              `INSERT INTO profiles (property_id, profile_type, last_name, first_name, id_doc_number)
               VALUES (?, 'INDIVIDUAL', ?, ?, ?)`
            )
            .run(input.propertyId, lastName, firstName || null, docNo || null)
        : db
            .prepare(
              `INSERT INTO profiles (profile_type, last_name, first_name, id_doc_number)
               VALUES ('INDIVIDUAL', ?, ?, ?)`
            )
            .run(lastName, firstName || null, docNo || null);
      const guestProfileId = Number(pIns.lastInsertRowid);

      const created = createReservation(db, {
        propertyId: input.propertyId,
        guestProfileId,
        companyProfileId: grp.payerProfileId !== guestProfileId ? grp.payerProfileId : null,
        arrivalDate: input.arrivalDate,
        departureDate: input.departureDate,
        adults,
        children,
        roomTypeId: rt.id,
        ratePlanId: 1,
        paymentMethod: 'DIRECT_BILL',
        createdByUserId: input.actorUserId,
      });

      const validMeal = VALID_MEAL_PLANS.has(mealPlan) ? mealPlan : 'RO';
      db.prepare(`UPDATE reservations SET group_id = ?, meal_plan_code = ? WHERE id = ?`).run(
        input.groupId,
        validMeal,
        created.id
      );
      imported.push({
        reservationId: created.id,
        confirmationNo: created.confirmationNo,
        guestName: `${firstName} ${lastName}`.trim(),
      });
    }

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservation_groups',
      entityId: input.groupId,
      action: 'GROUP_ROOMING_IMPORTED',
      userId: input.actorUserId,
      payload: { importedCount: imported.length },
    });

    return { groupId: input.groupId, importedCount: imported.length, imported };
  });
}
