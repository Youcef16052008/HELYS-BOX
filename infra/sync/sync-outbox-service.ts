import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { resolveSyncConflict } from '../../core/sync/conflict-resolver.ts';
import type { SyncStateSnapshot } from '../../core/sync/conflict-resolver.ts';

export interface OutboxEventRecord {
  readonly seqId: number;
  readonly eventId: string;
  readonly propertyId: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly payloadSha256: string;
  readonly createdAt: string;
  readonly syncedAt: string | null;
  readonly retryCount: number;
  readonly lastError: string | null;
}

/** Génère un identifiant triable chronologiquement proche UUIDv7. */
export function generateEventIdV7(nowMs: number = Date.now()): string {
  const tsHex = nowMs.toString(16).padStart(12, '0');
  const rand = randomBytes(10).toString('hex');
  return `${tsHex.slice(0, 8)}-${tsHex.slice(8, 12)}-7${rand.slice(0, 3)}-${rand.slice(3, 7)}-${rand.slice(7, 19)}`;
}

export function computePayloadSha256(payloadJson: string): string {
  return createHash('sha256').update(payloadJson, 'utf8').digest('hex');
}

export function signSyncBatch(rawBody: string, nodeSecret: string): string {
  return createHmac('sha256', nodeSecret).update(rawBody, 'utf8').digest('hex');
}

export function verifySyncBatchSignature(
  rawBody: string,
  signatureHeader: string,
  nodeSecret: string
): boolean {
  if (!rawBody || !signatureHeader || !nodeSecret) return false;
  const expected = signSyncBatch(rawBody, nodeSecret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function enqueueOutboxEvent(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly aggregateType: string;
    readonly aggregateId: string;
    readonly eventType: string;
    readonly idempotencyKey: string;
    readonly payload: Record<string, unknown>;
    readonly now?: Date;
  }
): OutboxEventRecord {
  const existing = db
    .prepare(
      `SELECT seq_id, event_id, property_id, aggregate_type, aggregate_id, event_type,
              idempotency_key, payload_json, payload_sha256, created_at, synced_at,
              retry_count, last_error
       FROM sync_outbox_events WHERE idempotency_key = ?`
    )
    .get(input.idempotencyKey) as
    | {
        seq_id: number;
        event_id: string;
        property_id: number;
        aggregate_type: string;
        aggregate_id: string;
        event_type: string;
        idempotency_key: string;
        payload_json: string;
        payload_sha256: string;
        created_at: string;
        synced_at: string | null;
        retry_count: number;
        last_error: string | null;
      }
    | undefined;
  if (existing) {
    return {
      seqId: existing.seq_id,
      eventId: existing.event_id,
      propertyId: existing.property_id,
      aggregateType: existing.aggregate_type,
      aggregateId: existing.aggregate_id,
      eventType: existing.event_type,
      idempotencyKey: existing.idempotency_key,
      payloadJson: existing.payload_json,
      payloadSha256: existing.payload_sha256,
      createdAt: existing.created_at,
      syncedAt: existing.synced_at,
      retryCount: existing.retry_count,
      lastError: existing.last_error,
    };
  }

  const now = input.now ?? new Date();
  const eventId = generateEventIdV7(now.getTime());
  const payloadJson = JSON.stringify(input.payload);
  const payloadSha256 = computePayloadSha256(payloadJson);
  const createdAt = nowAlgiersIso(now);

  const ins = db
    .prepare(
      `INSERT INTO sync_outbox_events (
         event_id, property_id, aggregate_type, aggregate_id, event_type,
         idempotency_key, payload_json, payload_sha256, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      eventId,
      input.propertyId,
      input.aggregateType,
      input.aggregateId,
      input.eventType,
      input.idempotencyKey,
      payloadJson,
      payloadSha256,
      createdAt
    );

  return {
    seqId: Number(ins.lastInsertRowid),
    eventId,
    propertyId: input.propertyId,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    eventType: input.eventType,
    idempotencyKey: input.idempotencyKey,
    payloadJson,
    payloadSha256,
    createdAt,
    syncedAt: null,
    retryCount: 0,
    lastError: null,
  };
}

export function listPendingOutboxEvents(
  db: DatabaseSync,
  propertyId: number,
  limit = 100
): OutboxEventRecord[] {
  const rows = db
    .prepare(
      `SELECT seq_id, event_id, property_id, aggregate_type, aggregate_id, event_type,
              idempotency_key, payload_json, payload_sha256, created_at, synced_at,
              retry_count, last_error
       FROM sync_outbox_events
       WHERE property_id = ? AND synced_at IS NULL
       ORDER BY seq_id ASC
       LIMIT ?`
    )
    .all(propertyId, limit) as Array<{
    seq_id: number;
    event_id: string;
    property_id: number;
    aggregate_type: string;
    aggregate_id: string;
    event_type: string;
    idempotency_key: string;
    payload_json: string;
    payload_sha256: string;
    created_at: string;
    synced_at: string | null;
    retry_count: number;
    last_error: string | null;
  }>;

  return rows.map((r) => ({
    seqId: r.seq_id,
    eventId: r.event_id,
    propertyId: r.property_id,
    aggregateType: r.aggregate_type,
    aggregateId: r.aggregate_id,
    eventType: r.event_type,
    idempotencyKey: r.idempotency_key,
    payloadJson: r.payload_json,
    payloadSha256: r.payload_sha256,
    createdAt: r.created_at,
    syncedAt: r.synced_at,
    retryCount: r.retry_count,
    lastError: r.last_error,
  }));
}

export function markOutboxEventsSynced(
  db: DatabaseSync,
  eventIds: readonly string[],
  now: Date = new Date()
): void {
  if (eventIds.length === 0) return;
  const ts = nowAlgiersIso(now);
  const stmt = db.prepare(`UPDATE sync_outbox_events SET synced_at = ?, last_error = NULL WHERE event_id = ?`);
  for (const id of eventIds) stmt.run(ts, id);
}

/**
 * Applique un lot d'événements entrants côté Hub avec idempotence stricte
 * (`sync_inbox_applied`), vérification d'intégrité SHA-256 et détection de conflits.
 */
export function applyIncomingSyncBatch(
  db: DatabaseSync,
  input: {
    readonly sourceNodeId: string;
    readonly events: readonly OutboxEventRecord[];
    readonly existingLocalSnapshots?: Readonly<Record<string, SyncStateSnapshot>>;
    readonly now?: Date;
  }
) {
  const appliedAt = nowAlgiersIso(input.now);
  let appliedCount = 0;
  let skippedDuplicateCount = 0;
  let conflictCount = 0;
  const appliedEventIds: string[] = [];

  for (const ev of input.events) {
    const computed = computePayloadSha256(ev.payloadJson);
    if (computed !== ev.payloadSha256) {
      throw new Error(`SYNC_SHA256_MISMATCH: empreinte corrompue pour event_id=${ev.eventId}.`);
    }

    const already = db
      .prepare(`SELECT 1 FROM sync_inbox_applied WHERE event_id = ?`)
      .get(ev.eventId);
    if (already) {
      skippedDuplicateCount += 1;
      appliedEventIds.push(ev.eventId);
      continue;
    }

    const key = `${ev.aggregateType}:${ev.aggregateId}`;
    const localSnap = input.existingLocalSnapshots?.[key];
    if (localSnap) {
      const parsed = JSON.parse(ev.payloadJson) as SyncStateSnapshot;
      const decision = resolveSyncConflict(ev.aggregateType, localSnap, {
        ...parsed,
        updatedAtIso: parsed.updatedAtIso ?? ev.createdAt,
      });
      if (decision.needsConflictTicket) {
        db.prepare(
          `INSERT INTO sync_conflicts (
             property_id, event_id, aggregate_type, aggregate_id,
             local_snapshot_json, remote_snapshot_json, resolution_strategy,
             status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
        ).run(
          ev.propertyId,
          ev.eventId,
          ev.aggregateType,
          ev.aggregateId,
          JSON.stringify(localSnap),
          ev.payloadJson,
          decision.strategy,
          appliedAt
        );
        conflictCount += 1;
      }
    }

    db.prepare(
      `INSERT INTO sync_inbox_applied (event_id, source_node_id, applied_at)
       VALUES (?, ?, ?)`
    ).run(ev.eventId, input.sourceNodeId, appliedAt);

    appliedCount += 1;
    appliedEventIds.push(ev.eventId);
  }

  return { appliedCount, skippedDuplicateCount, conflictCount, appliedEventIds };
}

export function getSyncStatusSummary(db: DatabaseSync, propertyId: number) {
  const pending = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM sync_outbox_events WHERE property_id = ? AND synced_at IS NULL`)
      .get(propertyId) as { cnt: number }
  ).cnt;
  const openConflicts = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE property_id = ? AND status = 'OPEN'`)
      .get(propertyId) as { cnt: number }
  ).cnt;
  const totalApplied = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM sync_inbox_applied`).get() as { cnt: number }
  ).cnt;

  const state: 'ONLINE_OK' | 'OFFLINE_QUEUED' | 'CONFLICT' =
    openConflicts > 0 ? 'CONFLICT' : pending > 0 ? 'OFFLINE_QUEUED' : 'ONLINE_OK';

  return { state, pendingEvents: pending, openConflicts, totalApplied };
}
