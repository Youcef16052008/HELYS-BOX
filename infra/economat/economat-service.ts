import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { withTransaction } from '../inventory/db-tx.ts';

/** Plafond légal art. 30 CTCA : 1 000 000 DA TTC = 100 000 000 centimes. */
export const CASH_LIMIT_1M_MINOR = 100_000_000;

export function computeWeightedCumpMinor(
  oldQty: number,
  oldCumpMinor: number,
  inQty: number,
  inUnitCostMinor: number
): number {
  const nextQty = oldQty + inQty;
  if (nextQty <= 0) return inUnitCostMinor;
  return Math.round((oldQty * oldCumpMinor + inQty * inUnitCostMinor) / nextQty);
}

export function receiveGoodsAndUpdateCump(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly warehouseId: number;
    readonly poId?: number | null;
    readonly deliveryNoteRef?: string | null;
    readonly lines: readonly {
      readonly articleId: number;
      readonly qtyReceived: number;
      readonly unitCostMinor: number;
      readonly expiryDate?: string | null;
      readonly halalCertRef?: string | null;
    }[];
    readonly actorUserId: number;
    readonly now?: Date;
  }
) {
  const nowIso = nowAlgiersIso(input.now);
  return withTransaction(db, () => {
    const grNo = `GR-${randomBytes(3).toString('hex').toUpperCase()}`;
    const grIns = db
      .prepare(
        `INSERT INTO goods_receipts (property_id, gr_no, po_id, warehouse_id, delivery_note_ref, received_by, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.propertyId,
        grNo,
        input.poId ?? null,
        input.warehouseId,
        input.deliveryNoteRef ?? null,
        input.actorUserId,
        nowIso
      );
    const grId = Number(grIns.lastInsertRowid);

    const updatedArticles: Array<{ articleId: number; newQty: number; newCumpMinor: number }> = [];

    for (const line of input.lines) {
      if (line.qtyReceived <= 0) {
        throw new Error('INVALID_QTY: qtyReceived doit etre > 0.');
      }
      const art = db
        .prepare(`SELECT id, current_qty, cump_minor FROM economat_stock_items WHERE id = ? AND property_id = ?`)
        .get(line.articleId, input.propertyId) as
        | { id: number; current_qty: number; cump_minor: number }
        | undefined;
      if (!art) throw new Error(`ARTICLE_NOT_FOUND: article #${line.articleId} introuvable.`);

      const newCumpMinor = computeWeightedCumpMinor(
        art.current_qty,
        art.cump_minor,
        line.qtyReceived,
        line.unitCostMinor
      );
      const newQty = Number((art.current_qty + line.qtyReceived).toFixed(4));

      db.prepare(
        `INSERT INTO goods_receipt_lines (gr_id, article_id, qty_received, unit_cost_minor, expiry_date, halal_cert_ref)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(grId, line.articleId, line.qtyReceived, line.unitCostMinor, line.expiryDate ?? null, line.halalCertRef ?? null);

      const lotNo = `LOT-${randomBytes(3).toString('hex').toUpperCase()}`;
      const lotIns = db
        .prepare(
          `INSERT INTO economat_stock_lots (
             property_id, warehouse_id, article_id, lot_no, qty_remaining,
             unit_cost_minor, expiry_date, halal_cert_ref, received_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.propertyId,
          input.warehouseId,
          line.articleId,
          lotNo,
          line.qtyReceived,
          line.unitCostMinor,
          line.expiryDate ?? null,
          line.halalCertRef ?? null,
          nowIso
        );
      const lotId = Number(lotIns.lastInsertRowid);

      db.prepare(`UPDATE economat_stock_items SET current_qty = ?, cump_minor = ? WHERE id = ?`).run(
        newQty,
        newCumpMinor,
        line.articleId
      );

      db.prepare(
        `INSERT INTO stock_movements (
           property_id, warehouse_id, article_id, lot_id, movement_type,
           qty_delta, unit_cost_cump_minor, reference, actor_user_id, created_at
         ) VALUES (?, ?, ?, ?, 'RECEIPT', ?, ?, ?, ?, ?)`
      ).run(
        input.propertyId,
        input.warehouseId,
        line.articleId,
        lotId,
        line.qtyReceived,
        newCumpMinor,
        grNo,
        input.actorUserId,
        nowIso
      );

      updatedArticles.push({ articleId: line.articleId, newQty, newCumpMinor });
    }

    return { grId, grNo, updatedArticles };
  });
}

/**
 * Sortie de stock FEFO (First Expired, First Out) :
 * - Consomme d'abord les lots non expirés avec `expiry_date` la plus proche.
 * - Rejette tout lot expiré (`todayYmd > expiry_date`).
 */
export function consumeArticleFefo(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly articleId: number;
    readonly qty: number;
    readonly todayYmd: string;
    readonly movementType: 'REQUISITION' | 'POS_DEDUCTION' | 'TRANSFER_OUT';
    readonly costCenterCode?: string;
    readonly reference?: string;
    readonly actorUserId: number;
  }
): { readonly totalCostMinor: number; readonly consumedLotIds: readonly number[] } {
  if (input.qty <= 0) throw new Error('INVALID_QTY: quantite de sortie > 0 requise.');

  return withTransaction(db, () => {
    const art = db
      .prepare(`SELECT id, current_qty, cump_minor FROM economat_stock_items WHERE id = ? AND property_id = ?`)
      .get(input.articleId, input.propertyId) as
      | { id: number; current_qty: number; cump_minor: number }
      | undefined;
    if (!art) throw new Error(`ARTICLE_NOT_FOUND: article #${input.articleId} introuvable.`);

    const lots = db
      .prepare(
        `SELECT id, warehouse_id, qty_remaining, expiry_date
         FROM economat_stock_lots
         WHERE property_id = ? AND article_id = ? AND qty_remaining > 0
         ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, id ASC`
      )
      .all(input.propertyId, input.articleId) as Array<{
      id: number;
      warehouse_id: number;
      qty_remaining: number;
      expiry_date: string | null;
    }>;

    let remaining = input.qty;
    const consumedLotIds: number[] = [];
    const nowIso = nowAlgiersIso();
    let sawExpiredOnly = false;

    for (const lot of lots) {
      if (remaining <= 0) break;
      if (lot.expiry_date && lot.expiry_date < input.todayYmd) {
        sawExpiredOnly = true;
        continue;
      }
      sawExpiredOnly = false;
      const take = Math.min(remaining, lot.qty_remaining);
      const nextLotQty = Number((lot.qty_remaining - take).toFixed(4));
      db.prepare(`UPDATE economat_stock_lots SET qty_remaining = ? WHERE id = ?`).run(nextLotQty, lot.id);
      db.prepare(
        `INSERT INTO stock_movements (
           property_id, warehouse_id, article_id, lot_id, movement_type,
           qty_delta, unit_cost_cump_minor, cost_center_code, reference, actor_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.propertyId,
        lot.warehouse_id,
        input.articleId,
        lot.id,
        input.movementType,
        -take,
        art.cump_minor,
        input.costCenterCode ?? null,
        input.reference ?? null,
        input.actorUserId,
        nowIso
      );
      consumedLotIds.push(lot.id);
      remaining = Number((remaining - take).toFixed(4));
    }

    if (remaining > 0) {
      if (sawExpiredOnly) {
        throw new Error('LOT_EXPIRED: impossible de consommer un lot perime (blocage FEFO).');
      }
      throw new Error(`INSUFFICIENT_STOCK: stock insuffisant pour article #${input.articleId}.`);
    }

    const nextArticleQty = Number((art.current_qty - input.qty).toFixed(4));
    db.prepare(`UPDATE economat_stock_items SET current_qty = ? WHERE id = ?`).run(nextArticleQty, art.id);

    const totalCostMinor = Math.round(input.qty * art.cump_minor);
    return { totalCostMinor, consumedLotIds };
  });
}

/**
 * Enregistre une facture fournisseur avec Three-Way Match (`PO <-> GR <-> Facture`)
 * et bloqueur légal espèces > 1 000 000 DA TTC (`CASH_LIMIT_1M_EXCEEDED`).
 */
export function recordSupplierInvoiceWithThreeWayMatch(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly poId?: number | null;
    readonly grId?: number | null;
    readonly supplierInvoiceNo: string;
    readonly supplierNif: string;
    readonly totalHtMinor: number;
    readonly totalVatMinor: number;
    readonly totalTtcMinor: number;
    readonly billedQty?: number;
    readonly paymentMethod: 'BANK_TRANSFER' | 'CHEQUE' | 'CASH';
    readonly paymentReference?: string | null;
  }
) {
  if (!input.supplierNif.trim()) {
    throw new Error('SUPPLIER_NIF_REQUIRED: NIF fournisseur obligatoire (Decret 05-468).');
  }
  if (input.paymentMethod === 'CASH' && input.totalTtcMinor > CASH_LIMIT_1M_MINOR) {
    throw new Error(
      'CASH_LIMIT_1M_EXCEEDED: reglement especes interdit au-dela de 1 000 000 DA TTC (art. 30 CTCA).'
    );
  }
  if (input.paymentMethod !== 'CASH' && !input.paymentReference?.trim()) {
    throw new Error('PAYMENT_REFERENCE_REQUIRED: reference obligatoire pour cheque/virement.');
  }

  let status: 'MATCHED' | 'VARIANCE_BLOCKED' = 'MATCHED';
  if (input.grId && input.billedQty !== undefined) {
    const grQtyRow = db
      .prepare(`SELECT COALESCE(SUM(qty_received), 0) AS qty FROM goods_receipt_lines WHERE gr_id = ?`)
      .get(input.grId) as { qty: number };
    if (Math.abs(grQtyRow.qty - input.billedQty) > 0.0001) {
      status = 'VARIANCE_BLOCKED';
    }
  }
  if (input.poId) {
    const po = db
      .prepare(`SELECT total_ttc_minor FROM purchase_orders WHERE id = ?`)
      .get(input.poId) as { total_ttc_minor: number } | undefined;
    if (po && Math.abs(po.total_ttc_minor - input.totalTtcMinor) > 100) {
      status = 'VARIANCE_BLOCKED';
    }
  }

  const ins = db
    .prepare(
      `INSERT INTO supplier_invoices (
         property_id, po_id, gr_id, supplier_invoice_no, supplier_nif,
         total_ht_minor, total_vat_minor, total_ttc_minor,
         payment_method, payment_reference, three_way_match_status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.poId ?? null,
      input.grId ?? null,
      input.supplierInvoiceNo,
      input.supplierNif.trim(),
      input.totalHtMinor,
      input.totalVatMinor,
      input.totalTtcMinor,
      input.paymentMethod,
      input.paymentReference ?? null,
      status,
      nowAlgiersIso()
    );

  return {
    id: Number(ins.lastInsertRowid),
    threeWayMatchStatus: status,
  };
}
