import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import express from 'express';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { createPublicBookingRouter } from './public-booking-router.ts';
import { reconcilePendingPayments } from '../payments/payment-reconciler.ts';
import {
  renderBookingVoucherPdfBuffer,
  verifyBookingVoucherQr,
} from '../../core/pdf/booking-voucher-pdf.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { postCharge, postPaymentOrDeposit, getFolioSummary } from '../ledger/folio-service.ts';
import { openCashierSession } from '../ledger/cashier-invoice-service.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';
import { computeStampDutyMinor, DEFAULT_DZ_STAMP_DUTY_BRACKETS } from '../../core/fiscal/dz-fiscal.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';

const TEST_SECRET = 'v1-2-test-webhook-and-qr-secret-32chars!';
const BDATE = '2026-12-20';

function startTestApp(db: ReturnType<typeof bootstrapCoreV2Database>) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api/public',
    createPublicBookingRouter(db, { webhookSecret: TEST_SECRET, qrSecret: TEST_SECRET })
  );
  const bundle = createHelysApiBundle(db, { sessionSecret: TEST_SECRET });
  app.use('/api/v2', bundle.v2Router);

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeFreshDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: BDATE,
  });
}

function signBody(raw: string): string {
  return createHmac('sha256', TEST_SECRET).update(raw, 'utf8').digest('hex');
}

describe('Sprint v1.2-B — Moteur direct .dz & Orchestrateur Paiements', () => {
  it('1. Concurrence : 2 POST /holds simultanés sur la dernière chambre -> 1×201, 1×409, puis libération après expiration', async () => {
    const db = makeFreshDb();
    // Suite 301/302/303 (roomTypeId=3) -> on garde 1 seule chambre active
    db.exec(`UPDATE rooms SET is_active = 0 WHERE room_type_id = 3 AND id != 302`);
    const app = startTestApp(db);

    try {
      const payload = {
        roomTypeId: 3,
        arrivalDate: '2026-12-25',
        departureDate: '2026-12-27',
        adults: 2,
        mealPlanCode: 'BB',
        guest: { lastName: 'Benali', firstName: 'Karim', phone: '+213550000111' },
        provider: 'SATIM',
      };
      const [r1, r2] = await Promise.all([
        fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);

      // Simuler expiration du hold -> la chambre redevient disponible
      const expiredAt = nowAlgiersIso(new Date(Date.now() - 60_000));
      db.prepare(`UPDATE direct_booking_holds SET expires_at = ?`).run(expiredAt);

      const availRes = await fetch(
        `${app.baseUrl}/api/public/booking/DEFAULT/availability?arrival=2026-12-25&departure=2026-12-27&adults=2`
      );
      assert.equal(availRes.status, 200);
      const avail = (await availRes.json()) as {
        roomTypes: Array<{ roomTypeId: number; availableRooms: number; stampDutyOnlineMinor: number }>;
      };
      const ste = avail.roomTypes.find((r) => r.roomTypeId === 3);
      assert.ok(ste, 'Suite doit redevenir dispo apres expiration du HOLD');
      assert.equal(ste.availableRooms, 1);
      assert.equal(ste.stampDutyOnlineMinor, 0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('2. Quotas canaux : channel_quotas (DIRECT=1) empêche de vendre la 2e chambre réservée au comptoir', async () => {
    const db = makeFreshDb();
    db.prepare(
      `INSERT INTO channel_quotas (property_id, room_type_id, stay_date, channel_code, max_rooms, updated_at)
       VALUES (1, 1, '2026-12-28', 'DIRECT', 1, datetime('now'))`
    ).run();
    const app = startTestApp(db);

    try {
      const avail1 = await (
        await fetch(
          `${app.baseUrl}/api/public/booking/DEFAULT/availability?arrival=2026-12-28&departure=2026-12-29&adults=1`
        )
      ).json() as { roomTypes: Array<{ roomTypeId: number; availableRooms: number }> };
      const std = avail1.roomTypes.find((r) => r.roomTypeId === 1);
      assert.equal(std?.availableRooms, 1);

      const h1 = await fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTypeId: 1,
          arrivalDate: '2026-12-28',
          departureDate: '2026-12-29',
          adults: 1,
          guest: { lastName: 'Quota1' },
        }),
      });
      assert.equal(h1.status, 201);

      const h2 = await fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTypeId: 1,
          arrivalDate: '2026-12-28',
          departureDate: '2026-12-29',
          adults: 1,
          guest: { lastName: 'Quota2' },
        }),
      });
      assert.equal(h2.status, 409);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('3. Webhook HMAC : mauvaise signature -> 401 ; bonne signature rejouée 3x -> 1 réservation, 1 DEPOSIT, 0 DA timbre, 0 PAN', async () => {
    const db = makeFreshDb();
    const app = startTestApp(db);

    try {
      const holdRes = await fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTypeId: 1,
          arrivalDate: '2026-12-26',
          departureDate: '2026-12-28',
          adults: 2,
          mealPlanCode: 'BB',
          guest: { lastName: 'Touati', firstName: 'Samira', email: 's@dz.test' },
          provider: 'SATIM',
        }),
      });
      assert.equal(holdRes.status, 201);
      const hold = (await holdRes.json()) as { holdId: number; orderNumber: string };

      const webhookBody = JSON.stringify({
        orderNumber: hold.orderNumber,
        status: 'PAID',
        authCode: 'AUTH-99421',
        providerRef: 'SATIM-ORD-7788',
        last4: '4321',
      });

      const bad = await fetch(`${app.baseUrl}/api/public/payments/webhooks/satim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-signature': 'deadbeef' },
        body: webhookBody,
      });
      assert.equal(bad.status, 401);

      const sig = signBody(webhookBody);
      for (let i = 0; i < 3; i += 1) {
        const ok = await fetch(`${app.baseUrl}/api/public/payments/webhooks/satim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-signature': sig },
          body: webhookBody,
        });
        assert.equal(ok.status, 200);
      }

      const holdRow = db
        .prepare(`SELECT status, reservation_id FROM direct_booking_holds WHERE id = ?`)
        .get(hold.holdId) as { status: string; reservation_id: number };
      assert.equal(holdRow.status, 'CONFIRMED');
      assert.ok(holdRow.reservation_id > 0);

      const deposits = db
        .prepare(
          `SELECT le.amount_minor, tc.code
           FROM ledger_entries le
           JOIN folio_windows fw ON fw.id = le.folio_window_id
           JOIN folios f ON f.id = fw.folio_id
           JOIN transaction_codes tc ON tc.id = le.transaction_code_id
           WHERE f.reservation_id = ? AND le.entry_type = 'DEPOSIT'`
        )
        .all(holdRow.reservation_id) as Array<{ amount_minor: number; code: string }>;
      assert.equal(deposits.length, 1);

      const timbreCount = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM ledger_entries le
             JOIN folio_windows fw ON fw.id = le.folio_window_id
             JOIN folios f ON f.id = fw.folio_id
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE f.reservation_id = ? AND UPPER(tc.code) = 'TIMBRE'`
          )
          .get(holdRow.reservation_id) as { cnt: number }
      ).cnt;
      assert.equal(timbreCount, 0);

      // Vérification PCI-DSS : 0 colonne PAN/CVV dans payment_links
      const cols = (db.prepare(`PRAGMA table_info(payment_links)`).all() as Array<{ name: string }>).map(
        (c) => c.name.toLowerCase()
      );
      assert.equal(cols.includes('pan'), false);
      assert.equal(cols.includes('cvv'), false);
      assert.equal(cols.includes('card_number'), false);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('4. Polling de rattrapage (reconcile-pending) confirme un paiement dont le webhook a été perdu', async () => {
    const db = makeFreshDb();
    const app = startTestApp(db);

    try {
      const holdRes = await fetch(`${app.baseUrl}/api/public/booking/DEFAULT/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTypeId: 2,
          arrivalDate: '2026-12-27',
          departureDate: '2026-12-28',
          adults: 2,
          guest: { lastName: 'LostWebhook' },
          provider: 'SATIM',
        }),
      });
      const hold = (await holdRes.json()) as { holdId: number; orderNumber: string };

      const rec = await reconcilePendingPayments(db, {
        propertyId: 1,
        checkers: {
          SATIM: {
            checkStatus: async () => ({
              status: 'PAID',
              authCode: 'AUTH-POLL-01',
              providerRef: 'SATIM-POLL-01',
              last4: '9876',
            }),
          },
        },
      });
      assert.equal(rec.checkedCount, 1);
      assert.equal(rec.confirmedCount, 1);

      const holdRow = db
        .prepare(`SELECT status, reservation_id FROM direct_booking_holds WHERE id = ?`)
        .get(hold.holdId) as { status: string; reservation_id: number | null };
      assert.equal(holdRow.status, 'CONFIRMED');
      assert.ok(holdRow.reservation_id);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('5. Split-tender : 95 160 DA (50 000 CIB en ligne + 45 160 espèces) -> timbre sur 45 160 DA uniquement, Night Audit équilibré', () => {
    const db = makeFreshDb();
    try {
      const hasOpen = db
        .prepare(`SELECT id FROM cashier_sessions WHERE property_id = 1 AND user_id = 2 AND status = 'OPEN' LIMIT 1`)
        .get();
      if (!hasOpen) {
        openCashierSession(db, { propertyId: 1, userId: 2, openingFloatMinor: 0, actorRole: 'RECEPTION' });
      }
      const res = createReservation(db, {
        propertyId: 1,
        guestProfileId: 1,
        roomTypeId: 1,
        ratePlanId: 1,
        arrivalDate: BDATE,
        departureDate: '2026-12-21',
        adults: 1,
        paymentMethod: 'CARD',
        createdByUserId: 2,
      });
      checkInReservation(db, { reservationId: res.id, roomId: 102, actorUserId: 2 });

      // Charge TTC exacte = 95 160 DA (9_516_000 minor)
      postCharge(db, {
        reservationId: res.id,
        transactionCodeId: 1,
        amountMinor: 9_516_000,
        priceMode: 'TTC',
        actorUserId: 2,
        actorRole: 'MANAGER',
      });

      // Acompte CIB en ligne : 50 000 DA (0 timbre)
      const cib = postPaymentOrDeposit(db, {
        reservationId: res.id,
        transactionCodeId: 7,
        entryType: 'DEPOSIT',
        amountMinor: 5_000_000,
        applyStampDuty: false,
        reference: 'SATIM-SPLIT-50K',
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });
      assert.equal(cib.stampDutyMinor, 0);

      // Solde espèces au comptoir : 45 160 DA -> timbre uniquement sur 45 160 DA (tranche 1,5%)
      const expectedStamp = computeStampDutyMinor(
        4_516_000,
        DEFAULT_DZ_STAMP_DUTY_BRACKETS,
        'CASH'
      );
      const cash = postPaymentOrDeposit(db, {
        reservationId: res.id,
        transactionCodeId: 6,
        entryType: 'PAYMENT',
        amountMinor: 4_516_000,
        applyStampDuty: true,
        reference: 'ESP-SPLIT-45160',
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });
      assert.equal(cash.stampDutyMinor, expectedStamp);
      assert.ok(expectedStamp > 0);

      const folio = getFolioSummary(db, res.id);
      assert.equal(folio.totalBalanceMinor, 0);

      const na = runAtomicNightAudit(db, {
        propertyId: 1,
        actorUserId: 1,
        allowOverdueDepartures: true,
      });
      assert.equal(na.summary.imbalanceCentimes, 0);
    } finally {
      db.close();
    }
  });

  it('6. Bon PDF trilingue AR/FR/EN + vérification QR HMAC hors-ligne (valide accepté, falsifié rejeté)', async () => {
    const out = await renderBookingVoucherPdfBuffer(
      {
        confirmationNo: 'HLY-VCH-2026-001',
        propertyCode: 'ALG01',
        hotelName: 'Hôtel El Aurassi — فندق الأوراسي',
        guestName: 'Amira Haddad — أميرة حداد',
        roomTypeName: 'Suite Executive — جناح تنفيذي',
        mealPlanCode: 'BB',
        arrivalDate: '2026-12-25',
        departureDate: '2026-12-27',
        adults: 2,
        children: 0,
        totalTtcMinor: 6_104_000,
        depositPaidMinor: 6_104_000,
        currencyCode: 'DZD',
        paymentProvider: 'SATIM',
        orderNumber: 'HLY12345ABC',
        authCode: 'AUTH99',
      },
      TEST_SECRET
    );

    assert.equal(out.buffer.subarray(0, 5).toString('utf8'), '%PDF-');
    assert.ok(out.buffer.length > 1000);

    const valid = verifyBookingVoucherQr(out.qrPayload, TEST_SECRET);
    assert.equal(valid.valid, true);
    assert.equal(valid.confirmationNo, 'HLY-VCH-2026-001');
    assert.equal(valid.totalTtcMinor, 6_104_000);

    const tampered = verifyBookingVoucherQr(
      out.qrPayload.replace('6104000', '100'),
      TEST_SECRET
    );
    assert.equal(tampered.valid, false);
  });
});
