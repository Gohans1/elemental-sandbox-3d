// Alchemist-laboratory diorama — owned by Blood (docs/ABI.md: scene_diorama / scene_preset).
// JS keeps only the layout constants and a thin call into the WASM export; no grid stamping here.

export const DIORAMA_SPEC = Object.freeze({
  width: 80,
  height: 56,
  depth: 80,
  // Playable air volume of the canonical 80x56x80 layout (the floor inlay at y <= 1 is fine).
  interior: Object.freeze({ x0: 10, x1: 69, y0: 2, y1: 48, z0: 10, z1: 69 }),
});

function normalizeDims(raw) {
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw) && raw.length >= 3) {
      const [w, h, d] = raw.map(Number);
      if (w > 0 && h > 0 && d > 0) return { w, h, d };
    } else {
      const w = Number(raw.w ?? raw.width ?? raw.W);
      const h = Number(raw.h ?? raw.height ?? raw.H);
      const d = Number(raw.d ?? raw.depth ?? raw.D);
      if (w > 0 && h > 0 && d > 0) return { w, h, d };
    }
  } else if (raw != null) {
    const v = Number(raw);
    if (Number.isFinite(v) && v > 0) {
      const w = v & 0xffff, h = Math.floor(v / 0x10000) & 0xffff, d = Math.floor(v / 0x100000000) & 0xffff;
      if (w > 0 && h > 0 && d > 0) return { w, h, d };
    }
  }
  return { w: DIORAMA_SPEC.width, h: DIORAMA_SPEC.height, d: DIORAMA_SPEC.depth };
}

/** Read grid size from a Sim wrapper (dims object or dims() function) or a raw packed value. */
export function readDims(sim) {
  let raw = sim?.dims;
  if (typeof raw === 'function') {
    try { raw = raw.call(sim); } catch { raw = null; }
  }
  return normalizeDims(raw);
}

/**
 * Stamp the Alchemist Lab diorama through the Blood scene_diorama export.
 * Accepts a Sim wrapper (sim.sceneDiorama() or raw sim.exports.scene_diorama(handle)).
 * @returns {number} non-Air cell count reported by Blood
 */
export function buildDiorama(sim) {
  if (!sim) throw new TypeError('buildDiorama(sim): sim is required');
  if (typeof sim.sceneDiorama === 'function') return sim.sceneDiorama() >>> 0;
  const fn = sim.exports?.scene_diorama ?? sim.scene_diorama;
  if (typeof fn !== 'function') throw new Error('sim.wasm does not export scene_diorama (rebuild the Blood sim)');
  return fn(sim.handle) >>> 0;
}

export default buildDiorama;
