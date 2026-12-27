// Browser-side wrapper for the Blood/WASM simulation ABI (docs/ABI.md).
// Zero host imports: the module only needs its own linear memory and exports.

const FACE_NORMALS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
];

const REQUIRED_EXPORTS = [
  'memory', 'sim_root', 'sim_init', 'sim_reset', 'sim_step', 'sim_place', 'sim_place_box',
  'sim_raycast', 'sim_copy_grid', 'sim_dims', 'sim_count', 'sim_tick', 'sim_get_cell', 'sim_set_cell',
];

export const MODE = Object.freeze({ PAINT: 0, FILL: 1, ERASE: 2 });
const MAX_MATERIAL_ID = 107; // highest material id in docs/CHEMISTRY.md (0 = air)

async function instantiateWasm(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  // Streaming compile needs an exact application/wasm content-type; fall back to
  // arrayBuffer on a clone so a mis-configured static host still boots.
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      const out = await WebAssembly.instantiateStreaming(res.clone(), {});
      return out.instance;
    } catch (err) {
      console.warn(`[sim] instantiateStreaming failed (${err?.message ?? err}); retrying with arrayBuffer`);
    }
  }
  const bytes = await res.arrayBuffer();
  const out = await WebAssembly.instantiate(bytes, {});
  return out.instance;
}

export class Sim {
  static async load(url = '/sim.wasm', { seed = 0xE1E3E17A } = {}) {
    const instance = await instantiateWasm(url);
    return new Sim(instance, seed);
  }

  constructor(instance, seed = 0xE1E3E17A) {
    const ex = instance.exports;
    const missing = REQUIRED_EXPORTS.filter((k) => ex[k] == null);
    if (missing.length) throw new Error(`sim.wasm is missing exports: ${missing.join(', ')}`);
    if (typeof ex.blood_alloc !== 'function') throw new Error('sim.wasm is missing blood_alloc');

    this.instance = instance;
    this.exports = ex;
    this.memory = ex.memory;
    this._u8 = null;
    this._buffer = null;

    if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();

    const root = ex.sim_root() >>> 0;
    if (root !== 0x454C454D) throw new Error(`sim_root() returned 0x${root.toString(16)}, expected 0x454c454d`);

    const packed = ex.sim_dims();
    this.w = Number(packed & 0xFFFFn);
    this.h = Number((packed >> 16n) & 0xFFFFn);
    this.d = Number((packed >> 32n) & 0xFFFFn);
    if (!(this.w > 0 && this.h > 0 && this.d > 0)) throw new Error(`sim_dims() returned invalid dims ${this.w}x${this.h}x${this.d}`);
    this.dims = Object.freeze({ w: this.w, h: this.h, d: this.d });
    this.cellCount = this.w * this.h * this.d;

    this.seed = seed >>> 0;
    this.handle = ex.sim_init(this.seed);
    if (this.handle === 0n) throw new Error('sim_init() returned a null handle');

    // Grid staging buffer inside WASM linear memory. Extra arg is ignored by a 1-arg alloc.
    this.gridPtr = ex.blood_alloc(this.cellCount, 16) >>> 0;
    if (!this.gridPtr) throw new Error(`blood_alloc(${this.cellCount}) failed`);
    this._gridView = null;
    this._gridBuffer = null;
  }

  _bytes() {
    if (this._buffer !== this.memory.buffer) {
      this._buffer = this.memory.buffer;
      this._u8 = new Uint8Array(this._buffer);
    }
    return this._u8;
  }

  reset() { this.exports.sim_reset(this.handle); }

  /**
   * Blood scene_diorama(handle): resets the grid to Air and stamps the Alchemist Lab diorama.
   * Returns the non-Air cell count. Optional export until the Blood scene module lands.
   */
  sceneDiorama() {
    const fn = this.exports.scene_diorama;
    if (typeof fn !== 'function') throw new Error('sim.wasm is missing export scene_diorama (rebuild the Blood sim)');
    return fn(this.handle) >>> 0;
  }

  /**
   * Blood scene_preset(handle, preset): resets the grid, stamps the diorama and the preset setup.
   * preset: 0 diorama, 1 volcano, 2 geyser, 3 glacier, 4 reactor, 5 chemistry. Returns non-Air cells.
   */
  scenePreset(preset = 0) {
    const fn = this.exports.scene_preset;
    if (typeof fn !== 'function') throw new Error('sim.wasm is missing export scene_preset (rebuild the Blood sim)');
    return fn(this.handle, preset >>> 0) >>> 0;
  }

  step(steps = 1) { this.exports.sim_step(this.handle, steps >>> 0); }

  tick() { return Number(this.exports.sim_tick(this.handle)); }

  count(material) { return this.exports.sim_count(this.handle, material >>> 0) >>> 0; }

  /**
   * Total non-Air cells across every material id (1..MAX_MATERIAL_ID). Counts from the last
   * copyGrid() view in one pass when available (sim_count scans the whole grid per call, so
   * summing 107 ids would be 107 full-grid scans).
   */
  particleCount() {
    const g = this._gridView;
    if (g) {
      let total = 0;
      for (let i = 0; i < g.length; i++) if (g[i] !== 0) total++;
      return total;
    }
    let total = 0;
    for (let id = 1; id <= MAX_MATERIAL_ID; id++) total += this.count(id);
    return total;
  }

  getCell(x, y, z) { return this.exports.sim_get_cell(this.handle, x | 0, y | 0, z | 0) >>> 0; }

  setCell(x, y, z, material) { return this.exports.sim_set_cell(this.handle, x | 0, y | 0, z | 0, material >>> 0) >>> 0; }

  place(x, y, z, material, radius = 1, mode = MODE.PAINT) {
    return this.exports.sim_place(this.handle, x | 0, y | 0, z | 0, material >>> 0, radius >>> 0, mode >>> 0) >>> 0;
  }

  placeBox(x0, y0, z0, x1, y1, z1, material, mode = MODE.PAINT) {
    return this.exports.sim_place_box(
      this.handle, x0 | 0, y0 | 0, z0 | 0, x1 | 0, y1 | 0, z1 | 0, material >>> 0, mode >>> 0,
    ) >>> 0;
  }

  /**
   * DDA raycast. Returns { hit, x, y, z, mat, face, normal } — on a miss hit=false
   * and the coordinates are the last cell tested (or -1).
   */
  raycast(ox, oy, oz, dx, dy, dz, maxDist = 256) {
    const v = this.exports.sim_raycast(this.handle, +ox, +oy, +oz, +dx, +dy, +dz, +maxDist);
    const hit = ((v >> 40n) & 1n) === 1n;
    const face = Number((v >> 32n) & 0xFFn);
    return {
      hit,
      x: Number(v & 0xFFn),
      y: Number((v >> 8n) & 0xFFn),
      z: Number((v >> 16n) & 0xFFn),
      mat: Number((v >> 24n) & 0xFFn),
      face,
      normal: FACE_NORMALS[face] ?? [0, 1, 0],
    };
  }

  /**
   * Copies the grid into WASM memory and returns a Uint8Array view of it
   * (index = x + W * (y + H * z)). The view is reused and overwritten by the
   * next call; it is refreshed automatically if WASM memory grows.
   */
  copyGrid() {
    const n = this.exports.sim_copy_grid(this.handle, this.gridPtr, this.cellCount) >>> 0;
    if (n !== this.cellCount) throw new Error(`sim_copy_grid copied ${n} of ${this.cellCount} bytes`);
    const buf = this.memory.buffer;
    if (this._gridBuffer !== buf) {
      this._gridBuffer = buf;
      this._gridView = new Uint8Array(buf, this.gridPtr, this.cellCount);
    }
    return this._gridView;
  }

  /** Detached copy for callers that keep the grid past the next copyGrid(). */
  copyGridCopy() { return this.copyGrid().slice(); }

  index(x, y, z) { return x + this.w * (y + this.h * z); }

  /** Decode a cell from a grid snapshot produced by copyGrid(). */
  cellFrom(grid, x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= this.w || y >= this.h || z >= this.d) return 255;
    return grid[x + this.w * (y + this.h * z)];
  }
}

export default Sim;
