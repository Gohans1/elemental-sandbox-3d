// Builds the Blood simulation to web/public/sim.wasm.
// Usage: bun scripts/build-sim.mjs [--test]
// Native `blood test` needs the MSVC linker on Windows, so it is opt-in; the wasm build itself is not.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const simDir = join(root, 'sim');
const built = join(simDir, 'sim.wasm');
const out = join(root, 'web', 'public', 'sim.wasm');
const withTest = process.argv.includes('--test');

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.error) { console.error(`[build-sim] ${cmd} failed to start: ${r.error.message}`); process.exit(1); }
  return r.status ?? 1;
}

if (run('blood', ['check'], simDir) !== 0) process.exit(1);
if (withTest && run('blood', ['test'], simDir) !== 0) process.exit(1);
if (run('blood', ['build', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--release', '-o', 'sim.wasm'], simDir) !== 0) process.exit(1);
if (!existsSync(built)) { console.error('[build-sim] blood build did not produce', built); process.exit(1); }
mkdirSync(join(root, 'web', 'public'), { recursive: true });
copyFileSync(built, out);
console.log('sim.wasm ->', out, statSync(out).size, 'bytes');
