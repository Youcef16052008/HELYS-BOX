import type { DatabaseSync } from 'node:sqlite';
import {
  enumerateStayDates,
  resolveNightlyRates,
} from '../../core/inventory/availability-and-pricing.ts';
import type { DailyRateRecord, InventoryRoomTypeRecord } from '../../core/inventory/types.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';

export interface ModifyStayDatesInput {
  readonly reservationId: number;
  readonly propertyId: number;
  readonly actorUserId: number;
  readonly newDepartureDate: string;
  readonly reasonCode?: string;
}

export interface ModifyStayDatesResult {
  readonly reservationId: number;
  readonly previousDepartureDate: string;
  readonly newDepartureDate: string;
  readonly action: 'STAY_EXTENDED' | 'EARLY_DEPARTURE';
  readonly addedNightsCount: number;
  readonly cancelledNightsCount: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function modifyStayDates(
  db: DatabaseSync,
  input: ModifyStayDatesInput
): ModifyStayDatesResult {
  if (!ISO_DATE_RE.test(input.newDepartureDate)) {
    throw new Error('INVALID_DEPARTURE_DATE: format ISO YYYY-MM-DD requis.');
  }

  return withTransaction(db, () => {
    const hasResProp = hasColumn(db, 'reservations', 'property_id');
    const resv = db
      .prepare(
        `SELECT id, ${hasResProp ? 'property_id, ' : ''}status, arrival_date, departure_date,
                room_type_id, rate_plan_id, room_id, fixed_rate_minor, is_day_use
         FROM reservations WHERE id = ?`
      )
      .get(input.reservationId) as
      | {
          id: number;
          property_id?: number;
          status: string;
          arrival_date: string;
          departure_date: string;
          room_type_id: number;
          rate_plan_id: number;
          room_id: number | null;
          fixed_rate_minor: number | null;
          is_day_use: number;
        }
      | undefined;

    if (!resv) {
      throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.reservationId} introuvable.`);
    }
    if (hasResProp && (resv.property_id ?? 1) !== input.propertyId) {
      throw new Error('FORBIDDEN_PROPERTY_ACCESS: reservation hors etablissement actif.');
    }
    if (resv.status !== 'CONFIRMED' && resv.status !== 'CHECKED_IN') {
      throw new Error(
        `INVALID_STAY_MODIFICATION_STATUS: modification impossible au statut ${resv.status}.`
      );
    }
    if (resv.is_day_use === 1) {
      throw new Error('INVALID_STAY_MODIFICATION: Day-Use non modifiable par prolongation.');
    }
    if (input.newDepartureDate <= resv.arrival_date) {
      throw new Error('INVALID_DEPARTURE_DATE: la date de depart doit etre posterieure a l arrivee.');
    }
    if (input.newDepartureDate === resv.departure_date) {
      throw new Error('NO_DATE_CHANGE: la nouvelle date de depart est identique a l actuelle.');
    }

    const businessDate = getCurrentBusinessDate(db, input.propertyId);
    if (input.newDepartureDate < businessDate) {
      throw new Error(
        `EARLY_DEPARTURE_BEFORE_BUSINESS_DATE: depart (${input.newDepartureDate}) anterieur a la date metier (${businessDate}).`
      );
    }

    const hasNightProp = hasColumn(db, 'reservation_nights', 'property_id');

    if (input.newDepartureDate > resv.departure_date) {
      const addedDates = enumerateStayDates(resv.departure_date, input.newDepartureDate, false);
      const roomType = db
        .prepare(`SELECT id, base_rate_minor FROM room_types WHERE id = ?`)
        .get(resv.room_type_id) as { id: number; base_rate_minor: number } | undefined;
      if (!roomType) {
        throw new Error(`ROOM_TYPE_NOT_FOUND: type de chambre #${resv.room_type_id} introuvable.`);
      }

      const dailyPrices = (
        db
          .prepare(
            `SELECT rate_plan_id, room_type_id, stay_date, amount_minor, is_closed
             FROM rate_daily_prices
             WHERE rate_plan_id = ? AND room_type_id = ? AND stay_date >= ? AND stay_date < ?`
          )
          .all(resv.rate_plan_id, resv.room_type_id, resv.departure_date, input.newDepartureDate) as Array<{
          rate_plan_id: number;
          room_type_id: number;
          stay_date: string;
          amount_minor: number;
          is_closed: number;
        }>
      ).map(
        (r): DailyRateRecord => ({
          roomTypeId: r.room_type_id,
          ratePlanId: r.rate_plan_id,
          stayDate: r.stay_date,
          amountMinor: r.amount_minor,
          isClosed: r.is_closed === 1,
        })
      );

      const rtRecord: InventoryRoomTypeRecord = {
        id: roomType.id,
        code: '',
        name: '',
        baseRateMinor: roomType.base_rate_minor,
      };

      const resolved = resolveNightlyRates({
        stayDates: addedDates,
        roomTypeId: resv.room_type_id,
        rtcRoomType: rtRecord,
        ratePlanId: resv.rate_plan_id,
        dailyPrices,
        fixedRateMinor: resv.fixed_rate_minor,
      });

      if (resv.room_id !== null) {
        const conflict = db
          .prepare(
            `SELECT stay_date FROM reservation_nights
             WHERE room_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
               AND reservation_id != ? AND stay_date >= ? AND stay_date < ?
             LIMIT 1`
          )
          .get(resv.room_id, resv.id, resv.departure_date, input.newDepartureDate) as
          | { stay_date: string }
          | undefined;
        if (conflict) {
          throw new Error(
            `ROOM_CONFLICT_EXTENSION: chambre occupee par un autre dossier le ${conflict.stay_date}.`
          );
        }

        const ooo = db
          .prepare(
            `SELECT id, start_date, end_date FROM room_blocks_ooo
             WHERE room_id = ? AND block_type = 'OOO'
               AND start_date < ? AND end_date >= ?
             LIMIT 1`
          )
          .get(resv.room_id, input.newDepartureDate, resv.departure_date) as
          | { id: number; start_date: string; end_date: string }
          | undefined;
        if (ooo) {
          throw new Error(
            `ROOM_OOO_EXTENSION: chambre hors service (OOO) du ${ooo.start_date} au ${ooo.end_date}.`
          );
        }
      }

      const nightStatus = resv.status === 'CHECKED_IN' ? 'IN_HOUSE' : 'RESERVED';
      const ins = db.prepare(
        `INSERT INTO reservation_nights (${hasNightProp ? 'property_id, ' : ''}reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
         VALUES (${hasNightProp ? '?, ' : ''}?, ?, ?, ?, ?, ?)`
      );
      for (const n of resolved) {
        ins.run(
          ...(hasNightProp ? [input.propertyId] : []),
          resv.id,
          n.stayDate,
          resv.room_type_id,
          resv.room_id,
          n.rateMinor,
          nightStatus
        );
      }

      db.prepare(`UPDATE reservations SET departure_date = ? WHERE id = ?`).run(
        input.newDepartureDate,
        resv.id
      );

      insertAuditLog(db, {
        propertyId: input.propertyId,
        entityType: 'reservations',
        entityId: resv.id,
        action: 'STAY_EXTENDED',
        userId: input.actorUserId,
        payload: {
          previousDepartureDate: resv.departure_date,
          newDepartureDate: input.newDepartureDate,
          addedNightsCount: resolved.length,
          reasonCode: input.reasonCode ?? null,
        },
      });

      return {
        reservationId: resv.id,
        previousDepartureDate: resv.departure_date,
        newDepartureDate: input.newDepartureDate,
        action: 'STAY_EXTENDED',
        addedNightsCount: resolved.length,
        cancelledNightsCount: 0,
      };
    }

    // Depart anticipe : interdiction absolue de modifier/supprimer les nuits COMPLETED ou passees
    const auditedConflict = db
      .prepare(
        `SELECT stay_date, status FROM reservation_nights
         WHERE reservation_id = ? AND stay_date >= ?
           AND (status = 'COMPLETED' OR stay_date < ?)
         LIMIT 1`
      )
      .get(resv.id, input.newDepartureDate, businessDate) as
      | { stay_date: string; status: string }
      | undefined;

    if (auditedConflict) {
      throw new Error(
        `CANNOT_MODIFY_AUDITED_NIGHTS: nuit ${auditedConflict.stay_date} (${auditedConflict.status}) deja auditee ou anterieure a ${businessDate}.`
      );
    }

    const upd = db
      .prepare(
        `UPDATE reservation_nights
         SET status = 'CANCELLED', room_id = NULL
         WHERE reservation_id = ? AND stay_date >= ? AND status IN ('RESERVED', 'IN_HOUSE')`
      )
      .run(resv.id, input.newDepartureDate);

    db.prepare(`UPDATE reservations SET departure_date = ? WHERE id = ?`).run(
      input.newDepartureDate,
      resv.id
    );

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservations',
      entityId: resv.id,
      action: 'EARLY_DEPARTURE',
      userId: input.actorUserId,
      payload: {
        previousDepartureDate: resv.departure_date,
        newDepartureDate: input.newDepartureDate,
        cancelledNightsCount: Number(upd.changes),
        reasonCode: input.reasonCode ?? null,
      },
    });

    return {
      reservationId: resv.id,
      previousDepartureDate: resv.departure_date,
      newDepartureDate: input.newDepartureDate,
      action: 'EARLY_DEPARTURE',
      addedNightsCount: 0,
      cancelledNightsCount: Number(upd.changes),
    };
  });
}
