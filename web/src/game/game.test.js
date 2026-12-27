import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAT, MATERIALS } from '../scene/materials.js';
import { ui } from '../ui/bridge.js';
import { Game, HOTBAR, cycleMaterial } from './game.js';
import {
  cameraBasis, createCameraState, applyLook, integrateCamera, lookAt, stickVector,
  startIntro, updateIntro, cancelIntro, buildCameraView, PITCH_LIMIT, MOVE_SPEED, SPRINT_SPEED,
} from './camera.js';
import { PRESETS, applyPreset, getPreset } from './presets.js';
import { Sfx } from './audio.js';
import { decodeRaycast, readDims, faceNormal } from './sim-adapter.js';

const W = 80, H = 56, D = 80;

function makeTarget() {
  const map = new Map();
  return {
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const a = map.get(type);
      if (!a) return;
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(map.get(type) ?? [])]) {
        fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      }
    },
    listenerCount(type) { return (map.get(type) ?? []).length; },
  };
}

function makeEnv() {
  const doc = makeTarget();
  const win = makeTarget();
  const canvas = makeTarget();
  const helpOverlay = { hidden: false };
  const modeEl = { textContent: '' };
  const stick = makeTarget();
  stick.style = {};
  stick.getBoundingClientRect = () => ({ left: 20, top: 500, width: 120, height: 120 });
  stick.setPointerCapture = () => {};
  stick.releasePointerCapture = () => {};
  const knob = { style: {} };
  const els = { 'help-overlay': helpOverlay, 'hud-mode': modeEl, 'touch-stick': stick, 'touch-knob': knob };
  doc.defaultView = win;
  doc.pointerLockElement = null;
  doc.exitPointerLock = () => { doc.pointerLockElement = null; doc.dispatch('pointerlockchange'); };
  doc.body = { classList: { toggle() {} } };
  doc.getElementById = (id) => els[id] ?? null;
  doc.querySelectorAll = () => [];
  doc.querySelector = () => null;
  doc.dispatchEvent = () => true;
  canvas.ownerDocument = doc;
  canvas.style = {};
  canvas.requestPointerLock = () => { doc.pointerLockElement = canvas; doc.dispatch('pointerlockchange'); };
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  canvas.contains = () => true;
  return { doc, win, canvas, helpOverlay, modeEl, stick, knob };
}

function makeSim() {
  const calls = { reset: 0, place: [], placeBox: [], raycast: [], sceneDiorama: 0, scenePreset: [] };
  const sim = {
    dims: { w: W, h: H, d: D },
    calls,
    rayHit: { hit: true, x: 40, y: 10, z: 30, mat: MAT.STONE, face: 4, normal: [0, 0, 1] },
    reset() { calls.reset++; },
    sceneDiorama() { calls.sceneDiorama++; return 45866; },
    scenePreset(index) { calls.scenePreset.push(index); return 45866 + index; },
    place(...a) { calls.place.push(a); return 1; },
    placeBox(...a) { calls.placeBox.push(a); return 1; },
    raycast(...a) { calls.raycast.push(a); return sim.rayHit; },
    count() { return 0; },
    setCell() { return 1; },
  };
  return sim;
}

let env, sim, diorama, game, offs;

function makeGame(opts = {}) {
  diorama = diorama ?? (() => { diorama.calls++; });
  diorama.calls = 0;
  game = new Game({ sim, renderer: {}, canvas: env.canvas, intro: false, diorama, ...opts });
  game.start();
  return game;
}

function key(code, k, extra = {}) {
  env.doc.dispatch('keydown', { code, key: k, ...extra });
}
function keyUp(code, k) {
  env.doc.dispatch('keyup', { code, key: k });
}
function tick(n = 1, dt = 1 / 60) {
  for (let i = 0; i < n; i++) game.update(dt);
}
function lock() {
  env.canvas.dispatch('mousedown', { button: 0 });
  expect(env.doc.pointerLockElement).toBe(env.canvas);
}

beforeEach(() => {
  env = makeEnv();
  globalThis.document = env.doc;
  globalThis.window = env.win;
  sim = makeSim();
  diorama = null;
  offs = [];
});

afterEach(() => {
  game?.stop();
  for (const off of offs) off();
  offs = [];
  game = null;
});

describe('camera math', () => {
  test('basis is orthonormal and yaw 0 looks down -Z', () => {
    const b = cameraBasis(0, 0);
    expect(b.forward[0]).toBeCloseTo(0, 6);
    expect(b.forward[1]).toBeCloseTo(0, 6);
    expect(b.forward[2]).toBeCloseTo(-1, 6);
    expect(b.right).toEqual([1, 0, 0]);
    expect(b.up[1]).toBeCloseTo(1, 6);

    for (const [yaw, pitch] of [[0.7, -0.3], [-2.1, 0.9], [3.0, -1.2]]) {
      const { forward, right, up } = cameraBasis(yaw, pitch);
      const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
      const len = (a) => Math.hypot(a[0], a[1], a[2]);
      for (const v of [forward, right, up]) expect(len(v)).toBeCloseTo(1, 6);
      expect(dot(forward, right)).toBeCloseTo(0, 6);
      expect(dot(forward, up)).toBeCloseTo(0, 6);
      expect(dot(right, up)).toBeCloseTo(0, 6);
    }
  });

  test('applyLook turns right with +dx, looks up with -dy, and clamps pitch', () => {
    const s = createCameraState({ pos: [1, 2, 3], yaw: 0, pitch: 0 });
    applyLook(s, 100, 0, 0.002);
    expect(s.yaw).toBeCloseTo(0.2, 6);
    applyLook(s, 0, -50, 0.002);
    expect(s.pitch).toBeCloseTo(0.1, 6);
    applyLook(s, 0, -100000, 0.002);
    expect(s.pitch).toBeCloseTo(PITCH_LIMIT, 6);
    applyLook(s, 0, 100000, 0.002);
    expect(s.pitch).toBeCloseTo(-PITCH_LIMIT, 6);
  });

  test('lookAt makes forward point at the target', () => {
    const from = [10, 20, 60], target = [40, 8, 40];
    const { yaw, pitch } = lookAt(from, target);
    const v = buildCameraView(createCameraState({ pos: from, yaw, pitch }));
    const d = [target[0] - from[0], target[1] - from[1], target[2] - from[2]];
    const len = Math.hypot(...d);
    for (let i = 0; i < 3; i++) expect(v.forward[i]).toBeCloseTo(d[i] / len, 6);
  });

  test('intro orbit ends exactly at the target view and can be cancelled', () => {
    const s = createCameraState({ pos: [40, 28, 66], yaw: 0.1, pitch: -0.3 });
    startIntro(s, { center: [40, 23, 40], duration: 2 });
    expect(s.intro).not.toBeNull();
    expect(s.pos).not.toEqual([40, 28, 66]);
    updateIntro(s, 1);
    expect(s.intro).not.toBeNull();
    updateIntro(s, 1.5);
    expect(s.intro).toBeNull();
    expect(s.pos).toEqual([40, 28, 66]);
    expect(s.yaw).toBeCloseTo(0.1, 6);
    expect(s.pitch).toBeCloseTo(-0.3, 6);

    startIntro(s, { center: [40, 23, 40], duration: 2 });
    cancelIntro(s);
    expect(s.intro).toBeNull();
  });
});

describe('WASD movement', () => {
  test('W/S/A/D move relative to yaw, Space/Ctrl/C move vertically', () => {
    makeGame();
    const start = [...game.camera.pos];
    key('KeyW', 'w');
    tick(30);
    keyUp('KeyW', 'w');
    expect(game.camera.pos[2]).toBeLessThan(start[2] - 2);
    expect(Math.abs(game.camera.pos[0] - start[0])).toBeLessThan(1e-6);

    const afterW = [...game.camera.pos];
    key('KeyD', 'd');
    tick(30);
    keyUp('KeyD', 'd');
    expect(game.camera.pos[0]).toBeGreaterThan(afterW[0] + 2);

    const afterD = [...game.camera.pos];
    key('KeyA', 'a');
    tick(30);
    keyUp('KeyA', 'a');
    expect(game.camera.pos[0]).toBeLessThan(afterD[0] - 2);

    const afterA = [...game.camera.pos];
    key('KeyS', 's');
    tick(30);
    keyUp('KeyS', 's');
    expect(game.camera.pos[2]).toBeGreaterThan(afterA[2] + 2);

    const y0 = game.camera.pos[1];
    key('Space', ' ');
    tick(30);
    keyUp('Space', ' ');
    expect(game.camera.pos[1]).toBeGreaterThan(y0 + 2);

    const y1 = game.camera.pos[1];
    key('KeyC', 'c');
    tick(30);
    keyUp('KeyC', 'c');
    expect(game.camera.pos[1]).toBeLessThan(y1 - 2);

    const y2 = game.camera.pos[1];
    key('ControlLeft', 'Control', { ctrlKey: true });
    tick(30);
    keyUp('ControlLeft', 'Control');
    expect(game.camera.pos[1]).toBeLessThan(y2 - 2);
  });

  test('movement follows yaw: facing +X, W moves +X', () => {
    makeGame();
    game.cam.yaw = Math.PI / 2;
    game.cam.pitch = 0;
    const start = [...game.cam.pos];
    key('KeyW', 'w');
    tick(30);
    keyUp('KeyW', 'w');
    expect(game.cam.pos[0]).toBeGreaterThan(start[0] + 2);
    expect(Math.abs(game.cam.pos[2] - start[2])).toBeLessThan(1e-6);
  });

  test('Shift sprints faster than walking', () => {
    const walk = createCameraState({ pos: [40, 28, 60], yaw: 0, pitch: 0 });
    const run = createCameraState({ pos: [40, 28, 60], yaw: 0, pitch: 0 });
    for (let i = 0; i < 60; i++) {
      integrateCamera(walk, { forward: true }, 1 / 60, null);
      integrateCamera(run, { forward: true, sprint: true }, 1 / 60, null);
    }
    const walkDist = 60 - walk.pos[2];
    const runDist = 60 - run.pos[2];
    expect(runDist).toBeGreaterThan(walkDist * 1.5);
    expect(walk.vel[2]).toBeCloseTo(-MOVE_SPEED, 0);
    expect(run.vel[2]).toBeCloseTo(-SPRINT_SPEED, 0);
  });

  test('camera is clamped inside the tank bounds', () => {
    makeGame();
    key('KeyW', 'w');
    tick(600);
    keyUp('KeyW', 'w');
    expect(game.cam.pos[2]).toBeGreaterThanOrEqual(0.75);
    expect(game.cam.pos[2]).toBeLessThan(1.5);
    key('Space', ' ');
    tick(600);
    keyUp('Space', ' ');
    expect(game.cam.pos[1]).toBeLessThanOrEqual(H - 0.75 + 1e-9);
  });
});

describe('mouse look and pointer lock', () => {
  test('first click on canvas requests pointer lock and does not paint', () => {
    makeGame();
    lock();
    tick(2);
    expect(sim.calls.place.length).toBe(0);
  });

  test('mouse look only applies while pointer is locked', () => {
    makeGame();
    const yaw0 = game.cam.yaw, pitch0 = game.cam.pitch;
    env.doc.dispatch('mousemove', { movementX: 100, movementY: -40 });
    expect(game.cam.yaw).toBe(yaw0);
    expect(game.cam.pitch).toBe(pitch0);

    lock();
    env.doc.dispatch('mousemove', { movementX: 100, movementY: -40 });
    expect(game.cam.yaw).toBeCloseTo(yaw0 + 100 * game.sensitivity, 6);
    expect(game.cam.pitch).toBeCloseTo(pitch0 + 40 * game.sensitivity, 6);
  });

  test('losing pointer lock releases held keys and mouse buttons', () => {
    makeGame();
    lock();
    key('KeyW', 'w');
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(2);
    env.doc.exitPointerLock();
    tick(120); // let inertia decay
    const z = game.cam.pos[2];
    tick(30);
    expect(game.cam.pos[2]).toBeCloseTo(z, 3);
    const places = sim.calls.place.length;
    tick(10);
    expect(sim.calls.place.length).toBe(places);
  });
});

describe('raycast, selection and brush', () => {
  test('selection targets the empty cell in front of the hit face', () => {
    makeGame();
    tick(1);
    expect(sim.calls.raycast.length).toBe(2);
    const [ox, oy, oz, dx, dy, dz, maxDist] = sim.calls.raycast[1];
    expect([ox, oy, oz]).toEqual(game.camera.pos);
    expect([dx, dy, dz]).toEqual(game.camera.forward);
    expect(maxDist).toBeGreaterThan(100);
    const sel = game.selection;
    expect(sel.hit).toBe(true);
    expect([sel.x, sel.y, sel.z]).toEqual([40, 10, 31]);
    expect([sel.hitX, sel.hitY, sel.hitZ]).toEqual([40, 10, 30]);
    expect(sel.normal).toEqual([0, 0, 1]);
    expect(sel.radius).toBe(1);
    expect(sel.mat).toBe(MAT.STONE);
  });

  test('a miss clears the selection', () => {
    makeGame();
    sim.rayHit = { hit: false, x: -1, y: -1, z: -1, mat: 0, face: 0, normal: [0, 1, 0] };
    tick(1);
    expect(game.selection).toBeNull();
  });

  test('left click places the selected material at the target cell; hold repeats', () => {
    makeGame();
    lock();
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(1);
    expect(sim.calls.place.length).toBe(1);
    expect(sim.calls.place[0]).toEqual([40, 10, 31, MAT.SAND, 1, 0]);
    tick(18); // 0.3 s held
    expect(sim.calls.place.length).toBeGreaterThanOrEqual(5);
    env.doc.dispatch('mouseup', { button: 0 });
    const n = sim.calls.place.length;
    tick(20);
    expect(sim.calls.place.length).toBe(n);
  });

  test('right click erases at the hit cell with mode 2', () => {
    makeGame();
    lock();
    env.canvas.dispatch('mousedown', { button: 2 });
    tick(1);
    expect(sim.calls.place[0]).toEqual([40, 10, 30, MAT.AIR, 1, 2]);
    env.doc.dispatch('mouseup', { button: 2 });
  });

  test('wheel changes brush radius 0..5 and selection follows', () => {
    makeGame();
    env.canvas.dispatch('wheel', { deltaY: -100 });
    expect(game.brush).toBe(2);
    tick(1);
    expect(game.selection.radius).toBe(2);
    for (let i = 0; i < 10; i++) env.canvas.dispatch('wheel', { deltaY: -100 });
    expect(game.brush).toBe(5);
    for (let i = 0; i < 10; i++) env.canvas.dispatch('wheel', { deltaY: 100 });
    expect(game.brush).toBe(0);
    lock();
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(1);
    expect(sim.calls.place[0][4]).toBe(0);
  });

  test('ui select event changes the placed material', () => {
    makeGame();
    offs.push(ui.on('select', () => {}));
    ui.emit('select', MAT.LAVA);
    expect(game.selected).toBe(MAT.LAVA);
    lock();
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(1);
    expect(sim.calls.place[0][3]).toBe(MAT.LAVA);
  });
});

describe('hotkeys', () => {
  test('number keys 1-9 pick the hotbar materials', () => {
    makeGame();
    for (let i = 0; i < 9; i++) {
      key(`Digit${i + 1}`, String(i + 1));
      expect(game.selected).toBe(HOTBAR[i]);
    }
    expect(HOTBAR.map((id) => MATERIALS[id].key)).toEqual(['sand', 'water', 'lava', 'stone', 'wood', 'fire', 'gunpowder', 'acid', 'ice']);
  });

  test('] and [ cycle every placeable material 1..N-1 and wrap without ever selecting Air', () => {
    makeGame();
    game.select(1);
    key('BracketLeft', '[');
    expect(game.selected).toBe(MATERIALS.length - 1);
    key('BracketRight', ']');
    expect(game.selected).toBe(1);
    key('BracketRight', ']');
    expect(game.selected).toBe(2);

    // Walk the whole table with ']' and confirm each id 1..N-1 is visited once and 0 never is.
    game.select(1);
    const seen = [];
    for (let i = 0; i < MATERIALS.length - 1; i++) {
      seen.push(game.selected);
      key('BracketRight', ']');
    }
    expect(seen).toEqual(Array.from({ length: MATERIALS.length - 1 }, (_, i) => i + 1));
    expect(game.selected).toBe(1);
    expect(seen).not.toContain(0);
  });

  test('cycleMaterial handles the 96-material table (1..95) and wraps both ways', () => {
    expect(cycleMaterial(1, -1, 96)).toBe(95);
    expect(cycleMaterial(95, 1, 96)).toBe(1);
    expect(cycleMaterial(95, -1, 96)).toBe(94);
    expect(cycleMaterial(0, 1, 96)).toBe(1);
    expect(cycleMaterial(0, -1, 96)).toBe(95);
    expect(cycleMaterial(21, 1, 96)).toBe(22);
    expect(cycleMaterial(22, -1, 96)).toBe(21);
    // Every id 1..95 is reachable in 95 steps from 1 and never hits Air.
    let cur = 1;
    const visited = new Set();
    for (let i = 0; i < 95; i++) { visited.add(cur); cur = cycleMaterial(cur, 1, 96); }
    expect(visited.size).toBe(95);
    expect(visited.has(0)).toBe(false);
    expect(visited.has(95)).toBe(true);
    expect(cur).toBe(1);
  });

  test('R re-applies the current preset through Blood scene_preset (no JS stamping)', () => {
    makeGame();
    game.start();
    ui.emit('preset', 'volcano');
    const presets = sim.calls.scenePreset.length;
    const boxes = sim.calls.placeBox.length;
    const places = sim.calls.place.length;
    key('KeyR', 'r');
    expect(sim.calls.scenePreset.length).toBe(presets + 1);
    expect(sim.calls.scenePreset[presets]).toBe(1);
    expect(sim.calls.placeBox.length).toBe(boxes);
    expect(sim.calls.place.length).toBe(places);
    expect(game.presetId).toBe('volcano');
  });

  test('Ctrl+R is left to the browser and does not reset', () => {
    makeGame();
    const resets = sim.calls.reset;
    key('KeyR', 'r', { ctrlKey: true });
    expect(sim.calls.reset).toBe(resets);
  });

  test('P pauses: no painting while paused, camera still moves, P resumes', () => {
    makeGame();
    game.start();
    lock();
    key('KeyP', 'p');
    expect(game.paused).toBe(true);
    expect(game.getState().paused).toBe(true);
    env.canvas.dispatch('mousedown', { button: 0 });
    const z = game.cam.pos[2];
    key('KeyW', 'w');
    tick(30);
    keyUp('KeyW', 'w');
    expect(sim.calls.place.length).toBe(0);
    expect(game.cam.pos[2]).toBeLessThan(z - 2);
    key('KeyP', 'p');
    expect(game.paused).toBe(false);
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(1);
    expect(sim.calls.place.length).toBe(1);
  });

  test('M toggles audio, H emits help, Escape releases inputs', () => {
    makeGame();
    game.start();
    const actions = [];
    offs.push(ui.on('action', (a) => actions.push(a)));
    expect(game.sfx.enabled).toBe(false);
    key('KeyM', 'm');
    expect(game.sfx.enabled).toBe(true);
    key('KeyM', 'm');
    expect(game.sfx.enabled).toBe(false);
    key('KeyH', 'h');
    expect(actions).toContain('help');

    key('KeyW', 'w');
    tick(10);
    key('Escape', 'Escape');
    tick(120); // let inertia decay
    const z = game.cam.pos[2];
    tick(20);
    expect(game.cam.pos[2]).toBeCloseTo(z, 3);
  });
});

describe('presets', () => {
  test('preset ids, names and Blood indices match the HUD buttons plus the chemistry showcase', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['diorama', 'volcano', 'geyser', 'glacier', 'reactor', 'chemistry']);
    expect(PRESETS.map((p) => p.name)).toEqual(['Alchemist Lab', 'Volcano', 'Geyser', 'Glacier', 'Reactor', 'Chemistry Lab']);
    expect(PRESETS.map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(getPreset('chemistry').name).toBe('Chemistry Lab');
    for (const p of PRESETS) {
      expect(typeof p.blurb).toBe('string');
      expect(typeof p.spawn).toBe('function');
      expect('build' in p).toBe(false); // setups live in Blood, not JS
    }
  });

  for (const preset of PRESETS) {
    test(`${preset.id}: calls Blood scene_preset(${preset.index}), spawns in bounds, no JS stamping`, () => {
      makeGame();
      game.start();
      const before = sim.calls.scenePreset.length;
      const boxes = sim.calls.placeBox.length;
      const places = sim.calls.place.length;
      expect(game.applyPreset(preset.id)).toBe(true);
      expect(game.presetId).toBe(preset.id);
      expect(sim.calls.scenePreset.length).toBe(before + 1);
      expect(sim.calls.scenePreset[before]).toBe(preset.index);
      expect(sim.calls.placeBox.length).toBe(boxes);
      expect(sim.calls.place.length).toBe(places);
      const [x, y, z] = game.cam.pos;
      expect(x).toBeGreaterThanOrEqual(0.75);
      expect(x).toBeLessThanOrEqual(W - 0.75);
      expect(y).toBeGreaterThanOrEqual(0.75);
      expect(y).toBeLessThanOrEqual(H - 0.75);
      expect(z).toBeGreaterThanOrEqual(0.75);
      expect(z).toBeLessThanOrEqual(D - 0.75);
    });
  }

  test('applyPreset returns the Blood count, dims and spawn; bad presets and missing exports throw', () => {
    const s = makeSim();
    const out = applyPreset(s, getPreset('geyser'), { dims: { w: W, h: H, d: D } });
    expect(s.calls.scenePreset).toEqual([2]);
    expect(out.count).toBe(45866 + 2);
    expect(out.dims).toEqual({ w: W, h: H, d: D });
    expect(out.spawn.pos.length).toBe(3);
    expect(s.calls.placeBox.length).toBe(0);
    expect(s.calls.place.length).toBe(0);
    expect(() => applyPreset(s, { id: 'nope' })).toThrow();
    expect(() => applyPreset(s, null)).toThrow();
    expect(() => applyPreset({ dims: { w: W, h: H, d: D } }, getPreset('diorama'))).toThrow(/scene_preset/);
  });

  test('ui preset event and reset action apply the preset through Blood', () => {
    makeGame();
    game.start();
    ui.emit('preset', 'geyser');
    expect(game.presetId).toBe('geyser');
    const n = sim.calls.scenePreset.length;
    ui.emit('action', 'reset');
    expect(sim.calls.scenePreset.length).toBe(n + 1);
    expect(sim.calls.scenePreset[n]).toBe(2);
    expect(game.presetId).toBe('geyser');
  });

  // Real Blood/WASM check: the chemistry preset is stamped by scene_preset(handle, 5).
  const wasmPath = fileURLToPath(new URL('../../../sim/sim.wasm', import.meta.url));
  let sceneEx = null;
  if (existsSync(wasmPath)) {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasmPath)), {});
    sceneEx = instance.exports;
    if (typeof sceneEx.__wasm_call_ctors === 'function') sceneEx.__wasm_call_ctors();
  }
  const skipScene = !sceneEx ? 'sim/sim.wasm not built'
    : typeof sceneEx.scene_preset !== 'function' ? 'sim.wasm has no scene_preset export yet (Blood scene module pending)'
    : false;

  test.skipIf(skipScene)('real sim.wasm: scene_preset(5) chemistry lab uses valid material ids and covers reaction families', () => {
    const packed = sceneEx.sim_dims();
    const w = Number(packed & 0xffffn), h = Number((packed >> 16n) & 0xffffn), d = Number((packed >> 32n) & 0xffffn);
    const handle = sceneEx.sim_init(1234);
    const cells = w * h * d;
    const ptr = sceneEx.blood_alloc(cells, 16) >>> 0;
    const reported = sceneEx.scene_preset(handle, 5) >>> 0;
    expect(sceneEx.sim_copy_grid(handle, ptr, cells) >>> 0).toBe(cells);
    const g = new Uint8Array(sceneEx.memory.buffer, ptr, cells);
    const used = new Set();
    let nonAir = 0;
    for (const v of g) if (v) { nonAir++; used.add(v); }
    expect(reported).toBe(nonAir);
    expect(nonAir).toBeGreaterThan(20000);
    for (const id of used) {
      expect(Number.isInteger(id)).toBe(true);
      expect(id).toBeGreaterThanOrEqual(1);
      expect(id).toBeLessThanOrEqual(107);
    }
    expect(used.size).toBeGreaterThanOrEqual(10);
    // Chemistry ids from docs/CHEMISTRY.md that the showcase exercises (at least most of them).
    const expected = [22, 23, 27, 28, 31, 39, 40, 43, 57, 59, 60, 62, 65, 66, 68, 69, 71, 75, 76, 85, 90];
    const hits = expected.filter((id) => used.has(id));
    expect(hits.length).toBeGreaterThanOrEqual(14);
  });
});

describe('ui actions and lifecycle', () => {
  test('pause, audio, photo and close-help actions are handled', () => {
    let photos = 0;
    makeGame({ onPhoto: () => { photos++; } });
    game.start();
    ui.emit('action', 'pause');
    expect(game.paused).toBe(true);
    ui.emit('action', 'pause');
    expect(game.paused).toBe(false);
    ui.emit('action', 'audio');
    expect(game.sfx.enabled).toBe(true);
    ui.emit('action', 'audio');
    expect(game.sfx.enabled).toBe(false);
    ui.emit('action', 'photo');
    expect(photos).toBe(1);
    env.helpOverlay.hidden = false;
    ui.emit('action', 'close-help');
    expect(env.helpOverlay.hidden).toBe(true);
  });

  test('photo falls back to a renderer hook, then a DOM event', () => {
    let captured = 0, events = 0;
    makeGame();
    game.renderer = { capturePhoto: () => { captured++; } };
    game.start();
    ui.emit('action', 'photo');
    expect(captured).toBe(1);
    game.renderer = {};
    const orig = env.doc.dispatchEvent;
    env.doc.dispatchEvent = (ev) => { if (ev?.type === 'elemental:photo') events++; return true; };
    ui.emit('action', 'photo');
    env.doc.dispatchEvent = orig;
    expect(events).toBe(1);
  });

  test('start attaches listeners once and stop removes them', () => {
    makeGame();
    game.start(); // idempotent while running
    expect(env.doc.listenerCount('keydown')).toBe(1);
    expect(env.canvas.listenerCount('mousedown')).toBe(1);
    game.stop();
    expect(env.doc.listenerCount('keydown')).toBe(0);
    expect(env.canvas.listenerCount('mousedown')).toBe(0);
    const z = game.cam.pos[2];
    key('KeyW', 'w');
    tick(20);
    expect(game.cam.pos[2]).toBe(z);
  });

  test('getState reports the contract fields', () => {
    makeGame();
    const s = game.getState();
    expect(s.selected).toBe(MAT.SAND);
    expect(s.brush).toBe(1);
    expect(s.paused).toBe(false);
    expect(s.cameraMode).toBe('fly');
    expect(s.preset).toBe('diorama');
  });
});

describe('touch controls', () => {
  const touch = (extra = {}) => ({ pointerType: 'touch', pointerId: 7, target: env.canvas, ...extra });

  test('stickVector clamps to the stick radius and applies a dead zone', () => {
    expect(stickVector(0, 0, 60)).toEqual({ x: 0, y: 0, px: 0, py: 0 });
    expect(stickVector(4, -3, 60).x).toBe(0); // inside dead zone
    const full = stickVector(200, 0, 60);
    expect(full.px).toBe(60);
    expect(full.x).toBeCloseTo(1, 6);
    expect(full.y).toBeCloseTo(0, 6);
    const half = stickVector(30, 0, 60);
    expect(half.x).toBeGreaterThan(0.4);
    expect(half.x).toBeLessThan(0.6);
    const diag = stickVector(100, 100, 60);
    expect(Math.hypot(diag.x, diag.y)).toBeLessThanOrEqual(1 + 1e-9);
    expect(diag.x).toBeCloseTo(diag.y, 6);
  });

  test('joystick drives strafing and forward movement and moves the knob', () => {
    makeGame({ touch: true });
    const start = [...game.cam.pos];
    env.stick.dispatch('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 140, clientY: 560 });
    expect(env.knob.style.transform).toBe('translate(60.0px, 0.0px)');
    tick(30);
    expect(game.cam.pos[0]).toBeGreaterThan(start[0] + 2);
    env.stick.dispatch('pointerup', { pointerType: 'touch', pointerId: 3 });
    expect(env.knob.style.transform).toBe('translate(0px, 0px)');
    tick(120);
    const rest = [...game.cam.pos];
    tick(20);
    expect(game.cam.pos[0]).toBeCloseTo(rest[0], 3);

    const beforeFwd = game.cam.pos[2];
    env.stick.dispatch('pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 80, clientY: 500 });
    tick(30);
    env.stick.dispatch('pointerup', { pointerType: 'touch', pointerId: 4 });
    expect(game.cam.pos[2]).toBeLessThan(beforeFwd - 2);
  });

  test('one-finger drag on the canvas looks around and does not place', () => {
    makeGame({ touch: true });
    const yaw0 = game.cam.yaw;
    env.canvas.dispatch('pointerdown', touch({ clientX: 300, clientY: 300 }));
    env.canvas.dispatch('pointermove', touch({ clientX: 360, clientY: 300 }));
    env.canvas.dispatch('pointerup', touch({ clientX: 360, clientY: 300 }));
    expect(game.cam.yaw).toBeCloseTo(yaw0 + 60 * game.sensitivity * 2.2, 6);
    expect(sim.calls.place.length).toBe(0);
  });

  test('tap on the canvas places once at the crosshair; touch-erase flips it to erase', () => {
    makeGame({ touch: true });
    expect(env.modeEl.textContent).toBe('place');
    env.canvas.dispatch('pointerdown', touch({ clientX: 300, clientY: 300 }));
    env.canvas.dispatch('pointerup', touch({ clientX: 301, clientY: 300 }));
    expect(sim.calls.place.length).toBe(1);
    expect(sim.calls.place[0]).toEqual([40, 10, 31, MAT.SAND, 1, 0]);

    ui.emit('action', 'touch-erase');
    expect(game.touchErase).toBe(true);
    expect(env.modeEl.textContent).toBe('erase');
    env.canvas.dispatch('pointerdown', touch({ clientX: 300, clientY: 300 }));
    env.canvas.dispatch('pointerup', touch({ clientX: 300, clientY: 300 }));
    expect(sim.calls.place.length).toBe(2);
    expect(sim.calls.place[1]).toEqual([40, 10, 30, MAT.AIR, 1, 2]);

    ui.emit('action', 'touch-erase');
    expect(game.touchErase).toBe(false);
    expect(env.modeEl.textContent).toBe('place');
  });

  test('brush-down and brush-up actions change the brush radius within 0..5', () => {
    makeGame({ touch: true });
    ui.emit('action', 'brush-up');
    ui.emit('action', 'brush-up');
    expect(game.brush).toBe(3);
    ui.emit('action', 'brush-down');
    expect(game.brush).toBe(2);
    for (let i = 0; i < 8; i++) ui.emit('action', 'brush-down');
    expect(game.brush).toBe(0);
    for (let i = 0; i < 8; i++) ui.emit('action', 'brush-up');
    expect(game.brush).toBe(5);
  });

  test('touch devices never request pointer lock on mouse events', () => {
    makeGame({ touch: true });
    env.canvas.dispatch('mousedown', { button: 0 });
    expect(env.doc.pointerLockElement).toBeNull();
    tick(2);
    expect(sim.calls.place.length).toBe(0);
  });

  test('desktop mode keeps pointer lock and ignores the joystick until touched', () => {
    makeGame({ touch: false });
    expect(env.modeEl.textContent).toBe('fly');
    expect(env.knob.style.transform).toBeUndefined();
    lock();
    env.canvas.dispatch('mousedown', { button: 0 });
    tick(1);
    expect(sim.calls.place.length).toBe(1);
  });
});

describe('audio and adapters', () => {
  test('Sfx is muted until unlocked/toggled and never throws without WebAudio', () => {
    const sfx = new Sfx();
    expect(sfx.enabled).toBe(false);
    expect(() => { sfx.click(); sfx.pour(MAT.WATER); sfx.fire(); sfx.bubble(); sfx.explosion(); sfx.thump(); }).not.toThrow();
    expect(sfx.toggle()).toBe(true);
    expect(sfx.toggle()).toBe(false);
    const ok = sfx.unlock();
    expect(typeof ok).toBe('boolean');
  });

  test('decodeRaycast handles objects and packed ABI results', () => {
    expect(decodeRaycast({ hit: false })).toBeNull();
    expect(decodeRaycast({ hit: true, x: 1, y: 2, z: 3, mat: 4, face: 5, normal: [0, 0, -1] }))
      .toEqual({ hit: true, x: 1, y: 2, z: 3, material: 4, face: 5, normal: [0, 0, -1] });
    const packed = 1n << 40n | 4n << 32n | 7n << 24n | 9n << 16n | 8n << 8n | 5n;
    expect(decodeRaycast(packed)).toEqual({ hit: true, x: 5, y: 8, z: 9, material: 7, face: 4, normal: null });
    expect(faceNormal({ face: 4, normal: null })).toEqual([0, 0, 1]);
    expect(faceNormal({ face: 3, normal: null })).toEqual([0, -1, 0]);
    expect(decodeRaycast(0n)).toBeNull();
  });

  test('readDims accepts objects, arrays and packed dims', () => {
    expect(readDims({ dims: { w: 80, h: 56, d: 80 } })).toEqual({ w: 80, h: 56, d: 80 });
    expect(readDims({ dims: () => [64, 48, 64] })).toEqual({ w: 64, h: 48, d: 64 });
    expect(readDims({ dims: 80n | (56n << 16n) | (80n << 32n) })).toEqual({ w: 80, h: 56, d: 80 });
    expect(readDims({ w: 40, h: 28, d: 40 })).toEqual({ w: 40, h: 28, d: 40 });
  });
});
