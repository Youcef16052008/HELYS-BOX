import { bootstrapCoreV2Database } from '../infra/db/sqlite-bootstrap.ts';
import { isSandboxModeEnabled, resolveSandboxDbPath, seedSandboxDatabase } from '../infra/db/sandbox-runtime.ts';

if (!isSandboxModeEnabled()) {
  console.error('HELYS_SANDBOX_MODE=true est requis pour executer scripts/seed-sandbox.ts');
  process.exit(1);
}

const dbPath = resolveSandboxDbPath();
const db = bootstrapCoreV2Database({ dbPath, seedMode: 'demo' });
const summary = seedSandboxDatabase(db);
db.close();
console.log(`Sandbox initialisee (${dbPath}) :`, summary);
