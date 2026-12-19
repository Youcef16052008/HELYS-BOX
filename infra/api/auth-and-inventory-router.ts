import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  getPropertyFiscalContext,
  hasColumn,
  insertAuditLog,
  resolveAuthorizedPropertyId,
  resolveReservationPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import { getNightlyAvailability } from '../inventory/availability-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { updateProfile } from '../inventory/profile-service.ts';
import { cancelReservation, movePreblock } from '../inventory/preblock-service.ts';
import {
  createAuthMiddleware,
  createSessionAuthRouter,
  createSessionSigner,
  sendApiError,
} from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { readHotelStateSummary } from './auth-extensions.ts';
import { detectForeignOccupantNationality } from '../operations/occupants-service.ts';
import { isSandboxModeEnabled } from '../db/sandbox-runtime.ts';
import {
  listOrganizationProperties,
  readOpenCashierShiftSummary,
} from './user-preferences-router.ts';

export { createSessionSigner };

export function createAuthAndInventoryRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);

  router.use(createSessionAuthRouter(db, signer));

  const resolveHeaderOrParamProp = (req: AuthedRequest, explicitRaw?: unknown): number => {
    const raw = explicitRaw ?? req.header('x-property-id');
    const parsed = raw !== undefined && raw !== null && String(raw).trim() !== '' ? Number(raw) : undefined;
    if (parsed !== undefined && (!Number.isSafeInteger(parsed) || parsed <= 0)) {
      throw new Error('INVALID_PARAM: propertyId doit etre un entier positif.');
    }
    return resolveAuthorizedPropertyId(db, req.actor!.userId, parsed);
  };

  router.get('/core/bootstrap', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const hotel = readHotelStateSummary(db);
      const orgProps = listOrganizationProperties(db, req.actor!.userId);
      const propId = resolveHeaderOrParamProp(req, req.query.propertyId);
      const fiscalCtx = getPropertyFiscalContext(db, propId);
      const activeCashierShift = readOpenCashierShiftSummary(db, propId);
      const isHk = req.actor!.role === 'HOUSEKEEPING';

    const roomTypes = db
      .prepare(
        `SELECT id, code, name, max_adults, max_children, base_rate_minor
         FROM room_types WHERE property_id = ? ORDER BY id ASC`
      )
      .all(propId) as Array<{
      id: number;
      code: string;
      name: string;
      max_adults: number;
      max_children: number;
      base_rate_minor: number;
    }>;

    const rooms = db
      .prepare(
        `SELECT r.id, r.room_number, r.room_type_id, rt.code AS room_type_code, r.floor, r.hk_status, r.fo_status
         FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
         WHERE r.property_id = ? AND r.is_active = 1 ORDER BY r.room_number ASC`
      )
      .all(propId) as Array<{
      id: number;
      room_number: string;
      room_type_id: number;
      room_type_code: string;
      floor: string | null;
      hk_status: string;
      fo_status: string;
    }>;

    const ratePlans = isHk
      ? []
      : (db
          .prepare(
            `SELECT id, code, name, includes_breakfast
             FROM rate_plans WHERE property_id = ? AND is_active = 1 ORDER BY id ASC`
          )
          .all(propId) as Array<{
          id: number;
          code: string;
          name: string;
          includes_breakfast: number;
        }>);

    const txCodes = isHk
      ? []
      : (db
          .prepare(`SELECT id, code, label, category, default_tax_bps, is_system_only FROM transaction_codes ORDER BY id ASC`)
          .all() as Array<{
          id: number;
          code: string;
          label: string;
          category: string;
          default_tax_bps: number;
          is_system_only: number;
        }>);

    const profiles = isHk
      ? []
      : (db
          .prepare(
            `SELECT id, profile_type, last_name, first_name, phone, vip_level, direct_bill_enabled, ar_account_no
             FROM profiles ORDER BY profile_type ASC, last_name ASC`
          )
          .all() as Array<{
          id: number;
          profile_type: string;
          last_name: string;
          first_name: string | null;
          phone: string | null;
          vip_level: string;
          direct_bill_enabled: number;
          ar_account_no: string | null;
        }>);

      const activeProp = orgProps.properties.find((p) => p.id === propId);

      res.json({
        sandboxMode: isSandboxModeEnabled(),
        hotelState: {
          hotelName: activeProp?.name || hotel.hotelName,
          currencyCode: fiscalCtx.currencyCode || hotel.currencyCode,
          currentBusinessDate: activeProp?.currentBusinessDate || hotel.currentBusinessDate,
          structureMode: hotel.structureMode,
          onboardingPending: hotel.onboardingPending,
          taxRegime: fiscalCtx.taxRegime,
          touristTaxMinor: fiscalCtx.touristTaxMinor,
        },
        organization: {
          structureMode: orgProps.structureMode,
          activePropertyId: propId,
          properties: orgProps.properties.map((p) => ({
            ...p,
            isActive: p.id === propId,
          })),
        },
        activeCashierShift,
      roomTypes: roomTypes.map((rt) => ({
        id: rt.id,
        code: rt.code,
        name: rt.name,
        maxAdults: rt.max_adults,
        maxChildren: rt.max_children,
        baseRateMinor: isHk ? 0 : rt.base_rate_minor,
      })),
      rooms: rooms.map((r) => ({
        id: r.id,
        roomNumber: r.room_number,
        roomTypeId: r.room_type_id,
        roomTypeCode: r.room_type_code,
        floor: r.floor,
        hkStatus: r.hk_status,
        foStatus: r.fo_status,
      })),
      ratePlans: ratePlans.map((rp) => ({
        id: rp.id,
        code: rp.code,
        name: rp.name,
        includesBreakfast: rp.includes_breakfast === 1,
      })),
      transactionCodes: txCodes.map((tc) => ({
        id: tc.id,
        code: tc.code,
        label: tc.label,
        category: tc.category,
        defaultTaxBps: tc.default_tax_bps,
        isSystemOnly: tc.is_system_only === 1,
      })),
      profiles: profiles.map((p) => ({
        id: p.id,
        profileType: p.profile_type,
        lastName: p.last_name,
        firstName: p.first_name,
        phone: p.phone,
        vipLevel: p.vip_level,
        directBillEnabled: p.direct_bill_enabled === 1,
        arAccountNo: p.ar_account_no,
      })),
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  const INV_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const INV_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

  router.get('/inventory/availability', requireAuth, requireRoles(...INV_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propId = resolveHeaderOrParamProp(req, req.query.propertyId);
      const bdate = getCurrentBusinessDate(db, propId);
      const startDate = typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : bdate;
      const endDate = typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : startDate;
      const roomTypeId = req.query.roomTypeId ? Number(req.query.roomTypeId) : undefined;
      res.json({
        sandboxMode: isSandboxModeEnabled(),
        availability: getNightlyAvailability(db, { propertyId: propId, startDate, endDate, roomTypeId }),
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/inventory/reservations', requireAuth, requireRoles(...INV_READ), (req: AuthedRequest, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const propId = resolveHeaderOrParamProp(req, req.query.propertyId);
      const hasPoliceDeclared = hasColumn(db, 'reservations', 'police_declared_at');
      const hasMealPlan = hasColumn(db, 'reservations', 'meal_plan_code');
      const rows = db
        .prepare(
          `SELECT r.id, r.confirmation_no, r.status, r.arrival_date, r.departure_date, r.is_day_use,
                  r.adults, r.children, r.room_type_id, rt.code AS room_type_code, r.room_id, rm.room_number,
                  r.payment_method, r.no_post_flag, r.queue_entered_at, r.eta,
                  r.checked_in_at, ${hasPoliceDeclared ? 'r.police_declared_at' : 'NULL AS police_declared_at'},
                  ${hasMealPlan ? "COALESCE(r.meal_plan_code, 'RO')" : "'RO'"} AS meal_plan_code,
                  ${hasMealPlan ? 'COALESCE(r.unmapped_rate_flag, 0)' : '0'} AS unmapped_rate_flag,
                  COALESCE(r.do_not_move, r.is_room_locked, 0) AS do_not_move,
                  r.hold_expires_at, COALESCE(r.is_open_folio, 0) AS is_open_folio,
                  TRIM(COALESCE(g.first_name, '') || ' ' || g.last_name) AS guest_name,
                  g.nationality AS guest_nationality,
                  g.vip_level, c.last_name AS company_name,
                  COALESCE((SELECT SUM(rn.rate_minor) FROM reservation_nights rn WHERE rn.reservation_id = r.id AND rn.status != 'CANCELLED'), 0) AS est_room_total_minor,
                  COALESCE((SELECT SUM(le.amount_minor) FROM folios f JOIN folio_windows fw ON fw.folio_id = f.id JOIN ledger_entries le ON le.folio_window_id = fw.id WHERE f.reservation_id = r.id), 0) AS folio_balance_minor
           FROM reservations r
           JOIN profiles g ON g.id = r.guest_profile_id
           JOIN room_types rt ON rt.id = r.room_type_id
           LEFT JOIN rooms rm ON rm.id = r.room_id
           LEFT JOIN profiles c ON c.id = r.company_profile_id
           WHERE r.property_id = ? AND (? IS NULL OR r.status = ?)
           ORDER BY r.arrival_date ASC, r.id DESC`
        )
        .all(propId, status, status) as Array<{
        id: number;
        confirmation_no: string;
        status: string;
        arrival_date: string;
        departure_date: string;
        is_day_use: number;
        adults: number;
        children: number;
        room_type_id: number;
        room_type_code: string;
        room_id: number | null;
        room_number: string | null;
        payment_method: string;
        no_post_flag: number;
        queue_entered_at: string | null;
        eta: string | null;
        checked_in_at: string | null;
        police_declared_at: string | null;
        meal_plan_code: string;
        unmapped_rate_flag: number;
        do_not_move: number;
        hold_expires_at: string | null;
        is_open_folio: number;
        guest_name: string;
        guest_nationality: string | null;
        vip_level: string;
        company_name: string | null;
        est_room_total_minor: number;
        folio_balance_minor: number;
      }>;

      const filtered = q
        ? rows.filter(
            (r) =>
              r.confirmation_no.toLowerCase().includes(q) ||
              r.guest_name.toLowerCase().includes(q) ||
              (r.room_number ?? '').toLowerCase().includes(q)
          )
        : rows;

      res.json({
        sandboxMode: isSandboxModeEnabled(),
        reservations: filtered.map((r) => ({
          id: r.id,
          confirmationNo: r.confirmation_no,
          status: r.status,
          arrivalDate: r.arrival_date,
          departureDate: r.departure_date,
          isDayUse: r.is_day_use === 1,
          adults: r.adults,
          children: r.children,
          roomTypeId: r.room_type_id,
          roomTypeCode: r.room_type_code,
          roomId: r.room_id,
          roomNumber: r.room_number,
          paymentMethod: r.payment_method,
          noPostFlag: r.no_post_flag === 1,
          queueEnteredAt: r.queue_entered_at,
          eta: r.eta,
          doNotMove: r.do_not_move === 1,
          holdExpiresAt: r.hold_expires_at,
          isOpenFolio: r.is_open_folio === 1,
          guestName: r.guest_name,
          nationality:
            detectForeignOccupantNationality(db, r.id, r.guest_nationality) ?? r.guest_nationality,
          checkedInAt: r.checked_in_at,
          policeDeclaredAt: r.police_declared_at,
          mealPlanCode: r.meal_plan_code,
          unmappedRateFlag: r.unmapped_rate_flag === 1,
          vipLevel: r.vip_level,
          companyName: r.company_name,
          estRoomTotalMinor: r.est_room_total_minor,
          folioBalanceMinor: r.folio_balance_minor,
        })),
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/inventory/profiles', requireAuth, requireRoles(...INV_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const lastName = String(req.body?.lastName ?? '').trim();
      if (!lastName) throw new Error('INVALID_NAME: nom obligatoire.');
      const profileType = req.body?.profileType === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL';
      const created = withTransaction(db, () => {
        const ins = db
          .prepare(
            `INSERT INTO profiles (profile_type, last_name, first_name, phone, email, direct_bill_enabled)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            profileType,
            lastName,
            req.body?.firstName ? String(req.body.firstName).trim() : null,
            req.body?.phone ? String(req.body.phone).trim() : null,
            req.body?.email ? String(req.body.email).trim() : null,
            req.body?.directBillEnabled ? 1 : 0
          );
        const id = Number(ins.lastInsertRowid);
        insertAuditLog(db, {
          entityType: 'profiles',
          entityId: id,
          action: 'PROFILE_CREATE',
          userId: req.actor!.userId,
          payload: { profileType, lastName },
        });
        return { id, profileType, lastName, firstName: req.body?.firstName ?? null };
      });
      res.status(201).json(created);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch('/inventory/profiles/:id', requireAuth, requireRoles(...INV_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const profileId = Number(req.params.id);
      const propertyId = resolveHeaderOrParamProp(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const updated = updateProfile(db, {
        profileId,
        propertyId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        lastName: b.lastName !== undefined ? String(b.lastName) : undefined,
        firstName: b.firstName !== undefined ? (b.firstName ? String(b.firstName) : null) : undefined,
        phone: b.phone !== undefined ? (b.phone ? String(b.phone) : null) : undefined,
        email: b.email !== undefined ? (b.email ? String(b.email) : null) : undefined,
        taxId: b.taxId !== undefined ? (b.taxId ? String(b.taxId) : null) : undefined,
        nis: b.nis !== undefined ? (b.nis ? String(b.nis) : null) : undefined,
        rc: b.rc !== undefined ? (b.rc ? String(b.rc) : null) : undefined,
        ai: b.ai !== undefined ? (b.ai ? String(b.ai) : null) : undefined,
        directBillEnabled: b.directBillEnabled !== undefined ? Boolean(b.directBillEnabled) : undefined,
        creditLimitMinor: b.creditLimitMinor !== undefined ? Number(b.creditLimitMinor) : undefined,
        isRestricted: b.isRestricted !== undefined ? Boolean(b.isRestricted) : undefined,
      });
      res.json({
        sandboxMode: isSandboxModeEnabled(), profile: updated });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/inventory/reservations', requireAuth, requireRoles(...INV_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propId = resolveHeaderOrParamProp(req, req.body?.propertyId);
      const result = createReservation(db, {
        propertyId: propId,
        guestProfileId: Number(req.body?.guestProfileId),
        companyProfileId: req.body?.companyProfileId ? Number(req.body.companyProfileId) : null,
        arrivalDate: String(req.body?.arrivalDate ?? ''),
        departureDate: String(req.body?.departureDate ?? ''),
        isDayUse: Boolean(req.body?.isDayUse),
        adults: Number(req.body?.adults ?? 1),
        children: Number(req.body?.children ?? 0),
        roomTypeId: Number(req.body?.roomTypeId),
        rtcRoomTypeId: req.body?.rtcRoomTypeId ? Number(req.body.rtcRoomTypeId) : undefined,
        roomId: req.body?.roomId ? Number(req.body.roomId) : null,
        ratePlanId: Number(req.body?.ratePlanId ?? 1),
        paymentMethod: req.body?.paymentMethod ?? 'CASH',
        eta: req.body?.eta ?? null,
        createdByUserId: req.actor!.userId,
      });
      if (hasColumn(db, 'reservations', 'meal_plan_code')) {
        const rpRow = db
          .prepare(`SELECT includes_breakfast FROM rate_plans WHERE id = ?`)
          .get(Number(req.body?.ratePlanId ?? 1)) as { includes_breakfast: number } | undefined;
        const includesBkf = rpRow?.includes_breakfast === 1;
        const rawMeal = req.body?.mealPlanCode !== undefined ? String(req.body.mealPlanCode).trim().toUpperCase() : '';
        let mealPlanCode = ['RO', 'BB', 'HB', 'FB', 'AI'].includes(rawMeal) ? rawMeal : includesBkf ? 'BB' : 'RO';
        if (includesBkf && mealPlanCode === 'RO') {
          mealPlanCode = 'BB';
        }
        db.prepare(
          `UPDATE reservations
           SET meal_plan_code = ?, meal_plan_prepaid = ?, unmapped_rate_flag = ?
           WHERE id = ?`
        ).run(
          mealPlanCode,
          req.body?.mealPlanPrepaid ? 1 : 0,
          req.body?.unmappedRateFlag ? 1 : 0,
          result.id
        );
      }
      res.status(201).json(result);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/inventory/reservations/:id/cancel', requireAuth, requireRoles(...INV_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = Number(req.params.id);
      resolveAuthorizedPropertyId(db, req.actor!.userId, resolveReservationPropertyId(db, reservationId));
      const result = cancelReservation(db, {
        reservationId,
        reason: String(req.body?.reason ?? 'Annulation client'),
        actorUserId: req.actor!.userId,
      });
      res.json(result);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/inventory/reservations/:id/move-preblock', requireAuth, requireRoles(...INV_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = Number(req.params.id);
      resolveAuthorizedPropertyId(db, req.actor!.userId, resolveReservationPropertyId(db, reservationId));

      // MOVE_PREBLOCK attend un identifiant de chambre (rooms.id). Le UI peut envoyer
      // targetRoomId (canonique) ou targetRoomName (numéro de chambre) : on normalise
      // ici pour ne jamais transmettre un nom ou undefined au service.
      const body = req.body || {};
      const rawTargetId = body.targetRoomId ?? body.toRoomId;
      let targetRoomId = Number(rawTargetId);
      if (!Number.isSafeInteger(targetRoomId) || targetRoomId <= 0) {
        const rawName = body.targetRoomName ?? body.target_room;
        if (typeof rawName === 'string' && rawName.trim() !== '') {
          const row = db
            .prepare('SELECT id FROM rooms WHERE room_number = ? AND is_active = 1 LIMIT 1')
            .get(rawName.trim()) as { id: number } | undefined;
          if (!row) {
            res.status(404).json({ error: 'ROOM_NOT_FOUND', message: `Chambre introuvable : ${rawName}` });
            return;
          }
          targetRoomId = row.id;
        } else {
          res.status(400).json({
            error: 'INVALID_TARGET_ROOM',
            message: 'targetRoomId (ou targetRoomName) est requis.',
          });
          return;
        }
      }

      const result = movePreblock(db, {
        reservationId,
        toRoomId: targetRoomId,
        actorUserId: req.actor!.userId,
      });
      res.json(result);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  return router;
}
