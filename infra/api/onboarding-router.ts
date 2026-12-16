import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  expandFloorBatches,
  validateOnboardingPayload,
  validatePropertyInput,
} from '../../core/onboarding/onboarding-schema.ts';
import type { OnboardingPropertyInput } from '../../core/onboarding/onboarding-schema.ts';
import { insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { readHotelStateSummary } from './auth-extensions.ts';
import { listOrganizationProperties } from './user-preferences-router.ts';

function todayAlgiersIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '06';
  const d = parts.find((p) => p.type === 'day')?.value ?? '15';
  return `${y}-${m}-${d}`;
}

function generateUniquePropertyCode(db: DatabaseSync, preferred: string | undefined, name: string): string {
  const baseRaw = (preferred || name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toUpperCase()
    .slice(0, 6);
  const base = baseRaw.length >= 2 ? `HTL-${baseRaw}` : 'HTL-DZ';

  let candidate = base;
  let seq = 1;
  while (db.prepare(`SELECT 1 FROM properties WHERE code = ?`).get(candidate)) {
    seq += 1;
    candidate = `${base}-${seq}`;
  }
  return candidate;
}

function insertSinglePropertyAtomic(
  db: DatabaseSync,
  organizationId: number,
  input: OnboardingPropertyInput,
  businessDate: string,
  actorUserId: number
): { propertyId: number; code: string; name: string; roomsCreated: number; roomTypesCreated: number } {
  const code = generateUniquePropertyCode(db, input.code, input.name);

  const propIns = db
    .prepare(
      `INSERT INTO properties (
         organization_id, code, name, property_type, star_rating, wilaya, city, address,
         phone, email, nif, nis, rc, ai, currency_code,
         vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
         checkin_time, checkout_time, night_audit_hour,
         no_post_cash_without_deposit, enabled_services_json,
         current_business_date, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      organizationId,
      code,
      input.name,
      input.propertyType,
      input.starRating,
      input.wilaya,
      input.city,
      input.address,
      input.phone,
      input.email,
      input.nif,
      input.nis,
      input.rc,
      input.ai,
      input.currencyCode,
      input.vatAccommodationBps,
      input.vatFbBps,
      input.touristTaxMinor,
      input.checkinTime,
      input.checkoutTime,
      input.nightAuditHour,
      input.noPostCashWithoutDeposit ? 1 : 0,
      JSON.stringify(input.enabledServices),
      businessDate
    );

  const propertyId = Number(propIns.lastInsertRowid);

  // Room types
  const roomTypeIdByCode = new Map<string, number>();
  const insertRt = db.prepare(
    `INSERT INTO room_types (property_id, code, name, max_adults, max_children, base_rate_minor)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const rt of input.roomTypes) {
    const rtIns = insertRt.run(
      propertyId,
      rt.code,
      rt.name,
      rt.maxAdults,
      rt.maxChildren,
      rt.baseRateMinor
    );
    roomTypeIdByCode.set(rt.code, Number(rtIns.lastInsertRowid));
  }

  // Physical rooms (throws DUPLICATE_ROOM_NUMBER on conflict -> full SQL rollback)
  const expandedRooms = expandFloorBatches(input.floors, new Set(roomTypeIdByCode.keys()));
  const insertRoom = db.prepare(
    `INSERT INTO rooms (property_id, room_number, room_type_id, floor, hk_status, fo_status, is_active)
     VALUES (?, ?, ?, ?, 'INSPECTED', 'VACANT', 1)`
  );
  for (const room of expandedRooms) {
    const rtId = roomTypeIdByCode.get(room.roomTypeCode);
    if (!rtId) {
      throw new Error(`INVALID_ROOM_TYPE: categorie ${room.roomTypeCode} introuvable.`);
    }
    insertRoom.run(propertyId, room.roomNumber, rtId, room.floor);
  }

  // Initial rate plans (BAR + BB if breakfast enabled or default)
  const insertRatePlan = db.prepare(
    `INSERT INTO rate_plans (property_id, code, name, includes_breakfast, allow_discount, is_active)
     VALUES (?, ?, ?, ?, 1, 1)`
  );
  insertRatePlan.run(propertyId, 'BAR', 'Tarif Flexible (BAR)', 0);
  if (input.enabledServices.includes('breakfast')) {
    insertRatePlan.run(propertyId, 'BB', 'Chambre + Petit-Déjeuner', 1);
  }

  // Grant access in user_properties to actor + all active ADMIN/MANAGER accounts
  const linkUser = db.prepare(
    `INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (?, ?, ?)`
  );
  const users = db
    .prepare(`SELECT id, role FROM users WHERE is_active = 1`)
    .all() as Array<{ id: number; role: string }>;
  for (const u of users) {
    if (u.id === actorUserId || u.role === 'ADMIN' || u.role === 'MANAGER') {
      linkUser.run(u.id, propertyId, u.role);
    }
  }

  // Ensure per-property security policy exists (avoids missing-policy error in Morning Brief R2)
  const policyCols = db
    .prepare(`PRAGMA table_info(hotel_security_policy)`)
    .all() as Array<{ name: string }>;
  if (policyCols.some((c) => c.name === 'property_id')) {
    const existingPolicy = db
      .prepare(`SELECT id FROM hotel_security_policy WHERE property_id = ?`)
      .get(propertyId);
    if (!existingPolicy) {
      db.prepare(
        `INSERT INTO hotel_security_policy (
           property_id, manager_pin_hash, reception_max_discount_pct,
           reception_max_cashout_minor, reception_daily_cashout_limit_minor, blind_cashier_closing
         ) VALUES (?, NULL, 0, 200000, 500000, 1)`
      ).run(propertyId);
    }
  }

  return {
    propertyId,
    code,
    name: input.name,
    roomsCreated: expandedRooms.length,
    roomTypesCreated: input.roomTypes.length,
  };
}

export function completeOnboardingAtomic(
  db: DatabaseSync,
  rawBody: unknown,
  actorUserId: number
): {
  organizationId: number;
  organizationName: string;
  mode: 'SINGLE' | 'MULTI';
  activePropertyId: number;
  createdProperties: Array<{
    propertyId: number;
    code: string;
    name: string;
    roomsCreated: number;
    roomTypesCreated: number;
  }>;
} {
  const payload = validateOnboardingPayload(rawBody);
  const existingState = db
    .prepare(`SELECT current_business_date, COALESCE(onboarding_pending, 0) AS onboarding_pending FROM hotel_state WHERE id = 1`)
    .get() as { current_business_date: string; onboarding_pending: number } | undefined;

  const businessDate = payload.businessDate ?? existingState?.current_business_date ?? todayAlgiersIso();

  return withTransaction(db, () => {
    const orgRow = db.prepare(`SELECT id FROM organizations ORDER BY id ASC LIMIT 1`).get() as
      | { id: number }
      | undefined;

    let organizationId: number;
    if (orgRow) {
      organizationId = orgRow.id;
      db.prepare(`UPDATE organizations SET name = ?, mode = ? WHERE id = ?`).run(
        payload.organizationName,
        payload.mode,
        organizationId
      );
    } else {
      const ins = db
        .prepare(`INSERT INTO organizations (name, mode) VALUES (?, ?)`)
        .run(payload.organizationName, payload.mode);
      organizationId = Number(ins.lastInsertRowid);
    }

    // Retire bootstrap demo/placeholder property when finishing onboarding or when placeholder has 0 rooms
    const existingPropRooms = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM rooms r
         JOIN properties p ON p.id = r.property_id
         WHERE p.organization_id = ? AND p.is_active = 1`
      )
      .get(organizationId) as { cnt: number };

    if (existingState?.onboarding_pending === 1 || existingPropRooms.cnt === 0) {
      db.prepare(`UPDATE properties SET is_active = 0 WHERE organization_id = ?`).run(organizationId);
    }

    const createdProperties = payload.properties.map((propInput) =>
      insertSinglePropertyAtomic(db, organizationId, propInput, businessDate, actorUserId)
    );

    const primary = createdProperties[0];
    if (!existingState) {
      db.prepare(
        `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date, structure_mode, onboarding_pending, active_property_id)
         VALUES (1, ?, ?, ?, ?, 0, ?)`
      ).run(
        primary.name,
        payload.properties[0].currencyCode,
        businessDate,
        payload.mode,
        primary.propertyId
      );
    } else {
      db.prepare(
        `UPDATE hotel_state
         SET hotel_name = ?, currency_code = ?, current_business_date = ?,
             structure_mode = ?, onboarding_pending = 0, active_property_id = ?,
             updated_at = datetime('now')
         WHERE id = 1`
      ).run(
        primary.name,
        payload.properties[0].currencyCode,
        businessDate,
        payload.mode,
        primary.propertyId
      );
    }

    // Ensure transaction codes exist for clean non-seeded DBs
    const tcCount = db.prepare(`SELECT COUNT(*) AS cnt FROM transaction_codes`).get() as { cnt: number };
    if (tcCount.cnt === 0) {
      db.prepare(
        `INSERT INTO transaction_codes (code, label, category, default_tax_bps, is_system_only) VALUES
          ('ROOM', 'Hebergement Nuitee', 'CHARGE', 900, 1),
          ('TVA9', 'TVA Hebergement 9%', 'TAX', 0, 1),
          ('BKF', 'Petit-Dejeuner Buffet', 'CHARGE', 0, 0),
          ('REST', 'Restaurant & Room Service', 'CHARGE', 0, 0),
          ('LND', 'Blanchisserie Express', 'CHARGE', 0, 0),
          ('CONF', 'Salles & Conferences', 'CHARGE', 0, 0),
          ('CASH', 'Especes DZD', 'PAYMENT', 0, 0),
          ('CARD', 'Carte CIB / Edahabia', 'PAYMENT', 0, 0),
          ('WIRE', 'Virement Bancaire', 'PAYMENT', 0, 0),
          ('ADJ', 'Ajustement / Annulation', 'ADJUSTMENT', 0, 0)`
      ).run();
    }

    insertAuditLog(db, {
      entityType: 'organizations',
      entityId: organizationId,
      action: 'ONBOARDING_COMPLETED',
      userId: actorUserId,
      payload: {
        mode: payload.mode,
        organizationName: payload.organizationName,
        propertyIds: createdProperties.map((p) => p.propertyId),
        totalRooms: createdProperties.reduce((acc, p) => acc + p.roomsCreated, 0),
      },
    });

    return {
      organizationId,
      organizationName: payload.organizationName,
      mode: payload.mode,
      activePropertyId: primary.propertyId,
      createdProperties,
    };
  });
}

export function addPropertyAndPromoteToMulti(
  db: DatabaseSync,
  rawBody: unknown,
  actorUserId: number
): {
  created: { propertyId: number; code: string; name: string; roomsCreated: number; roomTypesCreated: number };
  structureMode: 'SINGLE' | 'MULTI';
} {
  const propInput = validatePropertyInput(rawBody, 0);
  const state = readHotelStateSummary(db);

  return withTransaction(db, () => {
    const orgRow = db.prepare(`SELECT id FROM organizations ORDER BY id ASC LIMIT 1`).get() as
      | { id: number }
      | undefined;
    const organizationId = orgRow?.id ?? 1;

    const created = insertSinglePropertyAtomic(
      db,
      organizationId,
      propInput,
      state.currentBusinessDate,
      actorUserId
    );

    const activeCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM properties WHERE organization_id = ? AND is_active = 1`)
      .get(organizationId) as { cnt: number };

    const nextMode: 'SINGLE' | 'MULTI' = activeCount.cnt > 1 ? 'MULTI' : 'SINGLE';
    db.prepare(`UPDATE organizations SET mode = ? WHERE id = ?`).run(nextMode, organizationId);
    db.prepare(`UPDATE hotel_state SET structure_mode = ?, updated_at = datetime('now') WHERE id = 1`).run(
      nextMode
    );

    insertAuditLog(db, {
      entityType: 'properties',
      entityId: created.propertyId,
      action: 'PROPERTY_ADDED',
      userId: actorUserId,
      payload: {
        code: created.code,
        name: created.name,
        roomsCreated: created.roomsCreated,
        promotedMode: nextMode,
      },
    });

    return { created, structureMode: nextMode };
  });
}

export function createOnboardingRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);

  router.post(
    '/onboarding/complete',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const result = completeOnboardingAtomic(db, req.body, req.actor!.userId);
        res.status(201).json({
          ...result,
          organization: listOrganizationProperties(db, req.actor!.userId),
          hotelState: readHotelStateSummary(db),
        });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.post(
    '/core/properties',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const result = addPropertyAndPromoteToMulti(db, req.body, req.actor!.userId);
        res.status(201).json({
          created: result.created,
          ...listOrganizationProperties(db, req.actor!.userId),
          hotelState: readHotelStateSummary(db),
        });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
