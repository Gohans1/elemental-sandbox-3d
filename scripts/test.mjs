// ABI smoke checks for web/public/sim.wasm + the accurate-chemistry conformance suite.
// Run: bun scripts/test.mjs            (ABI smoke, then tests/sim.test.mjs)
//      bun scripts/test.mjs --smoke    (ABI smoke only)
// Chemistry rules live in tests/sim.test.mjs (QA lane) and follow docs/CHEMISTRY_ACCURATE.md;
// this file only asserts ABI behaviour that is independent of any reaction table.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const smokeOnly = process.argv.includes('--smoke');
const wasmPath = [join(root, 'web', 'public', 'sim.wasm'), join(root, 'sim', 'sim.wasm')].find(existsSync);
if (!wasmPath) { console.error('sim.wasm not found. Run: bun run build:sim'); process.exit(1); }

const bytes = readFileSync(wasmPath);
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports;
const mem = () => ex.memory.buffer;

// ABI-level ids used by the smoke checks (docs/ABI.md ids 0..21 are fixed).
const MAT = { AIR: 0, STONE: 1, SAND: 2, WATER: 3, LAVA: 4, WALL: 21 };

let passed = 0, failed = 0;
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    passed++; results.push(`  PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    failed++; results.push(`  FAIL  ${name} — ${err?.message ?? err}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const SEED = 0x51A7D00D;
function fresh(seed = SEED) {
  if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
  const handle = ex.sim_init(seed);
  assert(handle !== 0n, 'sim_init returned null handle');
  return handle;
}
const dimsPacked = ex.sim_dims();
const W = Number(dimsPacked & 0xffffn), H = Number((dimsPacked >> 16n) & 0xffffn), D = Number((dimsPacked >> 32n) & 0xffffn);
const N = W * H * D;
const cx = W >> 1, cz = D >> 1;
const idx = (x, y, z) => x + W * (y + H * z);
const count = (h, m) => ex.sim_count(h, m) >>> 0;
const get = (h, x, y, z) => ex.sim_get_cell(h, x, y, z) >>> 0;
const place = (h, x, y, z, m, r = 0, mode = 0) => ex.sim_place(h, x, y, z, m, r, mode) >>> 0;
const step = (h, n = 1) => ex.sim_step(h, n);
const tick = (h) => Number(ex.sim_tick(h));
const gridPtr = ex.blood_alloc(N, 16) >>> 0;
function snapshot(h) {
  const n = ex.sim_copy_grid(h, gridPtr, N) >>> 0;
  assert(n === N, `sim_copy_grid copied ${n}/${N}`);
  return new Uint8Array(mem(), gridPtr, N).slice();
}
function hashGrid(g) { let h = 2166136261 >>> 0; for (let i = 0; i < g.length; i++) { h ^= g[i]; h = Math.imul(h, 16777619) >>> 0; } return h; }

console.log(`sim.wasm: ${wasmPath} (${bytes.length} bytes)  dims: ${W}x${H}x${D} = ${N.toLocaleString()} cells`);

check('sim_root returns 0x454C454D', () => {
  const r = ex.sim_root() >>> 0;
  assert(r === 0x454C454D, `got 0x${r.toString(16)}`);
  return '0x454c454d';
});

check('dims are sane and fit u8 raycast packing', () => {
  assert(W > 0 && H > 0 && D > 0, `bad dims ${W}x${H}x${D}`);
  assert(W <= 255 && H <= 255 && D <= 255, 'dims must fit in u8 for raycast packing');
  return `${W}x${H}x${D}`;
});

check('fresh world is all Air, tick 0', () => {
  const h = fresh();
  assert(tick(h) === 0, 'tick not 0');
  const g = snapshot(h);
  let nonZero = 0; for (let i = 0; i < g.length; i++) if (g[i] !== 0) nonZero++;
  assert(nonZero === 0, `${nonZero} non-air cells`);
  return 'clean';
});

check('sim_place sphere paint changes cells and count matches', () => {
  const h = fresh();
  const n = place(h, cx, 10, cz, MAT.WATER, 2, 0);
  assert(n > 0, 'no cells changed');
  assert(count(h, MAT.WATER) === n, `count ${count(h, MAT.WATER)} != changed ${n}`);
  assert(get(h, cx, 10, cz) === MAT.WATER, 'center not water');
  return `${n} cells`;
});

check('sim_place mode 1 (fill) only fills Air; mode 2 (erase) clears non-wall', () => {
  const h = fresh();
  place(h, cx, 10, cz, MAT.STONE, 1, 0);
  const stoneBefore = count(h, MAT.STONE);
  const filled = place(h, cx, 10, cz, MAT.SAND, 2, 1);
  assert(count(h, MAT.STONE) === stoneBefore, 'fill overwrote stone');
  assert(filled > 0, 'fill changed nothing');
  const erased = place(h, cx, 10, cz, MAT.AIR, 3, 2);
  assert(erased >= stoneBefore + filled, `erase removed ${erased}, expected >= ${stoneBefore + filled}`);
  assert(count(h, MAT.STONE) === 0 && count(h, MAT.SAND) === 0, 'erase left cells behind');
  return `fill ${filled}, erase ${erased}`;
});

check('sim_place_box inclusive fill + count', () => {
  const h = fresh();
  const n = ex.sim_place_box(h, cx - 2, 4, cz - 1, cx + 2, 6, cz + 1, MAT.STONE, 0) >>> 0;
  assert(n === 5 * 3 * 3, `changed ${n}, expected 45`);
  assert(count(h, MAT.STONE) === 45, 'count mismatch');
  assert(get(h, cx - 2, 4, cz - 1) === MAT.STONE && get(h, cx + 2, 6, cz + 1) === MAT.STONE, 'corners missing');
  assert(get(h, cx + 3, 6, cz + 1) === MAT.AIR, 'box leaked outside');
  return '45 cells';
});

check('sim_raycast hits placed cell with correct coords, material and face', () => {
  const h = fresh();
  place(h, cx, 5, cz, MAT.STONE, 0, 0);
  const v = ex.sim_raycast(h, cx + 0.5, 12.5, cz + 0.5, 0, -1, 0, 30);
  const hit = ((v >> 40n) & 1n) === 1n;
  assert(hit, 'ray missed');
  const x = Number(v & 0xffn), y = Number((v >> 8n) & 0xffn), z = Number((v >> 16n) & 0xffn);
  const mat = Number((v >> 24n) & 0xffn), face = Number((v >> 32n) & 0xffn);
  assert(x === cx && y === 5 && z === cz, `hit ${x},${y},${z} expected ${cx},5,${cz}`);
  assert(mat === MAT.STONE, `mat ${mat}`);
  assert(face === 2, `face ${face}, expected 2 (+Y)`);
  const miss = ex.sim_raycast(h, cx + 0.5, 12.5, cz + 0.5, 0, 1, 0, 10);
  assert(((miss >> 40n) & 1n) === 0n, 'upward ray should miss');
  return `hit (${x},${y},${z}) face +Y`;
});

check('sand falls under gravity (physical)', () => {
  const h = fresh();
  place(h, cx, 12, cz, MAT.SAND, 0, 0);
  step(h, 8);
  assert(count(h, MAT.SAND) === 1, 'sand vanished');
  assert(get(h, cx, 12, cz) !== MAT.SAND, 'sand did not move');
  let found = -1; for (let y = 0; y < 12; y++) if (get(h, cx, y, cz) === MAT.SAND) found = y;
  assert(found >= 0 && found < 10, `sand ended at y=${found}`);
  return `fell to y=${found}`;
});

check('wall is indestructible and immovable', () => {
  const h = fresh();
  place(h, cx, 6, cz, MAT.WALL, 0, 0);
  place(h, cx, 6, cz, MAT.LAVA, 2, 0);
  place(h, cx, 6, cz, MAT.AIR, 3, 2);
  const set = ex.sim_set_cell(h, cx, 6, cz, MAT.AIR) >>> 0;
  assert(set === 0, 'set_cell overwrote wall');
  step(h, 20);
  assert(get(h, cx, 6, cz) === MAT.WALL, 'wall disappeared or moved');
  assert(count(h, MAT.WALL) === 1, `wall count ${count(h, MAT.WALL)}`);
  return 'intact after paint/erase/set/step';
});

check('sim_copy_grid matches sim_get_cell', () => {
  const h = fresh();
  place(h, cx, 8, cz, MAT.SAND, 2, 0);
  place(h, cx + 5, 8, cz, MAT.WATER, 2, 0);
  step(h, 5);
  const g = snapshot(h);
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const x = (i * 37) % W, y = (i * 13) % H, z = (i * 29) % D;
    if (g[idx(x, y, z)] !== get(h, x, y, z)) bad++;
  }
  assert(bad === 0, `${bad} mismatches`);
  return 'sampled 400 cells';
});

check('sim_reset clears grid and tick', () => {
  const h = fresh();
  place(h, cx, 8, cz, MAT.LAVA, 3, 0);
  step(h, 5);
  ex.sim_reset(h);
  assert(tick(h) === 0, 'tick not reset');
  const g = snapshot(h);
  let nz = 0; for (let i = 0; i < g.length; i++) if (g[i]) nz++;
  assert(nz === 0, `${nz} cells left after reset`);
  return 'clean';
});

check('determinism: same seed + calls -> identical grid', () => {
  const run = () => {
    const h = fresh(12345);
    place(h, cx, 20, cz, MAT.SAND, 3, 0);
    place(h, cx + 6, 22, cz, MAT.WATER, 3, 0);
    place(h, cx - 6, 18, cz + 3, MAT.LAVA, 2, 0);
    step(h, 25);
    return hashGrid(snapshot(h));
  };
  const a = run(), b = run();
  assert(a === b, `hashes differ: ${a} vs ${b}`);
  return `hash 0x${a.toString(16)}`;
});

check('memory growth: copyGrid still valid after heavy use', () => {
  const h = fresh(777);
  place(h, cx, 30, cz, MAT.SAND, 4, 0);
  place(h, cx + 8, 30, cz, MAT.WATER, 4, 0);
  step(h, 60);
  const g = snapshot(h);
  assert(g.length === N, 'grid length changed');
  assert(g[idx(cx, 30, cz)] === get(h, cx, 30, cz), 'grid mismatch after growth');
  return `memory ${(mem().byteLength / 1048576).toFixed(1)} MB`;
});

check('performance: sim_step(1) average under target', () => {
  const h = fresh(999);
  place(h, cx, 30, cz, MAT.SAND, 5, 0);
  place(h, cx + 10, 30, cz, MAT.WATER, 5, 0);
  place(h, cx - 10, 30, cz, MAT.LAVA, 4, 0);
  step(h, 3);
  const runs = 60;
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) step(h, 1);
  const avg = (performance.now() - t0) / runs;
  assert(avg < 50, `avg ${avg.toFixed(2)} ms/tick is far over budget`);
  return `${avg.toFixed(2)} ms/tick avg over ${runs} ticks${avg > 8 ? ' (above 8 ms target)' : ''}`;
});

console.log(results.join('\n'));
console.log(`\nABI smoke: ${passed} passed, ${failed} failed`);

let suiteFailed = 0;
const suite = join(root, 'tests', 'sim.test.mjs');
if (!smokeOnly) {
  if (existsSync(suite)) {
    console.log('\n--- accurate chemistry suite (tests/sim.test.mjs) ---');
    const r = spawnSync(process.execPath, [suite], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, SIM_WASM: wasmPath },
    });
    suiteFailed = r.status ?? 1;
    if (suiteFailed !== 0) console.error(`\ntests/sim.test.mjs exited with code ${suiteFailed}`);
  } else {
    console.warn('\ntests/sim.test.mjs not found — skipped accurate chemistry suite');
  }
}
process.exit(failed || suiteFailed ? 1 : 0);
