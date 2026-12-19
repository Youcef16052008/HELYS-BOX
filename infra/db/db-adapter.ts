export type DbDialect = 'sqlite' | 'postgres';

export type SqlParam = string | number | bigint | Uint8Array | null;

export interface DbExecuteResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

export interface DbHealthCheckResult {
  readonly ok: boolean;
  readonly dialect: DbDialect;
  readonly latencyMs: number;
}

/**
 * Abstraction minimale d'accès base de données préparant le dual-support
 * SQLite (v1.x, défaut local-first) / PostgreSQL (v2.0 SaaS).
 *
 * Les méthodes retournent des Promises pour garantir une compatibilité native
 * avec `pg` sans rupture de contrat lors de la bascule v2.0.
 */
export interface DbAdapter {
  readonly dialect: DbDialect;
  query<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T | undefined>;
  execute(sql: string, params?: readonly SqlParam[]): Promise<DbExecuteResult>;
  withTransaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T>;
  healthCheck(): Promise<DbHealthCheckResult>;
  close(): Promise<void>;
}
