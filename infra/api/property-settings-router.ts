import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { hasColumn, insertAuditLog, resolveAuthorizedPropertyId, withTransaction } from '../inventory/db-tx.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import {
  listPropertyFlagsWithMeta,
  loadPropertyFeatureFlags,
  updatePropertyFeatureFlags,
} from '../fiscal/property-flags-service.ts';

export function createPropertySettingsRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  router.get('/core/properties/:id/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const requestedId = Number(req.params.id);
      const propertyId = resolveAuthorizedPropertyId(db, req.actor!.userId, requestedId);
      const hasRegime = hasColumn(db, 'properties', 'tax_regime');
      const row = db
        .prepare(
          `SELECT id, code, name, address, phone, email, nif, nis, rc, ai,
                  vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
                  checkin_time, checkout_time
                  ${hasRegime ? ", COALESCE(tax_regime, 'REEL') AS tax_regime" : ", 'REEL' AS tax_regime"}
           FROM properties WHERE id = ?`
        )
        .get(propertyId) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'PROPERTY_NOT_FOUND', message: 'Etablissement introuvable.' });
        return;
      }

      const hasRtProp = hasColumn(db, 'room_types', 'property_id');
      const roomTypes = (
        hasRtProp
          ? db
              .prepare(
                `SELECT id, code, name, max_adults, max_children, base_rate_minor
                 FROM room_types WHERE property_id = ? ORDER BY id ASC`
              )
              .all(propertyId)
          : db
              .prepare(
                `SELECT id, code, name, max_adults, max_children, base_rate_minor
                 FROM room_types ORDER BY id ASC`
              )
              .all()
      ) as Array<{
        id: number;
        code: string;
        name: string;
        max_adults: number;
        max_children: number;
        base_rate_minor: number;
      }>;

      res.json({
        property: {
          id: Number(row.id),
          code: String(row.code ?? ''),
          name: String(row.name ?? ''),
          address: String(row.address ?? ''),
          phone: String(row.phone ?? ''),
          email: String(row.email ?? ''),
          nif: String(row.nif ?? ''),
          nis: String(row.nis ?? ''),
          rc: String(row.rc ?? ''),
          ai: String(row.ai ?? ''),
          taxRegime: row.tax_regime === 'IFU' ? 'IFU' : 'REEL',
          vatAccommodationBps: Number(row.vat_accommodation_bps ?? 900),
          vatFbBps: Number(row.vat_fb_bps ?? 1900),
          touristTaxMinor: Number(row.tourist_tax_minor ?? 0),
          checkinTime: String(row.checkin_time ?? '14:00'),
          checkoutTime: String(row.checkout_time ?? '12:00'),
        },
        roomTypes: roomTypes.map((rt) => ({
          id: rt.id,
          code: rt.code,
          name: rt.name,
          maxAdults: rt.max_adults,
          maxChildren: rt.max_children,
          baseRateMinor: rt.base_rate_minor,
        })),
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch(
    '/core/properties/:id',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const requestedId = Number(req.params.id);
        const propertyId = resolveAuthorizedPropertyId(db, req.actor!.userId, requestedId);
        const b = (req.body ?? {}) as Record<string, unknown>;

        const taxRegime = b.taxRegime !== undefined ? String(b.taxRegime) : undefined;
        if (taxRegime !== undefined && taxRegime !== 'REEL' && taxRegime !== 'IFU') {
          res.status(400).json({ error: 'INVALID_TAX_REGIME', message: 'Regime fiscal invalide (REEL ou IFU).' });
          return;
        }

        const vatAccomm = b.vatAccommodationBps !== undefined ? Number(b.vatAccommodationBps) : undefined;
        const vatFb = b.vatFbBps !== undefined ? Number(b.vatFbBps) : undefined;
        const touristTax = b.touristTaxMinor !== undefined ? Number(b.touristTaxMinor) : undefined;

        if (
          (vatAccomm !== undefined && (!Number.isSafeInteger(vatAccomm) || vatAccomm < 0 || vatAccomm > 5000)) ||
          (vatFb !== undefined && (!Number.isSafeInteger(vatFb) || vatFb < 0 || vatFb > 5000)) ||
          (touristTax !== undefined && (!Number.isSafeInteger(touristTax) || touristTax < 0))
        ) {
          res.status(400).json({ error: 'INVALID_FISCAL_PARAM', message: 'Parametres TVA ou taxe de sejour invalides.' });
          return;
        }

        withTransaction(db, () => {
          const cur = db
            .prepare(
              `SELECT name, address, phone, email, nif, nis, rc, ai,
                      vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
                      checkin_time, checkout_time
               FROM properties WHERE id = ?`
            )
            .get(propertyId) as Record<string, unknown> | undefined;
          if (!cur) throw new Error('PROPERTY_NOT_FOUND: etablissement introuvable.');

          const nextName = b.name !== undefined ? String(b.name).trim() : String(cur.name);
          if (!nextName) throw new Error('INVALID_PROPERTY_NAME: nom commercial obligatoire.');

          const hasRegime = hasColumn(db, 'properties', 'tax_regime');
          const sql = `UPDATE properties
            SET name = ?, address = ?, phone = ?, email = ?,
                nif = ?, nis = ?, rc = ?, ai = ?,
                vat_accommodation_bps = ?, vat_fb_bps = ?, tourist_tax_minor = ?,
                checkin_time = ?, checkout_time = ?
                ${hasRegime && taxRegime ? ', tax_regime = ?' : ''}
            WHERE id = ?`;
          const args: Array<string | number> = [
            nextName,
            b.address !== undefined ? String(b.address).trim() : String(cur.address ?? ''),
            b.phone !== undefined ? String(b.phone).trim() : String(cur.phone ?? ''),
            b.email !== undefined ? String(b.email).trim() : String(cur.email ?? ''),
            b.nif !== undefined ? String(b.nif).trim() : String(cur.nif ?? ''),
            b.nis !== undefined ? String(b.nis).trim() : String(cur.nis ?? ''),
            b.rc !== undefined ? String(b.rc).trim() : String(cur.rc ?? ''),
            b.ai !== undefined ? String(b.ai).trim() : String(cur.ai ?? ''),
            vatAccomm ?? Number(cur.vat_accommodation_bps),
            vatFb ?? Number(cur.vat_fb_bps),
            touristTax ?? Number(cur.tourist_tax_minor),
            b.checkinTime !== undefined ? String(b.checkinTime).trim() : String(cur.checkin_time ?? '14:00'),
            b.checkoutTime !== undefined ? String(b.checkoutTime).trim() : String(cur.checkout_time ?? '12:00'),
          ];
          if (hasRegime && taxRegime) args.push(taxRegime);
          args.push(propertyId);
          db.prepare(sql).run(...args);

          if (propertyId === 1) {
            db.prepare(`UPDATE hotel_state SET hotel_name = ? WHERE id = 1`).run(nextName);
          }

          insertAuditLog(db, {
            propertyId,
            entityType: 'properties',
            entityId: propertyId,
            action: 'PROPERTY_SETTINGS_UPDATED',
            userId: req.actor!.userId,
            payload: { name: nextName, taxRegime, touristTaxMinor: touristTax },
          });
        });

        res.json({ ok: true, propertyId });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.patch(
    '/inventory/room-types/:id',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const roomTypeId = Number(req.params.id);
        const propertyId = resolveAuthorizedPropertyId(
          db,
          req.actor!.userId,
          req.header('x-property-id') ? Number(req.header('x-property-id')) : undefined
        );
        const b = (req.body ?? {}) as Record<string, unknown>;
        const baseRateMinor = b.baseRateMinor !== undefined ? Number(b.baseRateMinor) : undefined;
        if (baseRateMinor !== undefined && (!Number.isSafeInteger(baseRateMinor) || baseRateMinor < 0)) {
          res.status(400).json({ error: 'INVALID_BASE_RATE', message: 'Tarif invalide (centimes >= 0 requis).' });
          return;
        }

        withTransaction(db, () => {
          const hasRtProp = hasColumn(db, 'room_types', 'property_id');
          const cur = db
            .prepare(
              `SELECT id, name, base_rate_minor, max_adults, max_children${hasRtProp ? ', property_id' : ''}
               FROM room_types WHERE id = ?`
            )
            .get(roomTypeId) as
            | { id: number; name: string; base_rate_minor: number; max_adults: number; max_children: number; property_id?: number }
            | undefined;
          if (!cur) throw new Error('ROOM_TYPE_NOT_FOUND: categorie introuvable.');
          if (hasRtProp && (cur.property_id ?? 1) !== propertyId) {
            throw new Error('FORBIDDEN_PROPERTY_ACCESS: categorie hors etablissement actif.');
          }

          db.prepare(
            `UPDATE room_types SET name = ?, base_rate_minor = ?, max_adults = ?, max_children = ? WHERE id = ?`
          ).run(
            b.name !== undefined ? String(b.name).trim() : cur.name,
            baseRateMinor ?? cur.base_rate_minor,
            b.maxAdults !== undefined ? Number(b.maxAdults) : cur.max_adults,
            b.maxChildren !== undefined ? Number(b.maxChildren) : cur.max_children,
            roomTypeId
          );

          insertAuditLog(db, {
            propertyId,
            entityType: 'room_types',
            entityId: roomTypeId,
            action: 'ROOM_TYPE_UPDATED',
            userId: req.actor!.userId,
            payload: { baseRateMinor: baseRateMinor ?? cur.base_rate_minor },
          });
        });

        res.json({ ok: true, roomTypeId });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.get(
    '/core/properties/:id/flags',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveAuthorizedPropertyId(db, req.actor!.userId, Number(req.params.id));
        res.json({
          propertyId,
          flags: listPropertyFlagsWithMeta(db, propertyId),
          map: loadPropertyFeatureFlags(db, propertyId),
        });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.patch(
    '/core/properties/:id/flags',
    requireAuth,
    requireRoles('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveAuthorizedPropertyId(db, req.actor!.userId, Number(req.params.id));
        const body = (req.body ?? {}) as Record<string, unknown>;
        const updates = Array.isArray(body.updates)
          ? body.updates
          : body.key !== undefined
            ? [{ key: body.key, enabled: body.enabled, effectiveFrom: body.effectiveFrom, config: body.config }]
            : [];
        const map = updatePropertyFeatureFlags(db, {
          propertyId,
          actorUserId: req.actor!.userId,
          updates: updates.map((u) => {
            const item = (u ?? {}) as Record<string, unknown>;
            return {
              key: String(item.key ?? ''),
              enabled: Boolean(item.enabled),
              effectiveFrom:
                item.effectiveFrom === undefined
                  ? undefined
                  : item.effectiveFrom === null
                    ? null
                    : String(item.effectiveFrom),
              config:
                item.config && typeof item.config === 'object' && !Array.isArray(item.config)
                  ? (item.config as Record<string, unknown>)
                  : undefined,
            };
          }),
        });
        res.json({
          ok: true,
          propertyId,
          flags: listPropertyFlagsWithMeta(db, propertyId),
          map,
        });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
