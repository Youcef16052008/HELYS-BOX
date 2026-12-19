import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import type { FixedChargeRecord } from '../../core/night-audit/types.ts';
import { hasColumn, insertAuditLog, resolveReservationPropertyId, withTransaction } from '../inventory/db-tx.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { assertMealChargeNotDuplicated } from '../operations/meal-entitlement-service.ts';

export function listFixedCharges(db: DatabaseSync, reservationId: number): FixedChargeRecord[] {
  const rows = db
    .prepare(
      `SELECT id, reservation_id, transaction_code_id, amount_minor, quantity, start_date, end_date, is_active
       FROM fixed_charges WHERE reservation_id = ? ORDER BY id ASC`
    )
    .all(reservationId) as Array<{
    id: number;
    reservation_id: number;
    transaction_code_id: number;
    amount_minor: number;
    quantity: number;
    start_date: string;
    end_date: string;
    is_active: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    reservationId: r.reservation_id,
    transactionCodeId: r.transaction_code_id,
    amountMinor: r.amount_minor,
    quantity: r.quantity,
    startDate: r.start_date,
    endDate: r.end_date,
    isActive: r.is_active === 1,
  }));
}

export function createFixedCharge(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly transactionCodeId: number;
    readonly amountMinor: number;
    readonly quantity?: number;
    readonly startDate: string;
    readonly endDate: string;
    readonly actorUserId: number;
    readonly actorRole?: UserRole;
    readonly managerPin?: string;
    readonly confirmDuplicateMeal?: boolean;
  }
): FixedChargeRecord {
  assertValidYmd(input.startDate, 'startDate');
  assertValidYmd(input.endDate, 'endDate');
  if (input.endDate < input.startDate) throw new Error('INVALID_DATE_RANGE: endDate < startDate.');
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('INVALID_AMOUNT_MINOR: amountMinor doit etre un entier > 0.');
  }
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error('INVALID_QUANTITY: quantity doit etre >= 1.');
  }

  return withTransaction(db, () => {
    const resExists = db.prepare(`SELECT id FROM reservations WHERE id = ?`).get(input.reservationId);
    if (!resExists) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    const tc = db
      .prepare(`SELECT id, code, category FROM transaction_codes WHERE id = ?`)
      .get(input.transactionCodeId) as { id: number; code: string; category: string } | undefined;
    if (!tc) throw new Error(`TX_CODE_NOT_FOUND: code transaction ${input.transactionCodeId} introuvable.`);
    if (tc.category !== 'CHARGE') {
      throw new Error(`INVALID_TX_CATEGORY: fixed_charge requiert une categorie CHARGE (${tc.category}).`);
    }

    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    assertMealChargeNotDuplicated(db, {
      reservationId: input.reservationId,
      txCode: tc.code,
      confirmDuplicateMeal: input.confirmDuplicateMeal,
      actorRole: input.actorRole,
      actorUserId: input.actorUserId,
      managerPin: input.managerPin,
      propertyId,
    });

    const hasConfirmCol = hasColumn(db, 'fixed_charges', 'confirm_duplicate_meal');
    const inserted = hasConfirmCol
      ? db
          .prepare(
            `INSERT INTO fixed_charges (reservation_id, transaction_code_id, amount_minor, quantity, start_date, end_date, is_active, confirm_duplicate_meal)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .run(input.reservationId, input.transactionCodeId, input.amountMinor, quantity, input.startDate, input.endDate, input.confirmDuplicateMeal ? 1 : 0)
      : db
          .prepare(
            `INSERT INTO fixed_charges (reservation_id, transaction_code_id, amount_minor, quantity, start_date, end_date, is_active)
             VALUES (?, ?, ?, ?, ?, ?, 1)`
          )
          .run(input.reservationId, input.transactionCodeId, input.amountMinor, quantity, input.startDate, input.endDate);
    const id = Number(inserted.lastInsertRowid);

    insertAuditLog(db, {
      propertyId,
      entityType: 'fixed_charges',
      entityId: id,
      action: 'FIXED_CHARGE_CREATE',
      userId: input.actorUserId,
      payload: {
        reservationId: input.reservationId,
        transactionCodeId: input.transactionCodeId,
        amountMinor: input.amountMinor,
        quantity,
        startDate: input.startDate,
        endDate: input.endDate,
      },
    });

    return {
      id,
      reservationId: input.reservationId,
      transactionCodeId: input.transactionCodeId,
      amountMinor: input.amountMinor,
      quantity,
      startDate: input.startDate,
      endDate: input.endDate,
      isActive: true,
    };
  });
}
