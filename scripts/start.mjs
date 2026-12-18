// Lanceur production cross-platform (NODE_ENV=production en ligne de commande est du POSIX).
import { spawnSync } from 'node:child_process';

process.env.NODE_ENV = 'production';
const result = spawnSync('tsx', ['server.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);