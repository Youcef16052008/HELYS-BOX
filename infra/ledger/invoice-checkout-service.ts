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
  getPropertyFiscalContext,
  hasColumn,
  hasTable,
  insertAuditLog,
  resolveFolioWindowPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import { loadSecurityPolicyWithHash } from './ledger-helpers.ts';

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
    /**
     * Obligatoire pour un avoir (CN) : identifiant de la facture (INV) a inverser.
     * Un avoir ne peut pas etre emis comme une simple copie positive.
     */
    readonly originInvoiceId?: number;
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

    let lines: Array<{
      date: string;
      code: string;
      label: string;
      category: TransactionCategory;
      quantity: number;
      amount_minor: number;
    }>;
    let originInvoiceId: number | null = null;
    let originInvoiceNo: string | null = null;
    let originSnapshot: InvoiceSnapshotPayload | null = null;

    if (docType === 'CN') {
      // Un avoir est l'inversion exacte d'une facture d'origine, jamais une copie
      // positive des lignes du jour (qui augmenterait le CA declare).
      if (params.originInvoiceId === undefined) {
        throw new Error('ORIGIN_INVOICE_REQUIRED: un avoir (CN) doit reference la facture d original (originInvoiceId).');
      }
      const origin = db
        .prepare(
          `SELECT id, invoice_no, doc_type, folio_window_id, snapshot_json
           FROM invoices WHERE id = ?`
        )
        .get(params.originInvoiceId) as
        | { id: number; invoice_no: string; doc_type: DocumentType; folio_window_id: number; snapshot_json: string }
        | undefined;
      if (!origin) {
        throw new Error(`ORIGIN_INVOICE_NOT_FOUND: facture d original ${params.originInvoiceId} introuvable.`);
      }
      if (origin.doc_type !== 'INV') {
        throw new Error('ORIGIN_INVOICE_INVALID: la facture d original doit etre une facture (INV), pas un avoir.');
      }
      if (origin.folio_window_id !== win.id) {
        throw new Error('ORIGIN_INVOICE_WINDOW_MISMATCH: la facture d original appartient a une autre fenetre folio.');
      }
      originInvoiceId = origin.id;
      originInvoiceNo = origin.invoice_no;

      originSnapshot = JSON.parse(origin.snapshot_json) as InvoiceSnapshotPayload;
      const categoryByCode = new Map(
        (db.prepare(`SELECT code, category FROM transaction_codes`).all() as Array<{ code: string; category: TransactionCategory }>)
          .map((r) => [r.code, r.category])
      );
      lines = originSnapshot.lines.map((l) => ({
        date: l.date,
        code: l.code,
        label: l.label,
        category: categoryByCode.get(l.code) ?? 'CHARGE',
        quantity: l.quantity,
        amount_minor: -l.amountMinor,
      }));
    } else {
      lines = db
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
    }

    if (lines.length === 0) {
      throw new Error('INVOICE_EMPTY_WINDOW: aucune ligne comptable sur cette fenetre folio.');
    }

    // HB-018 : une correction négative de prestation (CHARGE/ADJUSTMENT/TAX)
    // réduit le totale des charges, elle ne doit pas être comptée comme un paiement.
    const chargeLike = (l: (typeof lines)[number]) =>
      l.category === 'CHARGE' || l.category === 'ADJUSTMENT' || l.category === 'TAX';
    let totalChargesMinor = computeBalanceMinor(lines.filter(chargeLike).map((l) => l.amount_minor));
    let totalPaymentsMinor = computeBalanceMinor(
      lines.filter((l) => !chargeLike(l)).map((l) => l.amount_minor)
    );
    let balanceMinor = totalChargesMinor + totalPaymentsMinor;

    if (docType === 'CN' && originSnapshot) {
      // L avoir est signé négativement : totalCharges/totalPayments deviennent
      // l'exact négatif de la facture d original (CA déclaré diminué, pas augmenté).
      totalChargesMinor = -originSnapshot.totalChargesMinor;
      totalPaymentsMinor = -originSnapshot.totalPaymentsMinor;
      balanceMinor = -originSnapshot.balanceMinor;
    }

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
      ...(originInvoiceId !== null ? { originInvoiceId, originInvoiceNo: originInvoiceNo! } : {}),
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
