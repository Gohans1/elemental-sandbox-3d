// Builds the Blood app (app/ -> web/public/app.wasm).
// Usage: bun scripts/build-app.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const appDir = join(root, 'app');
const built = join(appDir, 'app.wasm');
const out = join(root, 'web', 'public', 'app.wasm');

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.error) { console.error(`[build-app] ${cmd} failed to start: ${r.error.message}`); process.exit(1); }
  return r.status ?? 1;
}

if (run('blood', ['check'], appDir) !== 0) process.exit(1);
if (run('blood', ['build', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--release', '-o', 'app.wasm'], appDir) !== 0) process.exit(1);
if (!existsSync(built)) { console.error('[build-app] blood build did not produce', built); process.exit(1); }
copyFileSync(built, out);
console.log('app.wasm ->', out, statSync(out).size, 'bytes');
