// Dev-only software preview of the Blood diorama (no WebGPU needed): loads sim/sim.wasm,
// calls scene_diorama(handle) and ray-marches PNG views so the layout can be checked by eye.
// Usage: node web/src/scene/preview.mjs [outDir] [presetIndex]
import { deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MATERIALS, MAT } from './materials.js';

const wasmPath = fileURLToPath(new URL('../../../sim/sim.wasm', import.meta.url));
if (!existsSync(wasmPath)) {
  console.error('sim/sim.wasm not built — run: bun run build:sim');
  process.exit(1);
}
const { instance } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasmPath)), {});
const ex = instance.exports;
if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
if (typeof ex.scene_diorama !== 'function' || typeof ex.scene_preset !== 'function') {
  console.error('sim.wasm does not export scene_diorama/scene_preset yet (Blood scene module pending)');
  process.exit(1);
}

const packed = ex.sim_dims();
const W = Number(packed & 0xffffn), H = Number((packed >> 16n) & 0xffffn), D = Number((packed >> 32n) & 0xffffn);
const handle = ex.sim_init(1234);
const presetIndex = Number(process.argv[3] ?? 0);
const reported = presetIndex === 0 ? ex.scene_diorama(handle) >>> 0 : ex.scene_preset(handle, presetIndex) >>> 0;
const cells = W * H * D;
const ptr = ex.blood_alloc(cells, 16) >>> 0;
if ((ex.sim_copy_grid(handle, ptr, cells) >>> 0) !== cells) throw new Error('sim_copy_grid failed');
const grid = new Uint8Array(ex.memory.buffer, ptr, cells).slice();
console.log('dims', W, H, D, 'preset', presetIndex, 'non-air', reported);

const col = MATERIALS.map((m) => m.color.map((c) => c / 255));
const emi = MATERIALS.map((m) => m.emissive.map((c) => c / 255));
const emiS = MATERIALS.map((m) => m.emissiveStrength);
const opa = MATERIALS.map((m) => (m.category === 'gas' || m.id === MAT.GLASS ? Math.min(m.opacity, 0.08) : m.opacity));

function trace(ox, oy, oz, dx, dy, dz) {
  let t = 0;
  let cr = 0, cg = 0, cb = 0, trans = 1;
  const L = [0.45, 0.8, 0.4];
  const ll = Math.hypot(...L); L[0] /= ll; L[1] /= ll; L[2] /= ll;
  for (let bounce = 0; bounce < 6; bounce++) {
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(1 / dx), tdy = Math.abs(1 / dy), tdz = Math.abs(1 / dz);
    let tmx = ((dx > 0 ? x + 1 - ox : ox - x)) * tdx;
    let tmy = ((dy > 0 ? y + 1 - oy : oy - y)) * tdy;
    let tmz = ((dz > 0 ? z + 1 - oz : oz - z)) * tdz;
    let face = 0, hit = false, mat = 0;
    for (let i = 0; i < 600; i++) {
      if (x >= 0 && x < W && y >= 0 && y < H && z >= 0 && z < D) {
        const m = grid[x + W * (y + H * z)];
        if (m !== 0) { hit = true; mat = m; break; }
      }
      if (tmx < tmy && tmx < tmz) { x += sx; t = tmx; tmx += tdx; face = 0; }
      else if (tmy < tmz) { y += sy; t = tmy; tmy += tdy; face = 1; }
      else { z += sz; t = tmz; tmz += tdz; face = 2; }
      if (t > 400) break;
    }
    if (!hit) {
      const g = Math.max(0, Math.min(1, 0.5 + dy * 0.5));
      cr += trans * (0.05 + 0.10 * g); cg += trans * (0.06 + 0.12 * g); cb += trans * (0.09 + 0.16 * g);
      break;
    }
    const n = face === 0 ? [-sx, 0, 0] : face === 1 ? [0, -sy, 0] : [0, 0, -sz];
    const ndl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
    const sky = 0.5 + 0.5 * n[1];
    const a = opa[mat] ?? 1;
    const lit = 0.28 + 0.22 * sky + 0.75 * ndl;
    const es = emiS[mat] ?? 0;
    cr += trans * a * (col[mat][0] * lit + emi[mat][0] * es * 0.55);
    cg += trans * a * (col[mat][1] * lit + emi[mat][1] * es * 0.55);
    cb += trans * a * (col[mat][2] * lit + emi[mat][2] * es * 0.55);
    trans *= 1 - a;
    if (trans < 0.02) break;
    // t is the entry distance of the hit cell; step past the whole unit cell (max diagonal 1.732)
    ox += dx * (t + 1.75); oy += dy * (t + 1.75); oz += dz * (t + 1.75);
  }
  return [cr, cg, cb];
}

function render(name, cam, target, fov, w = 960, h = 600, outDir) {
  const f = [target[0] - cam[0], target[1] - cam[1], target[2] - cam[2]];
  const fl = Math.hypot(...f); f[0] /= fl; f[1] /= fl; f[2] /= fl;
  let r = [-f[2], 0, f[0]];
  const rl = Math.hypot(...r); r[0] /= rl; r[1] /= rl; r[2] /= rl;
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const tan = Math.tan((fov * Math.PI) / 360);
  const buf = Buffer.alloc(w * h * 3);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const nx = ((px + 0.5) / w * 2 - 1) * tan * (w / h);
    const ny = (1 - (py + 0.5) / h * 2) * tan;
    let dx = f[0] + r[0] * nx + u[0] * ny, dy = f[1] + r[1] * nx + u[1] * ny, dz = f[2] + r[2] * nx + u[2] * ny;
    const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    const [cr, cg, cb] = trace(cam[0], cam[1], cam[2], dx, dy, dz);
    const o = (py * w + px) * 3;
    const tm = (c) => Math.round(255 * Math.pow(Math.max(0, Math.min(1, c / (1 + c * 0.35))), 1 / 2.2));
    buf[o] = tm(cr); buf[o + 1] = tm(cg); buf[o + 2] = tm(cb);
  }
  writeFileSync(join(outDir, name), png(buf, w, h));
  console.log('wrote', name);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const outDir = resolve(process.argv[2] ?? 'C:/Users/PC/AppData/Local/Temp/opencode/diorama-preview');
mkdirSync(outDir, { recursive: true });
render('front.png', [40, 46, 128], [40, 22, 36], 46, 1100, 720, outDir);
render('front-low.png', [40, 26, 118], [40, 24, 40], 42, 1100, 720, outDir);
render('left.png', [-42, 44, 96], [36, 22, 36], 46, 1100, 720, outDir);
render('right.png', [124, 44, 96], [44, 22, 36], 46, 1100, 720, outDir);
render('top.png', [40, 150, 42], [40, 0, 40.01], 50, 900, 900, outDir);
render('inside.png', [40, 30, 66], [40, 27, 9], 62, 1100, 720, outDir);
render('bench.png', [30, 26, 48], [4, 14, 26], 42, 1100, 720, outDir);
render('scope.png', [104, 34, 58], [76, 13, 19], 28, 1100, 720, outDir);
