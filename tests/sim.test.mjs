#!/usr/bin/env bun
// ABI + accurate-chemistry conformance tests for the Blood/WASM simulation core.
// Spec: docs/ABI.md (ABI) and docs/CHEMISTRY_ACCURATE.md (reactions, 108 materials, ids 0..107).
// Run: bun tests/sim.test.mjs   (or: node tests/sim.test.mjs)
// Optional: SIM_WASM=<path> to test a specific wasm file, or pass a name filter as argv[2].

import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CANDIDATES = [process.env.SIM_WASM, join(ROOT, 'web', 'public', 'sim.wasm'), join(ROOT, 'sim', 'sim.wasm')].filter(Boolean);
const WASM_PATH = CANDIDATES.find((p) => existsSync(p));
if (!WASM_PATH) {
  console.error('sim.wasm not found. Looked in:\n  ' + CANDIDATES.join('\n  '));
  process.exit(2);
}

// All 108 fixed material ids (docs/ABI.md + docs/CHEMISTRY.md + docs/CHEMISTRY_ACCURATE.md).
const MAT = {
  AIR: 0, STONE: 1, SAND: 2, WATER: 3, LAVA: 4, STEAM: 5, ICE: 6, WOOD: 7, FIRE: 8, SMOKE: 9,
  ACID: 10, OIL: 11, PLANT: 12, SALT: 13, GLASS: 14, METAL: 15, GUNPOWDER: 16, ASH: 17,
  CRYSTAL: 18, BRINE: 19, MERCURY: 20, WALL: 21,
  HYDROGEN: 22, OXYGEN: 23, NITROGEN: 24, CO2: 25, METHANE: 26, CHLORINE: 27, AMMONIA: 28,
  ALCOHOL: 29, GASOLINE: 30, MILK: 31, HONEY: 32, SUGAR: 33, FLOUR: 34, COAL: 35, CHARCOAL: 36,
  SULFUR: 37, SALTPETER: 38, IRON: 39, COPPER: 40, GOLD: 41, LEAD: 42, SODIUM: 43, CALCIUM: 44,
  QUICKLIME: 45, SLAKED_LIME: 46, LIMESTONE: 47, RUST: 48, WAX: 49, LIQUID_WAX: 50, PLASTIC: 51,
  RUBBER: 52, PAPER: 53, CLOTH: 54, SPONGE: 55, WET_SPONGE: 56, SOAP: 57, SOAPY_WATER: 58,
  VINEGAR: 59, BAKING_SODA: 60, LEMON_JUICE: 61, BLEACH: 62, HYDROGEN_PEROXIDE: 63, INK: 64,
  TNT: 65, THERMITE: 66, MAGNESIUM: 67, POTASSIUM: 68, CEMENT: 69, CONCRETE: 70, CLAY: 71,
  BRICK: 72, MUD: 73, GRAVEL: 74, DIRT: 75, SEEDS: 76, LEAVES: 77, MEAT: 78, BREAD: 79,
  CHEESE: 80, CHOCOLATE: 81, BUTTER: 82, EGG: 83, COOKED_EGG: 84, SNOW: 85, OBSIDIAN: 86,
  BASALT: 87, PUMICE: 88, URANIUM: 89, LYE: 90, COPPER_OXIDE: 91, SULFUR_DIOXIDE: 92, SLAG: 93,
  CARAMEL: 94, SYRUP: 95,
  CARBON_MONOXIDE: 96, POTASSIUM_SULFIDE: 97, MAGNESIUM_OXIDE: 98, SODIUM_ACETATE: 99,
  CALCIUM_CHLORIDE: 100, IRON_CHLORIDE: 101, MOLTEN_IRON: 102, POTASSIUM_HYDROXIDE: 103,
  CHLORAMINE: 104, AMMONIUM_CHLORIDE: 105, HYDROGEN_CHLORIDE: 106, SODIUM_CITRATE: 107,
};
const MAX_MAT = 107;
const MAT_NAME = Object.fromEntries(Object.entries(MAT).map(([k, v]) => [v, k]));
const REQUIRED_EXPORTS = [
  'memory', 'sim_root', 'sim_init', 'sim_reset', 'sim_step', 'sim_place', 'sim_place_box',
  'sim_raycast', 'sim_copy_grid', 'sim_dims', 'sim_count', 'sim_tick', 'sim_get_cell', 'sim_set_cell',
];
const MODE = { PAINT: 0, FILL: 1, ERASE: 2 };
const FACE = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };

const bytes = readFileSync(WASM_PATH);
const module = await WebAssembly.compile(bytes);
const imports = WebAssembly.Module.imports(module);
const exportNames = WebAssembly.Module.exports(module).map((e) => e.name);
const instance = await WebAssembly.instantiate(module, {});
const ex = instance.exports;

const DIMS = ex.sim_dims();
const W = Number(DIMS & 0xFFFFn);
const H = Number((DIMS >> 16n) & 0xFFFFn);
const D = Number((DIMS >> 32n) & 0xFFFFn);
const N = W * H * D;
const idx = (x, y, z) => x + W * (y + H * z);

// ---------- tiny test harness ----------
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const filter = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : '';

// ---------- world helpers ----------
let scratchPtr = 0;
function ensureScratch() {
  if (scratchPtr) return;
  if (typeof ex.blood_alloc !== 'function') throw new Error('sim.wasm is missing blood_alloc (required by web/src/sim.js)');
  scratchPtr = ex.blood_alloc(N, 16) >>> 0;
  assert.ok(scratchPtr > 0, 'blood_alloc failed for grid scratch buffer');
}

class World {
  constructor(seed = 0xC0FFEE) {
    this.handle = ex.sim_init(seed >>> 0);
    assert.notEqual(this.handle, 0n, 'sim_init returned null handle');
  }
  reset() { ex.sim_reset(this.handle); return this; }
  step(n = 1) { ex.sim_step(this.handle, n >>> 0); return this; }
  tick() { return Number(ex.sim_tick(this.handle)); }
  count(m) { return ex.sim_count(this.handle, m >>> 0) >>> 0; }
  get(x, y, z) { return ex.sim_get_cell(this.handle, x | 0, y | 0, z | 0) >>> 0; }
  set(x, y, z, m) { return ex.sim_set_cell(this.handle, x | 0, y | 0, z | 0, m >>> 0) >>> 0; }
  place(x, y, z, m, r = 1, mode = MODE.PAINT) {
    return ex.sim_place(this.handle, x | 0, y | 0, z | 0, m >>> 0, r >>> 0, mode >>> 0) >>> 0;
  }
  placeBox(x0, y0, z0, x1, y1, z1, m, mode = MODE.PAINT) {
    return ex.sim_place_box(this.handle, x0 | 0, y0 | 0, z0 | 0, x1 | 0, y1 | 0, z1 | 0, m >>> 0, mode >>> 0) >>> 0;
  }
  ray(ox, oy, oz, dx, dy, dz, maxDist = 256) {
    const v = ex.sim_raycast(this.handle, +ox, +oy, +oz, +dx, +dy, +dz, +maxDist);
    return {
      hit: ((v >> 40n) & 1n) === 1n,
      x: Number(v & 0xFFn), y: Number((v >> 8n) & 0xFFn), z: Number((v >> 16n) & 0xFFn),
      mat: Number((v >> 24n) & 0xFFn), face: Number((v >> 32n) & 0xFFn),
      raw: v,
    };
  }
  snapshot() {
    ensureScratch();
    const n = ex.sim_copy_grid(this.handle, scratchPtr, N) >>> 0;
    assert.equal(n, N, 'sim_copy_grid must copy the full grid');
    return new Uint8Array(ex.memory.buffer, scratchPtr, N).slice();
  }
  hash() {
    const g = this.snapshot();
    let h = 0x811c9dc5;
    for (let i = 0; i < N; i++) { h ^= g[i]; h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}

const CX = W >> 1;
const CZ = D >> 1;

// Walled pocket around the 2-wide column x in [cx, cx+1], z = cz, y in [0, h).
function isolatePair(w, cx = CX, cz = CZ, h = 4) {
  w.placeBox(cx - 1, 0, cz - 1, cx - 1, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx + 2, 0, cz - 1, cx + 2, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx, 0, cz - 1, cx + 1, h - 1, cz - 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx, 0, cz + 1, cx + 1, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
}
// Walled pocket around the single column (cx, y, cz), y in [0, h).
function isolateColumn(w, cx = CX, cz = CZ, h = 4) {
  w.placeBox(cx - 1, 0, cz - 1, cx - 1, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx + 1, 0, cz - 1, cx + 1, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx, 0, cz - 1, cx, h - 1, cz - 1, MAT.WALL, MODE.PAINT);
  w.placeBox(cx, 0, cz + 1, cx, h - 1, cz + 1, MAT.WALL, MODE.PAINT);
}

// Step one tick at a time until pred(w, t) is true. Returns ticks stepped, or -1 on timeout.
function runUntil(w, pred, maxTicks, onTick) {
  for (let t = 1; t <= maxTicks; t++) {
    w.step(1);
    if (onTick) onTick(t);
    if (pred(w, t)) return t;
  }
  return -1;
}
function counts(w, ids) { return Object.fromEntries(ids.map((id) => [MAT_NAME[id] ?? id, w.count(id)])); }
function fmtCounts(w, ids) { return JSON.stringify(counts(w, ids)); }

// Sealed 2-cell pocket: a at (CX,0,CZ), b at (CX+1,0,CZ). ceil: 'a' | 'b' | 'both' | 'none'.
function pairWorld(seed, a, b, { ceil = 'none' } = {}) {
  const w = new World(seed).reset();
  isolatePair(w, CX, CZ, 4);
  if (ceil === 'a' || ceil === 'both') w.set(CX, 1, CZ, MAT.WALL);
  if (ceil === 'b' || ceil === 'both') w.set(CX + 1, 1, CZ, MAT.WALL);
  w.set(CX, 0, CZ, a);
  w.set(CX + 1, 0, CZ, b);
  return w;
}
// Sealed 2x2x1 pocket with a ceiling: a at (CX,0,CZ), b at (CX+1,0,CZ), c at (CX,0,CZ+1) (or (CX+1,0,CZ+1) with cAt:'b').
function quadWorld(seed, a, b, c = MAT.AIR, { cAt = 'a' } = {}) {
  const w = new World(seed).reset();
  w.placeBox(CX - 1, 0, CZ - 1, CX - 1, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX + 2, 0, CZ - 1, CX + 2, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX, 0, CZ - 1, CX + 1, 1, CZ - 1, MAT.WALL, MODE.PAINT);
  w.placeBox(CX, 0, CZ + 2, CX + 1, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX, 1, CZ, CX + 1, 1, CZ + 1, MAT.WALL, MODE.PAINT);
  w.set(CX, 0, CZ, a); w.set(CX + 1, 0, CZ, b);
  if (cAt === 'b') w.set(CX + 1, 0, CZ + 1, c); else w.set(CX, 0, CZ + 1, c);
  return w;
}
// Sealed 3-cell line with a ceiling: a at (CX-1,0,CZ), b at (CX,0,CZ), c at (CX+1,0,CZ).
function lineWorld(seed, a, b, c = MAT.AIR) {
  const w = new World(seed).reset();
  w.placeBox(CX - 2, 0, CZ - 1, CX - 2, 1, CZ + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(CX + 2, 0, CZ - 1, CX + 2, 1, CZ + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 0, CZ - 1, CX + 1, 1, CZ - 1, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 0, CZ + 1, CX + 1, 1, CZ + 1, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 1, CZ, CX + 1, 1, CZ, MAT.WALL, MODE.PAINT);
  w.set(CX - 1, 0, CZ, a); w.set(CX, 0, CZ, b); w.set(CX + 1, 0, CZ, c);
  return w;
}
// Sealed 3x3x1 room with a ceiling; center at (CX,0,CZ).
function roomWorld(seed) {
  const w = new World(seed).reset();
  w.placeBox(CX - 2, 0, CZ - 2, CX - 2, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX + 2, 0, CZ - 2, CX + 2, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 0, CZ - 2, CX + 1, 1, CZ - 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 0, CZ + 2, CX + 1, 1, CZ + 2, MAT.WALL, MODE.PAINT);
  w.placeBox(CX - 1, 1, CZ - 1, CX + 1, 1, CZ + 1, MAT.WALL, MODE.PAINT);
  return w;
}

function runReaction({ name, seed, setup, until, max = 200, track = [], assert: verify }) {
  test('chem: ' + name, () => {
    const w = setup(seed);
    const peaks = {};
    for (const id of track) peaks[id] = 0;
    const onTick = () => { for (const id of track) peaks[id] = Math.max(peaks[id] ?? 0, w.count(id)); };
    const t = until ? runUntil(w, (x) => until(x, peaks), max, onTick) : (w.step(max), max);
    const peakStr = JSON.stringify(Object.fromEntries(Object.entries(peaks).map(([k, v]) => [MAT_NAME[k] ?? k, v])));
    if (until) assert.ok(t > 0, 'no reaction within ' + max + ' ticks: ' + fmtCounts(w, track) + ' peaks=' + peakStr);
    verify(w, peaks, t);
  });
}
const rx = (name, opts) => runReaction({ name, ...opts });
const FIRE_A = { ceil: 'a' };

// =====================================================================================
// ABI tests
// =====================================================================================

test('wasm: zero host imports', () => {
  assert.equal(imports.length, 0, 'sim.wasm must have zero imports, found: ' + JSON.stringify(imports));
});

test('wasm: all ABI exports present', () => {
  const missing = REQUIRED_EXPORTS.filter((n) => !exportNames.includes(n));
  assert.deepEqual(missing, [], 'missing exports: ' + missing.join(', '));
  for (const n of REQUIRED_EXPORTS) {
    if (n === 'memory') assert.ok(ex.memory instanceof WebAssembly.Memory, 'memory export must be a Memory');
    else assert.equal(typeof ex[n], 'function', n + ' must be a function export');
  }
  assert.equal(typeof ex.blood_alloc, 'function', 'blood_alloc is required by web/src/sim.js');
});

test('sim_root returns 0x454C454D ("ELEM")', () => {
  assert.equal(ex.sim_root() >>> 0, 0x454C454D);
});

test('sim_dims: sane fixed dimensions', () => {
  assert.ok(W >= 16 && H >= 16 && D >= 16, 'dims too small: ' + W + 'x' + H + 'x' + D);
  assert.ok(W <= 255 && H <= 255 && D <= 255, 'dims must fit u8 raycast packing');
  assert.ok(N <= 80 * 56 * 80, 'dims exceed the 80x56x80 target: ' + W + 'x' + H + 'x' + D);
  assert.equal(ex.sim_dims(), DIMS, 'sim_dims must be stable');
});

test('sim_init: fresh world is all Air at tick 0', () => {
  const w = new World(1234);
  assert.equal(w.tick(), 0);
  assert.equal(w.count(MAT.AIR), N);
  for (let m = 1; m <= MAX_MAT; m++) assert.equal(w.count(m), 0, 'material ' + m + ' should be empty');
  assert.equal(w.get(0, 0, 0), MAT.AIR);
  assert.equal(w.get(W - 1, H - 1, D - 1), MAT.AIR);
});

test('sim_reset: clears grid, tick and reseeds', () => {
  const w = new World(77);
  w.placeBox(10, 0, 10, 20, 5, 20, MAT.SAND, MODE.PAINT);
  w.set(CX, 10, CZ, MAT.FIRE);
  w.step(5);
  assert.ok(w.tick() > 0);
  w.reset();
  assert.equal(w.tick(), 0);
  assert.equal(w.count(MAT.AIR), N);
  for (let m = 1; m <= MAX_MAT; m++) assert.equal(w.count(m), 0);
});

test('sim_set_cell / sim_get_cell: read, write, bounds, invalid material', () => {
  const w = new World(5);
  assert.equal(w.set(3, 4, 5, MAT.STONE), 1);
  assert.equal(w.get(3, 4, 5), MAT.STONE);
  assert.equal(w.count(MAT.STONE), 1);
  assert.equal(w.get(4, 4, 5), MAT.AIR);
  assert.equal(w.get(3, 5, 5), MAT.AIR);
  assert.equal(w.get(3, 4, 6), MAT.AIR);
  assert.equal(w.set(0, 0, 0, MAT.AIR), 1, 'writing Air over Air is a valid in-bounds write');
  assert.equal(w.set(W - 1, H - 1, D - 1, MAT.WALL), 1);
  assert.equal(w.get(W - 1, H - 1, D - 1), MAT.WALL);
  for (const [x, y, z] of [[-1, 0, 0], [0, -1, 0], [0, 0, -1], [W, 0, 0], [0, H, 0], [0, 0, D], [9999, 9999, 9999], [-9999, 0, 0]]) {
    assert.equal(w.get(x, y, z), 255, 'get_cell out of bounds ' + [x, y, z]);
    assert.equal(w.set(x, y, z, MAT.STONE), 0, 'set_cell out of bounds ' + [x, y, z]);
  }
  assert.equal(w.set(2, 2, 2, 108), 0, 'material 108 must be rejected');
  assert.equal(w.set(2, 2, 2, 999), 0, 'material 999 must be rejected');
  assert.equal(w.get(2, 2, 2), MAT.AIR);
  assert.equal(w.set(2, 2, 2, 107), 1, 'material 107 must be accepted');
  assert.equal(w.get(2, 2, 2), 107);
});

test('sim_place: paint mode fills a sphere and reports changed cells', () => {
  const w = new World(9);
  const r = 2;
  const changed = w.place(CX, 10, CZ, MAT.STONE, r, MODE.PAINT);
  let expected = 0;
  for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (dx * dx + dy * dy + dz * dz > r * r) continue;
    expected++;
    assert.equal(w.get(CX + dx, 10 + dy, CZ + dz), MAT.STONE, 'cell in sphere ' + [dx, dy, dz]);
  }
  assert.equal(changed, expected, 'changed count must equal sphere volume');
  assert.equal(w.count(MAT.STONE), expected);
  const one = w.place(CX + 10, 10, CZ, MAT.SAND, 0, MODE.PAINT);
  assert.equal(one, 1);
  assert.equal(w.get(CX + 10, 10, CZ), MAT.SAND);
});

test('sim_place: paint replaces anything except Wall', () => {
  const w = new World(10);
  w.place(CX, 10, CZ, MAT.STONE, 1, MODE.PAINT);
  w.set(CX, 10, CZ, MAT.WALL);
  const changed = w.place(CX, 10, CZ, MAT.LAVA, 1, MODE.PAINT);
  assert.equal(changed, 6, 'paint must skip the Wall cell');
  assert.equal(w.get(CX, 10, CZ), MAT.WALL, 'Wall must survive paint');
  assert.equal(w.count(MAT.WALL), 1);
  assert.equal(w.count(MAT.LAVA), 6, 'paint must replace existing Stone');
  assert.equal(w.count(MAT.STONE), 0);
});

test('sim_place: fill mode only replaces Air', () => {
  const w = new World(11);
  w.set(CX, 10, CZ, MAT.WATER);
  w.set(CX + 1, 10, CZ, MAT.WALL);
  const changed = w.place(CX, 10, CZ, MAT.STONE, 1, MODE.FILL);
  assert.equal(changed, 5, 'radius-1 sphere has 7 cells; water + wall are skipped');
  assert.equal(w.get(CX, 10, CZ), MAT.WATER, 'fill must not replace Water');
  assert.equal(w.get(CX + 1, 10, CZ), MAT.WALL, 'fill must not replace Wall');
  assert.equal(w.count(MAT.STONE), 5);
  assert.equal(w.count(MAT.WATER), 1);
});

test('sim_place: erase mode clears cells but never Wall', () => {
  const w = new World(12);
  w.place(CX, 10, CZ, MAT.STONE, 2, MODE.PAINT);
  w.set(CX, 10, CZ, MAT.WALL);
  w.set(CX + 1, 10, CZ, MAT.WALL);
  const changed = w.place(CX, 10, CZ, MAT.AIR, 2, MODE.ERASE);
  assert.equal(changed, 31, 'erase must clear 33 - 2 walls');
  assert.equal(w.count(MAT.STONE), 0);
  assert.equal(w.count(MAT.WALL), 2);
  assert.equal(w.get(CX, 10, CZ), MAT.WALL);
  assert.equal(w.get(CX + 1, 10, CZ), MAT.WALL);
  assert.equal(w.count(MAT.AIR), N - 2);
});

test('sim_place: out-of-bounds brush is clipped, never wraps', () => {
  const w = new World(13);
  assert.equal(w.place(-50, -50, -50, MAT.STONE, 3, MODE.PAINT), 0);
  assert.equal(w.place(W + 50, H + 50, D + 50, MAT.STONE, 3, MODE.PAINT), 0);
  let expected = 0;
  for (let dz = 0; dz <= 2; dz++) for (let dy = 0; dy <= 2; dy++) for (let dx = 0; dx <= 2; dx++) {
    if (dx * dx + dy * dy + dz * dz <= 4) expected++;
  }
  const changed = w.place(0, 0, 0, MAT.STONE, 2, MODE.PAINT);
  assert.equal(changed, expected);
  assert.equal(w.count(MAT.STONE), expected);
  assert.equal(w.get(W - 1, 0, 0), MAT.AIR);
  assert.equal(w.get(0, H - 1, 0), MAT.AIR);
  assert.equal(w.get(0, 0, D - 1), MAT.AIR);
});

test('sim_place_box: inclusive box, modes, clipping', () => {
  const w = new World(14);
  const changed = w.placeBox(10, 0, 10, 12, 2, 12, MAT.STONE, MODE.PAINT);
  assert.equal(changed, 27, '3x3x3 inclusive box');
  assert.equal(w.get(10, 0, 10), MAT.STONE);
  assert.equal(w.get(12, 2, 12), MAT.STONE);
  assert.equal(w.get(13, 2, 12), MAT.AIR);
  assert.equal(w.get(9, 0, 10), MAT.AIR);
  w.set(11, 2, 11, MAT.WALL);
  const erased = w.placeBox(10, 0, 10, 12, 2, 12, MAT.AIR, MODE.ERASE);
  assert.equal(erased, 26, 'erase clears 27 - 1 wall');
  assert.equal(w.get(11, 2, 11), MAT.WALL);
  assert.equal(w.count(MAT.STONE), 0);
  w.reset();
  w.set(11, 1, 11, MAT.WATER);
  w.set(11, 2, 11, MAT.WALL);
  const filled = w.placeBox(10, 0, 10, 12, 2, 12, MAT.SAND, MODE.FILL);
  assert.equal(filled, 25, 'fill skips the Water and Wall cells');
  assert.equal(w.get(11, 1, 11), MAT.WATER);
  assert.equal(w.get(11, 2, 11), MAT.WALL);
  assert.equal(w.get(10, 0, 10), MAT.SAND);
  assert.equal(w.count(MAT.SAND), 25);
  assert.equal(w.placeBox(10, 0, 10, 12, 2, 12, MAT.STONE, MODE.FILL), 0, 'fill must not replace non-Air');
  const clipped = w.placeBox(-2, -2, -2, 1, 1, 1, MAT.GLASS, MODE.PAINT);
  assert.equal(clipped, 8, '2x2x2 in-bounds corner');
  assert.equal(w.placeBox(-10, -10, -10, -1, -1, -1, MAT.GLASS, MODE.PAINT), 0);
  assert.equal(w.placeBox(W, 0, 0, W + 5, 5, 5, MAT.GLASS, MODE.PAINT), 0);
  assert.equal(w.placeBox(30, 30, 30, 30, 30, 30, MAT.METAL, MODE.PAINT), 1);
  assert.equal(w.get(30, 30, 30), MAT.METAL);
});

test('sim_raycast: hit on every face, miss, inside-origin, non-normalized dir, max_dist', () => {
  const w = new World(15);
  const p = [CX, 20, CZ];
  w.set(p[0], p[1], p[2], MAT.STONE);
  let r = w.ray(p[0] + 10, p[1], p[2], -1, 0, 0, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.PX]);
  r = w.ray(p[0] - 10, p[1], p[2], 1, 0, 0, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.NX]);
  r = w.ray(p[0], p[1] + 10, p[2], 0, -1, 0, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.PY]);
  r = w.ray(p[0], p[1] - 10, p[2], 0, 1, 0, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.NY]);
  r = w.ray(p[0], p[1], p[2] + 10, 0, 0, -1, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.PZ]);
  r = w.ray(p[0], p[1], p[2] - 10, 0, 0, 1, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, FACE.NZ]);
  r = w.ray(p[0] - 10, p[1], p[2], 7, 0, 0, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.face], [p[0], p[1], p[2], FACE.NX]);
  r = w.ray(p[0] - 8.5, p[1] - 8.5, p[2] - 8.5, 1, 1, 1, 100);
  assert.equal(r.hit, true); assert.deepEqual([r.x, r.y, r.z, r.mat], [p[0], p[1], p[2], MAT.STONE]);
  const e = new World(16);
  r = e.ray(0.5, 0.5, 0.5, 1, 0, 0, 1000);
  assert.equal(r.hit, false, 'ray through empty world must miss');
  assert.equal((r.raw >> 40n) & 1n, 0n);
  r = w.ray(p[0] - 10, p[1], p[2], -1, 0, 0, 100);
  assert.equal(r.hit, false);
  r = w.ray(p[0] - 10, p[1], p[2], 1, 0, 0, 5);
  assert.equal(r.hit, false, 'block is 10 units away, max_dist 5 must miss');
  r = w.ray(p[0] - 10, p[1], p[2], 1, 0, 0, 10.5);
  assert.equal(r.hit, true, 'max_dist 10.5 must reach the block');
  r = w.ray(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, 1, 0, 0, 10);
  assert.equal(r.hit, true);
  assert.deepEqual([r.x, r.y, r.z, r.mat, r.face], [p[0], p[1], p[2], MAT.STONE, 0]);
  assert.equal(w.count(MAT.STONE), 1);
  assert.equal(r.raw >> 41n, 0n, 'unused high bits must be zero');
});

test('sim_copy_grid: full copy matches sim_get_cell, rejects short buffers', () => {
  const w = new World(17);
  w.placeBox(5, 0, 5, 15, 4, 15, MAT.SAND, MODE.PAINT);
  w.placeBox(20, 0, 20, 30, 3, 30, MAT.WATER, MODE.PAINT);
  w.place(CX, 30, CZ, MAT.LAVA, 2, MODE.PAINT);
  w.set(CX, 40, CZ, MAT.WALL);
  w.set(CX + 5, 40, CZ, MAT.TNT);
  w.set(CX - 5, 40, CZ, MAT.GOLD);
  w.step(3);
  ensureScratch();
  assert.equal(ex.sim_copy_grid(w.handle, scratchPtr, N - 1) >>> 0, 0, 'short buffer must return 0');
  assert.equal(ex.sim_copy_grid(w.handle, scratchPtr, 0) >>> 0, 0, 'zero-length buffer must return 0');
  const g = w.snapshot();
  assert.equal(g.length, N);
  let mismatches = 0;
  for (let z = 0; z < D; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (g[idx(x, y, z)] !== w.get(x, y, z)) mismatches++;
  }
  assert.equal(mismatches, 0, 'copy_grid must match get_cell for every cell');
  for (const m of [MAT.AIR, MAT.SAND, MAT.WATER, MAT.LAVA, MAT.WALL, MAT.TNT, MAT.GOLD]) {
    let c = 0;
    for (let i = 0; i < N; i++) if (g[i] === m) c++;
    assert.equal(w.count(m), c, 'sim_count disagrees with grid for ' + MAT_NAME[m]);
  }
});

test('sim_step: tick counter and clamp 1..8', () => {
  const w = new World(18);
  assert.equal(w.tick(), 0);
  w.step(1); assert.equal(w.tick(), 1);
  w.step(3); assert.equal(w.tick(), 4);
  w.step(8); assert.equal(w.tick(), 12);
  w.step(0); assert.equal(w.tick(), 13, 'step(0) must clamp to 1');
  w.step(100); assert.equal(w.tick(), 21, 'step(100) must clamp to 8');
});

// Mixed scene used by the determinism and performance tests (core + accurate-chemistry materials).
function buildBusyScene(w) {
  w.placeBox(10, 0, 10, 30, 8, 30, MAT.SAND, MODE.PAINT);
  w.placeBox(20, 0, 20, 40, 6, 40, MAT.WATER, MODE.PAINT);
  w.placeBox(25, 0, 25, 35, 3, 35, MAT.LAVA, MODE.PAINT);
  w.placeBox(15, 0, 35, 25, 2, 45, MAT.GUNPOWDER, MODE.PAINT);
  w.set(20, 3, 40, MAT.FIRE);
  w.place(30, 20, 30, MAT.ACID, 2, MODE.PAINT);
  w.place(12, 15, 12, MAT.PLANT, 1, MODE.PAINT);
  w.place(45, 15, 45, MAT.CRYSTAL, 1, MODE.PAINT);
  w.place(50, 15, 20, MAT.ICE, 2, MODE.PAINT);
  w.placeBox(55, 0, 10, 62, 2, 17, MAT.SODIUM, MODE.PAINT);
  w.placeBox(55, 0, 20, 62, 2, 27, MAT.TNT, MODE.PAINT);
  w.placeBox(55, 0, 30, 62, 2, 37, MAT.THERMITE, MODE.PAINT);
  w.placeBox(5, 0, 55, 12, 2, 62, MAT.IRON, MODE.PAINT);
  w.placeBox(5, 3, 55, 12, 5, 62, MAT.WATER, MODE.PAINT);
  w.placeBox(5, 6, 55, 12, 8, 62, MAT.OXYGEN, MODE.PAINT);
  w.placeBox(20, 0, 55, 26, 2, 61, MAT.MILK, MODE.PAINT);
  w.place(23, 3, 58, MAT.ACID, 1, MODE.PAINT);
  w.placeBox(60, 20, 60, 66, 22, 66, MAT.HYDROGEN, MODE.PAINT);
  w.placeBox(60, 20, 68, 66, 22, 74, MAT.OXYGEN, MODE.PAINT);
  w.set(63, 21, 67, MAT.FIRE);
  w.placeBox(35, 0, 55, 40, 2, 60, MAT.GASOLINE, MODE.PAINT);
  w.set(37, 3, 57, MAT.FIRE);
  w.placeBox(45, 0, 55, 50, 2, 60, MAT.URANIUM, MODE.PAINT);
  w.placeBox(45, 3, 55, 50, 4, 60, MAT.LAVA, MODE.PAINT);
  w.placeBox(0, 13, 40, 8, 15, 48, MAT.ALCOHOL, MODE.PAINT);
  w.placeBox(0, 13, 50, 8, 15, 58, MAT.COAL, MODE.PAINT);
  w.placeBox(0, 13, 60, 8, 15, 68, MAT.SULFUR, MODE.PAINT);
  w.placeBox(60, 13, 30, 70, 15, 40, MAT.MAGNESIUM, MODE.PAINT);
  w.placeBox(60, 13, 42, 70, 15, 52, MAT.CLAY, MODE.PAINT);
  w.placeBox(30, 13, 60, 40, 15, 70, MAT.SUGAR, MODE.PAINT);
  w.placeBox(42, 13, 60, 52, 15, 70, MAT.WATER, MODE.PAINT);
  w.placeBox(20, 13, 0, 30, 15, 10, MAT.METHANE, MODE.PAINT);
  w.placeBox(32, 13, 0, 42, 15, 10, MAT.CARBON_MONOXIDE, MODE.PAINT);
  w.placeBox(44, 13, 0, 54, 15, 10, MAT.HYDROGEN_CHLORIDE, MODE.PAINT);
  w.placeBox(56, 13, 0, 66, 15, 10, MAT.AMMONIA, MODE.PAINT);
  w.placeBox(20, 13, 20, 30, 15, 30, MAT.BLEACH, MODE.PAINT);
  w.placeBox(20, 16, 20, 30, 17, 30, MAT.HYDROGEN_PEROXIDE, MODE.PAINT);
  w.placeBox(44, 13, 20, 54, 15, 30, MAT.CEMENT, MODE.PAINT);
  w.placeBox(44, 16, 20, 54, 17, 30, MAT.WATER, MODE.PAINT);
  w.set(5, 16, 45, MAT.FIRE);
  w.set(65, 16, 35, MAT.FIRE);
  w.set(35, 16, 65, MAT.FIRE);
  w.set(25, 16, 5, MAT.FIRE);
  w.set(49, 16, 5, MAT.FIRE);
  w.set(25, 18, 25, MAT.FIRE);
}

test('determinism: same seed + same calls => identical grid; reset replays identically', () => {
  const a = new World(0xDEADBEEF); buildBusyScene(a);
  for (let i = 0; i < 40; i++) a.step(1);
  const b = new World(0xDEADBEEF); buildBusyScene(b);
  for (let i = 0; i < 40; i++) b.step(1);
  assert.equal(a.tick(), 40); assert.equal(b.tick(), 40);
  assert.equal(a.hash(), b.hash(), 'two worlds with the same seed and calls must match');
  const firstHash = a.hash();
  a.reset();
  buildBusyScene(a);
  for (let i = 0; i < 40; i++) a.step(1);
  assert.equal(a.hash(), firstHash, 'sim_reset must reseed deterministically');
  const c = new World(0xDEADBEEF); buildBusyScene(c);
  for (let i = 0; i < 10; i++) c.step(4);
  assert.equal(c.tick(), 40);
  assert.equal(c.hash(), firstHash, 'step(4)x10 must match step(1)x40');
});

test('materials: every id 0..107 can be placed and read back (set_cell, place, place_box)', () => {
  const w = new World(4242);
  const cell = (k, baseY) => [2 + (k % 70), baseY + Math.floor(k / 70) * 2, 10];
  for (let id = 0; id <= MAX_MAT; id++) {
    const [x, y, z] = cell(id, 10);
    assert.equal(w.set(x, y, z, id), 1, 'set_cell id ' + id);
    assert.equal(w.get(x, y, z), id, 'get_cell id ' + id);
  }
  for (let id = 1; id <= MAX_MAT; id++) assert.equal(w.count(id), 1, 'count id ' + id);
  assert.equal(w.count(0), N - MAX_MAT, 'air count after placing ids 1..107');
  for (let id = 0; id <= MAX_MAT; id++) {
    const [x, y, z] = cell(id, 20);
    if (id === 0) w.set(x, y, z, MAT.STONE);
    assert.equal(w.place(x, y, z, id, 0, MODE.PAINT), 1, 'place id ' + id);
    assert.equal(w.get(x, y, z), id, 'place readback id ' + id);
  }
  for (let id = 0; id <= MAX_MAT; id++) {
    const [x, y, z] = cell(id, 30);
    if (id === 0) w.set(x, y, z, MAT.STONE);
    assert.equal(w.placeBox(x, y, z, x, y, z, id, MODE.PAINT), 1, 'place_box id ' + id);
    assert.equal(w.get(x, y, z), id, 'place_box readback id ' + id);
  }
  for (let id = 22; id <= MAX_MAT; id++) {
    const [x, y, z] = cell(id, 10);
    assert.equal(w.get(x, y, z), id, 'id ' + id + ' must read back as itself');
  }
});

test('materials: ids 108+ are rejected by every entry point', () => {
  const w = new World(4243).reset();
  assert.equal(w.set(CX, 10, CZ, 108), 0, 'set_cell 108');
  assert.equal(w.set(CX, 10, CZ, 200), 0, 'set_cell 200');
  assert.equal(w.place(CX, 10, CZ, 108, 1, MODE.PAINT), 0, 'place 108');
  assert.equal(w.placeBox(CX, 10, CZ, CX + 1, 11, CZ + 1, 108, MODE.PAINT), 0, 'place_box 108');
  assert.equal(w.count(108), 0, 'count 108');
  assert.equal(w.count(255), 0, 'count 255');
  assert.equal(w.count(MAT.AIR), N, 'grid untouched');
});

test('perf: sim_step(1) on a busy mixed grid', () => {
  const w = new World(0xBEEF).reset();
  w.placeBox(0, 0, 0, W - 1, 5, D - 1, MAT.SAND, MODE.PAINT);
  w.placeBox(0, 6, 0, W - 1, 9, D - 1, MAT.WATER, MODE.PAINT);
  w.placeBox(5, 10, 5, 25, 12, 25, MAT.LAVA, MODE.PAINT);
  w.placeBox(30, 10, 30, 50, 12, 50, MAT.OIL, MODE.PAINT);
  w.placeBox(55, 10, 55, 70, 12, 70, MAT.ACID, MODE.PAINT);
  w.placeBox(10, 13, 50, 20, 15, 60, MAT.GUNPOWDER, MODE.PAINT);
  w.placeBox(40, 13, 10, 60, 14, 20, MAT.PLANT, MODE.PAINT);
  w.placeBox(60, 13, 10, 70, 15, 20, MAT.ICE, MODE.PAINT);
  w.placeBox(10, 20, 10, 30, 22, 30, MAT.STEAM, MODE.PAINT);
  w.set(15, 16, 55, MAT.FIRE);
  // accurate-chemistry materials spread over the rest of the tank
  w.placeBox(0, 13, 40, 8, 15, 48, MAT.GASOLINE, MODE.PAINT);
  w.placeBox(0, 13, 50, 8, 15, 58, MAT.ALCOHOL, MODE.PAINT);
  w.placeBox(0, 13, 60, 8, 15, 68, MAT.SODIUM, MODE.PAINT);
  w.placeBox(0, 13, 70, 8, 15, 78, MAT.TNT, MODE.PAINT);
  w.placeBox(60, 13, 30, 70, 15, 40, MAT.THERMITE, MODE.PAINT);
  w.placeBox(60, 13, 42, 70, 15, 52, MAT.IRON, MODE.PAINT);
  w.placeBox(60, 16, 42, 70, 17, 52, MAT.WATER, MODE.PAINT);
  w.placeBox(60, 18, 42, 70, 19, 52, MAT.OXYGEN, MODE.PAINT);
  w.placeBox(30, 13, 60, 40, 15, 70, MAT.MILK, MODE.PAINT);
  w.placeBox(42, 13, 60, 52, 15, 70, MAT.SUGAR, MODE.PAINT);
  w.placeBox(30, 16, 60, 52, 17, 70, MAT.WATER, MODE.PAINT);
  w.placeBox(20, 13, 0, 30, 15, 10, MAT.HYDROGEN, MODE.PAINT);
  w.placeBox(32, 13, 0, 42, 15, 10, MAT.OXYGEN, MODE.PAINT);
  w.placeBox(44, 13, 0, 54, 15, 10, MAT.METHANE, MODE.PAINT);
  w.placeBox(56, 13, 0, 66, 15, 10, MAT.COAL, MODE.PAINT);
  w.placeBox(56, 16, 0, 66, 17, 10, MAT.SULFUR, MODE.PAINT);
  w.placeBox(20, 13, 20, 30, 15, 30, MAT.BLEACH, MODE.PAINT);
  w.placeBox(20, 16, 20, 30, 17, 30, MAT.HYDROGEN_PEROXIDE, MODE.PAINT);
  w.placeBox(44, 13, 20, 54, 15, 30, MAT.CLAY, MODE.PAINT);
  w.placeBox(44, 16, 20, 54, 17, 30, MAT.WATER, MODE.PAINT);
  w.placeBox(10, 13, 20, 16, 15, 26, MAT.HYDROGEN_CHLORIDE, MODE.PAINT);
  w.placeBox(10, 13, 28, 16, 15, 34, MAT.AMMONIA, MODE.PAINT);
  w.set(5, 16, 45, MAT.FIRE);
  w.set(65, 16, 35, MAT.FIRE);
  w.set(35, 16, 65, MAT.FIRE);
  w.set(25, 16, 5, MAT.FIRE);
  w.set(61, 16, 5, MAT.FIRE);
  w.set(25, 18, 25, MAT.FIRE);
  w.step(5); // warm up
  const runs = 30;
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) w.step(1);
  const avg = (performance.now() - t0) / runs;
  console.log('    [perf] ' + W + 'x' + H + 'x' + D + ' (' + N.toLocaleString() + ' cells), busy mixed grid: ' + avg.toFixed(2) + ' ms/step avg over ' + runs + ' steps');
  if (avg > 8) console.log('    [perf] WARNING: above the ~8 ms target in docs/ABI.md');
  assert.ok(avg < 16, 'sim_step(1) too slow: ' + avg.toFixed(2) + ' ms (hard limit 16 ms)');
});

// =====================================================================================
// Accurate chemistry — A. Combustion and explosions (docs/CHEMISTRY_ACCURATE.md)
// =====================================================================================

rx('A1 Hydrogen + Fire -> Steam', { seed: 301, setup: (s) => quadWorld(s, MAT.FIRE, MAT.HYDROGEN), until: (w, p) => w.count(MAT.HYDROGEN) === 0 && p[MAT.STEAM] >= 1, max: 120, track: [MAT.HYDROGEN, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN), 0); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });

test('chem: A2 Hydrogen + Oxygen + Fire -> Steam explosion', () => {
  const w = lineWorld(302, MAT.FIRE, MAT.HYDROGEN, MAT.OXYGEN);
  // Stone markers 2 cells from the hydrogen cell: a radius-2 blast must destroy them.
  const markers = [[CX, 2, CZ], [CX, 0, CZ + 2]];
  for (const [x, y, z] of markers) { assert.equal(w.get(x, y, z), MAT.AIR); w.set(x, y, z, MAT.STONE); }
  let maxSteam = 0, maxFire = 0;
  const t = runUntil(w, (x) => x.count(MAT.HYDROGEN) === 0 && x.count(MAT.OXYGEN) === 0, 60, () => { maxSteam = Math.max(maxSteam, w.count(MAT.STEAM)); maxFire = Math.max(maxFire, w.count(MAT.FIRE)); });
  assert.ok(t > 0, 'no explosion: ' + fmtCounts(w, [MAT.HYDROGEN, MAT.OXYGEN, MAT.STEAM, MAT.FIRE]));
  assert.equal(w.count(MAT.HYDROGEN), 0, 'hydrogen consumed');
  assert.equal(w.count(MAT.OXYGEN), 0, 'oxygen consumed');
  assert.ok(maxSteam >= 1, 'steam produced');
  const survivors = markers.filter(([x, y, z]) => w.get(x, y, z) === MAT.STONE);
  assert.equal(survivors.length, 0, 'explosion radius must be at least 2 (markers survived: ' + JSON.stringify(survivors) + ')');
});

rx('A3 Methane + Fire -> CO2 + Steam', { seed: 303, setup: (s) => quadWorld(s, MAT.FIRE, MAT.METHANE), until: (w, p) => w.count(MAT.METHANE) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 120, track: [MAT.METHANE, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.METHANE), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A4 Carbon Monoxide + Fire -> CO2', { seed: 304, setup: (s) => quadWorld(s, MAT.FIRE, MAT.CARBON_MONOXIDE), until: (w, p) => w.count(MAT.CARBON_MONOXIDE) === 0 && p[MAT.CO2] >= 1, max: 120, track: [MAT.CARBON_MONOXIDE, MAT.CO2], assert: (w, p) => { assert.equal(w.count(MAT.CARBON_MONOXIDE), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); } });
rx('A5 Alcohol + Fire -> CO2 + Steam', { seed: 305, setup: (s) => pairWorld(s, MAT.FIRE, MAT.ALCOHOL, FIRE_A), until: (w, p) => w.count(MAT.ALCOHOL) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 160, track: [MAT.ALCOHOL, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.ALCOHOL), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A6 Gasoline + Fire -> CO2 + Steam', { seed: 306, setup: (s) => pairWorld(s, MAT.FIRE, MAT.GASOLINE, FIRE_A), until: (w, p) => w.count(MAT.GASOLINE) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 160, track: [MAT.GASOLINE, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.GASOLINE), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A7 Oil + Fire -> CO2 + Steam', { seed: 307, setup: (s) => pairWorld(s, MAT.FIRE, MAT.OIL, FIRE_A), until: (w, p) => w.count(MAT.OIL) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 160, track: [MAT.OIL, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.OIL), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A8 Wax + Fire -> CO2 + Steam', { seed: 308, setup: (s) => pairWorld(s, MAT.FIRE, MAT.WAX, FIRE_A), until: (w, p) => w.count(MAT.WAX) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.WAX, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.WAX), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A8 Liquid Wax + Fire -> CO2 + Steam', { seed: 309, setup: (s) => pairWorld(s, MAT.FIRE, MAT.LIQUID_WAX, FIRE_A), until: (w, p) => w.count(MAT.LIQUID_WAX) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.LIQUID_WAX, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.LIQUID_WAX), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A9 Coal + Fire -> CO2 + Ash', { seed: 310, setup: (s) => pairWorld(s, MAT.FIRE, MAT.COAL, FIRE_A), until: (w, p) => w.count(MAT.COAL) === 0 && p[MAT.CO2] >= 1 && w.count(MAT.ASH) >= 1, max: 240, track: [MAT.COAL, MAT.CO2, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.COAL), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(w.count(MAT.ASH) >= 1, 'ash'); } });
rx('A10 Charcoal + Fire -> CO2 + Ash', { seed: 311, setup: (s) => pairWorld(s, MAT.FIRE, MAT.CHARCOAL, FIRE_A), until: (w, p) => w.count(MAT.CHARCOAL) === 0 && p[MAT.CO2] >= 1 && w.count(MAT.ASH) >= 1, max: 240, track: [MAT.CHARCOAL, MAT.CO2, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.CHARCOAL), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(w.count(MAT.ASH) >= 1, 'ash'); } });
rx('A11 Sulfur + Fire -> Sulfur Dioxide', { seed: 312, setup: (s) => pairWorld(s, MAT.FIRE, MAT.SULFUR, FIRE_A), until: (w, p) => w.count(MAT.SULFUR) === 0 && p[MAT.SULFUR_DIOXIDE] >= 1, max: 160, track: [MAT.SULFUR, MAT.SULFUR_DIOXIDE], assert: (w, p) => { assert.equal(w.count(MAT.SULFUR), 0); assert.ok(p[MAT.SULFUR_DIOXIDE] >= 1, 'SO2'); } });
rx('A12 Magnesium + Fire -> Magnesium Oxide + Fire', { seed: 313, setup: (s) => pairWorld(s, MAT.FIRE, MAT.MAGNESIUM, FIRE_A), until: (w, p) => w.count(MAT.MAGNESIUM) === 0 && w.count(MAT.MAGNESIUM_OXIDE) >= 1, max: 200, track: [MAT.MAGNESIUM, MAT.MAGNESIUM_OXIDE, MAT.FIRE], assert: (w, p) => { assert.equal(w.count(MAT.MAGNESIUM), 0); assert.ok(w.count(MAT.MAGNESIUM_OXIDE) >= 1, 'MgO'); assert.ok(p[MAT.FIRE] >= 1, 'fire'); } });

test('chem: A13 Gunpowder + Fire -> N2 + CO2 + K2S explosion (radius >= 2)', () => {
  const w = new World(314).reset();
  const cy = 20;
  w.set(CX, cy, CZ, MAT.GUNPOWDER);
  const markers = [[CX + 2, cy, CZ], [CX - 2, cy, CZ], [CX, cy + 2, CZ], [CX, cy - 2, CZ], [CX, cy, CZ + 2], [CX, cy, CZ - 2]];
  for (const [x, y, z] of markers) { assert.equal(w.get(x, y, z), MAT.AIR); w.set(x, y, z, MAT.STONE); }
  w.set(CX - 1, cy, CZ, MAT.FIRE);
  let maxN2 = 0, maxCO2 = 0, maxK2S = 0, maxFire = 0, maxSmoke = 0;
  const t = runUntil(w, (x) => x.count(MAT.GUNPOWDER) === 0, 40, () => {
    maxN2 = Math.max(maxN2, w.count(MAT.NITROGEN)); maxCO2 = Math.max(maxCO2, w.count(MAT.CO2));
    maxK2S = Math.max(maxK2S, w.count(MAT.POTASSIUM_SULFIDE)); maxFire = Math.max(maxFire, w.count(MAT.FIRE)); maxSmoke = Math.max(maxSmoke, w.count(MAT.SMOKE));
  });
  assert.ok(t > 0, 'gunpowder never detonated: ' + fmtCounts(w, [MAT.GUNPOWDER, MAT.NITROGEN, MAT.CO2, MAT.POTASSIUM_SULFIDE]));
  assert.equal(w.count(MAT.GUNPOWDER), 0, 'gunpowder consumed');
  assert.ok(maxN2 >= 1, 'nitrogen produced');
  assert.ok(maxCO2 >= 1, 'CO2 produced');
  assert.ok(maxK2S >= 1, 'potassium sulfide produced');
  const survivors = markers.filter(([x, y, z]) => w.get(x, y, z) === MAT.STONE);
  assert.equal(survivors.length, 0, 'blast radius must be at least 2 (markers survived: ' + JSON.stringify(survivors) + ')');
});

test('chem: A14 TNT + Fire -> N2 + Steam + CO + Ash, large explosion (radius >= 4)', () => {
  const w = new World(315).reset();
  const cy = 24;
  w.set(CX, cy, CZ, MAT.TNT);
  const markers = [[CX + 4, cy, CZ], [CX - 4, cy, CZ], [CX, cy + 4, CZ], [CX, cy - 4, CZ], [CX, cy, CZ + 4], [CX, cy, CZ - 4]];
  for (const [x, y, z] of markers) { assert.equal(w.get(x, y, z), MAT.AIR); w.set(x, y, z, MAT.STONE); }
  w.set(CX - 1, cy, CZ, MAT.FIRE);
  let maxN2 = 0, maxSteam = 0, maxCO = 0, maxAsh = 0, maxFire = 0, maxSmoke = 0;
  const t = runUntil(w, (x) => x.count(MAT.TNT) === 0, 40, () => {
    maxN2 = Math.max(maxN2, w.count(MAT.NITROGEN)); maxSteam = Math.max(maxSteam, w.count(MAT.STEAM));
    maxCO = Math.max(maxCO, w.count(MAT.CARBON_MONOXIDE)); maxAsh = Math.max(maxAsh, w.count(MAT.ASH));
    maxFire = Math.max(maxFire, w.count(MAT.FIRE)); maxSmoke = Math.max(maxSmoke, w.count(MAT.SMOKE));
  });
  assert.ok(t > 0, 'TNT never detonated: ' + fmtCounts(w, [MAT.TNT, MAT.NITROGEN, MAT.STEAM, MAT.CARBON_MONOXIDE, MAT.ASH]));
  assert.equal(w.count(MAT.TNT), 0, 'TNT consumed');
  assert.ok(maxN2 >= 1, 'nitrogen produced');
  assert.ok(maxSteam >= 1, 'steam produced');
  assert.ok(maxCO >= 1, 'carbon monoxide produced');
  assert.ok(maxAsh >= 1, 'ash (carbon) produced');
  const survivors = markers.filter(([x, y, z]) => w.get(x, y, z) === MAT.STONE);
  assert.equal(survivors.length, 0, 'TNT blast radius must be at least 4 (markers survived: ' + JSON.stringify(survivors) + ')');
});

rx('A15 Thermite + Fire -> Molten Iron + Slag', {
  seed: 316,
  setup: (s) => { const w = new World(s).reset(); const y = 10; w.set(CX - 1, y, CZ, MAT.FIRE); w.set(CX - 1, y + 1, CZ, MAT.WALL); w.set(CX - 1, y, CZ - 1, MAT.WALL); w.set(CX - 1, y, CZ + 1, MAT.WALL); w.set(CX - 2, y, CZ, MAT.WALL); w.set(CX, y, CZ, MAT.THERMITE); return w; },
  until: (w, p) => w.count(MAT.THERMITE) === 0 && p[MAT.MOLTEN_IRON] >= 1 && w.count(MAT.SLAG) >= 1, max: 120, track: [MAT.THERMITE, MAT.MOLTEN_IRON, MAT.SLAG],
  assert: (w, p) => { assert.equal(w.count(MAT.THERMITE), 0); assert.ok(p[MAT.MOLTEN_IRON] >= 1, 'molten iron'); assert.ok(w.count(MAT.SLAG) >= 1, 'slag'); },
});

for (const [label, id] of [['Wood', MAT.WOOD], ['Paper', MAT.PAPER], ['Cloth', MAT.CLOTH], ['Leaves', MAT.LEAVES], ['Plant', MAT.PLANT], ['Flour', MAT.FLOUR], ['Meat', MAT.MEAT], ['Bread', MAT.BREAD], ['Cheese', MAT.CHEESE], ['Chocolate', MAT.CHOCOLATE], ['Butter', MAT.BUTTER], ['Cooked Egg', MAT.COOKED_EGG], ['Caramel', MAT.CARAMEL], ['Plastic', MAT.PLASTIC], ['Rubber', MAT.RUBBER]]) {
  rx('A16 ' + label + ' + Fire -> CO2 + Steam + Ash', {
    seed: 320 + id, setup: (s) => pairWorld(s, MAT.FIRE, id, FIRE_A),
    until: (w, p) => w.count(id) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 260,
    track: [id, MAT.CO2, MAT.STEAM, MAT.ASH],
    assert: (w, p) => { assert.equal(w.count(id), 0, label + ' consumed'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.ASH] >= 1, 'ash'); },
  });
}
rx('A17 Sugar + Fire -> CO2 + Steam', { seed: 360, setup: (s) => pairWorld(s, MAT.FIRE, MAT.SUGAR, FIRE_A), until: (w, p) => w.count(MAT.SUGAR) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.SUGAR, MAT.CO2, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.SUGAR), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A18 Honey + Fire -> CO2 + Steam + Ash', { seed: 361, setup: (s) => pairWorld(s, MAT.FIRE, MAT.HONEY, FIRE_A), until: (w, p) => w.count(MAT.HONEY) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 220, track: [MAT.HONEY, MAT.CO2, MAT.STEAM, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.HONEY), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.ASH] >= 1, 'ash'); } });
rx('A18 Syrup + Fire -> CO2 + Steam + Ash', { seed: 362, setup: (s) => pairWorld(s, MAT.FIRE, MAT.SYRUP, FIRE_A), until: (w, p) => w.count(MAT.SYRUP) === 0 && p[MAT.CO2] >= 1 && p[MAT.STEAM] >= 1, max: 220, track: [MAT.SYRUP, MAT.CO2, MAT.STEAM, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.SYRUP), 0); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.ASH] >= 1, 'ash'); } });

test('chem: A19 Oxygen + Fire -> fire lives longer (vs nitrogen control)', () => {
  const ox = quadWorld(363, MAT.FIRE, MAT.OXYGEN);
  const ctrl = quadWorld(363, MAT.FIRE, MAT.NITROGEN);
  ox.step(50); ctrl.step(50);
  assert.ok(ox.count(MAT.FIRE) >= 1, 'fire next to pure oxygen must still be burning after 50 ticks');
  assert.equal(ctrl.count(MAT.FIRE), 0, 'control fire (next to nitrogen) must have burned out by tick 50');
});

rx('A20 CO2 + Fire -> CO2 + Air (smothered)', { seed: 364, setup: (s) => quadWorld(s, MAT.FIRE, MAT.CO2), until: (w) => w.count(MAT.FIRE) === 0, max: 80, track: [MAT.FIRE, MAT.CO2], assert: (w) => { assert.equal(w.count(MAT.FIRE), 0, 'fire extinguished'); assert.ok(w.count(MAT.CO2) >= 1, 'CO2 remains'); } });
rx('A21 Water + Fire -> Steam', { seed: 365, setup: (s) => pairWorld(s, MAT.FIRE, MAT.WATER, FIRE_A), until: (w, p) => w.count(MAT.FIRE) === 0 && p[MAT.STEAM] >= 1, max: 80, track: [MAT.FIRE, MAT.WATER, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.FIRE), 0); assert.equal(w.count(MAT.WATER), 0); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('A22 Ice + Fire -> Water', { seed: 366, setup: (s) => pairWorld(s, MAT.FIRE, MAT.ICE, FIRE_A), until: (w, p) => w.count(MAT.ICE) === 0 && p[MAT.WATER] >= 1, max: 80, track: [MAT.ICE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.ICE), 0); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('A22 Snow + Fire -> Water', { seed: 367, setup: (s) => pairWorld(s, MAT.FIRE, MAT.SNOW, FIRE_A), until: (w, p) => w.count(MAT.SNOW) === 0 && p[MAT.WATER] >= 1, max: 80, track: [MAT.SNOW, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SNOW), 0); assert.ok(p[MAT.WATER] >= 1, 'water'); } });

// =====================================================================================
// B. Acid, base, salts and gases
// =====================================================================================

rx('B1 Acid + Lye -> Salt + Water', { seed: 401, setup: (s) => pairWorld(s, MAT.ACID, MAT.LYE), until: (w, p) => w.count(MAT.LYE) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.ACID, MAT.LYE, MAT.SALT, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.LYE), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B2 Acid + Potassium Hydroxide -> Salt + Water', { seed: 402, setup: (s) => pairWorld(s, MAT.ACID, MAT.POTASSIUM_HYDROXIDE), until: (w, p) => w.count(MAT.POTASSIUM_HYDROXIDE) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.ACID, MAT.POTASSIUM_HYDROXIDE, MAT.SALT, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.POTASSIUM_HYDROXIDE), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B3 Acid + Limestone -> Calcium Chloride + CO2 + Water', { seed: 403, setup: (s) => pairWorld(s, MAT.ACID, MAT.LIMESTONE), until: (w, p) => w.count(MAT.LIMESTONE) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.ACID, MAT.LIMESTONE, MAT.CALCIUM_CHLORIDE, MAT.CO2, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.LIMESTONE), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B4 Acid + Quicklime -> Calcium Chloride + Water', { seed: 404, setup: (s) => pairWorld(s, MAT.ACID, MAT.QUICKLIME), until: (w, p) => w.count(MAT.QUICKLIME) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.ACID, MAT.QUICKLIME, MAT.CALCIUM_CHLORIDE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.QUICKLIME), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B5 Acid + Slaked Lime -> Calcium Chloride + Water', { seed: 405, setup: (s) => pairWorld(s, MAT.ACID, MAT.SLAKED_LIME), until: (w, p) => w.count(MAT.SLAKED_LIME) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.ACID, MAT.SLAKED_LIME, MAT.CALCIUM_CHLORIDE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SLAKED_LIME), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B6 Acid + Bleach -> Chlorine + Water + Salt', { seed: 406, setup: (s) => pairWorld(s, MAT.ACID, MAT.BLEACH), until: (w, p) => w.count(MAT.BLEACH) === 0 && p[MAT.CHLORINE] >= 1, max: 120, track: [MAT.ACID, MAT.BLEACH, MAT.CHLORINE, MAT.WATER, MAT.SALT], assert: (w, p) => { assert.equal(w.count(MAT.BLEACH), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(p[MAT.CHLORINE] >= 1, 'chlorine'); assert.ok(p[MAT.WATER] >= 1, 'water'); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); } });
rx('B7 Acid + Ammonia -> Ammonium Chloride', { seed: 407, setup: (s) => quadWorld(s, MAT.ACID, MAT.AMMONIA), until: (w) => w.count(MAT.AMMONIA) === 0 && w.count(MAT.AMMONIUM_CHLORIDE) >= 1, max: 120, track: [MAT.ACID, MAT.AMMONIA, MAT.AMMONIUM_CHLORIDE], assert: (w) => { assert.equal(w.count(MAT.AMMONIA), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.AMMONIUM_CHLORIDE) >= 1, 'NH4Cl'); } });
rx('B8 Acid + Iron -> Iron(II) Chloride + Hydrogen', { seed: 408, setup: (s) => pairWorld(s, MAT.ACID, MAT.IRON), until: (w, p) => w.count(MAT.IRON) === 0 && w.count(MAT.IRON_CHLORIDE) >= 1, max: 200, track: [MAT.ACID, MAT.IRON, MAT.IRON_CHLORIDE, MAT.HYDROGEN], assert: (w, p) => { assert.equal(w.count(MAT.IRON), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.IRON_CHLORIDE) >= 1, 'FeCl2'); assert.ok(p[MAT.HYDROGEN] >= 1, 'hydrogen'); } });
rx('B9 Acid + Baking Soda -> Salt + CO2 + Water', { seed: 409, setup: (s) => pairWorld(s, MAT.ACID, MAT.BAKING_SODA), until: (w, p) => w.count(MAT.BAKING_SODA) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.ACID, MAT.BAKING_SODA, MAT.SALT, MAT.CO2, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.BAKING_SODA), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B10 Acid + Milk -> Cheese + Water', { seed: 410, setup: (s) => pairWorld(s, MAT.ACID, MAT.MILK), until: (w, p) => w.count(MAT.MILK) === 0 && w.count(MAT.CHEESE) >= 1, max: 120, track: [MAT.ACID, MAT.MILK, MAT.CHEESE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.MILK), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(w.count(MAT.CHEESE) >= 1, 'cheese'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B11 Vinegar + Baking Soda -> Sodium Acetate + CO2 + Water', { seed: 411, setup: (s) => pairWorld(s, MAT.VINEGAR, MAT.BAKING_SODA), until: (w, p) => w.count(MAT.BAKING_SODA) === 0 && w.count(MAT.SODIUM_ACETATE) >= 1, max: 120, track: [MAT.VINEGAR, MAT.BAKING_SODA, MAT.SODIUM_ACETATE, MAT.CO2, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.BAKING_SODA), 0); assert.equal(w.count(MAT.VINEGAR), 0); assert.ok(w.count(MAT.SODIUM_ACETATE) >= 1, 'sodium acetate'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });

test('chem: B12 Lemon Juice + 3 Baking Soda -> Sodium Citrate + 3 CO2 + 3 Water', () => {
  const w = roomWorld(412);
  w.set(CX, 0, CZ, MAT.LEMON_JUICE);
  w.set(CX + 1, 0, CZ, MAT.BAKING_SODA); w.set(CX - 1, 0, CZ, MAT.BAKING_SODA); w.set(CX, 0, CZ + 1, MAT.BAKING_SODA);
  let maxCO2 = 0, maxWater = 0;
  const t = runUntil(w, (x) => x.count(MAT.LEMON_JUICE) === 0 && x.count(MAT.BAKING_SODA) === 0, 200, () => { maxCO2 = Math.max(maxCO2, w.count(MAT.CO2)); maxWater = Math.max(maxWater, w.count(MAT.WATER)); });
  assert.ok(t > 0, 'no reaction: ' + fmtCounts(w, [MAT.LEMON_JUICE, MAT.BAKING_SODA, MAT.SODIUM_CITRATE, MAT.CO2, MAT.WATER]));
  assert.equal(w.count(MAT.LEMON_JUICE), 0, 'lemon juice consumed');
  assert.equal(w.count(MAT.BAKING_SODA), 0, 'all 3 baking soda consumed');
  assert.ok(w.count(MAT.SODIUM_CITRATE) >= 1, 'sodium citrate');
  assert.ok(maxCO2 >= 3, '3 CO2 expected, peak ' + maxCO2);
  assert.ok(maxWater >= 3, '3 water expected, peak ' + maxWater);
});

rx('B13 Bleach + Ammonia -> Chloramine + Lye', { seed: 413, setup: (s) => quadWorld(s, MAT.BLEACH, MAT.AMMONIA), until: (w, p) => w.count(MAT.AMMONIA) === 0 && w.count(MAT.LYE) >= 1, max: 120, track: [MAT.BLEACH, MAT.AMMONIA, MAT.CHLORAMINE, MAT.LYE], assert: (w, p) => { assert.equal(w.count(MAT.AMMONIA), 0); assert.equal(w.count(MAT.BLEACH), 0); assert.ok(p[MAT.CHLORAMINE] >= 1, 'chloramine'); assert.ok(w.count(MAT.LYE) >= 1, 'lye'); } });
rx('B14 Bleach + Hydrogen Peroxide -> Salt + Water + Oxygen', { seed: 414, setup: (s) => pairWorld(s, MAT.BLEACH, MAT.HYDROGEN_PEROXIDE), until: (w, p) => w.count(MAT.HYDROGEN_PEROXIDE) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.BLEACH, MAT.HYDROGEN_PEROXIDE, MAT.SALT, MAT.WATER, MAT.OXYGEN], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN_PEROXIDE), 0); assert.equal(w.count(MAT.BLEACH), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.WATER] >= 1, 'water'); assert.ok(p[MAT.OXYGEN] >= 1, 'oxygen'); } });
rx('B15 Hydrogen Peroxide + Fire -> Water + Oxygen', { seed: 415, setup: (s) => pairWorld(s, MAT.HYDROGEN_PEROXIDE, MAT.FIRE, { ceil: 'b' }), until: (w, p) => w.count(MAT.HYDROGEN_PEROXIDE) === 0 && p[MAT.OXYGEN] >= 1, max: 120, track: [MAT.HYDROGEN_PEROXIDE, MAT.WATER, MAT.STEAM, MAT.OXYGEN], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN_PEROXIDE), 0); assert.ok(p[MAT.WATER] >= 1 || p[MAT.STEAM] >= 1, 'water (or steam if the fire boils it)'); assert.ok(p[MAT.OXYGEN] >= 1, 'oxygen'); } });
rx('B15 Hydrogen Peroxide + Lava -> Water + Oxygen', { seed: 416, setup: (s) => pairWorld(s, MAT.HYDROGEN_PEROXIDE, MAT.LAVA), until: (w, p) => w.count(MAT.HYDROGEN_PEROXIDE) === 0 && p[MAT.OXYGEN] >= 1, max: 160, track: [MAT.HYDROGEN_PEROXIDE, MAT.WATER, MAT.STEAM, MAT.OXYGEN], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN_PEROXIDE), 0); assert.ok(p[MAT.WATER] >= 1 || p[MAT.STEAM] >= 1, 'water/steam'); assert.ok(p[MAT.OXYGEN] >= 1, 'oxygen'); } });
rx('B16 Hydrogen Chloride + Water -> Acid', { seed: 417, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.WATER), until: (w, p) => w.count(MAT.HYDROGEN_CHLORIDE) === 0 && p[MAT.ACID] >= 1, max: 120, track: [MAT.HYDROGEN_CHLORIDE, MAT.WATER, MAT.ACID], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(p[MAT.ACID] >= 1, 'acid'); } });
rx('B17 Hydrogen Chloride + Ammonia -> Ammonium Chloride', { seed: 418, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.AMMONIA), until: (w) => w.count(MAT.HYDROGEN_CHLORIDE) === 0 && w.count(MAT.AMMONIA) === 0 && w.count(MAT.AMMONIUM_CHLORIDE) >= 1, max: 120, track: [MAT.HYDROGEN_CHLORIDE, MAT.AMMONIA, MAT.AMMONIUM_CHLORIDE], assert: (w) => { assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.equal(w.count(MAT.AMMONIA), 0); assert.ok(w.count(MAT.AMMONIUM_CHLORIDE) >= 1, 'NH4Cl'); } });
rx('B18 Hydrogen Chloride + Lye -> Salt + Water', { seed: 419, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.LYE), until: (w, p) => w.count(MAT.HYDROGEN_CHLORIDE) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.HYDROGEN_CHLORIDE, MAT.LYE, MAT.SALT, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.equal(w.count(MAT.LYE), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B19 Hydrogen Chloride + Limestone -> Calcium Chloride + CO2 + Water', { seed: 420, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.LIMESTONE), until: (w, p) => w.count(MAT.LIMESTONE) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.HYDROGEN_CHLORIDE, MAT.LIMESTONE, MAT.CALCIUM_CHLORIDE, MAT.CO2, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.LIMESTONE), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B20 Hydrogen Chloride + Bleach -> Chlorine + Water + Salt', { seed: 421, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.BLEACH), until: (w, p) => w.count(MAT.BLEACH) === 0 && p[MAT.CHLORINE] >= 1, max: 120, track: [MAT.HYDROGEN_CHLORIDE, MAT.BLEACH, MAT.CHLORINE, MAT.WATER, MAT.SALT], assert: (w, p) => { assert.equal(w.count(MAT.BLEACH), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(p[MAT.CHLORINE] >= 1, 'chlorine'); assert.ok(p[MAT.WATER] >= 1, 'water'); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); } });
rx('B21 Hydrogen Chloride + Iron -> Iron(II) Chloride + Hydrogen', { seed: 422, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.IRON), until: (w, p) => w.count(MAT.IRON) === 0 && w.count(MAT.IRON_CHLORIDE) >= 1, max: 200, track: [MAT.HYDROGEN_CHLORIDE, MAT.IRON, MAT.IRON_CHLORIDE, MAT.HYDROGEN], assert: (w, p) => { assert.equal(w.count(MAT.IRON), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(w.count(MAT.IRON_CHLORIDE) >= 1, 'FeCl2'); assert.ok(p[MAT.HYDROGEN] >= 1, 'hydrogen'); } });
rx('B22 Hydrogen Chloride + Baking Soda -> Salt + CO2 + Water', { seed: 423, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.BAKING_SODA), until: (w, p) => w.count(MAT.BAKING_SODA) === 0 && w.count(MAT.SALT) >= 1, max: 120, track: [MAT.HYDROGEN_CHLORIDE, MAT.BAKING_SODA, MAT.SALT, MAT.CO2, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.BAKING_SODA), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.CO2] >= 1, 'CO2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B23 Hydrogen Chloride + Quicklime -> Calcium Chloride + Water', { seed: 424, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.QUICKLIME), until: (w, p) => w.count(MAT.QUICKLIME) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.HYDROGEN_CHLORIDE, MAT.QUICKLIME, MAT.CALCIUM_CHLORIDE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.QUICKLIME), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B24 Hydrogen Chloride + Slaked Lime -> Calcium Chloride + Water', { seed: 425, setup: (s) => quadWorld(s, MAT.HYDROGEN_CHLORIDE, MAT.SLAKED_LIME), until: (w, p) => w.count(MAT.SLAKED_LIME) === 0 && w.count(MAT.CALCIUM_CHLORIDE) >= 1, max: 160, track: [MAT.HYDROGEN_CHLORIDE, MAT.SLAKED_LIME, MAT.CALCIUM_CHLORIDE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SLAKED_LIME), 0); assert.equal(w.count(MAT.HYDROGEN_CHLORIDE), 0); assert.ok(w.count(MAT.CALCIUM_CHLORIDE) >= 1, 'CaCl2'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('B25 Ammonium Chloride + Fire -> Ammonia + Hydrogen Chloride', { seed: 426, setup: (s) => quadWorld(s, MAT.FIRE, MAT.AMMONIUM_CHLORIDE), until: (w, p) => w.count(MAT.AMMONIUM_CHLORIDE) === 0 && p[MAT.AMMONIA] >= 1 && p[MAT.HYDROGEN_CHLORIDE] >= 1, max: 160, track: [MAT.AMMONIUM_CHLORIDE, MAT.AMMONIA, MAT.HYDROGEN_CHLORIDE], assert: (w, p) => { assert.equal(w.count(MAT.AMMONIUM_CHLORIDE), 0); assert.ok(p[MAT.AMMONIA] >= 1, 'ammonia'); assert.ok(p[MAT.HYDROGEN_CHLORIDE] >= 1, 'HCl'); } });
rx('B26 Sodium Acetate + Acid -> Vinegar + Salt', { seed: 427, setup: (s) => pairWorld(s, MAT.ACID, MAT.SODIUM_ACETATE), until: (w, p) => w.count(MAT.SODIUM_ACETATE) === 0 && p[MAT.VINEGAR] >= 1, max: 160, track: [MAT.ACID, MAT.SODIUM_ACETATE, MAT.VINEGAR, MAT.SALT], assert: (w, p) => { assert.equal(w.count(MAT.SODIUM_ACETATE), 0); assert.equal(w.count(MAT.ACID), 0); assert.ok(p[MAT.VINEGAR] >= 1, 'vinegar'); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); } });
rx('B27 Chlorine + Hydrogen + Fire -> Hydrogen Chloride', { seed: 428, setup: (s) => lineWorld(s, MAT.FIRE, MAT.CHLORINE, MAT.HYDROGEN), until: (w, p) => w.count(MAT.CHLORINE) === 0 && w.count(MAT.HYDROGEN) === 0 && p[MAT.HYDROGEN_CHLORIDE] >= 1, max: 160, track: [MAT.CHLORINE, MAT.HYDROGEN, MAT.HYDROGEN_CHLORIDE], assert: (w, p) => { assert.equal(w.count(MAT.CHLORINE), 0); assert.equal(w.count(MAT.HYDROGEN), 0); assert.ok(p[MAT.HYDROGEN_CHLORIDE] >= 1, 'HCl'); } });
rx('B28 Chlorine + Sodium -> Salt', { seed: 429, setup: (s) => quadWorld(s, MAT.CHLORINE, MAT.SODIUM), until: (w) => w.count(MAT.CHLORINE) === 0 && w.count(MAT.SODIUM) === 0 && w.count(MAT.SALT) >= 1, max: 160, track: [MAT.CHLORINE, MAT.SODIUM, MAT.SALT], assert: (w) => { assert.equal(w.count(MAT.CHLORINE), 0); assert.equal(w.count(MAT.SODIUM), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); } });
rx('B29 Sulfur Dioxide + Water -> inert (no sulfurous-acid material exists)', { seed: 430, setup: (s) => quadWorld(s, MAT.SULFUR_DIOXIDE, MAT.WATER), until: null, max: 80, track: [MAT.SULFUR_DIOXIDE, MAT.WATER, MAT.ACID], assert: (w) => { assert.ok(w.count(MAT.SULFUR_DIOXIDE) >= 1, 'SO2 stays inert'); assert.ok(w.count(MAT.WATER) >= 1, 'water unchanged'); assert.equal(w.count(MAT.ACID), 0, 'must not invent acid from SO2 + water'); } });
rx('B30 Carbon Dioxide + Slaked Lime -> Limestone + Water', { seed: 431, setup: (s) => lineWorld(s, MAT.CO2, MAT.SLAKED_LIME, MAT.AIR), until: (w, p) => w.count(MAT.SLAKED_LIME) === 0 && w.count(MAT.LIMESTONE) >= 1, max: 200, track: [MAT.CO2, MAT.SLAKED_LIME, MAT.LIMESTONE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SLAKED_LIME), 0); assert.ok(w.count(MAT.LIMESTONE) >= 1, 'limestone'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });

// =====================================================================================
// C. Metals, minerals, water and phase changes
// =====================================================================================

rx('C1 Iron + Water (+ air O2) -> Rust', { seed: 501, setup: (s) => pairWorld(s, MAT.IRON, MAT.WATER), until: (w) => w.count(MAT.IRON) === 0 && w.count(MAT.RUST) >= 1, max: 900, track: [MAT.IRON, MAT.RUST], assert: (w) => { assert.equal(w.count(MAT.IRON), 0); assert.ok(w.count(MAT.RUST) >= 1, 'rust'); } });
rx('C2 Copper + Oxygen + Lava (heat) -> Copper Oxide', { seed: 502, setup: (s) => lineWorld(s, MAT.OXYGEN, MAT.COPPER, MAT.LAVA), until: (w) => w.count(MAT.COPPER) === 0 && w.count(MAT.COPPER_OXIDE) >= 1, max: 900, track: [MAT.COPPER, MAT.COPPER_OXIDE], assert: (w) => { assert.equal(w.count(MAT.COPPER), 0); assert.ok(w.count(MAT.COPPER_OXIDE) >= 1, 'copper oxide'); } });
rx('C3 Sodium + Water -> Lye + Hydrogen + Fire', { seed: 503, setup: (s) => pairWorld(s, MAT.SODIUM, MAT.WATER), until: (w, p) => w.count(MAT.SODIUM) === 0 && p[MAT.FIRE] >= 1, max: 120, track: [MAT.SODIUM, MAT.WATER, MAT.LYE, MAT.HYDROGEN, MAT.FIRE], assert: (w, p) => { assert.equal(w.count(MAT.SODIUM), 0); assert.ok(w.count(MAT.LYE) >= 1, 'lye'); assert.ok(p[MAT.HYDROGEN] >= 1, 'hydrogen'); assert.ok(p[MAT.FIRE] >= 1, 'fire'); } });
rx('C4 Potassium + Water -> Potassium Hydroxide + Hydrogen + Fire', { seed: 504, setup: (s) => pairWorld(s, MAT.POTASSIUM, MAT.WATER), until: (w, p) => w.count(MAT.POTASSIUM) === 0 && p[MAT.FIRE] >= 1, max: 120, track: [MAT.POTASSIUM, MAT.WATER, MAT.POTASSIUM_HYDROXIDE, MAT.HYDROGEN, MAT.FIRE], assert: (w, p) => { assert.equal(w.count(MAT.POTASSIUM), 0); assert.ok(w.count(MAT.POTASSIUM_HYDROXIDE) >= 1, 'KOH'); assert.ok(p[MAT.HYDROGEN] >= 1, 'hydrogen'); assert.ok(p[MAT.FIRE] >= 1, 'fire'); } });
rx('C5 Calcium + Water -> Slaked Lime + Hydrogen', { seed: 505, setup: (s) => pairWorld(s, MAT.CALCIUM, MAT.WATER), until: (w, p) => w.count(MAT.CALCIUM) === 0 && w.count(MAT.SLAKED_LIME) >= 1, max: 160, track: [MAT.CALCIUM, MAT.WATER, MAT.SLAKED_LIME, MAT.HYDROGEN], assert: (w, p) => { assert.equal(w.count(MAT.CALCIUM), 0); assert.ok(w.count(MAT.SLAKED_LIME) >= 1, 'slaked lime'); assert.ok(p[MAT.HYDROGEN] >= 1, 'hydrogen'); } });
rx('C6 Quicklime + Water -> Slaked Lime + Fire', { seed: 506, setup: (s) => pairWorld(s, MAT.QUICKLIME, MAT.WATER), until: (w, p) => w.count(MAT.QUICKLIME) === 0 && w.count(MAT.SLAKED_LIME) >= 1, max: 120, track: [MAT.QUICKLIME, MAT.WATER, MAT.SLAKED_LIME, MAT.FIRE], assert: (w, p) => { assert.equal(w.count(MAT.QUICKLIME), 0); assert.ok(w.count(MAT.SLAKED_LIME) >= 1, 'slaked lime'); assert.ok(p[MAT.FIRE] >= 1, 'fire'); } });
rx('C7 Slaked Lime + Carbon Dioxide -> Limestone + Water', { seed: 507, setup: (s) => lineWorld(s, MAT.CO2, MAT.SLAKED_LIME, MAT.AIR), until: (w, p) => w.count(MAT.SLAKED_LIME) === 0 && w.count(MAT.LIMESTONE) >= 1, max: 200, track: [MAT.SLAKED_LIME, MAT.CO2, MAT.LIMESTONE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SLAKED_LIME), 0); assert.ok(w.count(MAT.LIMESTONE) >= 1, 'limestone'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C8 Lye + Oil -> Soap + Water', { seed: 508, setup: (s) => pairWorld(s, MAT.LYE, MAT.OIL), until: (w, p) => w.count(MAT.LYE) === 0 && w.count(MAT.SOAP) >= 1, max: 200, track: [MAT.LYE, MAT.OIL, MAT.SOAP, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.LYE), 0); assert.ok(w.count(MAT.SOAP) >= 1, 'soap'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C9 Potassium Hydroxide + Oil -> Soap + Water', { seed: 509, setup: (s) => pairWorld(s, MAT.POTASSIUM_HYDROXIDE, MAT.OIL), until: (w, p) => w.count(MAT.POTASSIUM_HYDROXIDE) === 0 && w.count(MAT.SOAP) >= 1, max: 200, track: [MAT.POTASSIUM_HYDROXIDE, MAT.OIL, MAT.SOAP, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.POTASSIUM_HYDROXIDE), 0); assert.ok(w.count(MAT.SOAP) >= 1, 'soap'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C10 Lava + Sand -> Glass', { seed: 510, setup: (s) => pairWorld(s, MAT.LAVA, MAT.SAND), until: (w) => w.count(MAT.GLASS) >= 1, max: 900, track: [MAT.LAVA, MAT.SAND, MAT.GLASS], assert: (w) => { assert.ok(w.count(MAT.GLASS) >= 1, 'glass'); } });
rx('C11 Lava + Water -> Stone + Steam', { seed: 511, setup: (s) => pairWorld(s, MAT.LAVA, MAT.WATER), until: (w, p) => w.count(MAT.LAVA) === 0 && w.count(MAT.STONE) >= 1, max: 80, track: [MAT.LAVA, MAT.WATER, MAT.STONE, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.LAVA), 0); assert.equal(w.count(MAT.WATER), 0); assert.equal(w.count(MAT.STONE), 1, 'stone'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('C12 Lava + Ice -> Stone + Water', { seed: 512, setup: (s) => pairWorld(s, MAT.LAVA, MAT.ICE), until: (w, p) => w.count(MAT.ICE) === 0 && w.count(MAT.STONE) >= 1, max: 80, track: [MAT.LAVA, MAT.ICE, MAT.STONE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.ICE), 0); assert.equal(w.count(MAT.LAVA), 0); assert.equal(w.count(MAT.STONE), 1, 'stone'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C12 Lava + Snow -> Stone + Water', { seed: 513, setup: (s) => pairWorld(s, MAT.LAVA, MAT.SNOW), until: (w, p) => w.count(MAT.SNOW) === 0 && w.count(MAT.STONE) >= 1, max: 80, track: [MAT.LAVA, MAT.SNOW, MAT.STONE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SNOW), 0); assert.equal(w.count(MAT.LAVA), 0); assert.equal(w.count(MAT.STONE), 1, 'stone'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C14 Molten Iron + Water -> Iron + Steam', { seed: 514, setup: (s) => pairWorld(s, MAT.MOLTEN_IRON, MAT.WATER), until: (w, p) => w.count(MAT.MOLTEN_IRON) === 0 && w.count(MAT.IRON) >= 1, max: 120, track: [MAT.MOLTEN_IRON, MAT.WATER, MAT.IRON, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.MOLTEN_IRON), 0); assert.ok(w.count(MAT.IRON) >= 1, 'iron'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('C14 Molten Iron + Ice -> Iron + Water', { seed: 515, setup: (s) => pairWorld(s, MAT.MOLTEN_IRON, MAT.ICE), until: (w, p) => w.count(MAT.MOLTEN_IRON) === 0 && w.count(MAT.IRON) >= 1, max: 120, track: [MAT.MOLTEN_IRON, MAT.ICE, MAT.IRON, MAT.WATER, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.MOLTEN_IRON), 0); assert.ok(w.count(MAT.IRON) >= 1, 'iron'); assert.ok(p[MAT.WATER] >= 1 || p[MAT.STEAM] >= 1, 'water/steam'); } });
rx('C15 Clay + Fire -> Brick', { seed: 516, setup: (s) => pairWorld(s, MAT.FIRE, MAT.CLAY, FIRE_A), until: (w) => w.count(MAT.CLAY) === 0 && w.count(MAT.BRICK) >= 1, max: 200, track: [MAT.CLAY, MAT.BRICK], assert: (w) => { assert.equal(w.count(MAT.CLAY), 0); assert.ok(w.count(MAT.BRICK) >= 1, 'brick'); } });
rx('C15 Clay + Lava -> Brick', { seed: 517, setup: (s) => pairWorld(s, MAT.LAVA, MAT.CLAY), until: (w) => w.count(MAT.CLAY) === 0 && w.count(MAT.BRICK) >= 1, max: 200, track: [MAT.CLAY, MAT.BRICK], assert: (w) => { assert.equal(w.count(MAT.CLAY), 0); assert.ok(w.count(MAT.BRICK) >= 1, 'brick'); } });
rx('C16 Clay + Water -> Mud', { seed: 518, setup: (s) => pairWorld(s, MAT.CLAY, MAT.WATER), until: (w) => w.count(MAT.CLAY) === 0 && w.count(MAT.MUD) >= 1, max: 160, track: [MAT.CLAY, MAT.WATER, MAT.MUD], assert: (w) => { assert.equal(w.count(MAT.CLAY), 0); assert.ok(w.count(MAT.MUD) >= 1, 'mud'); } });
rx('C17 Mud + Fire -> Clay + Steam', { seed: 519, setup: (s) => quadWorld(s, MAT.FIRE, MAT.MUD), until: (w, p) => w.count(MAT.MUD) === 0 && w.count(MAT.CLAY) >= 1 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.MUD, MAT.CLAY, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.MUD), 0); assert.ok(w.count(MAT.CLAY) >= 1, 'clay'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('C18 Cement + Water -> Concrete', { seed: 520, setup: (s) => pairWorld(s, MAT.CEMENT, MAT.WATER), until: (w) => w.count(MAT.CEMENT) === 0 && w.count(MAT.CONCRETE) >= 1, max: 160, track: [MAT.CEMENT, MAT.WATER, MAT.CONCRETE], assert: (w) => { assert.equal(w.count(MAT.CEMENT), 0); assert.ok(w.count(MAT.CONCRETE) >= 1, 'concrete'); } });
rx('C19 Snow + Fire -> Water', { seed: 521, setup: (s) => quadWorld(s, MAT.FIRE, MAT.SNOW), until: (w, p) => w.count(MAT.SNOW) === 0 && p[MAT.WATER] >= 1, max: 160, track: [MAT.SNOW, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.SNOW), 0); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C20 Ice + Fire -> Water', { seed: 522, setup: (s) => pairWorld(s, MAT.FIRE, MAT.ICE, FIRE_A), until: (w, p) => w.count(MAT.ICE) === 0 && p[MAT.WATER] >= 1, max: 160, track: [MAT.ICE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.ICE), 0); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C21 Water + Ice -> Ice (slow freeze)', { seed: 523, setup: (s) => pairWorld(s, MAT.ICE, MAT.WATER), until: (w) => w.count(MAT.ICE) >= 2, max: 900, track: [MAT.ICE, MAT.WATER], assert: (w) => { assert.equal(w.count(MAT.ICE), 2, 'water froze to ice'); assert.equal(w.count(MAT.WATER), 0); } });
rx('C21 Water + Snow -> Ice (slow)', { seed: 524, setup: (s) => pairWorld(s, MAT.SNOW, MAT.WATER), until: (w) => w.count(MAT.ICE) >= 1, max: 900, track: [MAT.SNOW, MAT.WATER, MAT.ICE], assert: (w) => { assert.ok(w.count(MAT.ICE) >= 1, 'ice'); } });
rx('C22 Wax + Lava -> Liquid Wax', { seed: 525, setup: (s) => pairWorld(s, MAT.WAX, MAT.LAVA), until: (w, p) => w.count(MAT.WAX) === 0 && p[MAT.LIQUID_WAX] >= 1, max: 160, track: [MAT.WAX, MAT.LIQUID_WAX], assert: (w, p) => { assert.equal(w.count(MAT.WAX), 0); assert.ok(p[MAT.LIQUID_WAX] >= 1, 'liquid wax'); } });
rx('C23 Liquid Wax + Water -> Wax', { seed: 527, setup: (s) => pairWorld(s, MAT.LIQUID_WAX, MAT.WATER), until: (w) => w.count(MAT.LIQUID_WAX) === 0 && w.count(MAT.WAX) >= 1, max: 200, track: [MAT.LIQUID_WAX, MAT.WATER, MAT.WAX], assert: (w) => { assert.equal(w.count(MAT.LIQUID_WAX), 0); assert.ok(w.count(MAT.WAX) >= 1, 'wax'); } });
rx('C24 Sponge + Water -> Wet Sponge', { seed: 528, setup: (s) => pairWorld(s, MAT.SPONGE, MAT.WATER), until: (w) => w.count(MAT.SPONGE) === 0 && w.count(MAT.WET_SPONGE) >= 1, max: 120, track: [MAT.SPONGE, MAT.WATER, MAT.WET_SPONGE], assert: (w) => { assert.equal(w.count(MAT.SPONGE), 0); assert.ok(w.count(MAT.WET_SPONGE) >= 1, 'wet sponge'); } });
rx('C25 Wet Sponge + Fire -> Sponge + Steam', { seed: 529, setup: (s) => quadWorld(s, MAT.FIRE, MAT.WET_SPONGE), until: (w, p) => w.count(MAT.WET_SPONGE) === 0 && w.count(MAT.SPONGE) >= 1 && p[MAT.STEAM] >= 1, max: 160, track: [MAT.WET_SPONGE, MAT.SPONGE, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.WET_SPONGE), 0); assert.ok(w.count(MAT.SPONGE) >= 1, 'sponge'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('C26 Soap + Water -> Soapy Water', { seed: 530, setup: (s) => pairWorld(s, MAT.SOAP, MAT.WATER), until: (w) => w.count(MAT.SOAP) === 0 && w.count(MAT.SOAPY_WATER) >= 1, max: 120, track: [MAT.SOAP, MAT.WATER, MAT.SOAPY_WATER], assert: (w) => { assert.equal(w.count(MAT.SOAP), 0); assert.ok(w.count(MAT.SOAPY_WATER) >= 1, 'soapy water'); } });
rx('C27 Salt + Water -> Brine', { seed: 531, setup: (s) => pairWorld(s, MAT.SALT, MAT.WATER), until: (w) => w.count(MAT.SALT) === 0 && w.count(MAT.BRINE) >= 1, max: 120, track: [MAT.SALT, MAT.WATER, MAT.BRINE], assert: (w) => { assert.equal(w.count(MAT.SALT), 0, 'salt dissolved'); assert.ok(w.count(MAT.BRINE) >= 1, 'brine'); assert.equal(w.count(MAT.WATER) + w.count(MAT.BRINE), 2, 'mass conserved'); } });
rx('C28 Brine + Lava -> Salt + Steam (+ Stone)', { seed: 532, setup: (s) => pairWorld(s, MAT.BRINE, MAT.LAVA), until: (w, p) => w.count(MAT.BRINE) === 0 && w.count(MAT.SALT) >= 1, max: 160, track: [MAT.BRINE, MAT.LAVA, MAT.SALT, MAT.STEAM, MAT.STONE], assert: (w, p) => { assert.equal(w.count(MAT.BRINE), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.equal(w.count(MAT.LAVA), 0, 'lava cooled'); assert.ok(w.count(MAT.STONE) >= 1, 'stone'); } });
rx('C28 Brine + Fire -> Salt + Steam', { seed: 533, setup: (s) => quadWorld(s, MAT.FIRE, MAT.BRINE), until: (w, p) => w.count(MAT.BRINE) === 0 && w.count(MAT.SALT) >= 1 && p[MAT.STEAM] >= 1, max: 160, track: [MAT.BRINE, MAT.FIRE, MAT.SALT, MAT.STEAM], assert: (w, p) => { assert.equal(w.count(MAT.BRINE), 0); assert.ok(w.count(MAT.SALT) >= 1, 'salt'); assert.ok(p[MAT.STEAM] >= 1, 'steam'); } });
rx('C29 Sugar + Water -> Syrup', { seed: 534, setup: (s) => pairWorld(s, MAT.SUGAR, MAT.WATER), until: (w) => w.count(MAT.SUGAR) === 0 && w.count(MAT.SYRUP) >= 1, max: 160, track: [MAT.SUGAR, MAT.WATER, MAT.SYRUP], assert: (w) => { assert.equal(w.count(MAT.SUGAR), 0); assert.ok(w.count(MAT.SYRUP) >= 1, 'syrup'); } });
rx('C30 Honey + Water -> Syrup', { seed: 535, setup: (s) => pairWorld(s, MAT.HONEY, MAT.WATER), until: (w) => w.count(MAT.HONEY) === 0 && w.count(MAT.SYRUP) >= 1, max: 160, track: [MAT.HONEY, MAT.WATER, MAT.SYRUP], assert: (w) => { assert.equal(w.count(MAT.HONEY), 0); assert.ok(w.count(MAT.SYRUP) >= 1, 'syrup'); } });
rx('C31 Sugar + Lava (heat) -> Caramel + Steam', { seed: 536, setup: (s) => pairWorld(s, MAT.SUGAR, MAT.LAVA), until: (w, p) => w.count(MAT.SUGAR) === 0 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.SUGAR, MAT.CARAMEL, MAT.STEAM, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.SUGAR), 0); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.CARAMEL] >= 1 || w.count(MAT.ASH) >= 1, 'caramel forms (and may burn on to ash against lava)'); } });
rx('C31 Honey + Lava (heat) -> Caramel + Steam', { seed: 537, setup: (s) => pairWorld(s, MAT.HONEY, MAT.LAVA), until: (w, p) => w.count(MAT.HONEY) === 0 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.HONEY, MAT.CARAMEL, MAT.STEAM, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.HONEY), 0); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.CARAMEL] >= 1 || w.count(MAT.ASH) >= 1, 'caramel forms (and may burn on to ash against lava)'); } });
rx('C31 Syrup + Lava (heat) -> Caramel + Steam', { seed: 538, setup: (s) => pairWorld(s, MAT.SYRUP, MAT.LAVA), until: (w, p) => w.count(MAT.SYRUP) === 0 && p[MAT.STEAM] >= 1, max: 200, track: [MAT.SYRUP, MAT.CARAMEL, MAT.STEAM, MAT.ASH], assert: (w, p) => { assert.equal(w.count(MAT.SYRUP), 0); assert.ok(p[MAT.STEAM] >= 1, 'steam'); assert.ok(p[MAT.CARAMEL] >= 1 || w.count(MAT.ASH) >= 1, 'caramel forms (and may burn on to ash against lava)'); } });
rx('C32 Egg + Fire -> Cooked Egg', { seed: 539, setup: (s) => quadWorld(s, MAT.FIRE, MAT.EGG), until: (w) => w.count(MAT.EGG) === 0 && w.count(MAT.COOKED_EGG) >= 1, max: 160, track: [MAT.EGG, MAT.COOKED_EGG], assert: (w) => { assert.equal(w.count(MAT.EGG), 0); assert.ok(w.count(MAT.COOKED_EGG) >= 1, 'cooked egg'); } });
rx('C33 Seeds + Dirt + Water -> Plant', { seed: 540, setup: (s) => lineWorld(s, MAT.DIRT, MAT.SEEDS, MAT.WATER), until: (w) => w.count(MAT.PLANT) >= 1, max: 900, track: [MAT.DIRT, MAT.SEEDS, MAT.WATER, MAT.PLANT], assert: (w) => { assert.ok(w.count(MAT.PLANT) >= 1, 'plant'); } });
rx('C34 Plant + Water -> Plant growth', { seed: 541, setup: (s) => pairWorld(s, MAT.PLANT, MAT.WATER), until: (w) => w.count(MAT.PLANT) >= 2, max: 400, track: [MAT.PLANT, MAT.WATER], assert: (w) => { assert.equal(w.count(MAT.PLANT), 2, 'plant grew into the water cell'); assert.equal(w.count(MAT.WATER), 0, 'water consumed'); } });
rx('C35 Crystal + Water -> Crystal growth', { seed: 542, setup: (s) => pairWorld(s, MAT.CRYSTAL, MAT.WATER), until: (w) => w.count(MAT.CRYSTAL) >= 2, max: 900, track: [MAT.CRYSTAL, MAT.WATER], assert: (w) => { assert.equal(w.count(MAT.CRYSTAL), 2, 'crystal grew into the water cell'); assert.equal(w.count(MAT.WATER), 0, 'water consumed'); } });
rx('C36 Milk + Vinegar -> Cheese + Water', { seed: 543, setup: (s) => pairWorld(s, MAT.VINEGAR, MAT.MILK), until: (w, p) => w.count(MAT.MILK) === 0 && w.count(MAT.CHEESE) >= 1, max: 120, track: [MAT.VINEGAR, MAT.MILK, MAT.CHEESE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.MILK), 0); assert.equal(w.count(MAT.VINEGAR), 0); assert.ok(w.count(MAT.CHEESE) >= 1, 'cheese'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });
rx('C36 Milk + Lemon Juice -> Cheese + Water', { seed: 544, setup: (s) => pairWorld(s, MAT.LEMON_JUICE, MAT.MILK), until: (w, p) => w.count(MAT.MILK) === 0 && w.count(MAT.CHEESE) >= 1, max: 120, track: [MAT.LEMON_JUICE, MAT.MILK, MAT.CHEESE, MAT.WATER], assert: (w, p) => { assert.equal(w.count(MAT.MILK), 0); assert.equal(w.count(MAT.LEMON_JUICE), 0); assert.ok(w.count(MAT.CHEESE) >= 1, 'cheese'); assert.ok(p[MAT.WATER] >= 1, 'water'); } });

// =====================================================================================
// D. Removed fake rules must NOT happen (negative tests)
// =====================================================================================

function noReaction(name, setup, ticks, verify, track) {
  test('negative: ' + name, () => {
    const w = setup(777);
    w.step(ticks);
    verify(w);
  });
}
noReaction('Acid + Sand leaves Sand and Acid', (s) => pairWorld(s, MAT.ACID, MAT.SAND), 80, (w) => { assert.ok(w.count(MAT.SAND) >= 1, 'sand must remain'); assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); assert.equal(w.count(MAT.SMOKE), 0, 'no smoke'); });
noReaction('Acid + Stone leaves Stone and Acid', (s) => pairWorld(s, MAT.ACID, MAT.STONE), 80, (w) => { assert.ok(w.count(MAT.STONE) >= 1, 'stone must remain'); assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); assert.equal(w.count(MAT.SMOKE), 0, 'no smoke'); });
noReaction('Acid + Wood leaves Wood and Acid', (s) => pairWorld(s, MAT.ACID, MAT.WOOD), 80, (w) => { assert.ok(w.count(MAT.WOOD) >= 1, 'wood must remain'); assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); });
noReaction('Acid + Metal leaves Metal and Acid', (s) => pairWorld(s, MAT.ACID, MAT.METAL), 80, (w) => { assert.ok(w.count(MAT.METAL) >= 1, 'metal must remain'); assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); });
noReaction('Acid + Paper leaves Paper and Acid', (s) => pairWorld(s, MAT.ACID, MAT.PAPER), 80, (w) => { assert.ok(w.count(MAT.PAPER) >= 1, 'paper must remain'); assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); });
noReaction('Acid + Water leaves Acid and Water (dilution is not destruction)', (s) => pairWorld(s, MAT.ACID, MAT.WATER), 80, (w) => { assert.ok(w.count(MAT.ACID) >= 1, 'acid must remain'); assert.ok(w.count(MAT.WATER) >= 1, 'water must remain'); });
noReaction('Uranium + Water leaves both (uranium is inert)', (s) => pairWorld(s, MAT.URANIUM, MAT.WATER), 200, (w) => { assert.ok(w.count(MAT.URANIUM) >= 1, 'uranium must remain'); assert.ok(w.count(MAT.WATER) >= 1, 'water must remain'); assert.equal(w.count(MAT.STEAM), 0, 'no steam'); assert.equal(w.count(MAT.FIRE), 0, 'no fire'); });
noReaction('Uranium + Lava leaves Uranium (no transmutation to Lead)', (s) => pairWorld(s, MAT.URANIUM, MAT.LAVA), 200, (w) => { assert.ok(w.count(MAT.URANIUM) >= 1, 'uranium must remain'); assert.equal(w.count(MAT.LEAD), 0, 'no lead'); });
noReaction('Lead + Lava leaves Lead (inert)', (s) => pairWorld(s, MAT.LEAD, MAT.LAVA), 200, (w) => { assert.ok(w.count(MAT.LEAD) >= 1, 'lead must remain'); });
noReaction('Lye + Water does NOT make Soapy Water', (s) => pairWorld(s, MAT.LYE, MAT.WATER), 80, (w) => { assert.equal(w.count(MAT.SOAPY_WATER), 0, 'no soapy water without soap'); assert.ok(w.count(MAT.LYE) >= 1, 'lye remains'); });
noReaction('Soapy Water + Oil does NOT destroy Oil', (s) => pairWorld(s, MAT.SOAPY_WATER, MAT.OIL), 80, (w) => { assert.ok(w.count(MAT.OIL) >= 1, 'oil must remain'); assert.ok(w.count(MAT.SOAPY_WATER) >= 1, 'soapy water remains'); });
noReaction('Chlorine + Ammonia does NOT make Smoke', (s) => quadWorld(s, MAT.CHLORINE, MAT.AMMONIA), 80, (w) => { assert.equal(w.count(MAT.SMOKE), 0, 'no smoke'); assert.ok(w.count(MAT.CHLORINE) >= 1, 'chlorine remains'); assert.ok(w.count(MAT.AMMONIA) >= 1, 'ammonia remains'); });
noReaction('Lava + Metal does not create a fake chemical product', (s) => pairWorld(s, MAT.LAVA, MAT.METAL), 120, (w) => { assert.ok(w.count(MAT.METAL) + w.count(MAT.LAVA) >= 1, 'metal is inert or melts into lava, nothing else'); assert.equal(w.count(MAT.SMOKE), 0, 'no smoke'); });

// ---------- run ----------
const selected = tests.filter((t) => !filter || t.name.toLowerCase().includes(filter.toLowerCase()));
let passed = 0; const failures = [];
console.log('sim.wasm: ' + WASM_PATH + ' (' + statSync(WASM_PATH).size + ' bytes)');
console.log('dims: ' + W + ' x ' + H + ' x ' + D + ' = ' + N.toLocaleString() + ' cells');
console.log('imports: ' + imports.length + ', exports: ' + exportNames.length);
console.log('');
for (const t of selected) {
  const t0 = performance.now();
  try {
    await t.fn();
    passed++;
    console.log('  PASS  ' + t.name + '  (' + (performance.now() - t0).toFixed(1) + ' ms)');
  } catch (err) {
    failures.push({ name: t.name, err });
    console.log('  FAIL  ' + t.name);
    console.log('        ' + String(err?.message ?? err).split('\n').join('\n        '));
  }
}
console.log('');
console.log(passed + ' passed, ' + failures.length + ' failed, ' + selected.length + ' total');
if (failures.length) {
  console.log('Failed: ' + failures.map((f) => f.name).join(' | '));
  process.exit(1);
}
