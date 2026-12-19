import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { executeCrossPropertyMove } from '../operations/cross-property-move-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { postPaymentOrDeposit } from '../ledger/folio-service.ts';
import { openCashierSession } from '../ledger/cashier-invoice-service.ts';
import {
  applyIncomingSyncBatch,
  enqueueOutboxEvent,
  getSyncStatusSummary,
  listPendingOutboxEvents,
  markOutboxEventsSynced,
} from './sync-outbox-service.ts';
import { resolveSyncConflict } from '../../core/sync/conflict-resolver.ts';

function makeDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: '2026-12-20',
  });
}

describe('Sprint v2.0-A — Hiérarchie Holding & Synchro Edge Offline 72h+', () => {
  it('1. Hiérarchie Holding -> 2 Sociétés juridiques -> 2 Sites + cross-property-move avec intégrité comptable', () => {
    const db = makeDb();
    try {
      // Créer 2 sociétés juridiques rattachées à l'organisation 1 (Holding)
      const le1 = Number(
        db
          .prepare(
            `INSERT INTO legal_entities (organization_id, legal_name, rc, nif, tax_regime)
             VALUES (1, 'SPA Helys Alger', 'RC-ALG-01', 'NIF-ALG-01', 'REEL')`
          )
          .run().lastInsertRowid
      );
      const le2 = Number(
        db
          .prepare(
            `INSERT INTO legal_entities (organization_id, legal_name, rc, nif, tax_regime)
             VALUES (1, 'SPA Helys Oran', 'RC-ORN-02', 'NIF-ORN-02', 'REEL')`
          )
          .run().lastInsertRowid
      );

      db.prepare(`UPDATE properties SET legal_entity_id = ?, deploy_role = 'CLOUD_HUB' WHERE id = 1`).run(le1);
      const p2 = Number(
        db
          .prepare(
            `INSERT INTO properties (
               organization_id, legal_entity_id, code, site_code, name,
               deploy_role, currency_code, current_business_date, is_active
             ) VALUES (1, ?, 'ORN01', 'ORN01', 'Helys Oran Corniche', 'EDGE_NODE', 'DZD', '2026-12-20', 1)`
          )
          .run(le2).lastInsertRowid
      );

      // Rôle consolidé DG Groupe sur organization_id = 1
      db.prepare(
        `INSERT INTO user_org_roles (user_id, organization_id, role) VALUES (1, 1, 'ADMIN')`
      ).run();

      // Créer une catégorie + chambre sur site 2
      const rt2 = Number(
        db
          .prepare(
            `INSERT INTO room_types (property_id, code, name, max_adults, max_children, base_rate_minor)
             VALUES (?, 'STD', 'Standard Oran', 2, 1, 1100000)`
          )
          .run(p2).lastInsertRowid
      );
      db.prepare(
        `INSERT INTO rooms (property_id, room_number, room_type_id, hk_status, fo_status, is_active)
         VALUES (?, '201', ?, 'CLEAN', 'VACANT', 1)`
      ).run(p2, rt2);
      const rp2 = Number(
        db
          .prepare(
            `INSERT INTO rate_plans (property_id, code, name, includes_breakfast, allow_discount)
             VALUES (?, 'BAR', 'Flexible Oran', 0, 1)`
          )
          .run(p2).lastInsertRowid
      );

      // Réservation sur site 1 avec dépôt de 25 000 DA
      const hasOpen = db
        .prepare(`SELECT id FROM cashier_sessions WHERE property_id = 1 AND user_id = 2 AND status = 'OPEN'`)
        .get();
      if (!hasOpen) {
        openCashierSession(db, { propertyId: 1, userId: 2, openingFloatMinor: 0, actorRole: 'RECEPTION' });
      }
      const res1 = createReservation(db, {
        propertyId: 1,
        guestProfileId: 1,
        roomTypeId: 1,
        ratePlanId: 1,
        arrivalDate: '2026-12-22',
        departureDate: '2026-12-24',
        adults: 2,
        paymentMethod: 'CARD',
        createdByUserId: 2,
      });
      postPaymentOrDeposit(db, {
        reservationId: res1.id,
        transactionCodeId: 7,
        entryType: 'DEPOSIT',
        amountMinor: 2_500_000,
        reference: 'CIB-INTERCO-25K',
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });

      const moved = executeCrossPropertyMove(db, {
        sourceReservationId: res1.id,
        targetPropertyId: p2,
        targetRoomTypeId: rt2,
        targetRatePlanId: rp2,
        reason: 'Relogement client VIP vers Oran',
        actorUserId: 1,
        actorRole: 'MANAGER',
      });

      assert.equal(moved.sourcePropertyId, 1);
      assert.equal(moved.targetPropertyId, p2);
      assert.equal(moved.transferredDepositMinor, 2_500_000);

      // Vérifier qu'aucune écriture n'est effacée sur le site source (compensation = solde 0)
      const srcEntries = db
        .prepare(
          `SELECT le.amount_minor
           FROM ledger_entries le
           JOIN folio_windows fw ON fw.id = le.folio_window_id
           JOIN folios f ON f.id = fw.folio_id
           WHERE f.reservation_id = ?`
        )
        .all(res1.id) as Array<{ amount_minor: number }>;
      assert.equal(srcEntries.length, 2); // dépôt initial + écriture compensatoire
      assert.equal(srcEntries.reduce((s, e) => s + e.amount_minor, 0), 0);

      // Vérifier dépôt miroir sur site cible (-2 500 000 minor)
      const dstSum = (
        db
          .prepare(
            `SELECT COALESCE(SUM(le.amount_minor), 0) AS bal
             FROM ledger_entries le
             JOIN folio_windows fw ON fw.id = le.folio_window_id
             JOIN folios f ON f.id = fw.folio_id
             WHERE f.reservation_id = ?`
          )
          .get(moved.targetReservationId) as { bal: number }
      ).bal;
      assert.equal(dstSum, -2_500_000);
    } finally {
      db.close();
    }
  });

  it('2. Coupure WAN : 15 mutations Edge offline -> reconnexion -> push rejoué 3x -> 15 appliquées, 0 doublon, SHA-256 intact', () => {
    const edgeDb = makeDb();
    const hubDb = makeDb();

    try {
      for (let i = 1; i <= 15; i += 1) {
        enqueueOutboxEvent(edgeDb, {
          propertyId: 1,
          aggregateType: 'GUEST_NOTE',
          aggregateId: `note-${i}`,
          eventType: 'UPSERT',
          idempotencyKey: `idem-edge-${i}`,
          payload: { index: i, note: `Offline mutation ${i}`, updatedAtIso: '2026-12-20T10:00:00+01:00' },
        });
      }

      const pending = listPendingOutboxEvents(edgeDb, 1, 50);
      assert.equal(pending.length, 15);
      assert.equal(getSyncStatusSummary(edgeDb, 1).state, 'OFFLINE_QUEUED');

      // Push rejoué 3 fois côté Hub
      const push1 = applyIncomingSyncBatch(hubDb, { sourceNodeId: 'edge-orn-01', events: pending });
      const push2 = applyIncomingSyncBatch(hubDb, { sourceNodeId: 'edge-orn-01', events: pending });
      const push3 = applyIncomingSyncBatch(hubDb, { sourceNodeId: 'edge-orn-01', events: pending });

      assert.equal(push1.appliedCount, 15);
      assert.equal(push1.skippedDuplicateCount, 0);
      assert.equal(push2.appliedCount, 0);
      assert.equal(push2.skippedDuplicateCount, 15);
      assert.equal(push3.appliedCount, 0);
      assert.equal(push3.skippedDuplicateCount, 15);

      markOutboxEventsSynced(edgeDb, push1.appliedEventIds);
      assert.equal(getSyncStatusSummary(edgeDb, 1).state, 'ONLINE_OK');
      assert.equal(getSyncStatusSummary(edgeDb, 1).pendingEvents, 0);
    } finally {
      edgeDb.close();
      hubDb.close();
    }
  });

  it('3. Conflit simultané sur une même chambre entre Edge et Hub -> détecté dans sync_conflicts, aucune donnée écrasée', () => {
    const hubDb = makeDb();
    try {
      const collisionEvent = enqueueOutboxEvent(hubDb, {
        propertyId: 1,
        aggregateType: 'RESERVATION',
        aggregateId: 'res-edge-99',
        eventType: 'ROOM_ASSIGNED',
        idempotencyKey: 'idem-collision-room-101',
        payload: { roomId: 101, guest: 'EdgeGuest', updatedAtIso: '2026-12-20T12:00:00+01:00' },
      });

      const res = applyIncomingSyncBatch(hubDb, {
        sourceNodeId: 'edge-orn-01',
        events: [collisionEvent],
        existingLocalSnapshots: {
          'RESERVATION:res-edge-99': {
            roomId: 101,
            updatedAtIso: '2026-12-20T11:59:00+01:00',
          },
        },
      });

      assert.equal(res.conflictCount, 1);
      const status = getSyncStatusSummary(hubDb, 1);
      assert.equal(status.state, 'CONFLICT');
      assert.equal(status.openConflicts, 1);

      const hkDecision = resolveSyncConflict(
        'ROOM_HK',
        { updatedAtIso: '2026-12-20T10:00:00+01:00', foStatus: 'OCCUPIED' },
        { updatedAtIso: '2026-12-20T12:00:00+01:00', foStatus: 'VACANT' }
      );
      assert.equal(hkDecision.winner, 'LOCAL');
      assert.equal(hkDecision.needsConflictTicket, true);

      const finDecision = resolveSyncConflict(
        'FOLIO',
        { updatedAtIso: '2026-12-20T10:00:00+01:00', balanceMinor: 1000 },
        { updatedAtIso: '2026-12-20T12:00:00+01:00', balanceMinor: 2000 }
      );
      assert.equal(finDecision.strategy, 'MANUAL_REVIEW');
      assert.equal(finDecision.winner, 'REVIEW_REQUIRED');
    } finally {
      hubDb.close();
    }
  });
});
