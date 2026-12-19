import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(__dirname, 'pg-migrations');

async function run(): Promise<void> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL requis pour executer db:migrate:pg.');
  }

  const pgMod = (await import('pg' as string)) as {
    Pool: new (opts: { connectionString: string }) => {
      query(sql: string, values?: readonly unknown[]): Promise<{ rows: Array<{ filename?: string }> }>;
      end(): Promise<void>;
    };
  };
  const pool = new pgMod.Pool({ connectionString });

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS _helys_pg_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const appliedRes = await pool.query(`SELECT filename FROM _helys_pg_migrations`);
    const applied = new Set(appliedRes.rows.map((r) => r.filename ?? ''));
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
      await pool.query('BEGIN');
      try {
        await pool.query(sql);
        await pool.query(`INSERT INTO _helys_pg_migrations (filename) VALUES ($1)`, [file]);
        await pool.query('COMMIT');
        console.log(`[db:migrate:pg] Applied ${file}`);
      } catch (err) {
        await pool.query('ROLLBACK');
        throw err;
      }
    }
    console.log('[db:migrate:pg] Done.');
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error('[db:migrate:pg] Failed:', err);
  process.exit(1);
});
