// QA-only stand-ins for the real Sim / Renderer / Game modules, loaded with ?mock=1.
// They implement the same contracts so the shell can be verified before the other lanes land.
import { MAT, MATERIAL_BY_ID } from '../scene/materials.js';
import { ui } from './bridge.js';

const W = 40, H = 28, D = 40;

export class MockSim {
  static async load() { return new MockSim(); }
  constructor() {
    this.w = W; this.h = H; this.d = D; this.dims = { w: W, h: H, d: D };
    this.cellCount = W * H * D;
    this.grid = new Uint8Array(this.cellCount);
    this._tick = 0; this._handle = 1n;
  }
  index(x, y, z) { return x + W * (y + H * z); }
  reset() { this.grid.fill(0); this._tick = 0; }
  tick() { return this._tick; }
  getCell(x, y, z) { return x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D ? 255 : this.grid[this.index(x, y, z)]; }
  setCell(x, y, z, m) { if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return 0; const i = this.index(x, y, z); if (this.grid[i] === MAT.WALL) return 0; this.grid[i] = m; return 1; }
  place(x, y, z, mat, r = 1, mode = 0) {
    let n = 0;
    for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy + dz * dz > r * r + r) continue;
      const cx = x + dx, cy = y + dy, cz = z + dz;
      if (cx < 0 || cy < 0 || cz < 0 || cx >= W || cy >= H || cz >= D) continue;
      const i = this.index(cx, cy, cz); const cur = this.grid[i];
      if (mode === 2) { if (cur !== MAT.WALL && cur !== 0) { this.grid[i] = 0; n++; } continue; }
      if (cur === MAT.WALL) continue;
      if (mode === 1 && cur !== 0) continue;
      if (cur !== mat) { this.grid[i] = mat; n++; }
    }
    return n;
  }
  placeBox(x0, y0, z0, x1, y1, z1, mat, mode = 0) {
    let n = 0;
    for (let z = Math.max(0, z0); z <= Math.min(D - 1, z1); z++) for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
      const i = this.index(x, y, z); const cur = this.grid[i];
      if (mode === 2) { if (cur !== MAT.WALL && cur !== 0) { this.grid[i] = 0; n++; } continue; }
      if (cur === MAT.WALL) continue;
      if (mode === 1 && cur !== 0) continue;
      if (cur !== mat) { this.grid[i] = mat; n++; }
    }
    return n;
  }
  step(steps = 1) {
    const g = this.grid;
    for (let s = 0; s < steps; s++) {
      this._tick++;
      for (let z = 0; z < D; z++) for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
        const i = this.index(x, y, z); const m = g[i];
        if (m !== MAT.SAND && m !== MAT.WATER && m !== MAT.LAVA && m !== MAT.FIRE && m !== MAT.STEAM) continue;
        const below = i - W * H;
        if (m === MAT.STEAM) { const up = i + W * H; if (y + 1 < H && g[up] === 0) { g[up] = m; g[i] = 0; } else if (Math.random() < 0.02) g[i] = 0; continue; }
        if (g[below] === 0 || (m === MAT.SAND && g[below] === MAT.WATER)) { g[below] = m; g[i] = 0; continue; }
        if (m === MAT.WATER && g[below] === MAT.LAVA) { g[below] = MAT.STONE; g[i] = MAT.STEAM; continue; }
        if (m === MAT.LAVA && g[below] === MAT.WATER) { g[below] = MAT.STEAM; g[i] = MAT.STONE; continue; }
        if (m === MAT.FIRE && g[below] === MAT.WOOD) { g[below] = MAT.FIRE; continue; }
        const dir = Math.random() < 0.5 ? -1 : 1;
        const side = i + dir;
        if (x + dir >= 0 && x + dir < W && g[side] === 0) { g[side] = m; g[i] = 0; }
      }
    }
  }
  count(m) { let n = 0; for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === m) n++; return n; }
  particleCount() { let n = 0; for (let i = 0; i < this.grid.length; i++) if (this.grid[i] !== 0) n++; return n; }
  copyGrid() { return this.grid; }
  copyGridCopy() { return this.grid.slice(); }
  cellFrom(grid, x, y, z) { return x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D ? 255 : grid[this.index(x, y, z)]; }
  raycast(ox, oy, oz, dx, dy, dz, maxDist = 128) {
    const len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
    for (let t = 0; t < maxDist; t += 0.25) {
      const x = Math.floor(ox + dx * t), y = Math.floor(oy + dy * t), z = Math.floor(oz + dz * t);
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;
      const m = this.grid[this.index(x, y, z)];
      if (m !== 0) return { hit: true, x, y, z, mat: m, face: 2, normal: [0, 1, 0] };
    }
    return { hit: false, x: -1, y: -1, z: -1, mat: 0, face: 0, normal: [0, 1, 0] };
  }
}

export function mockBuildDiorama(sim) {
  sim.reset();
  sim.placeBox(0, 0, 0, W - 1, 1, D - 1, MAT.STONE, 0);
  sim.placeBox(0, 1, 0, W - 1, 2, 0, MAT.WALL, 0);
  sim.placeBox(0, 1, D - 1, W - 1, 2, D - 1, MAT.WALL, 0);
  sim.placeBox(0, 1, 0, 0, 2, D - 1, MAT.WALL, 0);
  sim.placeBox(W - 1, 1, 0, W - 1, 2, D - 1, MAT.WALL, 0);
  sim.place(10, 5, 14, MAT.WATER, 3, 0);
  sim.place(28, 5, 22, MAT.LAVA, 2, 0);
  sim.place(20, 4, 28, MAT.SAND, 2, 0);
  sim.place(14, 4, 24, MAT.WOOD, 2, 0);
  sim.place(30, 4, 12, MAT.ICE, 2, 0);
  sim.place(8, 4, 8, MAT.PLANT, 2, 0);
  return { blocks: 7 };
}

export class MockRenderer {
  static async create(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D mock context unavailable');
    return new MockRenderer(canvas, ctx);
  }
  constructor(canvas, ctx) { this.canvas = canvas; this.ctx = ctx; this.grid = null; this.dims = { w: W, h: H, d: D }; this.w = 1280; this.h = 720; this.frames = 0; }
  setDims(d) { this.dims = d; }
  updateGrid(g) { this.grid = g; }
  resize(w, h, dpr = 1) {
    this.w = Math.max(1, Math.floor(w * dpr)); this.h = Math.max(1, Math.floor(h * dpr));
    if (this.canvas.width !== this.w) this.canvas.width = this.w;
    if (this.canvas.height !== this.h) this.canvas.height = this.h;
  }
  render(camera, selection, time) {
    const { ctx, w, h } = this; this.frames++;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0b1018'); g.addColorStop(0.55, '#1a1f2a'); g.addColorStop(1, '#2a1c10');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.62, h * 0.6, 10, w * 0.62, h * 0.6, w * 0.4);
    glow.addColorStop(0, 'rgba(240,150,60,0.28)'); glow.addColorStop(1, 'rgba(240,150,60,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    if (this.grid) {
      const { w: gw, h: gh, d: gd } = this.dims; const s = Math.min(w, h) / 46;
      const cx = w / 2, cy = h / 2;
      for (let z = 0; z < gd; z += 1) for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
        const m = this.grid[x + gw * (y + gh * z)]; if (!m) continue;
        const px = cx + (x - gw / 2) * s * 0.9 + (z - gd / 2) * s * 0.35;
        const py = cy - (y - gh / 2) * s * 0.9 + (z - gd / 2) * s * 0.28;
        const hue = (m * 47) % 360;
        ctx.fillStyle = `hsla(${hue}, 70%, 58%, 0.85)`;
        ctx.fillRect(px, py, s * 0.85, s * 0.85);
      }
    }
    if (selection?.hit) {
      ctx.strokeStyle = 'rgba(255,210,140,0.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, 22 + Math.sin(time * 4) * 2, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = `${Math.round(h * 0.018)}px ui-monospace, monospace`;
    ctx.fillText('MOCK RENDERER — ?mock=1', 24, h - 24);
  }
  getStats() { return { fps: 0, frameMs: 0, gpu: 'Mock 2D', backend: 'mock', width: this.w, height: this.h }; }
  destroy() {}
}

export class MockGame {
  constructor({ sim, renderer, canvas }) {
    this.sim = sim; this.renderer = renderer; this.canvas = canvas;
    this.selected = MAT.SAND; this.brush = 2; this._paused = false; this.yaw = 0; this.time = 0;
    this.audio = false; this.presetId = 'empty';
    this._cam = { pos: [20, 16, 44], forward: [0, -0.25, -1], right: [1, 0, 0], up: [0, 1, 0], fovY: 1.0, near: 0.1, far: 200 };
    this._sel = { hit: false, x: 0, y: 0, z: 0, normal: [0, 1, 0], radius: 2 };
    this._off = [];
  }
  start() {
    this._off.push(ui.on('select', (id) => { this.selected = id; ui.setSelected(id); ui.setText('hud-material-name', MATERIAL_BY_ID(id).name); }));
    this._off.push(ui.on('preset', (id) => { this.presetId = id; mockBuildDiorama(this.sim); ui.setText('hud-preset', id); ui.toast(`Preset: ${id}`); }));
    this._off.push(ui.on('action', (a) => {
      if (a === 'reset') { mockBuildDiorama(this.sim); ui.toast('Lab reset'); }
      if (a === 'pause') { this._paused = !this._paused; ui.setPaused(this._paused); ui.toast(this._paused ? 'Paused' : 'Resumed'); }
      if (a === 'audio') { this.audio = !this.audio; ui.setAudio(this.audio); ui.toast(this.audio ? 'Audio on' : 'Audio off'); }
      if (a === 'brush-up') this.brush = Math.min(5, this.brush + 1);
      if (a === 'brush-down') this.brush = Math.max(0, this.brush - 1);
    }));
    // Same quick-slot order as gameplay HOTBAR_KEYS: 1 Sand, 2 Water, 3 Lava, 4 Stone, 5 Wood, 6 Fire, 7 Gunpowder, 8 Acid, 9 Ice.
    const HOTBAR = [MAT.SAND, MAT.WATER, MAT.LAVA, MAT.STONE, MAT.WOOD, MAT.FIRE, MAT.GUNPOWDER, MAT.ACID, MAT.ICE];
    this._key = (ev) => {
      if (ev.key === 'p' || ev.key === 'P') ui.emit('action', 'pause');
      if (ev.key === 'r' || ev.key === 'R') ui.emit('action', 'reset');
      if (ev.key === 'h' || ev.key === 'H') ui.emit('action', 'help');
      const n = Number(ev.key); if (n >= 1 && n <= 9) ui.emit('select', HOTBAR[n - 1]);
    };
    window.addEventListener('keydown', this._key);
    this._click = (ev) => {
      const r = this.canvas.getBoundingClientRect();
      const nx = ((ev.clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((ev.clientY - r.top) / r.height) * 2;
      const x = Math.round(20 + nx * 16), y = Math.round(14 + ny * 9), z = 20;
      if (ev.button === 0) this.sim.place(x, y, z, this.selected, this.brush, 0);
      if (ev.button === 2) this.sim.place(x, y, z, 0, this.brush, 2);
    };
    this.canvas.addEventListener('pointerdown', this._click);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  stop() { this._off.forEach((f) => f()); window.removeEventListener('keydown', this._key); this.canvas.removeEventListener('pointerdown', this._click); }
  update(dt) {
    this.time += dt; this.yaw += dt * 0.15;
    const cx = 20 + Math.sin(this.yaw) * 30, cz = 20 + Math.cos(this.yaw) * 30;
    this._cam.pos = [cx, 18, cz];
    const fx = 20 - cx, fz = 20 - cz, fl = Math.hypot(fx, fz) || 1;
    this._cam.forward = [fx / fl, -0.3, fz / fl];
    this._cam.right = [this._cam.forward[2], 0, -this._cam.forward[0]];
    const hit = this.sim.raycast(cx, 18, cz, fx / fl, -0.3, fz / fl, 80);
    this._sel = { hit: hit.hit, x: hit.x, y: hit.y, z: hit.z, mat: hit.mat, normal: hit.normal, radius: this.brush };
  }
  get camera() { return this._cam; }
  get selection() { return this._sel; }
  get paused() { return this._paused; }
  getState() { return { selected: this.selected, brush: this.brush, paused: this._paused, cameraMode: 'orbit', preset: this.presetId, audio: this.audio }; }
}
