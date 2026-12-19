import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { PostgresDbAdapter, resolveActiveDbEngine } from './postgres-adapter.ts';
import type { PgClientLike, PgPoolLike } from './postgres-adapter.ts';

const PG_MIGRATIONS_DIR = resolve(process.cwd(), 'infra/db/pg-migrations');

describe('Parité SQLite / PostgreSQL (v2.0-A)', () => {
  it('valide statiquement les migrations SQL PostgreSQL (BIGINT, RLS, triggers d immutabilité)', () => {
    const schemaSql = readFileSync(resolve(PG_MIGRATIONS_DIR, '001_enterprise_schema.sql'), 'utf8');
    const rlsSql = readFileSync(resolve(PG_MIGRATIONS_DIR, '002_rls_and_immutability.sql'), 'utf8');

    for (const table of [
      'organizations',
      'legal_entities',
      'properties',
      'user_org_roles',
      'intercompany_transfers',
      'ledger_entries',
      'night_audit_runs',
      'fiscal_z_seals',
      'ar_settlements',
      'guest_complaints',
      'sync_outbox_events',
      'sync_inbox_applied',
      'sync_conflicts',
      'channel_quotas',
      'direct_booking_holds',
    ]) {
      assert.ok(schemaSql.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Table PG manquante: ${table}`);
    }

    // Montants financiers en BIGINT
    assert.ok(schemaSql.includes('amount_minor         BIGINT'));
    assert.ok(schemaSql.includes('total_ttc_minor        BIGINT'));

    // RLS & triggers PL/pgSQL
    assert.ok(rlsSql.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(rlsSql.includes('app.current_property_id'));
    assert.ok(rlsSql.includes('app.current_organization_id'));
    assert.ok(rlsSql.includes('trg_ledger_entries_immutable'));
    assert.ok(rlsSql.includes('trg_night_audit_runs_no_delete'));
    assert.ok(rlsSql.includes('trg_fiscal_z_seals_immutable'));
    assert.ok(rlsSql.includes('trg_ar_settlements_immutable'));
    assert.ok(rlsSql.includes('trg_guest_complaints_no_delete'));
  });

  it('vérifie PostgresDbAdapter : placeholders $n, RLS set_config et pg_advisory_xact_lock', async () => {
    const calls: Array<{ text: string; values?: readonly unknown[] }> = [];
    const client: PgClientLike = {
      async query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return { rows: [{ id: 42 }] as T[], rowCount: 1 };
      },
      release() {},
    };
    const pool: PgPoolLike = {
      async query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return { rows: [{ ok: 1 }] as T[], rowCount: 1 };
      },
      async connect() {
        return client;
      },
      async end() {},
    };

    const adapter = new PostgresDbAdapter(pool, { propertyId: 7, organizationId: 2 });
    assert.equal(adapter.dialect, 'postgres');
    assert.equal((await adapter.healthCheck()).ok, true);

    await adapter.withTransaction(async (tx) => {
      await (tx as PostgresDbAdapter).acquireRoomAdvisoryLock('room:7:101:2026-12-20');
      await tx.query('SELECT * FROM rooms WHERE property_id = ? AND room_number = ?', [7, '101']);
    });

    assert.ok(calls.some((c) => c.text === 'BEGIN'));
    assert.ok(calls.some((c) => c.text.includes('app.current_property_id') && c.values?.[0] === '7'));
    assert.ok(calls.some((c) => c.text.includes('app.current_organization_id') && c.values?.[0] === '2'));
    assert.ok(calls.some((c) => c.text.includes('pg_advisory_xact_lock(hashtext($1))')));
    assert.ok(calls.some((c) => c.text === 'SELECT * FROM rooms WHERE property_id = $1 AND room_number = $2'));
    assert.ok(calls.some((c) => c.text === 'COMMIT'));

    assert.equal(resolveActiveDbEngine({ HELYS_DB_ENGINE: 'sqlite' }), 'sqlite');
    assert.equal(resolveActiveDbEngine({ HELYS_DB_ENGINE: 'postgres' }), 'postgres');
  });
});
