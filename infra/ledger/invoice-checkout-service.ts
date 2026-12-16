import type { DatabaseSync } from 'node:sqlite';
import {
  computeInvoiceDocHash,
  computeInvoiceFiscalSummary,
  formatSequentialDocNo,
} from '../../core/fiscal/dz-fiscal.ts';
import type { DocumentType } from '../../core/fiscal/dz-fiscal.ts';
import { computeBalanceMinor, renderInvoicePdfBuffer, verifyManagerPin } from '../../core/ledger/accounting.ts';
import type {
  InvoiceSnapshotPayload,
  IssuedInvoiceResult,
  TransactionCategory,
  UserRole,
} from '../../core/ledger/types.ts';
import {
  assertReservationTransition,
  nowAlgiersIso,
  syncRoomStateForEvent,
} from '../../core/operations/fsm.ts';
import type { ReservationStatus } from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  getPropertyFiscalContext,
  hasColumn,
  hasTable,
  insertAuditLog,
  resolveFolioWindowPropertyId,
  resolveReservationPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import { getFolioSummary } from './folio-query-service.ts';
import { insertManagerNotification, loadSecurityPolicyWithHash } from './ledger-helpers.ts';

export { getInvoiceWithPdf, verifyInvoiceChain } from './invoice-query-service.ts';

function allocateNextDocNo(
  db: DatabaseSync,
  propertyId: number,
  docType: DocumentType,
  businessDate: string
): string {
  const fiscalYear = Number(businessDate.slice(0, 4)) || 2026;
  if (hasTable(db, 'doc_sequences')) {
    db.prepare(
      `INSERT INTO doc_sequences (property_id, doc_type, fiscal_year, last_seq, updated_at)
       VALUES (?, ?, ?, 1, datetime('now'))
       ON CONFLICT(property_id, doc_type, fiscal_year) DO UPDATE SET
         last_seq = last_seq + 1,
         updated_at = datetime('now')`
    ).run(propertyId, docType, fiscalYear);
    const seqRow = db
      .prepare(
        `SELECT last_seq FROM doc_sequences
         WHERE property_id = ? AND doc_type = ? AND fiscal_year = ?`
      )
      .get(propertyId, docType, fiscalYear) as { last_seq: number };
    return formatSequentialDocNo(docType, fiscalYear, seqRow.last_seq);
  }

  const fallbackRow = db.prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM invoices`).get() as {
    next_id: number;
  };
  return formatSequentialDocNo(docType, fiscalYear, fallbackRow.next_id);
}

export function issueInvoice(
  db: DatabaseSync,
  params: {
    readonly folioWindowId: number;
    readonly actorUserId: number;
    readonly actorRole?: UserRole;
    readonly docType?: DocumentType;
    readonly managerPin?: string;
    readonly reasonCode?: string;
  }
): { readonly invoice: IssuedInvoiceResult; readonly pdfBuffer: Buffer } {
  const docType: DocumentType = params.docType ?? 'INV';
  if (docType !== 'INV' && docType !== 'CN' && docType !== 'REC') {
    throw new Error(`INVALID_DOC_TYPE: type documentaire invalide (${docType}).`);
  }

  return withTransaction(db, () => {
    const propertyId = resolveFolioWindowPropertyId(db, params.folioWindowId);
    const fiscalCtx = getPropertyFiscalContext(db, propertyId);

    // Spec v1.1 : toute émission d'avoir (CN) en réception exige X-Manager-PIN + motif obligatoire
    if (docType === 'CN' && params.actorRole === 'RECEPTION') {
      const reason = (params.reasonCode ?? '').trim();
      if (!reason) {
        throw new Error('REASON_CODE_REQUIRED: motif obligatoire pour emettre un avoir (CN).');
      }
      const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
      if (!verifyManagerPin(params.managerPin, managerPinHash)) {
        throw new Error('MANAGER_PIN_REQUIRED: X-Manager-PIN requis pour emettre un avoir (CN).');
      }
    }

    const win = db
      .prepare(
        `SELECT fw.id, fw.window_no, r.confirmation_no,
                TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
                p.tax_id
         FROM folio_windows fw
         JOIN folios f ON f.id = fw.folio_id
         JOIN reservations r ON r.id = f.reservation_id
         JOIN profiles p ON p.id = fw.payer_profile_id
         WHERE fw.id = ?`
      )
      .get(params.folioWindowId) as
      | { id: number; window_no: 1 | 2; confirmation_no: string; payer_name: string; tax_id: string | null }
      | undefined;

    if (!win) throw new Error(`FOLIO_WINDOW_NOT_FOUND: fenetre ${params.folioWindowId} introuvable.`);

    const lines = db
      .prepare(
        `SELECT le.business_date AS date, tc.code, tc.label, tc.category, le.quantity, le.amount_minor
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.folio_window_id = ?
         ORDER BY le.id ASC`
      )
      .all(win.id) as Array<{
      date: string;
      code: string;
      label: string;
      category: TransactionCategory;
      quantity: number;
      amount_minor: number;
    }>;

    if (lines.length === 0) {
      throw new Error('INVOICE_EMPTY_WINDOW: aucune ligne comptable sur cette fenetre folio.');
    }

    const totalChargesMinor = computeBalanceMinor(
      lines.filter((l) => l.amount_minor > 0).map((l) => l.amount_minor)
    );
    const totalPaymentsMinor = computeBalanceMinor(
      lines.filter((l) => l.amount_minor < 0).map((l) => l.amount_minor)
    );
    const balanceMinor = totalChargesMinor + totalPaymentsMinor;

    const invoiceNo = allocateNextDocNo(db, propertyId, docType, fiscalCtx.businessDate);
    const fiscalSummary = computeInvoiceFiscalSummary(
      lines.map((l) => ({ txCode: l.code, category: l.category, amountMinor: l.amount_minor })),
      fiscalCtx
    );

    const snapshot: InvoiceSnapshotPayload = {
      invoiceNo,
      docType,
      propertyId,
      hotelName: fiscalCtx.hotelName,
      currencyCode: fiscalCtx.currencyCode,
      businessDate: fiscalCtx.businessDate,
      confirmationNo: win.confirmation_no,
      windowNo: win.window_no,
      payerName: win.payer_name,
      payerTaxId: win.tax_id,
      lines: lines.map((l) => ({
        date: l.date,
        code: l.code,
        label: l.label,
        quantity: l.quantity,
        amountMinor: l.amount_minor,
      })),
      totalChargesMinor,
      totalPaymentsMinor,
      balanceMinor,
      fiscal: fiscalSummary,
    };

    const snapshotJson = JSON.stringify(snapshot);
    const hasChainCols = hasColumn(db, 'invoices', 'doc_hash') && hasColumn(db, 'invoices', 'property_id');
    let prevHash: string | null = null;
    let docHash: string | null = null;

    if (hasChainCols) {
      const prevRow = db
        .prepare(
          `SELECT doc_hash FROM invoices
           WHERE property_id = ? AND doc_hash IS NOT NULL
           ORDER BY id DESC LIMIT 1`
        )
        .get(propertyId) as { doc_hash: string } | undefined;
      prevHash = prevRow?.doc_hash ?? 'GENESIS';
      docHash = computeInvoiceDocHash({
        propertyId,
        docType,
        invoiceNo,
        folioWindowId: win.id,
        businessDate: fiscalCtx.businessDate,
        totalMinor: totalChargesMinor,
        snapshotJson,
        prevHash,
      });
    }

    const inserted = hasChainCols
      ? db
          .prepare(
            `INSERT INTO invoices (
               property_id, doc_type, invoice_no, folio_window_id, business_date,
               total_minor, snapshot_json, prev_hash, doc_hash, issued_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            propertyId,
            docType,
            invoiceNo,
            win.id,
            fiscalCtx.businessDate,
            totalChargesMinor,
            snapshotJson,
            prevHash,
            docHash,
            params.actorUserId
          )
      : db
          .prepare(
            `INSERT INTO invoices (invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(invoiceNo, win.id, fiscalCtx.businessDate, totalChargesMinor, snapshotJson, params.actorUserId);

    const invoiceId = Number(inserted.lastInsertRowid);
    const saved = db.prepare(`SELECT issued_at FROM invoices WHERE id = ?`).get(invoiceId) as {
      issued_at: string;
    };

    insertAuditLog(db, {
      propertyId,
      entityType: 'invoices',
      entityId: invoiceId,
      action: 'INVOICE_ISSUE',
      userId: params.actorUserId,
      payload: {
        propertyId,
        docType,
        invoiceNo,
        folioWindowId: win.id,
        totalChargesMinor,
        balanceMinor,
        taxRegime: fiscalCtx.taxRegime,
        reasonCode: params.reasonCode ?? null,
        docHash,
      },
    });

    return {
      invoice: {
        id: invoiceId,
        propertyId,
        docType,
        invoiceNo,
        folioWindowId: win.id,
        businessDate: fiscalCtx.businessDate,
        totalMinor: totalChargesMinor,
        prevHash,
        docHash,
        snapshot,
        issuedBy: params.actorUserId,
        issuedAt: saved.issued_at,
      },
      pdfBuffer: renderInvoicePdfBuffer(snapshot),
    };
  });
}

export { checkOutReservation } from './checkout-service.ts';
