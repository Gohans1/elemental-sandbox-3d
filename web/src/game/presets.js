// Scene presets — metadata only. The setups themselves are stamped by Blood
// (docs/ABI.md: scene_preset(handle, preset)); JS keeps id, name, blurb and the spawn camera.
import { lookAt } from './camera.js';
import { readDims } from './sim-adapter.js';

function spawnAt(dims, pos, target) {
  const p = [
    Math.max(1, Math.min(dims.w - 1, pos[0])),
    Math.max(1, Math.min(dims.h - 1, pos[1])),
    Math.max(1, Math.min(dims.d - 1, pos[2])),
  ];
  const { yaw, pitch } = lookAt(p, target);
  return { pos: p, yaw, pitch };
}

const BASE_Y = 2; // top of the 2-cell base slab each preset lays down (diorama interior starts at y=2)

// index === the preset argument of Blood's scene_preset(handle, preset).
export const PRESETS = [
  {
    index: 0,
    id: 'diorama',
    name: 'Alchemist Lab',
    blurb: 'The lab is rebuilt with a small starter pile of elements.',
    spawn: (d) => spawnAt(d, [d.cx, Math.round(d.h * 0.68), d.d - 2], [d.cx, 10, d.cz]),
  },
  {
    index: 1,
    id: 'volcano',
    name: 'Volcano',
    blurb: 'Lava spills down the cone into the pond — watch steam and stone form.',
    spawn: (d) => spawnAt(d, [d.cx - 6, BASE_Y + 26, d.d - 2], [d.cx + 5, BASE_Y + 10, d.cz]),
  },
  {
    index: 2,
    id: 'geyser',
    name: 'Geyser',
    blurb: 'Water hits a lava chamber and steam shoots up the stone chimney.',
    spawn: (d) => spawnAt(d, [d.cx - 4, BASE_Y + 24, d.d - 2], [d.cx, BASE_Y + 8, d.cz]),
  },
  {
    index: 3,
    id: 'glacier',
    name: 'Glacier',
    blurb: 'Ice, meltwater and crystals — with a lava vent melting the glacier foot.',
    spawn: (d) => spawnAt(d, [d.cx - 4, BASE_Y + 23, d.d - 2], [d.cx, BASE_Y + 7, d.cz]),
  },
  {
    index: 4,
    id: 'reactor',
    name: 'Reactor',
    blurb: 'A torch burns down to an oil ring and a gunpowder core inside a metal bay.',
    spawn: (d) => spawnAt(d, [d.cx, BASE_Y + 25, d.d - 2], [d.cx, BASE_Y + 6, d.cz]),
  },
  {
    index: 5,
    id: 'chemistry',
    name: 'Chemistry Lab',
    blurb: '16 glass trays, one reaction each: sodium, TNT, thermite, bleach, snow, seeds and more.',
    spawn: (d) => spawnAt(d, [d.cx, BASE_Y + 38, d.d - 2], [d.cx, BASE_Y + 1, d.cz - 4]),
  },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) ?? null;
}

function callScenePreset(sim, index) {
  if (typeof sim.scenePreset === 'function') return sim.scenePreset(index) >>> 0;
  const fn = sim.exports?.scene_preset ?? sim.scene_preset;
  if (typeof fn !== 'function') throw new Error('sim.wasm does not export scene_preset (rebuild the Blood sim)');
  return fn(sim.handle, index >>> 0) >>> 0;
}

/**
 * Apply a preset through Blood's scene_preset export (which resets the grid, stamps the
 * diorama and the preset setup). Returns the dims, the spawn camera and the non-Air count.
 */
export function applyPreset(sim, preset, { dims = null } = {}) {
  if (!sim) throw new TypeError('applyPreset(sim, preset): sim is required');
  const meta = typeof preset === 'number' ? PRESETS[preset]
    : typeof preset === 'string' ? getPreset(preset)
    : preset;
  if (!meta || !Number.isInteger(meta.index)) throw new TypeError('applyPreset(sim, preset): unknown preset');
  const raw = dims ?? readDims(sim);
  const d = { w: raw.w, h: raw.h, d: raw.d, cx: Math.floor(raw.w / 2), cz: Math.floor(raw.d / 2) };
  const count = callScenePreset(sim, meta.index);
  return { dims: { w: d.w, h: d.h, d: d.d }, spawn: meta.spawn(d), count };
}
