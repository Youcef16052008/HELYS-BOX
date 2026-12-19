import type { DatabaseSync } from 'node:sqlite';
import {
  buildDefaultFlagMap,
  isFlagEffectiveOnDate,
  isRegulatoryFlagKey,
  REGULATORY_FLAG_DEFINITIONS,
} from '../../core/fiscal/feature-flags.ts';
import type {
  PropertyFlagMap,
  PropertyFlagState,
  RegulatoryFlagKey,
} from '../../core/fiscal/feature-flags.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

interface RawFlagRow {
  property_id: number;
  flag_key: string;
  enabled: number;
  effective_from: string | null;
  config_json: string;
  updated_by: number | null;
  updated_at: string;
}

function safeParseConfig(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function loadPropertyFeatureFlags(db: DatabaseSync, propertyId: number): PropertyFlagMap {
  const map = buildDefaultFlagMap();
  if (!hasTable(db, 'property_feature_flags')) return map;

  const rows = db
    .prepare(
      `SELECT property_id, flag_key, enabled, effective_from, config_json, updated_by, updated_at
       FROM property_feature_flags
       WHERE property_id = ?`
    )
    .all(propertyId) as unknown as RawFlagRow[];

  for (const row of rows) {
    if (!isRegulatoryFlagKey(row.flag_key)) continue;
    map[row.flag_key] = {
      key: row.flag_key,
      enabled: row.enabled === 1,
      effectiveFrom: row.effective_from,
      config: { ...map[row.flag_key].config, ...safeParseConfig(row.config_json) },
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
  }
  return map;
}

export function listPropertyFlagsWithMeta(db: DatabaseSync, propertyId: number) {
  const map = loadPropertyFeatureFlags(db, propertyId);
  return REGULATORY_FLAG_DEFINITIONS.map((def) => ({
    ...def,
    ...map[def.key],
  }));
}

export function isPropertyFlagActive(
  db: DatabaseSync,
  propertyId: number,
  key: RegulatoryFlagKey,
  businessDate?: string
): boolean {
  const map = loadPropertyFeatureFlags(db, propertyId);
  return isFlagEffectiveOnDate(map[key], businessDate);
}

export interface PatchPropertyFlagInput {
  readonly key: string;
  readonly enabled: boolean;
  readonly effectiveFrom?: string | null;
  readonly config?: Record<string, unknown>;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function updatePropertyFeatureFlags(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly actorUserId: number;
    readonly updates: readonly PatchPropertyFlagInput[];
    readonly now?: Date;
  }
): PropertyFlagMap {
  if (!hasTable(db, 'property_feature_flags')) {
    throw new Error('MIGRATION_REQUIRED: table property_feature_flags absente.');
  }
  if (params.updates.length === 0) {
    throw new Error('INVALID_PARAM: aucune mise a jour de flag fournie.');
  }

  return withTransaction(db, () => {
    const current = loadPropertyFeatureFlags(db, params.propertyId);
    const updatedAt = nowAlgiersIso(params.now);

    const stmt = db.prepare(`
      INSERT INTO property_feature_flags (
        property_id, flag_key, enabled, effective_from, config_json, updated_by, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(property_id, flag_key) DO UPDATE SET
        enabled = excluded.enabled,
        effective_from = excluded.effective_from,
        config_json = excluded.config_json,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);

    const applied: Array<{
      key: RegulatoryFlagKey;
      enabled: boolean;
      effectiveFrom: string | null;
      config: Record<string, unknown>;
    }> = [];

    for (const u of params.updates) {
      if (!isRegulatoryFlagKey(u.key)) {
        throw new Error(`INVALID_FLAG_KEY: cle de flag inconnue (${u.key}).`);
      }
      const prev: PropertyFlagState = current[u.key];
      const effectiveFrom =
        u.effectiveFrom === undefined
          ? prev.effectiveFrom
          : u.effectiveFrom === null || u.effectiveFrom.trim() === ''
            ? null
            : u.effectiveFrom.trim();
      if (effectiveFrom !== null && !ISO_DATE_RE.test(effectiveFrom)) {
        throw new Error(`INVALID_DATE: effectiveFrom invalide (${effectiveFrom}).`);
      }
      const mergedConfig: Record<string, unknown> = {
        ...prev.config,
        ...(u.config && typeof u.config === 'object' && !Array.isArray(u.config) ? u.config : {}),
      };
      stmt.run(
        params.propertyId,
        u.key,
        u.enabled ? 1 : 0,
        effectiveFrom,
        JSON.stringify(mergedConfig),
        params.actorUserId,
        updatedAt
      );
      applied.push({ key: u.key, enabled: Boolean(u.enabled), effectiveFrom, config: mergedConfig });
    }

    insertAuditLog(db, {
      propertyId: params.propertyId,
      entityType: 'property_feature_flags',
      entityId: params.propertyId,
      action: 'PROPERTY_FLAGS_UPDATED',
      userId: params.actorUserId,
      payload: { updates: applied },
    });

    return loadPropertyFeatureFlags(db, params.propertyId);
  });
}
