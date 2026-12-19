import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { bindParamsForSqlite, SqliteDbAdapter } from './sqlite-adapter.ts';
import {
  currentDateAlgiers,
  isUniqueViolationError,
  normalizePlaceholders,
  nowUtcSql,
  upsertConflictSql,
} from './sql-dialect.ts';

function createMemoryAdapter(): SqliteDbAdapter {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      amount_minor INTEGER NOT NULL
    );
  `);
  return new SqliteDbAdapter(db);
}

describe('DbAdapter / SqliteDbAdapter', () => {
  it('exécute query, queryOne, execute et healthCheck', async () => {
    const adapter = createMemoryAdapter();
    assert.equal(adapter.dialect, 'sqlite');

    const health = await adapter.healthCheck();
    assert.equal(health.ok, true);
    assert.equal(health.dialect, 'sqlite');

    const ins = await adapter.execute(
      'INSERT INTO items (code, amount_minor) VALUES (?, ?)',
      ['ROOM', 1200000]
    );
    assert.equal(ins.changes, 1);
    assert.ok(Number(ins.lastInsertRowid) > 0);

    const one = await adapter.queryOne<{ code: string; amount_minor: number }>(
      'SELECT code, amount_minor FROM items WHERE code = $1',
      ['ROOM']
    );
    assert.deepEqual(one ? { ...one } : undefined, { code: 'ROOM', amount_minor: 1200000 });

    const all = await adapter.query<{ code: string }>(
      'SELECT code FROM items WHERE amount_minor >= $1 OR code = $1',
      [1000]
    );
    assert.equal(all.length, 1);

    await adapter.close();
    const afterClose = await adapter.healthCheck();
    assert.equal(afterClose.ok, false);
  });

  it('effectue un rollback complet sur erreur dans withTransaction (BEGIN IMMEDIATE)', async () => {
    const adapter = createMemoryAdapter();
    await adapter.execute('INSERT INTO items (code, amount_minor) VALUES (?, ?)', ['BASE', 50000]);

    await assert.rejects(
      adapter.withTransaction(async (tx) => {
        await tx.execute('INSERT INTO items (code, amount_minor) VALUES (?, ?)', ['TMP1', 10000]);
        throw new Error('BOOM_TX');
      }),
      /BOOM_TX/
    );

    const rows = await adapter.query<{ code: string }>('SELECT code FROM items ORDER BY id ASC');
    assert.deepEqual(rows.map((r) => r.code), ['BASE']);

    await adapter.close();
  });

  it('normalise correctement les SAVEPOINT imbriqués', async () => {
    const adapter = createMemoryAdapter();

    await adapter.withTransaction(async (tx) => {
      await tx.execute('INSERT INTO items (code, amount_minor) VALUES (?, ?)', ['OUTER', 100]);
      await assert.rejects(
        tx.withTransaction(async (inner) => {
          await inner.execute('INSERT INTO items (code, amount_minor) VALUES (?, ?)', ['INNER_FAIL', 200]);
          throw new Error('INNER_ERR');
        }),
        /INNER_ERR/
      );
      await tx.execute('INSERT INTO items (code, amount_minor) VALUES (?, ?)', ['OUTER_OK', 300]);
    });

    const rows = await adapter.query<{ code: string }>('SELECT code FROM items ORDER BY id ASC');
    assert.deepEqual(rows.map((r) => r.code), ['OUTER', 'OUTER_OK']);
    await adapter.close();
  });

  it('traduit les placeholders ? <-> $n sans toucher aux littéraux SQL', () => {
    const pg = normalizePlaceholders(
      `SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?`,
      'postgres'
    );
    assert.equal(pg, `SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2`);

    const sq = normalizePlaceholders(
      `SELECT * FROM t WHERE a = $1 AND b = '$9' AND c = $2`,
      'sqlite'
    );
    assert.equal(sq, `SELECT * FROM t WHERE a = ? AND b = '$9' AND c = ?`);

    const bound = bindParamsForSqlite(
      `SELECT * FROM t WHERE a = $2 OR b = $1 OR c = $2`,
      ['FIRST', 'SECOND']
    );
    assert.equal(bound.sql, 'SELECT * FROM t WHERE a = ? OR b = ? OR c = ?');
    assert.deepEqual(bound.params, ['SECOND', 'FIRST', 'SECOND']);
  });

  it('fournit les primitives portables sql-dialect', () => {
    assert.equal(nowUtcSql('sqlite'), "datetime('now')");
    assert.equal(nowUtcSql('postgres'), 'CURRENT_TIMESTAMP');

    // 2026-12-19T23:30:00Z = 2026-12-20T00:30:00+01:00 en Africa/Algiers
    assert.equal(currentDateAlgiers(new Date('2026-12-19T23:30:00.000Z')), '2026-12-20');

    assert.equal(
      upsertConflictSql('sqlite', ['property_id', 'code'], ['value = excluded.value']),
      'ON CONFLICT (property_id, code) DO UPDATE SET value = excluded.value'
    );
    assert.equal(upsertConflictSql('postgres', ['id'], []), 'ON CONFLICT (id) DO NOTHING');

    assert.equal(isUniqueViolationError({ code: '23505' }), true);
    assert.equal(isUniqueViolationError({ message: 'UNIQUE constraint failed: items.code' }), true);
    assert.equal(isUniqueViolationError({ message: 'some other error' }), false);
  });
});
