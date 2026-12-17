import { spawn } from 'node:child_process';

const api = spawn(process.execPath, ['server/node-server.mjs', '--api-only'], { stdio: 'inherit' });
const vite = spawn('npx.cmd', ['vite', '--port', '5173'], { stdio: 'inherit', shell: true });

function shutdown() {
  api.kill();
  vite.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
