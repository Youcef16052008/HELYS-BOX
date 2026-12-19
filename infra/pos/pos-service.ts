import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { consumeArticleFefo } from '../economat/economat-service.ts';
import { withTransaction } from '../inventory/db-tx.ts';
import { postCharge } from '../ledger/folio-service.ts';
import {
  insertManagerNotification,
  loadSecurityPolicyWithHash,
} from '../ledger/ledger-helpers.ts';

const FORBIDDEN_ALCOHOL_TERMS = ['BAR', 'ALCOOL', 'ALCOHOL', 'WINE', 'VIN', 'BEER', 'BIERE', 'SPIRIT', 'WHISKY', 'VODKA'];

export function assertNoAlcoholPolicy(value: string): void {
  const upper = value.trim().toUpperCase();
  for (const term of FORBIDDEN_ALCOHOL_TERMS) {
    if (upper === term || upper.includes(term)) {
      throw new Error(`NO_ALCOHOL_LOCK: '${value}' est strictement interdit (verrou zero alcool actif).`);
    }
  }
}

export function createPosOutlet(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly code: string;
    readonly name: string;
    readonly outletType: string;
    readonly defaultVatBps?: number;
  }
) {
  assertNoAlcoholPolicy(input.outletType);
  assertNoAlcoholPolicy(input.name);

  const ins = db
    .prepare(
      `INSERT INTO pos_outlets (property_id, code, name, outlet_type, default_vat_bps, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(
      input.propertyId,
      input.code.toUpperCase(),
      input.name,
      input.outletType.toUpperCase(),
      input.defaultVatBps ?? 900
    );
  return { id: Number(ins.lastInsertRowid), code: input.code.toUpperCase() };
}

export function createPosMenuItem(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly outletId: number;
    readonly sku: string;
    readonly name: string;
    readonly category: string;
    readonly priceTtcMinor: number;
    readonly vatBps?: number;
  }
) {
  assertNoAlcoholPolicy(input.category);
  assertNoAlcoholPolicy(input.name);

  const ins = db
    .prepare(
      `INSERT INTO pos_menu_items (property_id, outlet_id, sku, name, category, price_ttc_minor, vat_bps, is_available)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      input.propertyId,
      input.outletId,
      input.sku.toUpperCase(),
      input.name,
      input.category.toUpperCase(),
      input.priceTtcMinor,
      input.vatBps ?? 900
    );
  return { id: Number(ins.lastInsertRowid), sku: input.sku.toUpperCase() };
}

export function openPosShift(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly outletId: number;
    readonly userId: number;
    readonly businessDate: string;
    readonly openingFloatMinor: number;
  }
) {
  const ins = db
    .prepare(
      `INSERT INTO pos_cashier_shifts (
         property_id, outlet_id, user_id, business_date, status,
         opening_float_minor, expected_cash_minor, opened_at
       ) VALUES (?, ?, ?, ?, 'OPEN', ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.outletId,
      input.userId,
      input.businessDate,
      input.openingFloatMinor,
      input.openingFloatMinor,
      nowAlgiersIso()
    );
  return { id: Number(ins.lastInsertRowid), status: 'OPEN' as const };
}

/** Vue aveugle de la session POS : ne divulgue JAMAIS expected_cash_minor ni variance_minor. */
export function getBlindPosShiftView(db: DatabaseSync, shiftId: number) {
  const row = db
    .prepare(
      `SELECT id, property_id, outlet_id, user_id, business_date, status, opening_float_minor, opened_at
       FROM pos_cashier_shifts WHERE id = ?`
    )
    .get(shiftId);
  return row ?? null;
}

export function closePosShiftBlind(
  db: DatabaseSync,
  shiftId: number,
  actualCashMinor: number
) {
  const row = db
    .prepare(`SELECT expected_cash_minor FROM pos_cashier_shifts WHERE id = ? AND status = 'OPEN'`)
    .get(shiftId) as { expected_cash_minor: number } | undefined;
  if (!row) throw new Error('SHIFT_NOT_FOUND: session POS introuvable ou deja fermee.');
  const varianceMinor = actualCashMinor - row.expected_cash_minor;
  db.prepare(
    `UPDATE pos_cashier_shifts
     SET status = 'CLOSED', actual_cash_minor = ?, variance_minor = ?, closed_at = ?
     WHERE id = ?`
  ).run(actualCashMinor, varianceMinor, nowAlgiersIso(), shiftId);
  return { id: shiftId, status: 'CLOSED' as const, actualCashMinor, varianceMinor };
}

/**
 * Annulation anti-fraude d'une ligne déjà envoyée en cuisine (`SENT_KDS`) :
 * exige un `X-Manager-PIN` valide + `void_reason` + alerte direction.
 */
export function voidSentKdsOrderLine(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly lineId: number;
    readonly voidReason: string;
    readonly managerPin?: string;
    readonly managerUserId?: number;
  }
) {
  const reason = input.voidReason.trim();
  if (reason.length < 3) {
    throw new Error('VOID_REASON_REQUIRED: motif obligatoire pour annuler une ligne KDS.');
  }

  const { managerPinHash } = loadSecurityPolicyWithHash(db, input.propertyId);
  if (!verifyManagerPin(input.managerPin, managerPinHash)) {
    throw new Error('MANAGER_PIN_REQUIRED: X-Manager-PIN requis pour annuler une ligne envoyee en cuisine.');
  }

  const line = db
    .prepare(`SELECT id, order_id, kds_status FROM pos_order_lines WHERE id = ?`)
    .get(input.lineId) as { id: number; order_id: number; kds_status: string } | undefined;
  if (!line) throw new Error('ORDER_LINE_NOT_FOUND: ligne de commande introuvable.');

  db.prepare(
    `UPDATE pos_order_lines
     SET kds_status = 'VOIDED', void_reason = ?, voided_by_manager_id = ?
     WHERE id = ?`
  ).run(reason, input.managerUserId ?? 1, input.lineId);

  insertManagerNotification(db, {
    propertyId: input.propertyId,
    eventType: 'VOID_ENTRY',
    severity: 'WARNING',
    actorUserId: input.managerUserId ?? 1,
    entityType: 'pos_order_lines',
    entityId: input.lineId,
    message: `Annulation post-KDS ligne #${input.lineId} (commande #${line.order_id}) : ${reason}`,
  });

  return { id: input.lineId, kdsStatus: 'VOIDED' as const };
}

/**
 * Room Charge contrôlé vers un folio chambre `CHECKED_IN` (`no_post_flag === 0`).
 * Ne modifie JAMAIS `pos_cashier_shifts.expected_cash_minor`.
 */
export function chargePosOrderToRoom(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly orderId: number;
    readonly reservationId: number;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
) {
  return withTransaction(db, () => {
    const order = db
      .prepare(`SELECT id, order_no, total_ttc_minor, status FROM pos_orders WHERE id = ? AND property_id = ?`)
      .get(input.orderId, input.propertyId) as
      | { id: number; order_no: string; total_ttc_minor: number; status: string }
      | undefined;
    if (!order) throw new Error('ORDER_NOT_FOUND: commande POS introuvable.');

    const resv = db
      .prepare(`SELECT id, status, no_post_flag FROM reservations WHERE id = ? AND property_id = ?`)
      .get(input.reservationId, input.propertyId) as
      | { id: number; status: string; no_post_flag: number }
      | undefined;
    if (!resv) throw new Error('RESERVATION_NOT_FOUND: reservation introuvable.');
    if (resv.status !== 'CHECKED_IN') {
      throw new Error('RESERVATION_NOT_IN_HOUSE: imputation chambre reservee aux clients CHECKED_IN.');
    }
    if (resv.no_post_flag === 1) {
      throw new Error('NO_POST_FLAG_ACTIVE: imputation chambre bloquee (no_post_flag = 1).');
    }

    const restTx = db
      .prepare(
        `SELECT id FROM transaction_codes
         WHERE category = 'CHARGE' AND UPPER(code) IN ('REST', 'FNB', 'POS')
         ORDER BY CASE WHEN UPPER(code) = 'REST' THEN 0 ELSE 1 END
         LIMIT 1`
      )
      .get() as { id: number } | undefined;
    if (!restTx) throw new Error('TX_CODE_MISSING: code transaction REST introuvable.');

    const posted = postCharge(db, {
      reservationId: input.reservationId,
      transactionCodeId: restTx.id,
      amountMinor: order.total_ttc_minor,
      priceMode: 'TTC',
      reference: `pos_order:${order.id}`,
      supplement: `Restaurant ${order.order_no}`,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
    });

    db.prepare(
      `UPDATE pos_orders SET status = 'SETTLED', reservation_id = ?, closed_at = ? WHERE id = ?`
    ).run(input.reservationId, nowAlgiersIso(), order.id);

    return { orderId: order.id, folioEntryId: posted.id, status: 'SETTLED' as const };
  });
}

/**
 * Clôture un ticket POS, déduit les ingrédients `pos_recipes` en FEFO
 * et retourne le PRJ (Prix du Repas Journalier = coût matières / couverts).
 */
export function settlePosOrderAndDeductRecipes(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly orderId: number;
    readonly todayYmd: string;
    readonly actorUserId: number;
    readonly cashShiftId?: number | null;
  }
) {
  return withTransaction(db, () => {
    const order = db
      .prepare(`SELECT id, order_no, covers_count, total_ttc_minor FROM pos_orders WHERE id = ? AND property_id = ?`)
      .get(input.orderId, input.propertyId) as
      | { id: number; order_no: string; covers_count: number; total_ttc_minor: number }
      | undefined;
    if (!order) throw new Error('ORDER_NOT_FOUND: commande POS introuvable.');

    const lines = db
      .prepare(`SELECT menu_item_id, qty FROM pos_order_lines WHERE order_id = ? AND kds_status != 'VOIDED'`)
      .all(order.id) as Array<{ menu_item_id: number; qty: number }>;

    let foodCostMinor = 0;
    for (const line of lines) {
      const recipes = db
        .prepare(`SELECT article_id, qty_per_portion FROM pos_recipes WHERE property_id = ? AND menu_item_id = ?`)
        .all(input.propertyId, line.menu_item_id) as Array<{ article_id: number; qty_per_portion: number }>;
      for (const rec of recipes) {
        const consumed = consumeArticleFefo(db, {
          propertyId: input.propertyId,
          articleId: rec.article_id,
          qty: rec.qty_per_portion * line.qty,
          todayYmd: input.todayYmd,
          movementType: 'POS_DEDUCTION',
          costCenterCode: 'KITCHEN',
          reference: order.order_no,
          actorUserId: input.actorUserId,
        });
        foodCostMinor += consumed.totalCostMinor;
      }
    }

    if (input.cashShiftId) {
      db.prepare(
        `UPDATE pos_cashier_shifts SET expected_cash_minor = expected_cash_minor + ? WHERE id = ?`
      ).run(order.total_ttc_minor, input.cashShiftId);
    }

    db.prepare(`UPDATE pos_orders SET status = 'SETTLED', closed_at = ? WHERE id = ?`).run(
      nowAlgiersIso(),
      order.id
    );

    const prjMinor = Math.round(foodCostMinor / Math.max(1, order.covers_count));
    return { orderId: order.id, foodCostMinor, coversCount: order.covers_count, prjMinor };
  });
}

export function createSimplePosOrder(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly outletId: number;
    readonly businessDate: string;
    readonly waiterUserId: number;
    readonly coversCount?: number;
    readonly tableNo?: string;
    readonly serviceSlot?: 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'FTOUR' | 'SHOUR' | 'ROOM_SERVICE';
    readonly lines: readonly { readonly menuItemId: number; readonly qty: number; readonly kdsStation?: 'HOT' | 'COLD' | 'PASTRY' | 'COFFEE' }[];
  }
) {
  const orderNo = `POS-${randomBytes(3).toString('hex').toUpperCase()}`;
  return withTransaction(db, () => {
    let totalTtcMinor = 0;
    const resolvedLines: Array<{ menuItemId: number; qty: number; price: number; vat: number; station: string }> = [];
    for (const l of input.lines) {
      const mi = db
        .prepare(`SELECT id, price_ttc_minor, vat_bps FROM pos_menu_items WHERE id = ? AND property_id = ?`)
        .get(l.menuItemId, input.propertyId) as { id: number; price_ttc_minor: number; vat_bps: number } | undefined;
      if (!mi) throw new Error(`MENU_ITEM_NOT_FOUND: #${l.menuItemId}`);
      totalTtcMinor += mi.price_ttc_minor * l.qty;
      resolvedLines.push({
        menuItemId: mi.id,
        qty: l.qty,
        price: mi.price_ttc_minor,
        vat: mi.vat_bps,
        station: l.kdsStation ?? 'HOT',
      });
    }

    const ordIns = db
      .prepare(
        `INSERT INTO pos_orders (
           property_id, outlet_id, order_no, business_date, table_no, covers_count,
           service_slot, status, total_ttc_minor, waiter_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SENT_KDS', ?, ?, ?)`
      )
      .run(
        input.propertyId,
        input.outletId,
        orderNo,
        input.businessDate,
        input.tableNo ?? null,
        input.coversCount ?? 1,
        input.serviceSlot ?? 'LUNCH',
        totalTtcMinor,
        input.waiterUserId,
        nowAlgiersIso()
      );
    const orderId = Number(ordIns.lastInsertRowid);
    const lineIds: number[] = [];
    for (const rl of resolvedLines) {
      const li = db
        .prepare(
          `INSERT INTO pos_order_lines (order_id, menu_item_id, qty, unit_price_ttc_minor, vat_bps, kds_station, kds_status)
           VALUES (?, ?, ?, ?, ?, ?, 'NEW')`
        )
        .run(orderId, rl.menuItemId, rl.qty, rl.price, rl.vat, rl.station);
      lineIds.push(Number(li.lastInsertRowid));
    }
    return { orderId, orderNo, totalTtcMinor, lineIds };
  });
}
