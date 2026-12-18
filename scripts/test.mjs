// Lanceur cross-platform : `NODE_ENV=test` ne peut pas être écrit en ligne de
// commande sous cmd.exe (syntaxe POSIX). On définit l'environnement dans Node.
import { spawnSync } from 'node:child_process';

process.env.NODE_ENV = 'test';

const globs = ['core/**/*.test.ts', 'infra/**/*.test.ts', 'diyafa/src/**/*.test.ts'];
const result = spawnSync('tsx', ['--test', ...globs], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);