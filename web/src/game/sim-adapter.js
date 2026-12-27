// Tolerant adapters between the Game lane and whatever shape the shell's Sim wrapper exposes.
// ABI reference: docs/ABI.md. Object results are preferred; packed BigInt/number results are decoded too.

export function readDims(sim) {
  let raw = sim?.dims ?? sim?.getDims ?? null;
  if (typeof raw === 'function') raw = raw.call(sim);
  if (raw == null) {
    if (sim && Number.isFinite(sim.w) && Number.isFinite(sim.h) && Number.isFinite(sim.d)) {
      return { w: sim.w, h: sim.h, d: sim.d };
    }
    return { w: 80, h: 56, d: 80 };
  }
  if (typeof raw === 'bigint' || typeof raw === 'number') {
    const v = BigInt(raw);
    return { w: Number(v & 0xffffn), h: Number((v >> 16n) & 0xffffn), d: Number((v >> 32n) & 0xffffn) };
  }
  if (Array.isArray(raw)) return { w: Number(raw[0]), h: Number(raw[1]), d: Number(raw[2]) };
  return {
    w: Number(raw.w ?? raw.width),
    h: Number(raw.h ?? raw.height),
    d: Number(raw.d ?? raw.depth),
  };
}

export function decodeRaycast(raw) {
  if (raw == null || raw === false) return null;
  if (typeof raw === 'bigint' || typeof raw === 'number') {
    const v = BigInt(raw);
    if (((v >> 40n) & 1n) === 0n) return null;
    return {
      hit: true,
      x: Number(v & 0xffn),
      y: Number((v >> 8n) & 0xffn),
      z: Number((v >> 16n) & 0xffn),
      material: Number((v >> 24n) & 0xffn),
      face: Number((v >> 32n) & 0xffn),
      normal: null,
    };
  }
  if (typeof raw === 'object') {
    if (raw.hit === false) return null;
    if (raw.x == null || raw.y == null || raw.z == null) return null;
    return {
      hit: true,
      x: raw.x | 0,
      y: raw.y | 0,
      z: raw.z | 0,
      material: (raw.material ?? raw.mat ?? raw.id ?? 0) | 0,
      face: raw.face ?? -1,
      normal: Array.isArray(raw.normal) && raw.normal.length === 3 ? raw.normal.map(Number) : null,
    };
  }
  return null;
}

const FACE_NORMALS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
];

export function faceNormal(hit) {
  if (hit.normal) return hit.normal;
  return FACE_NORMALS[hit.face] ?? [0, 1, 0];
}

export function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}
