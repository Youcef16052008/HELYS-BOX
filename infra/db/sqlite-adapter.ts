import type { DatabaseSync } from 'node:sqlite';
import type {
  DbAdapter,
  DbExecuteResult,
  DbHealthCheckResult,
  SqlParam,
} from './db-adapter.ts';
import { normalizePlaceholders } from './sql-dialect.ts';

/**
 * Normalise et réordonne les paramètres si une requête PostgreSQL réutilise
 * un même index `$n` plusieurs fois (ex: `WHERE a = $1 OR b = $1`).
 */
export function bindParamsForSqlite(
  sql: string,
  params: readonly SqlParam[] = []
): { readonly sql: string; readonly params: readonly SqlParam[] } {
  const refs: number[] = [];
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'" && !inDouble) {
      if (inSingle && next === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      if (inDouble && next === '"') {
        i += 1;
        continue;
      }
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '$' && next !== undefined && /\d/.test(next)) {
      let j = i + 1;
      while (j < sql.length && /\d/.test(sql[j])) j += 1;
      refs.push(Number(sql.slice(i + 1, j)));
      i = j - 1;
    }
  }

  if (refs.length === 0) {
    return { sql, params };
  }

  const reordered = refs.map((idx) => {
    if (idx < 1 || idx > params.length) {
      throw new Error(`SQL_PARAM_OUT_OF_RANGE: placeholder $${idx} absent de params (len=${params.length}).`);
    }
    return params[idx - 1];
  });

  return {
    sql: normalizePlaceholders(sql, 'sqlite'),
    params: reordered,
  };
}

/**
 * Implémentation concrète `DbAdapter` enveloppant `node:sqlite` (`DatabaseSync`).
 * Utilise `BEGIN IMMEDIATE` pour les transactions de haut niveau afin d'éviter
 * les deadlocks SQLite WAL en écriture concurrente.
 */
export class SqliteDbAdapter implements DbAdapter {
  readonly dialect = 'sqlite' as const;
  private readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  get raw(): DatabaseSync {
    return this.db;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T[]> {
    const bound = bindParamsForSqlite(sql, params);
    return this.db.prepare(bound.sql).all(...bound.params) as T[];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T | undefined> {
    const bound = bindParamsForSqlite(sql, params);
    return this.db.prepare(bound.sql).get(...bound.params) as T | undefined;
  }

  async execute(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<DbExecuteResult> {
    const bound = bindParamsForSqlite(sql, params);
    const res = this.db.prepare(bound.sql).run(...bound.params);
    return {
      changes: Number(res.changes),
      lastInsertRowid: res.lastInsertRowid,
    };
  }

  async withTransaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    const isOuter = this.txDepth === 0;
    const savepoint = `sp_adapter_${this.txDepth}`;
    if (isOuter) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT ${savepoint}`);
    }
    this.txDepth += 1;

    try {
      const result = await fn(this);
      this.txDepth -= 1;
      if (isOuter) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      return result;
    } catch (err) {
      this.txDepth -= 1;
      if (isOuter) {
        this.db.exec('ROLLBACK');
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      throw err;
    }
  }

  async healthCheck(): Promise<DbHealthCheckResult> {
    const start = Date.now();
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      return {
        ok: row?.ok === 1,
        dialect: this.dialect,
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        ok: false,
        dialect: this.dialect,
        latencyMs: Date.now() - start,
      };
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
