import type { DatabaseSync } from 'node:sqlite';
import { computeInvoiceDocHash } from '../../core/fiscal/dz-fiscal.ts';
import type { DocumentType } from '../../core/fiscal/dz-fiscal.ts';
import { renderInvoicePdfBuffer } from '../../core/ledger/accounting.ts';
import type { InvoiceSnapshotPayload, IssuedInvoiceResult } from '../../core/ledger/types.ts';
import { hasColumn } from '../inventory/db-tx.ts';

export function verifyInvoiceChain(
  db: DatabaseSync,
  propertyId = 1
): {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly lastHash: string | null;
  readonly brokenAtInvoiceNo: string | null;
  readonly error: string | null;
} {
  if (!hasColumn(db, 'invoices', 'doc_hash')) {
    return { valid: true, checkedCount: 0, lastHash: null, brokenAtInvoiceNo: null, error: null };
  }

  const rows = db
    .prepare(
      `SELECT property_id, doc_type, invoice_no, folio_window_id, business_date,
              total_minor, snapshot_json, prev_hash, doc_hash
       FROM invoices
       WHERE property_id = ? AND doc_hash IS NOT NULL
       ORDER BY id ASC`
    )
    .all(propertyId) as Array<{
    property_id: number;
    doc_type: DocumentType;
    invoice_no: string;
    folio_window_id: number;
    business_date: string;
    total_minor: number;
    snapshot_json: string;
    prev_hash: string | null;
    doc_hash: string;
  }>;

  let expectedPrev = 'GENESIS';
  let checked = 0;
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: checked,
        lastHash: checked === 0 ? null : expectedPrev,
        brokenAtInvoiceNo: row.invoice_no,
        error: `Rupture de chainage facture sur ${row.invoice_no}.`,
      };
    }
    const recomputed = computeInvoiceDocHash({
      propertyId: row.property_id,
      docType: row.doc_type,
      invoiceNo: row.invoice_no,
      folioWindowId: row.folio_window_id,
      businessDate: row.business_date,
      totalMinor: row.total_minor,
      snapshotJson: row.snapshot_json,
      prevHash: row.prev_hash,
    });
    if (row.doc_hash !== recomputed) {
      return {
        valid: false,
        checkedCount: checked,
        lastHash: checked === 0 ? null : expectedPrev,
        brokenAtInvoiceNo: row.invoice_no,
        error: `Empreinte SHA-256 facture invalide sur ${row.invoice_no}.`,
      };
    }
    expectedPrev = row.doc_hash;
    checked += 1;
  }

  return {
    valid: true,
    checkedCount: checked,
    lastHash: checked === 0 ? null : expectedPrev,
    brokenAtInvoiceNo: null,
    error: null,
  };
}

export function getInvoiceWithPdf(
  db: DatabaseSync,
  invoiceId: number
): { readonly invoice: IssuedInvoiceResult; readonly pdfBuffer: Buffer } {
  const hasChainCols = hasColumn(db, 'invoices', 'doc_hash');
  const row = db
    .prepare(
      `SELECT id, invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by, issued_at
              ${hasChainCols ? ', property_id, doc_type, prev_hash, doc_hash' : ''}
       FROM invoices WHERE id = ?`
    )
    .get(invoiceId) as
    | {
        id: number;
        property_id?: number;
        doc_type?: DocumentType;
        invoice_no: string;
        folio_window_id: number;
        business_date: string;
        total_minor: number;
        snapshot_json: string;
        prev_hash?: string | null;
        doc_hash?: string | null;
        issued_by: number;
        issued_at: string;
      }
    | undefined;

  if (!row) throw new Error(`INVOICE_NOT_FOUND: facture ${invoiceId} introuvable.`);
  const snapshot = JSON.parse(row.snapshot_json) as InvoiceSnapshotPayload;
  return {
    invoice: {
      id: row.id,
      propertyId: row.property_id,
      docType: row.doc_type,
      invoiceNo: row.invoice_no,
      folioWindowId: row.folio_window_id,
      businessDate: row.business_date,
      totalMinor: row.total_minor,
      prevHash: row.prev_hash ?? null,
      docHash: row.doc_hash ?? null,
      snapshot,
      issuedBy: row.issued_by,
      issuedAt: row.issued_at,
    },
    pdfBuffer: renderInvoicePdfBuffer(snapshot),
  };
}
