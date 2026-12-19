import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { openCashierSession } from '../ledger/cashier-invoice-service.ts';
import { postPaymentOrDeposit } from '../ledger/folio-service.ts';
import { ensureFolioAndWindow1 } from '../night-audit/night-audit-postings.ts';
import type { DirectMealPlan } from './direct-booking-service.ts';

function ensureSystemCashierSession(
  db: DatabaseSync,
  propertyId: number,
  actorUserId: number
): void {
  const existing = db
    .prepare(
      `SELECT id FROM cashier_sessions WHERE property_id = ? AND user_id = ? AND status = 'OPEN' LIMIT 1`
    )
    .get(propertyId, actorUserId);
  if (!existing) {
    openCashierSession(db, {
      propertyId,
      userId: actorUserId,
      openingFloatMinor: 0,
      actorRole: 'ADMIN',
    });
  }
}

export function confirmDirectBookingHold(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly holdId: number;
    readonly paymentLinkId: number;
    readonly orderNumber?: string | null;
    readonly authCode?: string | null;
    readonly providerRef?: string | null;
    readonly last4?: string | null;
    readonly actorUserId?: number;
    readonly now?: Date;
  }
): { readonly alreadyConfirmed: boolean; readonly reservationId: number; readonly confirmationNo: string } {
  const now = input.now ?? new Date();
  const paidAt = nowAlgiersIso(now);

  return withTransaction(db, () => {
    const hold = db
      .prepare(`SELECT * FROM direct_booking_holds WHERE id = ? AND property_id = ?`)
      .get(input.holdId, input.propertyId) as
      | {
          id: number;
          property_id: number;
          hold_token: string;
          room_type_id: number;
          rate_plan_id: number;
          arrival_date: string;
          departure_date: string;
          adults: number;
          children: number;
          meal_plan_code: DirectMealPlan;
          guest_payload_json: string;
          deposit_required_minor: number;
          status: string;
          reservation_id: number | null;
        }
      | undefined;
    if (!hold) throw new Error(`HOLD_NOT_FOUND: hold #${input.holdId} introuvable.`);

    if (hold.status === 'CONFIRMED' && hold.reservation_id) {
      const existingRes = db
        .prepare(`SELECT confirmation_no FROM reservations WHERE id = ?`)
        .get(hold.reservation_id) as { confirmation_no: string } | undefined;
      return {
        alreadyConfirmed: true,
        reservationId: hold.reservation_id,
        confirmationNo: existingRes?.confirmation_no ?? '',
      };
    }

    const guest = JSON.parse(hold.guest_payload_json) as {
      lastName: string;
      firstName?: string;
      email?: string;
      phone?: string;
      nationality?: string;
    };

    const profileIns = db
      .prepare(
        `INSERT INTO profiles (profile_type, last_name, first_name, phone, email, nationality)
         VALUES ('INDIVIDUAL', ?, ?, ?, ?, ?)`
      )
      .run(
        guest.lastName.trim(),
        guest.firstName?.trim() || null,
        guest.phone?.trim() || null,
        guest.email?.trim() || null,
        guest.nationality?.trim() || 'DZ'
      );
    const guestProfileId = Number(profileIns.lastInsertRowid);

    const actorUserId =
      input.actorUserId ??
      ((db.prepare(`SELECT id FROM users ORDER BY id ASC LIMIT 1`).get() as { id: number } | undefined)?.id ?? 1);

    const created = createReservation(db, {
      propertyId: input.propertyId,
      guestProfileId,
      roomTypeId: hold.room_type_id,
      ratePlanId: hold.rate_plan_id,
      arrivalDate: hold.arrival_date,
      departureDate: hold.departure_date,
      adults: hold.adults,
      children: hold.children,
      paymentMethod: 'CARD',
      sourceChannel: 'DIRECT',
      createdByUserId: actorUserId,
    });
    if (hasColumn(db, 'reservations', 'meal_plan_code')) {
      db.prepare(`UPDATE reservations SET meal_plan_code = ? WHERE id = ?`).run(
        hold.meal_plan_code,
        created.id
      );
    }

    ensureFolioAndWindow1(db, created.id, guestProfileId, input.propertyId);
    ensureSystemCashierSession(db, input.propertyId, actorUserId);

    if (hold.deposit_required_minor > 0) {
      const cardTx = db
        .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CARD' LIMIT 1`)
        .get() as { id: number } | undefined;
      if (!cardTx) throw new Error('TX_CODE_MISSING: code transaction CARD introuvable.');

      postPaymentOrDeposit(db, {
        reservationId: created.id,
        transactionCodeId: cardTx.id,
        entryType: 'DEPOSIT',
        amountMinor: hold.deposit_required_minor,
        windowNo: 1,
        applyStampDuty: false,
        reference: input.orderNumber ?? input.providerRef ?? hold.hold_token,
        actorUserId,
        actorRole: 'ADMIN',
      });
    }

    db.prepare(
      `UPDATE direct_booking_holds SET status = 'CONFIRMED', reservation_id = ? WHERE id = ?`
    ).run(created.id, hold.id);

    db.prepare(
      `UPDATE payment_links
       SET status = 'PAID', paid_at = ?, reservation_id = ?,
           order_number = COALESCE(?, order_number),
           auth_code = COALESCE(?, auth_code),
           provider_ref = COALESCE(?, provider_ref),
           last4 = COALESCE(?, last4)
       WHERE id = ?`
    ).run(
      paidAt,
      created.id,
      input.orderNumber ?? null,
      input.authCode ?? null,
      input.providerRef ?? null,
      input.last4 ?? null,
      input.paymentLinkId
    );

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'direct_booking_holds',
      entityId: hold.id,
      action: 'DIRECT_HOLD_CONFIRMED',
      userId: actorUserId,
      payload: {
        reservationId: created.id,
        confirmationNo: created.confirmationNo,
        orderNumber: input.orderNumber ?? null,
        authCode: input.authCode ?? null,
        last4: input.last4 ?? null,
        stampDutyMinor: 0,
      },
    });

    return {
      alreadyConfirmed: false,
      reservationId: created.id,
      confirmationNo: created.confirmationNo,
    };
  });
}
