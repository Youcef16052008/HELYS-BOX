import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import {
  consumeArticleFefo,
  receiveGoodsAndUpdateCump,
  recordSupplierInvoiceWithThreeWayMatch,
} from '../economat/economat-service.ts';
import {
  chargePosOrderToRoom,
  createPosMenuItem,
  createPosOutlet,
  createSimplePosOrder,
  getBlindPosShiftView,
  openPosShift,
  settlePosOrderAndDeductRecipes,
  voidSentKdsOrderLine,
} from '../pos/pos-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

const BDATE = '2026-12-20';

function makeDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: BDATE,
  });
}

describe('Sprint v2.0-D — POS Halal-First, KDS & Économat CUMP / Three-Way Match', () => {
  it('1. Verrou zéro alcool : refuse point de vente BAR et catégorie alcoolisée', () => {
    const db = makeDb();
    try {
      assert.throws(
        () =>
          createPosOutlet(db, {
            propertyId: 1,
            code: 'BAR1',
            name: 'Lobby Bar',
            outletType: 'BAR',
          }),
        /NO_ALCOHOL_LOCK/
      );

      const outlet = createPosOutlet(db, {
        propertyId: 1,
        code: 'REST1',
        name: 'Le Jasmin',
        outletType: 'RESTAURANT',
      });

      assert.throws(
        () =>
          createPosMenuItem(db, {
            propertyId: 1,
            outletId: outlet.id,
            sku: 'ALC-01',
            name: 'Vin rouge',
            category: 'ALCOHOL',
            priceTtcMinor: 150_000,
          }),
        /NO_ALCOHOL_LOCK/
      );
    } finally {
      db.close();
    }
  });

  it('2. POS : annulation post-KDS exige PIN manager + alerte, clôture aveugle masque expected_cash, Room Charge respecte no_post_flag', () => {
    const db = makeDb();
    try {
      const outlet = createPosOutlet(db, {
        propertyId: 1,
        code: 'REST1',
        name: 'Le Jasmin',
        outletType: 'RESTAURANT',
      });
      const item = createPosMenuItem(db, {
        propertyId: 1,
        outletId: outlet.id,
        sku: 'COUS-01',
        name: 'Couscous Royal',
        category: 'MAIN',
        priceTtcMinor: 200_000,
      });
      const order = createSimplePosOrder(db, {
        propertyId: 1,
        outletId: outlet.id,
        businessDate: BDATE,
        waiterUserId: 2,
        tableNo: '12',
        serviceSlot: 'FTOUR',
        lines: [{ menuItemId: item.id, qty: 1 }],
      });

      // Sans PIN -> refusé
      assert.throws(
        () =>
          voidSentKdsOrderLine(db, {
            propertyId: 1,
            lineId: order.lineIds[0],
            voidReason: 'Client change d avis',
          }),
        /MANAGER_PIN_REQUIRED/
      );

      // Avec PIN demo 4829 -> OK + notification direction
      const voided = voidSentKdsOrderLine(db, {
        propertyId: 1,
        lineId: order.lineIds[0],
        voidReason: 'Erreur saisie serveur',
        managerPin: '4829',
        managerUserId: 1,
      });
      assert.equal(voided.kdsStatus, 'VOIDED');

      const notifCount = (
        db.prepare(`SELECT COUNT(*) AS cnt FROM manager_notifications WHERE entity_type = 'pos_order_lines'`).get() as {
          cnt: number;
        }
      ).cnt;
      assert.equal(notifCount, 1);

      // Clôture aveugle : ne contient JAMAIS expected_cash_minor
      const shift = openPosShift(db, {
        propertyId: 1,
        outletId: outlet.id,
        userId: 2,
        businessDate: BDATE,
        openingFloatMinor: 100_000,
      });
      const blind = getBlindPosShiftView(db, shift.id) as Record<string, unknown>;
      assert.equal('expected_cash_minor' in blind, false);
      assert.equal('variance_minor' in blind, false);

      // Room Charge vers client CHECKED_IN sans no_post_flag ne gonfle pas le tiroir POS
      const order2 = createSimplePosOrder(db, {
        propertyId: 1,
        outletId: outlet.id,
        businessDate: BDATE,
        waiterUserId: 2,
        lines: [{ menuItemId: item.id, qty: 2 }],
      });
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

      const charged = chargePosOrderToRoom(db, {
        propertyId: 1,
        orderId: order2.orderId,
        reservationId: res.id,
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });
      assert.equal(charged.status, 'SETTLED');
      assert.ok(charged.folioEntryId > 0);

      const expectedAfter = (
        db.prepare(`SELECT expected_cash_minor FROM pos_cashier_shifts WHERE id = ?`).get(shift.id) as {
          expected_cash_minor: number;
        }
      ).expected_cash_minor;
      assert.equal(expectedAfter, 100_000); // inchangé !
    } finally {
      db.close();
    }
  });

  it('3. Économat CUMP (10kg@1000 + 10kg@1400 = 1200 DA), sortie FEFO, blocage lot expiré, déstockage recette POS + PRJ', () => {
    const db = makeDb();
    try {
      const whId = Number(
        db
          .prepare(`INSERT INTO economat_warehouses (property_id, code, name) VALUES (1, 'MAIN', 'Magasin Central')`)
          .run().lastInsertRowid
      );
      const artId = Number(
        db
          .prepare(
            `INSERT INTO economat_stock_items (property_id, sku, name, category, unit, halal_cert_required)
             VALUES (1, 'AGNEAU-01', 'Épaule d agneau halal', 'FOOD', 'kg', 1)`
          )
          .run().lastInsertRowid
      );

      // 10 kg à 1 000 DA (100 000 minor) DLC proche 2026-12-22
      receiveGoodsAndUpdateCump(db, {
        propertyId: 1,
        warehouseId: whId,
        lines: [{ articleId: artId, qtyReceived: 10, unitCostMinor: 100_000, expiryDate: '2026-12-22' }],
        actorUserId: 1,
      });
      // 10 kg à 1 400 DA (140 000 minor) DLC lointaine 2027-01-15
      const gr2 = receiveGoodsAndUpdateCump(db, {
        propertyId: 1,
        warehouseId: whId,
        lines: [{ articleId: artId, qtyReceived: 10, unitCostMinor: 140_000, expiryDate: '2027-01-15' }],
        actorUserId: 1,
      });
      assert.equal(gr2.updatedArticles[0].newCumpMinor, 120_000); // exact 1 200 DA !

      // Sortie FEFO : doit consommer d'abord le lot le plus proche de DLC
      const outlet = createPosOutlet(db, { propertyId: 1, code: 'R1', name: 'Resto', outletType: 'RESTAURANT' });
      const dish = createPosMenuItem(db, {
        propertyId: 1,
        outletId: outlet.id,
        sku: 'MECH-1',
        name: 'Méchoui',
        category: 'MAIN',
        priceTtcMinor: 350_000,
      });
      db.prepare(
        `INSERT INTO pos_recipes (property_id, menu_item_id, article_id, qty_per_portion) VALUES (1, ?, ?, 0.5)`
      ).run(dish.id, artId);

      const ord = createSimplePosOrder(db, {
        propertyId: 1,
        outletId: outlet.id,
        businessDate: BDATE,
        waiterUserId: 2,
        coversCount: 4,
        lines: [{ menuItemId: dish.id, qty: 4 }],
      });
      const settled = settlePosOrderAndDeductRecipes(db, {
        propertyId: 1,
        orderId: ord.orderId,
        todayYmd: BDATE,
        actorUserId: 2,
      });
      // 4 portions * 0.5 kg = 2 kg * 1 200 DA = 2 400 DA / 4 couverts = 600 DA PRJ
      assert.equal(settled.foodCostMinor, 240_000);
      assert.equal(settled.prjMinor, 60_000);

      // Blocage lot expiré
      const expArtId = Number(
        db
          .prepare(`INSERT INTO economat_stock_items (property_id, sku, name, category, unit) VALUES (1, 'LAIT-EXP', 'Lait', 'FOOD', 'L')`)
          .run().lastInsertRowid
      );
      receiveGoodsAndUpdateCump(db, {
        propertyId: 1,
        warehouseId: whId,
        lines: [{ articleId: expArtId, qtyReceived: 5, unitCostMinor: 10_000, expiryDate: '2026-12-01' }],
        actorUserId: 1,
      });
      assert.throws(
        () =>
          consumeArticleFefo(db, {
            propertyId: 1,
            articleId: expArtId,
            qty: 1,
            todayYmd: BDATE,
            movementType: 'REQUISITION',
            actorUserId: 1,
          }),
        /LOT_EXPIRED/
      );
    } finally {
      db.close();
    }
  });

  it('4. Fiscalité achats : > 1 000 000 DA en CASH -> CASH_LIMIT_1M_EXCEEDED ; écart BL/Facture -> VARIANCE_BLOCKED', () => {
    const db = makeDb();
    try {
      assert.throws(
        () =>
          recordSupplierInvoiceWithThreeWayMatch(db, {
            propertyId: 1,
            supplierInvoiceNo: 'FAC-1200K',
            supplierNif: '00161609001',
            totalHtMinor: 100_000_000,
            totalVatMinor: 20_000_000,
            totalTtcMinor: 120_000_000,
            paymentMethod: 'CASH',
          }),
        /CASH_LIMIT_1M_EXCEEDED/
      );

      const whId = Number(
        db.prepare(`INSERT INTO economat_warehouses (property_id, code, name) VALUES (1, 'WH-2', 'Depot')`).run().lastInsertRowid
      );
      const artId = Number(
        db.prepare(`INSERT INTO economat_stock_items (property_id, sku, name, category, unit) VALUES (1, 'RIZ-1', 'Riz', 'FOOD', 'kg')`).run().lastInsertRowid
      );
      const gr = receiveGoodsAndUpdateCump(db, {
        propertyId: 1,
        warehouseId: whId,
        lines: [{ articleId: artId, qtyReceived: 10, unitCostMinor: 20_000 }],
        actorUserId: 1,
      });

      const inv = recordSupplierInvoiceWithThreeWayMatch(db, {
        propertyId: 1,
        grId: gr.grId,
        supplierInvoiceNo: 'FAC-VAR-01',
        supplierNif: '00161609001',
        totalHtMinor: 240_000,
        totalVatMinor: 0,
        totalTtcMinor: 240_000,
        billedQty: 12, // écart vs 10 reçus
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'VIR-2026-0099',
      });
      assert.equal(inv.threeWayMatchStatus, 'VARIANCE_BLOCKED');
    } finally {
      db.close();
    }
  });
});
