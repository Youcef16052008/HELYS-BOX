import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { getCurrentBusinessDate, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { createReservationGroupAtomic } from '../inventory/group-service.ts';
import { addReservationOccupant } from '../operations/occupants-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_SANDBOX_DB_PATH = resolve(PROJECT_ROOT, 'data', 'helys-sandbox.sqlite');
export const DEFAULT_PROD_DB_PATH = resolve(PROJECT_ROOT, 'data', 'helys-core-v2.sqlite');

export function isSandboxModeEnabled(): boolean {
  return process.env.HELYS_SANDBOX_MODE === 'true';
}

/**
 * Isolation physique stricte de la Sandbox :
 * - Refuse de démarrer en NODE_ENV=production sans HELYS_ALLOW_SANDBOX_IN_PROD=true.
 * - Refuse de démarrer si HELYS_DB_PATH pointe vers la base de production.
 */
export function resolveSandboxDbPath(): string {
  if (!isSandboxModeEnabled()) {
    throw new Error('SANDBOX_NOT_ACTIVE: HELYS_SANDBOX_MODE doit etre a true.');
  }
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.HELYS_ALLOW_SANDBOX_IN_PROD !== 'true'
  ) {
    throw new Error(
      'SANDBOX_FORBIDDEN_IN_PROD: definir HELYS_ALLOW_SANDBOX_IN_PROD=true pour autoriser le mode Sandbox en production.'
    );
  }
  const normalizeForCompare = (p: string): string => {
    const abs = resolve(p);
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
  };
  const envPath = process.env.HELYS_DB_PATH?.trim();
  if (envPath && envPath !== ':memory:') {
    const resolved = resolve(envPath);
    const normResolved = normalizeForCompare(resolved);
    const normDefaultProd = normalizeForCompare(DEFAULT_PROD_DB_PATH);
    const customProd = process.env.HELYS_PROD_DB_PATH?.trim();
    const normCustomProd = customProd ? normalizeForCompare(customProd) : null;
    if (normResolved === normDefaultProd || (normCustomProd !== null && normResolved === normCustomProd)) {
      throw new Error(
        'SANDBOX_PROD_COLLISION: HELYS_DB_PATH ne peut pas pointer vers la base de production en mode Sandbox.'
      );
    }
    return resolved;
  }
  return DEFAULT_SANDBOX_DB_PATH;
}

/**
 * Peuple une base Sandbox 100 % fictive (zéro PII réel) :
 * - 30 chambres (3 catégories)
 * - 15 réservations (arrivées, en maison, départs)
 * - 2 groupes (famille + corporate)
 * - 1 société avec facture AR impayée
 * - 1 occupant étranger pour tester l'alerte Police 24h
 * - 3 comptes de formation
 */
export function seedSandboxDatabase(db: DatabaseSync, businessDate?: string): {
  roomsCount: number;
  reservationsCount: number;
  groupsCount: number;
} {
  const bdate = businessDate ?? getCurrentBusinessDate(db, 1);
  const tomorrow = addDaysYmd(bdate, 1);
  const plus2 = addDaysYmd(bdate, 2);
  const demoPass = hashManagerPin('sandbox2027');

  return withTransaction(db, () => {
    // Nettoyage des données opérationnelles de formation uniquement (base Sandbox isolée)
    db.exec(`DELETE FROM reservation_occupants;`);
    db.exec(`DELETE FROM meal_entitlement_checkins;`);
    db.exec(`DELETE FROM payment_links;`);
    db.exec(`DELETE FROM shift_logbook_entries;`);
    db.exec(`DELETE FROM shift_handover_acks;`);
    db.exec(`DELETE FROM room_blocks_ooo;`);
    db.exec(`DELETE FROM routing_rules;`);
    db.exec(`DELETE FROM fixed_charges;`);
    db.exec(`DELETE FROM traces_alerts;`);
    db.exec(`DELETE FROM reservation_nights;`);
    db.exec(`UPDATE reservations SET status = 'CANCELLED', room_id = NULL WHERE id IN (SELECT reservation_id FROM folios);`);
    db.exec(`DELETE FROM reservations WHERE id NOT IN (SELECT reservation_id FROM folios);`);
    db.exec(`DELETE FROM reservation_groups;`);

    // 3 comptes de formation clairement identifiés
    const trainingUsers = [
      ['formateur', 'Formateur Ecole (Sandbox)', 'ADMIN'],
      ['eleve_rec', 'Eleve Reception (Sandbox)', 'RECEPTION'],
      ['eleve_hk', 'Eleve Etages (Sandbox)', 'HOUSEKEEPING'],
    ] as const;
    for (const [username, fullName, role] of trainingUsers) {
      const exists = db.prepare(`SELECT id FROM users WHERE username = ?`).get(username) as
        | { id: number }
        | undefined;
      if (!exists) {
        const uIns = db
          .prepare(
            `INSERT INTO users (username, password_hash, full_name, role, cashier_no)
             VALUES (?, ?, ?, ?, NULL)`
          )
          .run(username, demoPass, fullName, role);
        db.prepare(
          `INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (?, 1, ?)`
        ).run(Number(uIns.lastInsertRowid), role);
      }
    }

    // Assurer 30 chambres fictives (101..110 STD, 201..210 DLX, 301..310 STE)
    const ensureRoom = db.prepare(
      `INSERT OR IGNORE INTO rooms (property_id, room_number, room_type_id, floor, hk_status, fo_status, is_active)
       VALUES (1, ?, ?, ?, 'INSPECTED', 'VACANT', 1)`
    );
    for (let i = 1; i <= 10; i++) {
      ensureRoom.run(`1${String(i).padStart(2, '0')}`, 1, '1');
      ensureRoom.run(`2${String(i).padStart(2, '0')}`, 2, '2');
      ensureRoom.run(`3${String(i).padStart(2, '0')}`, 3, '3');
    }
    db.exec(`UPDATE rooms SET fo_status = 'VACANT', hk_status = 'INSPECTED' WHERE property_id = 1`);

    // Profils 100 % fictifs (zéro PII réel)
    const demoGuests = [
      ['Testeur', 'Alpha', 'DZ', '0000000001'],
      ['Testeur', 'Beta', 'DZ', '0000000002'],
      ['Testeur', 'Gamma', 'DZ', '0000000003'],
      ['Testeur', 'Delta', 'FR', '0000000004'],
    ] as const;
    const guestIds: number[] = [];
    for (const [ln, fn, nat, phone] of demoGuests) {
      const hit = db.prepare(`SELECT id FROM profiles WHERE last_name = ? AND first_name = ?`).get(ln, fn) as
        | { id: number }
        | undefined;
      if (hit) {
        guestIds.push(hit.id);
      } else {
        const pIns = db
          .prepare(
            `INSERT INTO profiles (property_id, profile_type, last_name, first_name, nationality, phone)
             VALUES (1, 'INDIVIDUAL', ?, ?, ?, ?)`
          )
          .run(ln, fn, nat, phone);
        guestIds.push(Number(pIns.lastInsertRowid));
      }
    }

    // 15 réservations fictives
    const createdIds: number[] = [];
    for (let i = 0; i < 15; i++) {
      const rtId = (i % 3) + 1;
      const arr = i < 5 ? bdate : i < 10 ? tomorrow : plus2;
      const dep = addDaysYmd(arr, 2);
      const r = createReservation(db, {
        propertyId: 1,
        guestProfileId: guestIds[i % guestIds.length],
        arrivalDate: arr,
        departureDate: dep,
        adults: 2,
        roomTypeId: rtId,
        ratePlanId: 1,
        paymentMethod: i % 2 === 0 ? 'CASH' : 'CARD',
        createdByUserId: 1,
      });
      createdIds.push(r.id);
    }

    // Check-in de la 1re arrivée + conjoint étranger pour tester l'alerte Police 24h
    const firstRoom = db.prepare(`SELECT id FROM rooms WHERE room_number = '101'`).get() as { id: number };
    checkInReservation(db, { reservationId: createdIds[0], roomId: firstRoom.id, actorUserId: 1 });
    addReservationOccupant(db, {
      propertyId: 1,
      reservationId: createdIds[0],
      actorUserId: 1,
      occupantRole: 'SPOUSE',
      lastName: 'DemoEtranger',
      firstName: 'Alex',
      nationality: 'FR',
      idDocType: 'PASSPORT',
      idDocNumber: 'DEMO000001',
    });

    // 2 groupes (famille + corporate)
    createReservationGroupAtomic(db, {
      propertyId: 1,
      groupName: 'Famille Exemple (Sandbox)',
      groupType: 'FAMILY',
      payerProfileId: guestIds[0],
      actorUserId: 1,
      rooms: [
        { guestProfileId: guestIds[0], roomTypeId: 1, arrivalDate: addDaysYmd(bdate, 4), departureDate: addDaysYmd(bdate, 6), mealPlanCode: 'BB' },
      ],
    });
    createReservationGroupAtomic(db, {
      propertyId: 1,
      groupName: 'Société Exemple (Sandbox)',
      groupType: 'CORPORATE',
      payerProfileId: 10,
      actorUserId: 1,
      rooms: [
        { guestProfileId: guestIds[1], roomTypeId: 2, arrivalDate: addDaysYmd(bdate, 5), departureDate: addDaysYmd(bdate, 7), mealPlanCode: 'HB' },
      ],
    });

    // 1 facture AR impayée sur la société démo (#10)
    const win2 = db.prepare(`SELECT id FROM folio_windows WHERE window_no = 2 LIMIT 1`).get() as
      | { id: number }
      | undefined;
    if (win2) {
      db.prepare(
        `INSERT OR IGNORE INTO invoices (property_id, invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by, doc_type, due_date, ar_status)
         VALUES (1, 'SBX-AR-0001', ?, ?, 250000, '{}', 1, 'INV', ?, 'UNPAID')`
      ).run(win2.id, bdate, addDaysYmd(bdate, -10));
    }

    insertAuditLog(db, {
      propertyId: 1,
      entityType: 'system',
      entityId: 0,
      action: 'SANDBOX_RESET_SEEDED',
      userId: 1,
      payload: { seededAt: nowAlgiersIso(), roomsCount: 30, reservationsCount: createdIds.length, groupsCount: 2 },
    });

    return {
      roomsCount: (db.prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE property_id = 1`).get() as { cnt: number }).cnt,
      reservationsCount: createdIds.length,
      groupsCount: 2,
    };
  });
}

export function resetSandboxDatabase(db: DatabaseSync): ReturnType<typeof seedSandboxDatabase> {
  if (!isSandboxModeEnabled()) {
    throw new Error('SANDBOX_NOT_ACTIVE: reinitialisation refusee hors mode Sandbox.');
  }
  return seedSandboxDatabase(db);
}
