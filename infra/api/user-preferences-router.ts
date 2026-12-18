import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { readHotelStateSummary } from './auth-extensions.ts';
import {
  ensureMultiPropertiesSeeded,
  listOrganizationProperties,
  readOpenCashierShiftSummary,
} from './property-context.ts';
export {
  ensureMultiPropertiesSeeded,
  listOrganizationProperties,
  readOpenCashierShiftSummary,
};
export type { PropertySummary } from './property-context.ts';

export type UiLayoutId =
  | 'classic'
  | 'obsidian-rail'
  | 'executive-topnav'
  | 'floating-dock'
  | 'reception-pro';
export type UiThemePref = 'dark' | 'light' | 'system';
export type UiColorPalette =
  | 'petrol-signature'
  | 'emerald-alabaster'
  | 'slate-mint'
  | 'graphite-sage'
  | 'pulse-lime'
  | 'monochrome';
export type UiLocale = 'fr' | 'ar' | 'en';
export type UiTextSize = 'standard' | 'comfort' | 'large';
export type UiDensity = 'standard' | 'compact';

export interface UserUiPreferences {
  readonly layout: UiLayoutId;
  readonly theme: UiThemePref;
  readonly colorPalette: UiColorPalette;
  readonly locale: UiLocale;
  readonly textSize: UiTextSize;
  readonly density: UiDensity;
}

export const DEFAULT_USER_UI_PREFERENCES: UserUiPreferences = {
  layout: 'classic',
  theme: 'dark',
  colorPalette: 'petrol-signature',
  locale: 'fr',
  textSize: 'standard',
  density: 'standard',
};

const VALID_LAYOUTS = new Set<UiLayoutId>([
  'classic',
  'obsidian-rail',
  'executive-topnav',
  'floating-dock',
  'reception-pro',
]);
const VALID_THEMES = new Set<UiThemePref>(['dark', 'light', 'system']);
const VALID_PALETTES = new Set<UiColorPalette>([
  'petrol-signature',
  'emerald-alabaster',
  'slate-mint',
  'graphite-sage',
  'pulse-lime',
  'monochrome',
]);
const VALID_LOCALES = new Set<UiLocale>(['fr', 'ar', 'en']);
const VALID_TEXT_SIZES = new Set<UiTextSize>(['standard', 'comfort', 'large']);
const VALID_DENSITIES = new Set<UiDensity>(['standard', 'compact']);

export function ensureUiPreferencesSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_ui_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      layout TEXT NOT NULL DEFAULT 'classic',
      theme TEXT NOT NULL DEFAULT 'dark',
      color_palette TEXT NOT NULL DEFAULT 'petrol-signature',
      locale TEXT NOT NULL DEFAULT 'fr',
      text_size TEXT NOT NULL DEFAULT 'standard',
      density TEXT NOT NULL DEFAULT 'standard',
      updated_at TEXT NOT NULL
    );
  `);
  const cols = db.prepare(`PRAGMA table_info(user_ui_preferences)`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'color_palette')) {
    db.exec(
      `ALTER TABLE user_ui_preferences ADD COLUMN color_palette TEXT NOT NULL DEFAULT 'petrol-signature'`
    );
  }
}

export function readUserPreferences(db: DatabaseSync, userId: number): UserUiPreferences {
  const row = db
    .prepare(
      `SELECT layout, theme, color_palette, locale, text_size, density
       FROM user_ui_preferences
       WHERE user_id = ?`
    )
    .get(userId) as
    | {
        layout: string;
        theme: string;
        color_palette?: string;
        locale: string;
        text_size: string;
        density: string;
      }
    | undefined;

  if (!row) return { ...DEFAULT_USER_UI_PREFERENCES };

  return {
    layout: VALID_LAYOUTS.has(row.layout as UiLayoutId)
      ? (row.layout as UiLayoutId)
      : DEFAULT_USER_UI_PREFERENCES.layout,
    theme: VALID_THEMES.has(row.theme as UiThemePref)
      ? (row.theme as UiThemePref)
      : DEFAULT_USER_UI_PREFERENCES.theme,
    colorPalette: VALID_PALETTES.has(row.color_palette as UiColorPalette)
      ? (row.color_palette as UiColorPalette)
      : DEFAULT_USER_UI_PREFERENCES.colorPalette,
    locale: VALID_LOCALES.has(row.locale as UiLocale)
      ? (row.locale as UiLocale)
      : DEFAULT_USER_UI_PREFERENCES.locale,
    textSize: VALID_TEXT_SIZES.has(row.text_size as UiTextSize)
      ? (row.text_size as UiTextSize)
      : DEFAULT_USER_UI_PREFERENCES.textSize,
    density: VALID_DENSITIES.has(row.density as UiDensity)
      ? (row.density as UiDensity)
      : DEFAULT_USER_UI_PREFERENCES.density,
  };
}

export function createUserPreferencesRouter(db: DatabaseSync, signer: SessionSigner): Router {
  ensureUiPreferencesSchema(db);
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);

  router.get('/auth/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    const preferences = readUserPreferences(db, req.actor!.userId);
    res.json({ preferences });
  });

  router.patch('/auth/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Partial<Record<keyof UserUiPreferences, unknown>>;
      const current = readUserPreferences(db, req.actor!.userId);

      const nextLayout =
        body.layout === undefined
          ? current.layout
          : typeof body.layout === 'string' && VALID_LAYOUTS.has(body.layout as UiLayoutId)
            ? (body.layout as UiLayoutId)
            : null;
      const nextTheme =
        body.theme === undefined
          ? current.theme
          : typeof body.theme === 'string' && VALID_THEMES.has(body.theme as UiThemePref)
            ? (body.theme as UiThemePref)
            : null;
      const nextPalette =
        body.colorPalette === undefined
          ? current.colorPalette
          : typeof body.colorPalette === 'string' && VALID_PALETTES.has(body.colorPalette as UiColorPalette)
            ? (body.colorPalette as UiColorPalette)
            : null;
      const nextLocale =
        body.locale === undefined
          ? current.locale
          : typeof body.locale === 'string' && VALID_LOCALES.has(body.locale as UiLocale)
            ? (body.locale as UiLocale)
            : null;
      const nextTextSize =
        body.textSize === undefined
          ? current.textSize
          : typeof body.textSize === 'string' && VALID_TEXT_SIZES.has(body.textSize as UiTextSize)
            ? (body.textSize as UiTextSize)
            : null;
      const nextDensity =
        body.density === undefined
          ? current.density
          : typeof body.density === 'string' && VALID_DENSITIES.has(body.density as UiDensity)
            ? (body.density as UiDensity)
            : null;

      if (!nextLayout || !nextTheme || !nextPalette || !nextLocale || !nextTextSize || !nextDensity) {
        res.status(400).json({ error: 'INVALID_PREFERENCES', message: 'Valeur de preference invalide.' });
        return;
      }

      const now = new Date().toISOString();
      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO user_ui_preferences (user_id, layout, theme, color_palette, locale, text_size, density, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             layout = excluded.layout,
             theme = excluded.theme,
             color_palette = excluded.color_palette,
             locale = excluded.locale,
             text_size = excluded.text_size,
             density = excluded.density,
             updated_at = excluded.updated_at`
        ).run(req.actor!.userId, nextLayout, nextTheme, nextPalette, nextLocale, nextTextSize, nextDensity, now);

        insertAuditLog(db, {
          entityType: 'user_ui_preferences',
          entityId: req.actor!.userId,
          action: 'USER_UI_PREFERENCES_UPDATED',
          userId: req.actor!.userId,
          payload: {
            layout: nextLayout,
            theme: nextTheme,
            colorPalette: nextPalette,
            locale: nextLocale,
            textSize: nextTextSize,
            density: nextDensity,
          },
        });
      });

      res.json({
        preferences: {
          layout: nextLayout,
          theme: nextTheme,
          colorPalette: nextPalette,
          locale: nextLocale,
          textSize: nextTextSize,
          density: nextDensity,
        },
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/core/properties', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json(listOrganizationProperties(db, req.actor!.userId));
  });

  router.post('/core/properties/select', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = Number((req.body as { propertyId?: unknown })?.propertyId);
      if (!Number.isSafeInteger(propertyId) || propertyId <= 0) {
        res.status(400).json({ error: 'INVALID_PROPERTY_ID', message: 'Identifiant etablissement invalide.' });
        return;
      }

      const org = listOrganizationProperties(db, req.actor!.userId);
      const target = org.properties.find((p) => p.id === propertyId);
      if (!target) {
        res.status(403).json({ error: 'PROPERTY_FORBIDDEN', message: 'Etablissement introuvable ou non autorise.' });
        return;
      }

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO user_active_property (user_id, property_id, updated_at)
           VALUES (?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET
             property_id = excluded.property_id,
             updated_at = excluded.updated_at`
        ).run(req.actor!.userId, propertyId);
        insertAuditLog(db, {
          entityType: 'properties',
          entityId: propertyId,
          action: 'ACTIVE_PROPERTY_SWITCHED',
          userId: req.actor!.userId,
          payload: { name: target.name },
        });
      });

      res.json({
        ...listOrganizationProperties(db, req.actor!.userId),
        hotelState: {
          ...readHotelStateSummary(db),
          hotelName: target.name,
          currentBusinessDate: target.currentBusinessDate,
        },
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch(
    '/core/organization-mode',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const mode = (req.body as { structureMode?: unknown })?.structureMode;
        if (mode !== 'SINGLE' && mode !== 'MULTI') {
          res.status(400).json({ error: 'INVALID_MODE', message: 'Mode structurel invalide (SINGLE ou MULTI).' });
          return;
        }

        withTransaction(db, () => {
          db.prepare(`UPDATE organizations SET mode = ? WHERE id = 1`).run(mode);
          db.prepare(`UPDATE hotel_state SET structure_mode = ? WHERE id = 1`).run(mode);
          if (mode === 'MULTI' && process.env.NODE_ENV === 'test' && process.env.HELYS_NO_TEST_MULTI_SEED !== '1') {
            ensureMultiPropertiesSeeded(db);
          }
          insertAuditLog(db, {
            entityType: 'organizations',
            entityId: 1,
            action: 'ORGANIZATION_MODE_UPDATED',
            userId: req.actor!.userId,
            payload: { structureMode: mode },
          });
        });

        res.json({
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
