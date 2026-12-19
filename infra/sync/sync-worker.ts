import type { DatabaseSync } from 'node:sqlite';
import {
  listPendingOutboxEvents,
  markOutboxEventsSynced,
  signSyncBatch,
} from './sync-outbox-service.ts';

export interface SyncWorkerConfig {
  readonly hubBaseUrl: string;
  readonly nodeId: string;
  readonly nodeSecret: string;
  readonly propertyId: number;
  readonly batchSize?: number;
  readonly maxRetries?: number;
  readonly fetchImpl?: typeof fetch;
}

export function computeBackoffMs(attempt: number, baseMs = 500, capMs = 60_000): number {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
}

/**
 * Exécute un cycle de synchronisation push par lots signé HMAC-SHA256
 * avec backoff exponentiel sur échec transitoire WAN.
 */
export async function runSyncPushCycle(db: DatabaseSync, cfg: SyncWorkerConfig) {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const batch = listPendingOutboxEvents(db, cfg.propertyId, cfg.batchSize ?? 50);
  if (batch.length === 0) {
    return { pushedCount: 0, attempts: 0 };
  }

  const rawBody = JSON.stringify({
    sourceNodeId: cfg.nodeId,
    propertyId: cfg.propertyId,
    events: batch,
  });
  const signature = signSyncBatch(rawBody, cfg.nodeSecret);
  const maxRetries = Math.max(1, cfg.maxRetries ?? 3);

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      const res = await fetchImpl(`${cfg.hubBaseUrl.replace(/\/+$/, '')}/api/v2/sync/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-helys-node-id': cfg.nodeId,
          'x-helys-sync-signature': signature,
        },
        body: rawBody,
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      const data = (await res.json()) as { appliedEventIds?: string[] };
      const ids = data.appliedEventIds ?? batch.map((e) => e.eventId);
      markOutboxEventsSynced(db, ids);
      return { pushedCount: ids.length, attempts: attempt + 1 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const upd = db.prepare(
        `UPDATE sync_outbox_events SET retry_count = retry_count + 1, last_error = ? WHERE event_id = ?`
      );
      for (const ev of batch) upd.run(msg, ev.eventId);
      if (attempt + 1 < maxRetries) {
        await new Promise((r) => setTimeout(r, computeBackoffMs(attempt, 10, 50)));
      }
    }
  }

  return { pushedCount: 0, attempts: maxRetries };
}
