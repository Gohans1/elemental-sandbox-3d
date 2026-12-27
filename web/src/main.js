// Elemental Sandbox 3D — shell entry point.
// Boots Sim (Blood/WASM) -> Renderer (WebGPU) -> diorama -> Game, then runs the frame loop.
import { MATERIALS, MATERIAL_BY_ID, MAT } from './scene/materials.js';
import { ui } from './ui/bridge.js';
import { Effects } from './effects/effects.js';
import { initHotbar, initLegend } from './ui/hotbar.js';
import {
  setBoot, hideBoot, showError, hideError, toggleHelp, closeHelp, isHelpOpen,
  setPresetActive, savePhoto, bindShellUi,
} from './ui/shell.js';

const params = new URLSearchParams(location.search);
const MOCK = params.has('mock');
const SEED = Number(params.get('seed') ?? 0xE1E3E17A) >>> 0;

const canvas = document.getElementById('game-canvas');
const state = {
  sim: null, renderer: null, game: null, effects: null, ready: false, mock: MOCK,
  fps: 0, frameMs: 0, errors: [], startedAt: performance.now(), ui, materials: MATERIALS,
};
window.__elemental = state;

function classifyError(err) {
  const msg = String(err?.message ?? err ?? 'Unknown error');
  const lower = msg.toLowerCase();
  if (lower.includes('webgpu') || lower.includes('navigator.gpu') || lower.includes('adapter') || lower.includes('device')) {
    return {
      badge: 'WebGPU unavailable',
      title: 'This sandbox needs WebGPU',
      message: 'The browser could not start the WebGPU renderer, so the 3D view cannot be drawn.',
      detail: msg,
    };
  }
  if (lower.includes('sim.wasm') || lower.includes('sim_') || lower.includes('blood_alloc') || lower.includes('wasm')) {
    return {
      badge: 'Simulation core',
      title: 'The simulation core failed to load',
      message: 'sim.wasm could not be loaded or does not match the ABI in docs/ABI.md.',
      detail: msg,
    };
  }
  return {
    badge: 'Startup failed',
    title: 'The sandbox could not start',
    message: 'An unexpected error interrupted startup. The details below help pinpoint it.',
    detail: msg + (err?.stack ? '\n' + String(err.stack).split('\n').slice(0, 4).join('\n') : ''),
  };
}

function fail(err, { fatal = true } = {}) {
  const info = classifyError(err);
  state.errors.push({ message: String(err?.message ?? err), at: performance.now() });
  console.error('[elemental]', err);
  if (fatal) {
    state.ready = false;
    showError(info);
  }
}

async function loadModules() {
  if (MOCK) {
    const m = await import('./ui/mock.js');
    return { Sim: m.MockSim, Renderer: m.MockRenderer, buildDiorama: m.mockBuildDiorama, Game: m.MockGame };
  }
  const [simMod, renderMod, sceneMod, gameMod] = await Promise.all([
    import('./sim.js'),
    import('./render/renderer.js'),
    import('./scene/diorama.js'),
    import('./game/game.js'),
  ]);
  return { Sim: simMod.Sim, Renderer: renderMod.Renderer, buildDiorama: sceneMod.buildDiorama, Game: gameMod.Game };
}

function resize() {
  if (!state.renderer) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  state.renderer.resize(window.innerWidth, window.innerHeight, dpr);
  state.effects?.resize(window.innerWidth, window.innerHeight, dpr);
}

function currentHover() {
  const sel = state.game?.selection;
  if (!sel || !sel.hit) return { hit: false };
  const mat = MATERIAL_BY_ID(sel.mat);
  return { hit: true, mat: sel.mat, matName: mat.name, x: sel.x, y: sel.y, z: sel.z };
}

function syncHud() {
  const { sim, game } = state;
  if (!sim || !game) return;
  ui.setStats({
    fps: state.fps,
    particles: sim.particleCount(),
    tick: sim.tick(),
    frameMs: state.frameMs,
  });
  ui.setHover(currentHover());
  ui.setPaused(!!game.paused);
  const gs = typeof game.getState === 'function' ? game.getState() : null;
  if (gs) {
    if (gs.selected != null) ui.setSelected(gs.selected);
    if (gs.brush != null) ui.setBrush(gs.brush);
  }
}

async function boot() {
  bindShellUi();
  // Hotbar + reactions legend are generated from MATERIALS so the shell scales with the catalogue.
  initHotbar(MATERIALS);
  initLegend(MATERIALS);
  setBoot(`Loading simulation core — ${MATERIALS.length} materials…`, 12, 'sim');

  // Surface anything that explodes outside the boot path.
  window.addEventListener('error', (ev) => {
    state.errors.push({ message: String(ev.message || ev.error || 'error'), at: performance.now() });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    state.errors.push({ message: String(ev.reason?.message ?? ev.reason ?? 'rejection'), at: performance.now() });
    if (!state.ready) fail(ev.reason);
  });

  const mods = await loadModules();
  const { Sim, Renderer, buildDiorama, Game } = mods;

  // 1. Simulation (WASM, or JS mock).
  const sim = await Sim.load(MOCK ? undefined : './public/sim.wasm', { seed: SEED });
  state.sim = sim;
  setBoot(`Simulation online — ${sim.w}×${sim.h}×${sim.d} grid · ${MATERIALS.length} materials`, 34, 'gpu');

  // 2. Renderer (WebGPU).
  const renderer = await Renderer.create(canvas, MATERIALS);
  state.renderer = renderer;
  renderer.setDims(sim.dims);
  // Effects layer (particles + post distortion). Optional: the sandbox still runs if it fails to init.
  if (!MOCK) {
    try {
      const effects = await Effects.create(renderer.device, renderer.format, { profile: renderer.profile.name, quality: renderer.quality });
      renderer.setEffects(effects);
      state.effects = effects;
    } catch (err) {
      console.warn('[elemental] effects layer disabled:', err);
    }
  }
  resize();
  setBoot('Compiling WebGPU pipeline…', 58, 'scene');

  // 3. Diorama. (The grid is uploaded once before the first frame, below.)
  await buildDiorama(sim);
  setBoot('Building the alchemist\'s lab…', 80, 'game');

  // 4. Gameplay.
  const game = new Game({ sim, renderer, canvas, intro: false });
  state.game = game;
  game.start();
  ui.setSelected(game.getState?.().selected ?? MAT.SAND);
  ui.setBrush(game.getState?.().brush ?? 2);
  ui.setPaused(!!game.paused);
  ui.setAudio(false);
  setPresetActive('diorama');
  setBoot('Lighting the braziers…', 94, 'game');

  // Shell-level actions (photo + help overlay). Reset/pause/audio/preset belong to Game.
  ui.on('action', async (action) => {
    if (action === 'photo') {
      const ok = await savePhoto(canvas, () => renderer.render(game.camera, game.selection, performance.now() / 1000));
      ui.toast(ok ? 'Screenshot saved as PNG' : 'Screenshot failed — WebGPU canvas could not be read');
    } else if (action === 'help') {
      toggleHelp();
    } else if (action === 'close-help') {
      closeHelp();
    }
  });
  ui.on('preset', (id) => setPresetActive(id));

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  // First frame before revealing the HUD so the canvas is never blank.
  const firstGrid = sim.copyGrid();
  renderer.updateGrid(firstGrid);
  state._grid = firstGrid;
  state._gridTick = sim.tick();
  state._gridPreset = game.presetId;
  game.update(0);
  state.effects?.update(0, { grid: firstGrid, dims: sim.dims, camera: game.camera, sim, time: 0 });
  renderer.render(game.camera, game.selection, 0);
  // Pre-warm behind the boot screen: wait for pipeline compilation + a second submitted frame so
  // the first-frame compile hitch does not land on the first visible frames.
  const queue = renderer.device?.queue;
  if (typeof queue?.onSubmittedWorkDone === 'function') {
    try {
      renderer.render(game.camera, game.selection, 0);
      await queue.onSubmittedWorkDone();
    } catch { /* device loss is reported by renderer.onLost */ }
  }

  state.ready = true;
  state.bootMs = Math.round(performance.now() - state.startedAt);
  hideBoot();
  syncHud();
  requestAnimationFrame(frame);
}

const SIM_DT = 1 / 60; // fixed simulation rate, independent of display refresh rate
const SIM_MAX_STEPS = 2; // catch-up clamp: at most 2 ticks per frame

let last = performance.now();
let hudTimer = 0;
let fpsWindow = 0;
let fpsFrames = 0;
let rafId = 0;
let simAcc = 0;

function frame(now) {
  rafId = requestAnimationFrame(frame);
  const { sim, renderer, game } = state;
  if (!sim || !renderer || !game) return;

  const rawDt = (now - last) / 1000;
  last = now;
  const dt = Math.min(0.05, Math.max(0, rawDt)); // clamp so a background tab never fast-forwards the sim

  const t0 = performance.now();
  try {
    let grid = state._grid;
    const tick = sim.tick();
    const preset = game.presetId;
    if (!game.paused) {
      simAcc = Math.min(simAcc + dt, SIM_DT * SIM_MAX_STEPS);
      while (simAcc >= SIM_DT) { sim.step(1); simAcc -= SIM_DT; }
      grid = sim.copyGrid();
      renderer.updateGrid(grid);
      state._grid = grid;
      state._gridTick = sim.tick();
      state._gridPreset = preset;
    } else {
      simAcc = 0;
      // Paused: the grid only changes on reset/preset (tick resets or the preset id changes).
      if (!grid || tick !== state._gridTick || preset !== state._gridPreset) {
        grid = sim.copyGrid();
        renderer.updateGrid(grid);
        state._grid = grid;
        state._gridTick = tick;
        state._gridPreset = preset;
      }
    }
    game.update(dt);
    const time = now / 1000;
    state.effects?.update(dt, { grid, dims: sim.dims, camera: game.camera, sim, time });
    renderer.render(game.camera, game.selection, time);
  } catch (err) {
    cancelAnimationFrame(rafId);
    fail(err);
    return;
  }
  const t1 = performance.now();
  state.frameMs += (t1 - t0 - state.frameMs) * 0.08;

  fpsWindow += rawDt; fpsFrames++;
  if (fpsWindow >= 0.25) {
    state.fps = fpsFrames / fpsWindow;
    fpsWindow = 0; fpsFrames = 0;
  }

  hudTimer += dt;
  if (hudTimer >= 0.2) {
    hudTimer = 0;
    syncHud();
  }
}

boot().catch((err) => fail(err));
