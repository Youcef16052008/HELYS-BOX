import type { DatabaseSync } from 'node:sqlite';

function hasTokenVersionColumn(db: DatabaseSync): boolean {
  const cols = db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === 'token_version');
}

export function getUserTokenVersion(db: DatabaseSync, userId: number): number {
  if (!hasTokenVersionColumn(db)) return 1;
  const row = db
    .prepare(`SELECT token_version FROM users WHERE id = ?`)
    .get(userId) as { token_version?: number } | undefined;
  return typeof row?.token_version === 'number' && Number.isInteger(row.token_version)
    ? row.token_version
    : 1;
}

export function bumpUserTokenVersion(db: DatabaseSync, userId: number): number {
  if (!hasTokenVersionColumn(db)) return 1;
  db.prepare(`UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?`).run(
    userId
  );
  return getUserTokenVersion(db, userId);
}
