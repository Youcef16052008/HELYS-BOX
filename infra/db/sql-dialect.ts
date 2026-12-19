import type { DbDialect } from './db-adapter.ts';

/**
 * Expression SQL portable retournant l'horodatage courant en UTC.
 */
export function nowUtcSql(dialect: DbDialect): string {
  return dialect === 'postgres' ? 'CURRENT_TIMESTAMP' : "datetime('now')";
}

/**
 * Date métier courante (`YYYY-MM-DD`) dans le fuseau officiel `Africa/Algiers`.
 * Calculée en JavaScript via `Intl.DateTimeFormat` pour rester déterministe et
 * indépendante de la configuration timezone du serveur OS ou du moteur SQL.
 */
export function currentDateAlgiers(now: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

/**
 * Clause SQL portable d'upsert (`ON CONFLICT (...) DO UPDATE SET ...` ou `DO NOTHING`).
 */
export function upsertConflictSql(
  _dialect: DbDialect,
  conflictColumns: readonly string[],
  updateAssignments: readonly string[]
): string {
  if (conflictColumns.length === 0) {
    throw new Error('INVALID_UPSERT: conflictColumns ne peut pas etre vide.');
  }
  const target = conflictColumns.join(', ');
  if (updateAssignments.length === 0) {
    return `ON CONFLICT (${target}) DO NOTHING`;
  }
  return `ON CONFLICT (${target}) DO UPDATE SET ${updateAssignments.join(', ')}`;
}

/**
 * Détecte de manière portable une violation de contrainte d'unicité
 * (SQLite `SQLITE_CONSTRAINT_UNIQUE` / `UNIQUE constraint failed`, PostgreSQL `23505`).
 */
export function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; errcode?: unknown; message?: unknown };
  if (e.code === '23505' || e.code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  if (e.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return (
    /UNIQUE constraint failed/i.test(msg) ||
    /PRIMARY KEY constraint failed/i.test(msg) ||
    /duplicate key value violates unique constraint/i.test(msg)
  );
}

/**
 * Convertit les placeholders positionnels entre SQLite (`?`) et PostgreSQL (`$1, $2, ...`)
 * en ignorant les chaînes SQL entre apostrophes (`'...'`) et les identifiants (`"..."`).
 */
export function normalizePlaceholders(sql: string, targetDialect: DbDialect): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let paramIndex = 0;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "'" && !inDouble) {
      out += ch;
      if (inSingle && next === "'") {
        out += next;
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }

    if (ch === '"' && !inSingle) {
      out += ch;
      if (inDouble && next === '"') {
        out += next;
        i += 1;
        continue;
      }
      inDouble = !inDouble;
      continue;
    }

    if (!inSingle && !inDouble) {
      if (targetDialect === 'postgres' && ch === '?') {
        paramIndex += 1;
        out += `$${paramIndex}`;
        continue;
      }
      if (targetDialect === 'sqlite' && ch === '$' && next !== undefined && /\d/.test(next)) {
        let j = i + 1;
        while (j < sql.length && /\d/.test(sql[j])) j += 1;
        out += '?';
        i = j - 1;
        continue;
      }
    }

    out += ch;
  }

  return out;
}
