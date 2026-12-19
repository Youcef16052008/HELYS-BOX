import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente v2.0-A — Tables de synchronisation Edge-to-Sovereign-Cloud
 * (ID-466, ID-467, ID-468, ID-471).
 */
export function applyV20SyncMigration(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_outbox_events (
      seq_id          INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id        TEXT NOT NULL UNIQUE,
      property_id     INTEGER NOT NULL,
      aggregate_type  TEXT NOT NULL,
      aggregate_id    TEXT NOT NULL,
      event_type      TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      payload_json    TEXT NOT NULL,
      payload_sha256  TEXT NOT NULL,
      created_at      TEXT NOT NULL,
      synced_at       TEXT,
      retry_count     INTEGER NOT NULL DEFAULT 0,
      last_error      TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending
      ON sync_outbox_events(property_id, synced_at, seq_id);

    CREATE TABLE IF NOT EXISTS sync_inbox_applied (
      event_id       TEXT PRIMARY KEY,
      source_node_id TEXT NOT NULL,
      applied_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id          INTEGER NOT NULL,
      event_id             TEXT NOT NULL,
      aggregate_type       TEXT NOT NULL,
      aggregate_id         TEXT NOT NULL,
      local_snapshot_json  TEXT NOT NULL,
      remote_snapshot_json TEXT NOT NULL,
      resolution_strategy  TEXT NOT NULL CHECK (resolution_strategy IN ('CRDT_LWW', 'QUOTA_GUARD', 'MANUAL_REVIEW')),
      status               TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
      resolved_by          INTEGER,
      resolved_at          TEXT,
      created_at           TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_open
      ON sync_conflicts(property_id, status);
  `);
}
