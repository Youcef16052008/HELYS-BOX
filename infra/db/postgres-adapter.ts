import type {
  DbAdapter,
  DbExecuteResult,
  DbHealthCheckResult,
  SqlParam,
} from './db-adapter.ts';
import { normalizePlaceholders } from './sql-dialect.ts';

/**
 * Interfaces structurelles compatibles avec `pg.Pool` / `pg.PoolClient`
 * afin de ne pas imposer la dépendance `pg` aux déploiements Starter SQLite.
 */
export interface PgQueryResult<T = Record<string, unknown>> {
  readonly rows: T[];
  readonly rowCount: number | null;
}

export interface PgClientLike {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<PgQueryResult<T>>;
  release(err?: Error | boolean): void;
}

export interface PgPoolLike {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<PgQueryResult<T>>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

export interface PostgresTenantContext {
  readonly propertyId?: number;
  readonly organizationId?: number;
}

/**
 * Implémentation PostgreSQL 16+ HA de `DbAdapter` :
 * - Conversion automatique des placeholders `?` -> `$1, $2, ...`
 * - Support Row-Level Security (RLS) via `SET LOCAL app.current_property_id`
 *   et `SET LOCAL app.current_organization_id`
 * - Verrous transactionnels consultatifs (`pg_advisory_xact_lock(hashtext(room_key))`)
 *   garantissant zéro double-booking en multi-postes haute concurrence.
 */
export class PostgresDbAdapter implements DbAdapter {
  readonly dialect = 'postgres' as const;
  private readonly pool: PgPoolLike;
  private readonly activeClient: PgClientLike | null;
  private readonly tenant: PostgresTenantContext;

  constructor(
    pool: PgPoolLike,
    tenant: PostgresTenantContext = {},
    activeClient: PgClientLike | null = null
  ) {
    this.pool = pool;
    this.tenant = tenant;
    this.activeClient = activeClient;
  }

  private get executor(): PgPoolLike | PgClientLike {
    return this.activeClient ?? this.pool;
  }

  private prepareSql(sql: string): string {
    return normalizePlaceholders(sql, 'postgres');
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T[]> {
    const res = await this.executor.query<T>(this.prepareSql(sql), params);
    return res.rows;
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async execute(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<DbExecuteResult> {
    const res = await this.executor.query<{ id?: number | bigint }>(
      this.prepareSql(sql),
      params
    );
    const firstId = res.rows[0]?.id;
    return {
      changes: res.rowCount ?? 0,
      lastInsertRowid: firstId ?? 0,
    };
  }

  /**
   * Verrou consultatif transactionnel par clé de chambre (ex. `room:1:101:2026-12-20`)
   * empêchant tout double-booking concurrent sur PostgreSQL.
   */
  async acquireRoomAdvisoryLock(roomKey: string): Promise<void> {
    await this.executor.query('SELECT pg_advisory_xact_lock(hashtext($1))', [roomKey]);
  }

  async withTransaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (this.activeClient) {
      return fn(this);
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (this.tenant.propertyId !== undefined) {
        await client.query(`SELECT set_config('app.current_property_id', $1, true)`, [
          String(this.tenant.propertyId),
        ]);
      }
      if (this.tenant.organizationId !== undefined) {
        await client.query(`SELECT set_config('app.current_organization_id', $1, true)`, [
          String(this.tenant.organizationId),
        ]);
      }
      const txAdapter = new PostgresDbAdapter(this.pool, this.tenant, client);
      const result = await fn(txAdapter);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async healthCheck(): Promise<DbHealthCheckResult> {
    const start = Date.now();
    try {
      const res = await this.pool.query<{ ok: number }>('SELECT 1 AS ok');
      return {
        ok: Number(res.rows[0]?.ok) === 1,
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
    await this.pool.end();
  }
}

export function resolveActiveDbEngine(env: NodeJS.ProcessEnv = process.env): 'sqlite' | 'postgres' {
  return env.HELYS_DB_ENGINE?.trim().toLowerCase() === 'postgres' ? 'postgres' : 'sqlite';
}
