import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeStampDutyMinor } from '../../core/fiscal/dz-fiscal.ts';
import type { StampDutyBracket } from '../../core/fiscal/dz-fiscal.ts';
import { verifyLedgerHashChain } from '../ledger/ledger-hash.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createWalSafeBackup } from '../db/backup-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { postCharge, postPaymentOrDeposit } from '../ledger/folio-service.ts';
import { getFolioSummary } from '../ledger/folio-query-service.ts';
import { issueInvoice, closeCashierSession } from '../ledger/cashier-invoice-service.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import { verifyInvoiceChain } from '../ledger/invoice-query-service.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';
import { verifyNightAuditChain } from '../night-audit/precheck-and-chain.ts';

process.env.NODE_ENV = 'test';

// Regle d'isolation : tous les artefacts E2E restent sous HELYS-CODE/.tmp-tests.
const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function txCodeId(db: DatabaseSync, code: string): number {
  const row = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ?`).get(code) as
    | { id: number }
    | undefined;
  assert.ok(row, `code transaction ${code} introuvable`);
  return row.id;
}

function count(db: DatabaseSync, table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

test('E2E journee hotel complete : check-in societe, folio scinde, timbre especes, facture, caisse, Night Audit, backup WAL-safe restaure seul', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-e2e-'));
  const dbPath = join(dir, 'hotel-day.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  let dbClosed = false;

  try {
    // ---------------------------------------------------------------------
    // a) Check-in client + convention societe -> folio scinde F1 client / F2 societe
    // ---------------------------------------------------------------------
    const reservation = createReservation(db, {
      guestProfileId: 5, // Mehdi Ziani
      companyProfileId: 10, // Sonatrach SPA, direct bill actif
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 2, // DLX
      ratePlanId: 1,
      paymentMethod: 'DIRECT_BILL',
      eta: '15:00',
      createdByUserId: 2,
    });

    const checkIn = checkInReservation(db, {
      reservationId: reservation.id,
      roomId: 202,
      actorUserId: 2,
    });
    assert.equal(checkIn.status, 'CHECKED_IN');
    assert.equal(checkIn.folioWindowCount, 2);

    let folio = getFolioSummary(db, reservation.id);
    assert.deepEqual(
      folio.windows.map((w) => w.windowNo),
      [1, 2]
    );
    const window1 = folio.windows.find((w) => w.windowNo === 1)!;
    const window2 = folio.windows.find((w) => w.windowNo === 2)!;
    // Convention HELYS : F1 = client payeur, F2 = societe en compte direct.
    assert.equal(window1.payerProfileId, 5);
    assert.equal(window2.payerProfileId, 10);
    assert.equal(window2.directBillEnabled, true);

    // ---------------------------------------------------------------------
    // b) Nuitee + extra sur F2, timbre calcule par core/fiscal/dz-fiscal.ts
    // ---------------------------------------------------------------------
    const roomCodeId = txCodeId(db, 'ROOM');
    const restCodeId = txCodeId(db, 'REST');
    const cashCodeId = txCodeId(db, 'CASH');

    const roomPost = postCharge(db, {
      reservationId: reservation.id,
      transactionCodeId: roomCodeId,
      amountMinor: 1_800_000, // 18 000,00 DA
      windowNo: 2,
      reference: 'E2E-ROOM-20260615',
      supplement: 'Nuitee E2E 2026-06-15',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(roomPost.amountMinor, 1_800_000);
    assert.equal(roomPost.taxAmountMinor, 162_000); // TVA 9 %

    const extraPost = postCharge(db, {
      reservationId: reservation.id,
      transactionCodeId: restCodeId,
      amountMinor: 250_000, // 2 500,00 DA
      windowNo: 2,
      reference: 'E2E-REST-20260615',
      supplement: 'Diner room service E2E',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(extraPost.amountMinor, 250_000);
    assert.equal(extraPost.taxAmountMinor, 47_500); // TVA 19 %

    // La nuit a ete imputee manuellement au folio ci-dessus. On la marque consommee
    // pour que le Night Audit ne la reposte pas une seconde fois.
    const consumedNight = db
      .prepare(
        `UPDATE reservation_nights
         SET status = 'COMPLETED'
         WHERE reservation_id = ? AND stay_date = '2026-06-15'
           AND status IN ('IN_HOUSE', 'RESERVED')`
      )
      .run(reservation.id);
    assert.equal(Number(consumedNight.changes), 1);

    const chargeTotal = (
      db
        .prepare(
          `SELECT COALESCE(SUM(amount_minor), 0) AS total
           FROM ledger_entries
           WHERE folio_window_id = ? AND amount_minor > 0`
        )
        .get(window2.id) as { total: number }
    ).total;
    assert.equal(chargeTotal, 2_259_500); // 1 800 000 + 162 000 + 250 000 + 47 500

    const bracketRows = db
      .prepare(
        `SELECT id, effective_from, min_amount_minor, max_amount_minor, rate_bps,
                min_duty_minor, max_duty_minor, is_active
         FROM stamp_duty_brackets
         WHERE is_active = 1
         ORDER BY min_amount_minor ASC`
      )
      .all() as Array<{
      id: number;
      effective_from: string;
      min_amount_minor: number;
      max_amount_minor: number | null;
      rate_bps: number;
      min_duty_minor: number;
      max_duty_minor: number | null;
      is_active: number;
    }>;
    assert.equal(bracketRows.length, 4);
    const brackets: StampDutyBracket[] = bracketRows.map((r) => ({
      id: r.id,
      effectiveFrom: r.effective_from,
      minAmountMinor: r.min_amount_minor,
      maxAmountMinor: r.max_amount_minor,
      rateBps: r.rate_bps,
      minDutyMinor: r.min_duty_minor,
      maxDutyMinor: r.max_duty_minor,
      isActive: r.is_active === 1,
    }));
    const expectedStampDutyMinor = computeStampDutyMinor(chargeTotal, brackets, 'CASH');
    assert.equal(expectedStampDutyMinor, 22_600);

    const cashPayment = postPaymentOrDeposit(db, {
      reservationId: reservation.id,
      transactionCodeId: cashCodeId,
      entryType: 'PAYMENT',
      amountMinor: chargeTotal,
      windowNo: 2,
      isCashMovement: true,
      applyStampDuty: true,
      reference: 'E2E-CASH-TIMBRE-001',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(cashPayment.stampDutyMinor, expectedStampDutyMinor);
    assert.ok(cashPayment.stampDutyEntryId !== null && cashPayment.stampDutyEntryId > 0);

    const timbreEntry = db
      .prepare(
        `SELECT le.amount_minor
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.folio_window_id = ? AND UPPER(tc.code) = 'TIMBRE'
         ORDER BY le.id DESC LIMIT 1`
      )
      .get(window2.id) as { amount_minor: number } | undefined;
    assert.ok(timbreEntry);
    assert.equal(timbreEntry.amount_minor, expectedStampDutyMinor);

    folio = getFolioSummary(db, reservation.id);
    const paidWindow2 = folio.windows.find((w) => w.windowNo === 2)!;
    assert.equal(paidWindow2.balanceMinor, 0);

    // ---------------------------------------------------------------------
    // c) Facture reelle + immutabilite SQL
    // ---------------------------------------------------------------------
    const issued = issueInvoice(db, {
      folioWindowId: window2.id,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    assert.match(issued.invoice.invoiceNo, /^INV-2026-\d{6}$/);
    assert.equal(issued.invoice.totalMinor, chargeTotal + expectedStampDutyMinor);
    assert.equal(issued.invoice.snapshot.balanceMinor, 0);
    assert.equal(issued.invoice.docHash?.length, 64);

    const invoiceRow = db
      .prepare(`SELECT id, invoice_no, total_minor, doc_hash FROM invoices WHERE id = ?`)
      .get(issued.invoice.id) as {
      id: number;
      invoice_no: string;
      total_minor: number;
      doc_hash: string;
    };
    assert.equal(invoiceRow.invoice_no, issued.invoice.invoiceNo);
    assert.equal(invoiceRow.total_minor, 2_282_100);
    assert.equal(invoiceRow.doc_hash, issued.invoice.docHash);

    assert.throws(
      () => db.prepare(`UPDATE invoices SET total_minor = 1 WHERE id = ?`).run(invoiceRow.id),
      /INVOICE_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM invoices WHERE id = ?`).run(invoiceRow.id),
      /INVOICE_IMMUTABLE/
    );
    assert.equal(
      (
        db.prepare(`SELECT total_minor FROM invoices WHERE id = ?`).get(invoiceRow.id) as {
          total_minor: number;
        }
      ).total_minor,
      2_282_100
    );

    // ---------------------------------------------------------------------
    // d) Cloture de la caisse puis scellement du shift
    // ---------------------------------------------------------------------
    const openShift = db
      .prepare(`SELECT id, expected_drop_minor FROM cashier_sessions WHERE user_id = 2 AND status = 'OPEN'`)
      .get() as { id: number; expected_drop_minor: number } | undefined;
    assert.ok(openShift, 'le shift de caisse du seed doit etre ouvert');
    assert.ok(openShift.expected_drop_minor > 5_000_000);

    const closed = closeCashierSession(db, {
      sessionId: openShift.id,
      actualDropMinor: openShift.expected_drop_minor,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(closed.status, 'CLOSED');

    assert.throws(
      () =>
        db
          .prepare(`UPDATE cashier_sessions SET opening_float_minor = 1 WHERE id = ?`)
          .run(openShift.id),
      /CASHIER_SHIFT_SEALED/
    );
    assert.throws(
      () => db.prepare(`UPDATE cashier_sessions SET status = 'OPEN' WHERE id = ?`).run(openShift.id),
      /CASHIER_SHIFT_SEALED/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM cashier_sessions WHERE id = ?`).run(openShift.id),
      /CASHIER_SHIFT_SEALED/
    );

    // ---------------------------------------------------------------------
    // e) Night Audit : ligne COMPLETED + bascule J -> J+1
    // ---------------------------------------------------------------------
    const audit = runAtomicNightAudit(db, { actorUserId: 1 });
    assert.equal(audit.status, 'COMPLETED');
    assert.equal(audit.businessDate, '2026-06-15');
    assert.equal(audit.auditHash?.length, 64);

    const auditRow = db
      .prepare(
        `SELECT id, status, business_date, audit_hash, completed_at
         FROM night_audit_runs WHERE id = ?`
      )
      .get(audit.id) as {
      id: number;
      status: string;
      business_date: string;
      audit_hash: string;
      completed_at: string;
    };
    assert.equal(auditRow.status, 'COMPLETED');
    assert.equal(auditRow.business_date, '2026-06-15');
    assert.equal(auditRow.audit_hash, audit.auditHash);
    assert.ok(auditRow.completed_at);

    const hotelDate = db
      .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
      .get() as { current_business_date: string };
    assert.equal(hotelDate.current_business_date, '2026-06-16');
    const propertyDate = db
      .prepare(`SELECT current_business_date FROM properties WHERE id = 1`)
      .get() as { current_business_date: string };
    assert.equal(propertyDate.current_business_date, '2026-06-16');

    assert.throws(
      () =>
        db
          .prepare(`UPDATE night_audit_runs SET summary_json = '{}' WHERE id = ?`)
          .run(audit.id),
      /NIGHT_AUDIT_SEALED/
    );

    // ---------------------------------------------------------------------
    // f) Verification cryptographique integrale des trois chaines SHA-256
    // ---------------------------------------------------------------------
    const ledgerChain = verifyLedgerChain(db, 1);
    assert.equal(ledgerChain.valid, true);
    assert.ok(ledgerChain.checkedCount > 0);
    assert.equal(ledgerChain.lastHash, audit.summary.ledgerLastHash);

    const independentLedgerChain = verifyLedgerHashChain(db);
    assert.equal(independentLedgerChain.valid, true);
    assert.equal(independentLedgerChain.lastHash, ledgerChain.lastHash);

    const invoiceChain = verifyInvoiceChain(db, 1);
    assert.equal(invoiceChain.valid, true);
    assert.equal(invoiceChain.checkedCount, 1);
    assert.equal(invoiceChain.lastHash, issued.invoice.docHash);

    const auditChain = verifyNightAuditChain(db, 1);
    assert.equal(auditChain.valid, true);
    assert.equal(auditChain.checkedRunsCount, 1);
    assert.equal(auditChain.ledgerChainValid, true);
    assert.equal(auditChain.lastAuditHash, audit.auditHash);

    // ---------------------------------------------------------------------
    // g) Backup VACUUM INTO + manifeste externe, puis restauration du seul .sqlite
    // ---------------------------------------------------------------------
    const expectedCounts = {
      stamp_duty_brackets: count(db, 'stamp_duty_brackets'),
      invoices: count(db, 'invoices'),
      night_audit_runs: count(db, 'night_audit_runs'),
      ledger_entries: count(db, 'ledger_entries'),
      cashier_sessions: count(db, 'cashier_sessions'),
    };
    assert.equal(expectedCounts.stamp_duty_brackets, 4);
    assert.equal(expectedCounts.invoices, 1);
    assert.equal(expectedCounts.night_audit_runs, 1);
    assert.ok(expectedCounts.ledger_entries > 0);
    assert.ok(expectedCounts.cashier_sessions >= 1);

    const lastLedger = db
      .prepare(
        `SELECT entry_hash, chain_seq, business_date
         FROM ledger_entries WHERE chain_seq IS NOT NULL
         ORDER BY chain_seq DESC LIMIT 1`
      )
      .get() as { entry_hash: string; chain_seq: number; business_date: string };
    const lastAudit = db
      .prepare(
        `SELECT id, audit_hash, business_date
         FROM night_audit_runs WHERE status = 'COMPLETED'
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number; audit_hash: string; business_date: string };

    db.close();
    dbClosed = true;

    const backup = createWalSafeBackup({
      dbPath,
      outPath: join(dir, 'backup', 'hotel-day.sqlite'),
      now: new Date('2026-06-15T23:55:00.000Z'),
    });

    assert.equal(existsSync(backup.backupPath), true);
    assert.equal(existsSync(backup.manifestPath), true);
    assert.equal(existsSync(`${backup.backupPath}-wal`), false);
    assert.equal(existsSync(`${backup.backupPath}-shm`), false);

    const manifest = JSON.parse(readFileSync(backup.manifestPath, 'utf8')) as {
      manifest_version: number;
      created_at_utc: string;
      backup_sha256: string;
      backup_size_bytes: number;
      current_business_date: string;
      last_entry_hash: string;
      last_entry_chain_seq: number;
      last_audit_hash: string;
      last_audit_business_date: string;
      last_audit_run_id: number;
      table_counts: Record<string, number>;
    };

    assert.equal(manifest.manifest_version, 1);
    assert.equal(manifest.created_at_utc, '2026-06-15T23:55:00.000Z');
    assert.equal(manifest.current_business_date, '2026-06-16');
    assert.equal(manifest.last_entry_hash, lastLedger.entry_hash);
    assert.equal(manifest.last_entry_chain_seq, lastLedger.chain_seq);
    assert.equal(manifest.last_audit_hash, lastAudit.audit_hash);
    assert.equal(manifest.last_audit_business_date, lastAudit.business_date);
    assert.equal(manifest.last_audit_run_id, lastAudit.id);
    assert.deepEqual(manifest.table_counts, expectedCounts);
    assert.equal(manifest.backup_sha256, sha256File(backup.backupPath));
    assert.equal(manifest.backup_size_bytes, statSync(backup.backupPath).size);

    // Le fichier de sauvegarde est ouvert SEUL, sans -wal ni -shm.
    const restored = new DatabaseSync(backup.backupPath, { readOnly: true });
    try {
      for (const table of [
        'stamp_duty_brackets',
        'invoices',
        'night_audit_runs',
        'ledger_entries',
        'cashier_sessions',
      ]) {
        assert.equal(count(restored, table), expectedCounts[table as keyof typeof expectedCounts]);
      }
      assert.equal(count(restored, 'stamp_duty_brackets'), 4);
      assert.equal(count(restored, 'invoices'), 1);
      assert.equal(count(restored, 'night_audit_runs'), 1);

      const restoredDate = restored
        .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
        .get() as { current_business_date: string };
      assert.equal(restoredDate.current_business_date, '2026-06-16');

      const restoredInvoice = restored
        .prepare(`SELECT id, invoice_no, total_minor, doc_hash FROM invoices WHERE id = ?`)
        .get(issued.invoice.id) as {
        id: number;
        invoice_no: string;
        total_minor: number;
        doc_hash: string;
      };
      assert.equal(restoredInvoice.invoice_no, issued.invoice.invoiceNo);
      assert.equal(restoredInvoice.total_minor, 2_282_100);
      assert.equal(restoredInvoice.doc_hash, issued.invoice.docHash);

      const restoredAudit = restored
        .prepare(
          `SELECT id, status, business_date, audit_hash
           FROM night_audit_runs WHERE id = ?`
        )
        .get(audit.id) as {
        id: number;
        status: string;
        business_date: string;
        audit_hash: string;
      };
      assert.equal(restoredAudit.status, 'COMPLETED');
      assert.equal(restoredAudit.audit_hash, audit.auditHash);

      const restoredLedgerChain = verifyLedgerChain(restored, 1);
      assert.equal(restoredLedgerChain.valid, true);
      assert.equal(restoredLedgerChain.checkedCount, ledgerChain.checkedCount);
      assert.equal(restoredLedgerChain.lastHash, ledgerChain.lastHash);

      const restoredInvoiceChain = verifyInvoiceChain(restored, 1);
      assert.equal(restoredInvoiceChain.valid, true);
      assert.equal(restoredInvoiceChain.lastHash, issued.invoice.docHash);

      const restoredAuditChain = verifyNightAuditChain(restored, 1);
      assert.equal(restoredAuditChain.valid, true);
      assert.equal(restoredAuditChain.checkedRunsCount, 1);
      assert.equal(restoredAuditChain.lastAuditHash, audit.auditHash);
    } finally {
      restored.close();
    }

    assert.equal(existsSync(`${backup.backupPath}-wal`), false);
    assert.equal(existsSync(`${backup.backupPath}-shm`), false);

    console.log(
      'E2E_HOTEL_DAY_OK',
      JSON.stringify({
        backupSha256: manifest.backup_sha256,
        backupSizeBytes: manifest.backup_size_bytes,
        businessDate: manifest.current_business_date,
        ledgerEntries: expectedCounts.ledger_entries,
        invoices: expectedCounts.invoices,
        nightAuditRuns: expectedCounts.night_audit_runs,
        stampDutyMinor: expectedStampDutyMinor,
      })
    );
  } finally {
    if (!dbClosed) {
      try {
        db.close();
      } catch {
        // Fermeture de secours uniquement.
      }
    }
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
});
