// Run with: node --test web/src/scene/diorama.test.mjs   (or: bun test web/src/scene/diorama.test.mjs)
// The diorama is stamped by Blood (scene_diorama / scene_preset). These tests cover the thin JS
// wrapper with fakes and, when sim/sim.wasm exports the scene functions, the real WASM module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DIORAMA_SPEC, buildDiorama, readDims } from './diorama.js';
import { MAT, MATERIALS } from './materials.js';

const W = 80, H = 56, D = 80;
const I = DIORAMA_SPEC.interior;
const LIQUIDS = new Set(MATERIALS.filter((m) => m.category === 'liquid').map((m) => m.id));

// ---------------------------------------------------------------------------
// Wrapper tests (fake sims)
// ---------------------------------------------------------------------------

test('DIORAMA_SPEC describes the canonical 80x56x80 layout and play volume', () => {
  assert.equal(DIORAMA_SPEC.width, 80);
  assert.equal(DIORAMA_SPEC.height, 56);
  assert.equal(DIORAMA_SPEC.depth, 80);
  assert.deepEqual({ ...DIORAMA_SPEC.interior }, { x0: 10, x1: 69, y0: 2, y1: 48, z0: 10, z1: 69 });
  assert.ok(Object.isFrozen(DIORAMA_SPEC) && Object.isFrozen(DIORAMA_SPEC.interior));
});

test('buildDiorama calls the Blood scene_diorama export and returns its count', () => {
  // Sim wrapper style: sim.sceneDiorama()
  let called = 0;
  const wrapper = { sceneDiorama() { called++; return 45866; } };
  assert.equal(buildDiorama(wrapper), 45866);
  assert.equal(called, 1);

  // Raw exports style: sim.exports.scene_diorama(handle)
  const seen = [];
  const raw = { handle: 0x1234n, exports: { scene_diorama(h) { seen.push(h); return 12345; } } };
  assert.equal(buildDiorama(raw), 12345);
  assert.deepEqual(seen, [0x1234n]);

  // Direct export style: sim.scene_diorama(handle)
  const direct = { handle: 7n, scene_diorama(h) { seen.push(h); return 99; } };
  assert.equal(buildDiorama(direct), 99);
  assert.deepEqual(seen, [0x1234n, 7n]);
});

test('buildDiorama fails loudly when the Blood export is missing', () => {
  assert.throws(() => buildDiorama(null), TypeError);
  assert.throws(() => buildDiorama({}), /scene_diorama/);
  assert.throws(() => buildDiorama({ handle: 1n, exports: {} }), /scene_diorama/);
});

test('readDims accepts object, function, array and packed BigInt', () => {
  assert.deepEqual(readDims({ dims: { w: 80, h: 56, d: 80 } }), { w: 80, h: 56, d: 80 });
  assert.deepEqual(readDims({ dims: () => ({ w: 64, h: 48, d: 64 }) }), { w: 64, h: 48, d: 64 });
  assert.deepEqual(readDims({ dims: [32, 24, 32] }), { w: 32, h: 24, d: 32 });
  assert.deepEqual(readDims({ dims: 80n | (56n << 16n) | (80n << 32n) }), { w: 80, h: 56, d: 80 });
  assert.deepEqual(readDims({}), { w: 80, h: 56, d: 80 });
});

// ---------------------------------------------------------------------------
// Real sim.wasm integration (skipped until the Blood scene exports land)
// ---------------------------------------------------------------------------

const wasmPath = fileURLToPath(new URL('../../../sim/sim.wasm', import.meta.url));

function loadWasm() {
  if (!existsSync(wasmPath)) return null;
  const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasmPath)), {});
  const ex = instance.exports;
  if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
  return ex;
}

const ex = loadWasm();
const skipReason = !ex ? 'sim/sim.wasm not built'
  : typeof ex.scene_diorama !== 'function' || typeof ex.scene_preset !== 'function'
    ? 'sim.wasm does not export scene_diorama/scene_preset yet (Blood scene module pending)'
    : false;

function openWorld(seed = 1234) {
  const packed = ex.sim_dims();
  const w = Number(packed & 0xffffn), h = Number((packed >> 16n) & 0xffffn), d = Number((packed >> 32n) & 0xffffn);
  const handle = ex.sim_init(seed);
  const cells = w * h * d;
  const ptr = ex.blood_alloc(cells, 16) >>> 0;
  const grid = () => {
    const n = ex.sim_copy_grid(handle, ptr, cells) >>> 0;
    assert.equal(n, cells, 'sim_copy_grid copied the whole grid');
    return new Uint8Array(ex.memory.buffer, ptr, cells).slice();
  };
  const at = (g, x, y, z) => g[x + w * (y + h * z)];
  const countAll = () => {
    let total = 0;
    for (let m = 1; m <= 107; m++) total += ex.sim_count(handle, m) >>> 0;
    return total;
  };
  return { w, h, d, handle, grid, at, countAll };
}

test('real sim.wasm: scene_diorama stamps a clear-interior lab that stays inert for 32 ticks', { skip: skipReason }, () => {
  const world = openWorld();
  const { w, h, d, handle, grid, at } = world;
  const reported = ex.scene_diorama(handle) >>> 0;
  const g = grid();
  let nonAir = 0;
  for (const v of g) if (v) nonAir++;
  assert.equal(reported, nonAir, 'scene_diorama return value equals the non-Air cell count');
  assert.equal(reported, world.countAll(), 'sim_count agrees with the grid');
  assert.ok(reported > 20000, 'diorama is substantial, got ' + reported);

  // Scaled play volume is completely empty air.
  const sx = w / W, sy = h / H, sz = d / D;
  const ix0 = Math.round(I.x0 * sx), ix1 = Math.round((I.x1 + 1) * sx) - 1;
  const iy0 = Math.round(I.y0 * sy), iy1 = Math.round((I.y1 + 1) * sy) - 1;
  const iz0 = Math.round(I.z0 * sz), iz1 = Math.round((I.z1 + 1) * sz) - 1;
  let blocked = 0;
  for (let z = iz0; z <= iz1; z++) for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
    if (at(g, x, y, z) !== MAT.AIR) blocked++;
  }
  assert.equal(blocked, 0, 'play volume must be clear');

  // Indestructible base + full floor.
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    assert.equal(at(g, x, 0, z), MAT.WALL, 'y=0 is Wall');
    assert.notEqual(at(g, x, 1, z), MAT.AIR, 'y=1 is floor');
  }

  // Glass tank walls: left, right and back; the front stays open for painting.
  const gxL = Math.round(9 * sx), gxR = Math.round(70 * sx), gzB = Math.round(9 * sz), gzF = Math.round(70 * sz);
  for (let y = iy0; y <= iy1; y++) {
    for (let z = iz0; z <= iz1; z++) {
      assert.equal(at(g, gxL, y, z), MAT.GLASS, 'left glass wall');
      assert.equal(at(g, gxR, y, z), MAT.GLASS, 'right glass wall');
    }
    for (let x = ix0; x <= ix1; x++) {
      assert.equal(at(g, x, y, gzB), MAT.GLASS, 'back glass wall');
      assert.equal(at(g, x, y, gzF), MAT.AIR, 'front stays open');
    }
  }

  // Rune circle inlaid in the floor top layer (y=1) inside the play footprint.
  let runeCrystal = 0, runeMetal = 0;
  for (let z = Math.round(22 * sz); z <= Math.round(57 * sz); z++) for (let x = Math.round(22 * sx); x <= Math.round(57 * sx); x++) {
    if (at(g, x, 1, z) === MAT.CRYSTAL) runeCrystal++;
    if (at(g, x, 1, z) === MAT.METAL) runeMetal++;
  }
  assert.ok(runeCrystal >= 100, 'rune circle crystal cells, got ' + runeCrystal);
  assert.ok(runeMetal >= 50, 'rune circle metal cells, got ' + runeMetal);

  // Decor liquids are sealed: no liquid touches air reachable from the grid boundary, and no
  // liquid touches a different liquid (which would react on the first tick).
  const open = new Uint8Array(w * h * d);
  const queue = [];
  const push = (x, y, z) => {
    if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d) return;
    const i = x + w * (y + h * z);
    if (open[i] || g[i] !== MAT.AIR) return;
    open[i] = 1;
    queue.push(x, y, z);
  };
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) { push(0, y, z); push(w - 1, y, z); }
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) { push(x, h - 1, z); push(x, 0, z); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { push(x, y, 0); push(x, y, d - 1); }
  for (let q = 0; q < queue.length; q += 3) {
    const x = queue[q], y = queue[q + 1], z = queue[q + 2];
    push(x + 1, y, z); push(x - 1, y, z); push(x, y + 1, z); push(x, y - 1, z); push(x, y, z + 1); push(x, y, z - 1);
  }
  const N = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const m = at(g, x, y, z);
    if (!LIQUIDS.has(m)) continue;
    for (const [dx, dy, dz] of N) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= w || ny >= h || nz >= d) continue;
      assert.ok(!open[nx + w * (ny + h * nz)], `decor liquid ${m} at ${x},${y},${z} leaks into open air at ${nx},${ny},${nz}`);
      const n = at(g, nx, ny, nz);
      assert.ok(!LIQUIDS.has(n) || n === m, `decor liquid ${m} touches reactive liquid ${n} at ${nx},${ny},${nz}`);
    }
  }

  // 32 ticks: decor must not burn, melt, spill or react, and the play volume stays empty.
  const before = [];
  for (let m = 1; m <= 107; m++) before[m] = ex.sim_count(handle, m) >>> 0;
  for (let i = 0; i < 4; i++) ex.sim_step(handle, 8);
  const after = [];
  for (let m = 1; m <= 107; m++) after[m] = ex.sim_count(handle, m) >>> 0;
  assert.deepEqual(after, before, 'no decor cell may move, burn, melt or react while the sim ticks');
  const g2 = grid();
  let blocked2 = 0;
  for (let z = iz0; z <= iz1; z++) for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
    if (at(g2, x, y, z) !== MAT.AIR) blocked2++;
  }
  assert.equal(blocked2, 0, 'play volume stays clear after ticks');
});

test('real sim.wasm: scene_diorama resets the grid before stamping', { skip: skipReason }, () => {
  const world = openWorld();
  const { w, h, d, handle, grid } = world;
  ex.scene_diorama(handle);
  const fresh = grid();
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2), cz = Math.floor(d / 2);
  assert.equal(ex.sim_set_cell(handle, cx, cy, cz, MAT.SAND) >>> 0, 1);
  assert.equal(ex.sim_get_cell(handle, cx, cy, cz) >>> 0, MAT.SAND);
  const reported = ex.scene_diorama(handle) >>> 0;
  const again = grid();
  assert.deepEqual(again, fresh, 'scene_diorama clears previous edits and stamps the same lab');
  let nonAir = 0;
  for (const v of again) if (v) nonAir++;
  assert.equal(reported, nonAir);
});

test('real sim.wasm: scene_preset 0..5 stamps six distinct setups with consistent counts', { skip: skipReason }, () => {
  const world = openWorld();
  const { w, h, d, handle, grid } = world;
  ex.scene_diorama(handle);
  const diorama = grid();
  const grids = [];
  for (let i = 0; i < 6; i++) {
    const reported = ex.scene_preset(handle, i) >>> 0;
    const g = grid();
    let nonAir = 0;
    for (const v of g) if (v) nonAir++;
    assert.equal(reported, nonAir, `preset ${i}: return value equals non-Air count`);
    assert.equal(reported, world.countAll(), `preset ${i}: sim_count agrees`);
    assert.ok(reported > 20000, `preset ${i}: substantial setup, got ${reported}`);
    grids.push(g);
    if (i === 0) assert.deepEqual(g, diorama, 'preset 0 equals the plain diorama');
    else assert.notDeepEqual(g, diorama, `preset ${i} differs from the plain diorama`);
  }
  // Presets 1..5 are distinct from each other (compare grids, not counts).
  for (let i = 1; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) assert.notDeepEqual(grids[i], grids[j], `presets ${i} and ${j} must differ`);
  }
  // scene_preset resets the grid: edits made after a preset vanish on the next call.
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2), cz = Math.floor(d / 2);
  ex.scene_preset(handle, 1);
  ex.sim_set_cell(handle, cx, cy, cz, MAT.GOLD);
  ex.scene_preset(handle, 1);
  const g = grid();
  assert.notEqual(g[cx + w * (cy + h * cz)], MAT.GOLD, 'scene_preset resets the grid before stamping');
});
