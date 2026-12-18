// Lanceur dev cross-platform (PORT=3000 en ligne de commande est du POSIX).
import { spawnSync } from 'node:child_process';

process.env.PORT = process.env.PORT ?? '3000';
const result = spawnSync('tsx', ['server.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);