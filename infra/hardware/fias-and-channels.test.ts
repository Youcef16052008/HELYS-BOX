import assert from 'node:assert/strict';
import net from 'node:net';
import { describe, it } from 'node:test';
import express from 'express';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createPublicBookingRouter } from '../api/public-booking-router.ts';
import {
  buildGuestChangeFrame,
  buildGuestCheckInFrame,
  buildGuestCheckOutFrame,
  buildKeyRequestFrame,
  buildLinkAliveFrame,
  buildLinkStartFrame,
  decodeFiasFrame,
  encodeFiasFrame,
  extractFiasFrames,
  FIAS_ETX,
  FIAS_STX,
} from '../../core/hardware/fias-protocol.ts';
import { upsertHardwareEndpoint } from './fias-bridge-service.ts';
import {
  encodeCheckInKeycard,
  revokeKeycardOnCheckOut,
  sendRoomMoveOrExtendKeyUpdate,
} from './keycard-service.ts';
import {
  issueWifiVoucherForCheckIn,
  revokeWifiVoucherForCheckOut,
} from './wifi-radius-service.ts';
import { buildEscPosReceiptBuffer } from './escpos-print-service.ts';
import { OpenTravelXmlAdapter } from '../channels/opentravel-xml-adapter.ts';
import {
  enqueueOutboundAri,
  ingestInboundOtaReservation,
  recordOtaCancellationAckRequired,
  upsertChannelMapping,
  upsertPolicyMaster,
} from '../channels/channel-manager-service.ts';

function makeDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: '2026-12-20',
  });
}

function startFiasSimulator() {
  const received: string[] = [];
  const server = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      const chunkBuf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      const { frames } = extractFiasFrames(chunkBuf);
      for (const f of frames) {
        received.push(f.recordType);
        const reply = f.recordType === 'KR'
          ? encodeFiasFrame({ recordType: 'KA', fields: { KC: 'ENC1', AS: 'OK' } })
          : buildLinkAliveFrame();
        socket.write(reply);
      }
    });
  });

  return new Promise<{ port: number; received: string[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        received,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe('Sprint v2.0-B — Hardware FIAS & Channel Manager OTA', () => {
  it('1. Parseur/sérialiseur FIAS + simulation TCP locale (CI -> GI/KR + Wi-Fi, Move -> GC, CO -> GO révocation)', async () => {
    // Roundtrip binaire exact STX..ETX
    const ls = buildLinkStartFrame('261220', '140000');
    assert.equal(ls[0], FIAS_STX);
    assert.equal(ls[ls.length - 1], FIAS_ETX);
    assert.equal(decodeFiasFrame(ls).recordType, 'LS');

    const gi = buildGuestCheckInFrame({
      roomNumber: '101',
      reservationId: 42,
      guestName: 'Benali Karim',
      arrivalYmd: '2026-12-20',
      departureYmd: '2026-12-22',
    });
    assert.equal(decodeFiasFrame(gi).fields.RN, '101');

    const gc = buildGuestChangeFrame({
      oldRoomNumber: '101',
      newRoomNumber: '202',
      reservationId: 42,
      newDepartureYmd: '2026-12-23',
    });
    assert.equal(decodeFiasFrame(gc).recordType, 'GC');

    const go = buildGuestCheckOutFrame('202', 42);
    assert.equal(decodeFiasFrame(go).recordType, 'GO');

    const kr = buildKeyRequestFrame({
      roomNumber: '101',
      encoderId: 'ENC1',
      arrivalYmd: '2026-12-20',
      departureYmd: '2026-12-22',
      accessZones: ['FLOOR1', 'LIFT', 'SPA'],
    });
    assert.equal(decodeFiasFrame(kr).fields.A0, 'FLOOR1,LIFT,SPA');

    // Simulation TCP locale sur port éphémère
    const sim = await startFiasSimulator();
    const db = makeDb();
    try {
      upsertHardwareEndpoint(db, {
        propertyId: 1,
        kind: 'ONITY_FIAS',
        name: 'Onity Simulator',
        host: '127.0.0.1',
        port: sim.port,
      });

      const keyRes = await encodeCheckInKeycard(db, {
        propertyId: 1,
        reservationId: 42,
        roomNumber: '101',
        guestName: 'Benali Karim',
        arrivalYmd: '2026-12-20',
        departureYmd: '2026-12-22',
        accessZones: ['FLOOR1', 'LIFT'],
      });
      assert.equal(keyRes.status, 'ACK');

      const wifi = issueWifiVoucherForCheckIn(db, {
        propertyId: 1,
        reservationId: 42,
        roomNumber: '101',
      });
      assert.equal(wifi.status, 'ACTIVE');
      assert.ok(wifi.username.startsWith('CH101-'));

      const ticket = buildEscPosReceiptBuffer({
        hotelName: 'HELYS Hotel',
        title: 'Recu Accueil',
        lines: ['Chambre 101'],
        wifi: { username: wifi.username, password: wifi.password },
      });
      assert.ok(ticket.includes(Buffer.from(wifi.username, 'utf8')));

      await sendRoomMoveOrExtendKeyUpdate(db, {
        propertyId: 1,
        reservationId: 42,
        oldRoomNumber: '101',
        newRoomNumber: '202',
      });
      await revokeKeycardOnCheckOut(db, {
        propertyId: 1,
        reservationId: 42,
        roomNumber: '202',
      });
      const revoked = revokeWifiVoucherForCheckOut(db, { propertyId: 1, reservationId: 42 });
      assert.equal(revoked, 1);

      assert.deepEqual(sim.received, ['GI', 'KR', 'GC', 'GO']);
    } finally {
      await sim.close();
      db.close();
    }
  });

  it('2. Encodeur hors-ligne : la commande KR est mise en hardware_dispatch_log (PENDING) sans bloquer le comptoir', async () => {
    const db = makeDb();
    try {
      upsertHardwareEndpoint(db, {
        propertyId: 1,
        kind: 'ONITY_FIAS',
        name: 'Offline Encoder',
        host: '127.0.0.1',
        port: 1, // port fermé
      });

      const res = await encodeCheckInKeycard(db, {
        propertyId: 1,
        reservationId: 77,
        roomNumber: '102',
        guestName: 'Offline Test',
        arrivalYmd: '2026-12-20',
        departureYmd: '2026-12-21',
      });
      assert.equal(res.status, 'PENDING');

      const pendingRow = db
        .prepare(`SELECT status, command_type FROM hardware_dispatch_log WHERE id = ?`)
        .get(res.dispatchId) as { status: string; command_type: string };
      assert.equal(pendingRow.status, 'PENDING');
      assert.equal(pendingRow.command_type, 'KR');
    } finally {
      db.close();
    }
  });

  it('3. Channel Manager : ARI queue idempotente, double ingestion OTA = 1 résa, tarif inconnu = UNMAPPED, annulation -> ACK requis', () => {
    const db = makeDb();
    try {
      const adapter = new OpenTravelXmlAdapter('BOOKING');
      const ari1 = enqueueOutboundAri(db, {
        propertyId: 1,
        channelCode: 'BOOKING',
        idempotencyKey: 'ARI-2026-12-20-STD',
        items: [
          {
            externalRoomId: 'STD_DBL',
            externalRateId: 'BAR_BB',
            startDate: '2026-12-20',
            endDate: '2026-12-22',
            availableRooms: 3,
            rateMinor: 1_200_000,
          },
        ],
      });
      const ariReplay = enqueueOutboundAri(db, {
        propertyId: 1,
        channelCode: 'BOOKING',
        idempotencyKey: 'ARI-2026-12-20-STD',
        items: [],
      });
      assert.equal(ari1.status, 'PENDING');
      assert.equal(ariReplay.idempotentReplay, true);

      // Mapping connu
      upsertChannelMapping(db, {
        propertyId: 1,
        channelCode: 'BOOKING',
        externalRoomId: 'STD_DBL',
        roomTypeId: 1,
        externalRateId: 'BAR_BB',
        ratePlanId: 2,
        mealPlanCode: 'BB',
      });

      const xml = `<OTA_HotelResNotifRQ>
        <UniqueID ResID_Value="BK-998877"/>
        <RoomType RoomTypeCode="STD_DBL"/>
        <RatePlan RatePlanCode="BAR_BB" MealPlanCodes="BB"/>
        <TimeSpan Start="2026-12-24" End="2026-12-26"/>
        <GuestCount Count="2"/>
        <Total AmountAfterTax="24000.00"/>
        <PersonName><GivenName>Amine</GivenName><Surname>Kaci</Surname></PersonName>
      </OTA_HotelResNotifRQ>`;

      const parsed = adapter.parseInboundReservation(xml);
      const ing1 = ingestInboundOtaReservation(db, 1, parsed);
      const ing2 = ingestInboundOtaReservation(db, 1, parsed);
      assert.equal(ing1.status, 'ACK');
      assert.equal(ing1.unmappedRateFlag, false);
      assert.equal(ing2.idempotentReplay, true);

      // Tarif inconnu -> UNMAPPED
      const unknownParsed = { ...parsed, externalRef: 'BK-UNKNOWN-1', externalRateId: 'PROMO_MYSTERY' };
      const unmapped = ingestInboundOtaReservation(db, 1, unknownParsed);
      assert.equal(unmapped.status, 'UNMAPPED');
      assert.equal(unmapped.unmappedRateFlag, true);

      // Annulation Booking -> OTA_CANCELLATION_ACK_REQUIRED
      const ack = recordOtaCancellationAckRequired(db, {
        propertyId: 1,
        reservationId: ing1.reservationId!,
        channelCode: 'BOOKING',
        externalRef: 'BK-998877',
      });
      assert.equal(ack.status, 'OTA_CANCELLATION_ACK_REQUIRED');
    } finally {
      db.close();
    }
  });

  it('4. GET /policy.jsonld reflète exactement property_policy_master', async () => {
    const db = makeDb();
    upsertPolicyMaster(db, {
      propertyId: 1,
      checkinTime: '15:00',
      checkoutTime: '11:30',
      starRating: 5,
      totalRoomsDeclared: 120,
      alcoholPolicy: 'NO_ALCOHOL',
      petsAllowed: false,
      minCheckinAge: 18,
      shuttlePolicyJson: '{"airport":true}',
    });

    const app = express();
    app.use('/api/public', createPublicBookingRouter(db));
    const server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/public/booking/DEFAULT/policy.jsonld`);
      assert.equal(res.status, 200);
      const doc = (await res.json()) as {
        checkinTime: string;
        checkoutTime: string;
        numberOfRooms: number;
        starRating: { ratingValue: number };
      };
      assert.equal(doc.checkinTime, '15:00');
      assert.equal(doc.checkoutTime, '11:30');
      assert.equal(doc.starRating.ratingValue, 5);
      assert.equal(doc.numberOfRooms, 120);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    }
  });
});
