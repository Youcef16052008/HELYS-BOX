import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import {
  bookFunctionSpace,
  createFunctionSpace,
  createMiceEvent,
  createMiceInstallments,
  recordPostEventInspection,
} from '../mice/mice-service.ts';
import {
  renderMiceBeoPdf,
  renderMicePostEventPvPdf,
  renderMiceProFormaPdf,
} from '../../core/pdf/mice-documents-pdf.ts';
import { computeSpaKpis, createSpaBooking } from '../spa/spa-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

const BDATE = '2026-12-20'; // Sunday -> day_of_week = 0

function makeDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: BDATE,
  });
}

describe('Sprint v2.0-C — MICE / Congrès / Mariages & Spa / Piscine genrée', () => {
  it('1. MICE : réserver une salle plénière parente puis sa sous-commission enfant (ou tampon montage) -> SPACE_CONFLICT', () => {
    const db = makeDb();
    try {
      const parent = createFunctionSpace(db, {
        propertyId: 1,
        code: 'PLEN-A',
        name: 'Grande Plénière',
        capacityTheater: 300,
        setupMinutes: 60,
        teardownMinutes: 60,
        baseRateMinor: 25_000_000,
      });
      const child = createFunctionSpace(db, {
        propertyId: 1,
        code: 'SUB-A1',
        name: 'Sous-commission A1',
        parentSpaceId: parent.id,
        capacityTheater: 80,
        setupMinutes: 30,
        teardownMinutes: 30,
        baseRateMinor: 6_000_000,
      });

      const ev1 = createMiceEvent(db, {
        propertyId: 1,
        title: 'Congrès Médical',
        eventType: 'CONFERENCE',
        organizerProfileId: 1,
        startDatetime: '2026-12-25T09:00:00Z',
        endDatetime: '2026-12-25T17:00:00Z',
        guaranteedPax: 250,
        actorUserId: 1,
      });
      const ev2 = createMiceEvent(db, {
        propertyId: 1,
        title: 'Atelier Sous-commission',
        eventType: 'SEMINAR',
        organizerProfileId: 2,
        startDatetime: '2026-12-25T10:00:00Z',
        endDatetime: '2026-12-25T12:00:00Z',
        guaranteedPax: 40,
        actorUserId: 1,
      });

      bookFunctionSpace(db, {
        propertyId: 1,
        eventId: ev1.id,
        spaceId: parent.id,
        startDatetime: '2026-12-25T09:00:00Z',
        endDatetime: '2026-12-25T17:00:00Z',
      });

      // Conflit enfant pendant créneau parent
      assert.throws(
        () =>
          bookFunctionSpace(db, {
            propertyId: 1,
            eventId: ev2.id,
            spaceId: child.id,
            startDatetime: '2026-12-25T10:00:00Z',
            endDatetime: '2026-12-25T12:00:00Z',
          }),
        /SPACE_CONFLICT/
      );

      // Conflit dans le tampon montage/démontage (17:30 alors que teardown = 60 min -> bloqué jusqu'à 18:00)
      assert.throws(
        () =>
          bookFunctionSpace(db, {
            propertyId: 1,
            eventId: ev2.id,
            spaceId: parent.id,
            startDatetime: '2026-12-25T17:30:00Z',
            endDatetime: '2026-12-25T19:00:00Z',
          }),
        /SPACE_CONFLICT/
      );
    } finally {
      db.close();
    }
  });

  it('2. MICE : mariage 3 tranches (30/40/30 %) + facturation scindée 2 payeurs + PDF Pro-Forma, BEO et PV caution', async () => {
    const db = makeDb();
    try {
      const ev = createMiceEvent(db, {
        propertyId: 1,
        title: 'Mariage Famille Benali — زفاف',
        eventType: 'WEDDING',
        organizerProfileId: 1,
        startDatetime: '2026-12-28T16:00:00Z',
        endDatetime: '2026-12-28T23:59:00Z',
        guaranteedPax: 200,
        securityDepositMinor: 5_000_000,
        parkingVehiclesExpected: 60,
        actorUserId: 1,
      });
      assert.equal(ev.noAlcoholEnforced, true);

      const inst = createMiceInstallments(db, {
        propertyId: 1,
        eventId: ev.id,
        installments: [
          { label: 'Acompte signature (30%)', percentageBps: 3000, amountMinor: 3_000_000, dueDate: '2026-12-01', payerProfileId: 1 },
          { label: 'Tranche intermédiaire (40%)', percentageBps: 4000, amountMinor: 4_000_000, dueDate: '2026-12-15', payerProfileId: 1 },
          { label: 'Solde société partenaire (30%)', percentageBps: 3000, amountMinor: 3_000_000, dueDate: '2026-12-27', payerProfileId: 10 },
        ],
      });
      assert.equal(inst.createdIds.length, 3);

      const pv = recordPostEventInspection(db, {
        propertyId: 1,
        eventId: ev.id,
        checklist: { audioOk: true, lightingOk: true },
        damageMinor: 500_000,
        depositAction: 'PARTIAL_RETAIN',
        signedByOrganizerName: 'Karim Benali',
        inspectedBy: 1,
      });

      const proForma = await renderMiceProFormaPdf({
        hotelName: 'HELYS Alger',
        eventCode: ev.eventCode,
        title: 'Mariage Famille Benali — زفاف',
        version: 1,
        validUntil: '2026-12-27',
        totalHtMinor: 10_000_000,
        vatMinor: 1_900_000,
        totalTtcMinor: 11_900_000,
        noAlcoholEnforced: true,
        installments: [
          { label: '30%', amountMinor: 3_000_000, dueDate: '2026-12-01' },
          { label: '40%', amountMinor: 4_000_000, dueDate: '2026-12-15' },
          { label: '30%', amountMinor: 3_000_000, dueDate: '2026-12-27' },
        ],
      });
      const beo = await renderMiceBeoPdf({
        hotelName: 'HELYS Alger',
        eventCode: ev.eventCode,
        title: 'Mariage Famille Benali — زفاف',
        startDatetime: '2026-12-28T16:00',
        endDatetime: '2026-12-28T23:59',
        guaranteedPax: 200,
        parkingVehiclesExpected: 60,
        noAlcoholEnforced: true,
      });
      const pvPdf = await renderMicePostEventPvPdf({
        hotelName: 'HELYS Alger',
        eventCode: ev.eventCode,
        title: 'Mariage Famille Benali — زفاف',
        securityDepositMinor: 5_000_000,
        damageMinor: 500_000,
        depositAction: 'PARTIAL_RETAIN',
        signedByOrganizerName: 'Karim Benali',
        inspectedAt: pv.inspectedAt,
      });

      for (const pdf of [proForma, beo, pvPdf]) {
        assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-');
        assert.ok(pdf.length > 800);
      }
    } finally {
      db.close();
    }
  });

  it('3. Spa : GENDER_SLOT_VIOLATION, THERAPIST_GENDER_MISMATCH, CAPACITY_EXCEEDED', () => {
    const db = makeDb();
    try {
      const poolId = Number(
        db
          .prepare(`INSERT INTO spa_facilities (property_id, code, name, kind, max_capacity) VALUES (1, 'POOL-1', 'Piscine Couverte', 'POOL', 2)`)
          .run().lastInsertRowid
      );
      db.prepare(
        `INSERT INTO spa_gender_slots (property_id, facility_id, day_of_week, start_time, end_time, allowed_audience)
         VALUES (1, ?, 0, '09:00', '13:00', 'WOMEN_ONLY')`
      ).run(poolId);
      const maleTherapist = Number(
        db
          .prepare(`INSERT INTO spa_therapists (property_id, full_name, gender) VALUES (1, 'Yacine T.', 'M')`)
          .run().lastInsertRowid
      );
      const femaleTherapist = Number(
        db
          .prepare(`INSERT INTO spa_therapists (property_id, full_name, gender) VALUES (1, 'Salma B.', 'F')`)
          .run().lastInsertRowid
      );

      // Profil M sur créneau WOMEN_ONLY
      assert.throws(
        () =>
          createSpaBooking(db, {
            propertyId: 1,
            facilityId: poolId,
            guestGender: 'M',
            bookingDate: BDATE,
            startTime: '10:00',
            endTime: '11:00',
            actorUserId: 1,
            actorRole: 'RECEPTION',
          }),
        /GENDER_SLOT_VIOLATION/
      );

      // Praticien sexe opposé
      assert.throws(
        () =>
          createSpaBooking(db, {
            propertyId: 1,
            facilityId: poolId,
            therapistId: maleTherapist,
            guestGender: 'F',
            bookingDate: BDATE,
            startTime: '10:00',
            endTime: '11:00',
            actorUserId: 1,
            actorRole: 'RECEPTION',
          }),
        /THERAPIST_GENDER_MISMATCH/
      );

      // Réservation valide (2 pax = capacité max atteinte)
      createSpaBooking(db, {
        propertyId: 1,
        facilityId: poolId,
        therapistId: femaleTherapist,
        guestGender: 'F',
        bookingDate: BDATE,
        startTime: '10:00',
        endTime: '11:00',
        paxCount: 2,
        actorUserId: 1,
        actorRole: 'RECEPTION',
      });

      // Dépassement de jauge bassin
      assert.throws(
        () =>
          createSpaBooking(db, {
            propertyId: 1,
            facilityId: poolId,
            guestGender: 'F',
            bookingDate: BDATE,
            startTime: '10:30',
            endTime: '11:30',
            paxCount: 1,
            actorUserId: 1,
            actorRole: 'RECEPTION',
          }),
        /CAPACITY_EXCEEDED/
      );
    } finally {
      db.close();
    }
  });

  it('4. Spa : imputation vers folio IN_HOUSE (TVA tracée) et calcul RevPASH', () => {
    const db = makeDb();
    try {
      const cabinId = Number(
        db
          .prepare(`INSERT INTO spa_facilities (property_id, code, name, kind, max_capacity) VALUES (1, 'CAB-1', 'Cabine Hammam', 'CABIN', 2)`)
          .run().lastInsertRowid
      );
      const treatmentId = Number(
        db
          .prepare(`INSERT INTO spa_treatments (property_id, code, name, duration_minutes, price_ttc_minor, vat_bps) VALUES (1, 'HAM60', 'Hammam Royal', 60, 500000, 1900)`)
          .run().lastInsertRowid
      );

      const res = createReservation(db, {
        propertyId: 1,
        guestProfileId: 1,
        roomTypeId: 1,
        ratePlanId: 1,
        arrivalDate: BDATE,
        departureDate: '2026-12-22',
        adults: 1,
        paymentMethod: 'CARD',
        createdByUserId: 2,
      });
      checkInReservation(db, { reservationId: res.id, roomId: 102, actorUserId: 2 });

      const booking = createSpaBooking(db, {
        propertyId: 1,
        facilityId: cabinId,
        treatmentId,
        reservationId: res.id,
        guestGender: 'F',
        bookingDate: BDATE,
        startTime: '14:00',
        endTime: '15:00',
        chargeToFolio: true,
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });
      assert.ok(booking.folioEntryId);

      const kpis = computeSpaKpis(db, 1, BDATE, 10);
      assert.equal(kpis.revenueTtcMinor, 500_000);
      assert.equal(kpis.revPashMinor, 50_000);
    } finally {
      db.close();
    }
  });
});
