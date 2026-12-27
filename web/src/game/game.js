// Gameplay lane: free-fly camera, pointer-lock mouse look, brush painting, hotkeys, presets, procedural SFX.
import { MAT, MATERIALS, MATERIAL_BY_ID } from '../scene/materials.js';
import { ui } from '../ui/bridge.js';
import { Sfx } from './audio.js';
import { PRESETS, applyPreset as buildPreset, getPreset } from './presets.js';
import { readDims, decodeRaycast, faceNormal, clampInt } from './sim-adapter.js';
import {
  createCameraState, buildCameraView, applyLook, integrateCamera, stickVector,
  startIntro, updateIntro, cancelIntro, DEFAULT_SENSITIVITY,
} from './camera.js';

// The scene lane owns diorama.js; tolerate it not existing yet while lanes land in parallel.
let defaultDiorama = null;
try {
  const mod = await import('../scene/diorama.js');
  defaultDiorama = mod.buildDiorama ?? null;
} catch {
  defaultDiorama = null;
}

export const HOTBAR_KEYS = ['sand', 'water', 'lava', 'stone', 'wood', 'fire', 'gunpowder', 'acid', 'ice'];
export const HOTBAR = HOTBAR_KEYS.map((key) => MATERIALS.find((m) => m.key === key)?.id ?? MAT.SAND);

const PLACE_INTERVAL = 0.05; // seconds between held-button strokes
const MOVE_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyC', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight',
]);
const CYCLE_MIN = 1; // Air (0) is erase-only, so the cycle covers the placeable materials 1..count-1

// Next/previous placeable material id, wrapping between 1 and count-1 (Air 0 is never selected).
export function cycleMaterial(current, dir, count = MATERIALS.length) {
  const min = CYCLE_MIN;
  const max = Math.max(min, count - 1);
  const span = max - min + 1;
  // Out-of-range (e.g. Air 0): stepping forward lands on 1, stepping back lands on the last material.
  const cur = current < min || current > max ? (dir >= 0 ? min - 1 : max + 1) : current;
  return ((cur - min + dir + span) % span) + min;
}
const TOUCH_LOOK_SCALE = 2.2; // touch drags cover more pixels than a mouse, so look a bit faster per pixel
const TAP_SLOP = 10; // px of finger travel before a touch becomes a look-drag instead of a tap
const TAP_MAX_MS = 350;

export class Game {
  constructor({
    sim, renderer = null, canvas = null, sfx = null, intro = true,
    diorama = undefined, sensitivity = DEFAULT_SENSITIVITY, onPhoto = null, touch = null,
  } = {}) {
    this.sim = sim;
    this.renderer = renderer;
    this.canvas = canvas;
    this.doc = canvas?.ownerDocument ?? globalThis.document ?? null;
    this.win = this.doc?.defaultView ?? globalThis.window ?? null;
    this.diorama = diorama === undefined ? defaultDiorama : diorama;
    this.sfx = sfx ?? new Sfx();
    this.sensitivity = sensitivity;
    this.introEnabled = intro;
    this.onPhoto = onPhoto;
    this.touchOverride = touch; // null = auto-detect coarse pointer / touch support
    this.touchErase = false;
    this._stick = null;
    this._look = null;
    this.stickEl = null;
    this.knobEl = null;

    this.dims = readDims(sim);
    this.selected = MAT.SAND;
    this.brush = 1;
    this._paused = false;
    this.presetId = 'diorama';

    this._running = false;
    this._keys = new Set();
    this._mouse = { left: false, right: false };
    this._placeAcc = 0;
    this._eraseAcc = 0;
    this._selection = null;
    this._hoverKey = '';
    this._time = 0;
    this._pollAcc = 0;
    this._counts = null;
    this._unsubs = [];
    this._bound = [];

    this.cam = createCameraState(this._spawnFor(getPreset('diorama')));
    this._view = buildCameraView(this.cam);
  }

  get camera() { return this._view; }
  get selection() { return this._selection; }
  get paused() { return this._paused; }

  getState() {
    return {
      selected: this.selected,
      brush: this.brush,
      paused: this._paused,
      cameraMode: 'fly',
      preset: this.presetId,
      audio: this.sfx.enabled,
      locked: this._locked(),
      pos: [...this.cam.pos],
      yaw: this.cam.yaw,
      pitch: this.cam.pitch,
    };
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._attach();
    this._unsubs.push(ui.on('select', (id) => this.select(id)));
    this._unsubs.push(ui.on('preset', (id) => this.applyPreset(id)));
    this._unsubs.push(ui.on('action', (a) => this._onAction(a)));
    ui.setSelected(this.selected);
    ui.setBrush(this.brush);
    ui.setPaused(this._paused);
    ui.setAudio(this.sfx.enabled);
    ui.setMode(this._isTouch() ? (this.touchErase ? 'erase' : 'place') : 'fly');
    ui.setHover(null);
    ui.setText('hud-preset', getPreset(this.presetId)?.name ?? 'Alchemist Lab');
    this._attachStick();
    if (this.canvas?.style) this.canvas.style.touchAction = 'none';
    if (this.introEnabled) this._startIntro();
    this.update(0);
  }

  stop() {
    if (!this._running) return;
    this._running = false;
    for (const [target, type, fn, opts] of this._bound) target.removeEventListener(type, fn, opts);
    this._bound.length = 0;
    for (const off of this._unsubs) { try { off?.(); } catch { /* bridge listener already gone */ } }
    this._unsubs.length = 0;
    this._releaseInputs();
    this._resetStick();
    this._look = null;
    if (this._locked()) {
      try { this.doc.exitPointerLock?.(); } catch { /* nothing to release */ }
    }
  }

  update(dt = 0) {
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    this._time += step;

    // The shell may inject the touch joystick after Game.start(); pick it up when it appears.
    if (!this.stickEl && this._running) {
      this._stickRetry = (this._stickRetry || 0) + step;
      if (this._stickRetry >= 0.5) { this._stickRetry = 0; this._attachStick(); }
    }

    if (this.cam.intro) updateIntro(this.cam, step);
    const input = this._readMove();
    if (input.any) cancelIntro(this.cam);
    integrateCamera(this.cam, input, step, this._bounds());
    this._view = buildCameraView(this.cam);

    this._updateSelection();

    if (!this._paused && this._locked()) {
      if (this._mouse.left) {
        this._placeAcc += step;
        if (this._placeAcc >= PLACE_INTERVAL) { this._placeAcc = 0; this._paint(false); }
      } else this._placeAcc = 0;
      if (this._mouse.right) {
        this._eraseAcc += step;
        if (this._eraseAcc >= PLACE_INTERVAL) { this._eraseAcc = 0; this._paint(true); }
      } else this._eraseAcc = 0;
    }
    if (!this._paused) this._updateAudio(step);
  }

  // ---- actions -------------------------------------------------------------

  select(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 0 || n >= MATERIALS.length) return false;
    this.selected = n;
    ui.setSelected(n);
    ui.setText('hud-material-name', MATERIAL_BY_ID(n).name);
    this.sfx.click();
    return true;
  }

  cycle(dir) {
    const next = cycleMaterial(this.selected, dir, MATERIALS.length);
    this.select(next);
    ui.toast(MATERIAL_BY_ID(next).name);
    return next;
  }

  setBrush(radius) {
    const n = Math.max(0, Math.min(5, Math.round(Number(radius) || 0)));
    const changed = n !== this.brush;
    this.brush = n;
    ui.setBrush(n);
    if (changed) ui.toast(`Brush radius ${n}`);
    return n;
  }

  togglePause() {
    this._paused = !this._paused;
    ui.setPaused(this._paused);
    this.sfx.click();
    ui.toast(this._paused ? 'Paused — simulation frozen' : 'Resumed');
    return this._paused;
  }

  help() { ui.emit('action', 'help'); }

  toggleAudio() {
    this.sfx.unlock();
    const on = this.sfx.toggle();
    ui.setAudio(on);
    if (on) this.sfx.click();
    ui.toast(on ? 'Sound on' : 'Sound off');
    return on;
  }

  reset() {
    this.sfx.click();
    return this.applyPreset(this.presetId, { intro: false });
  }

  applyPreset(id, { intro = this.introEnabled, silent = false } = {}) {
    const preset = getPreset(id);
    if (!preset) return false;
    this.presetId = preset.id;
    this.dims = readDims(this.sim);
    let result;
    try {
      result = buildPreset(this.sim, preset, { buildDiorama: this.diorama, dims: this.dims });
    } catch (err) {
      console.warn('[game] preset failed:', err);
      return false;
    }
    this._setSpawn(result.spawn, intro);
    this._counts = null;
    this._pollAcc = 0;
    this._hoverKey = '';
    ui.setText('hud-preset', preset.name);
    if (!silent) {
      this.sfx.thump();
      ui.toast(`${preset.name} — ${preset.blurb}`);
    }
    this.update(0);
    return true;
  }

  // ---- internals -----------------------------------------------------------

  _spawnFor(preset) {
    const p = preset ?? getPreset('diorama');
    return p.spawn({ w: this.dims.w, h: this.dims.h, d: this.dims.d, cx: Math.floor(this.dims.w / 2), cz: Math.floor(this.dims.d / 2) });
  }

  _setSpawn(spawn, intro) {
    this.cam.pos = [...spawn.pos];
    this.cam.vel = [0, 0, 0];
    this.cam.yaw = spawn.yaw;
    this.cam.pitch = spawn.pitch;
    this.cam.intro = null;
    if (intro) this._startIntro();
    this._view = buildCameraView(this.cam);
  }

  _startIntro() {
    startIntro(this.cam, {
      center: [this.dims.w / 2, this.dims.h * 0.42, this.dims.d / 2],
      duration: 2.8,
    });
  }

  _bounds() {
    const m = 0.75;
    return { min: [m, m, m], max: [this.dims.w - m, this.dims.h - m, this.dims.d - m] };
  }

  _locked() {
    return !!this.doc && this.canvas != null && this.doc.pointerLockElement === this.canvas;
  }

  _on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._bound.push([target, type, fn, opts]);
  }

  _attach() {
    const c = this.canvas, d = this.doc;
    if (c) {
      this._on(c, 'mousedown', (e) => this._onMouseDown(e));
      this._on(c, 'wheel', (e) => this._onWheel(e), { passive: false });
      this._on(c, 'contextmenu', (e) => e.preventDefault());
      this._on(c, 'pointerdown', (e) => this._onCanvasPointerDown(e));
      this._on(c, 'pointermove', (e) => this._onCanvasPointerMove(e));
      this._on(c, 'pointerup', (e) => this._onCanvasPointerUp(e));
      this._on(c, 'pointercancel', (e) => this._onCanvasPointerCancel(e));
    }
    if (d) {
      this._on(d, 'mousemove', (e) => this._onMouseMove(e));
      this._on(d, 'mouseup', (e) => this._onMouseUp(e));
      this._on(d, 'keydown', (e) => this._onKeyDown(e));
      this._on(d, 'keyup', (e) => this._onKeyUp(e));
      this._on(d, 'pointerlockchange', () => this._onLockChange());
      this._on(d, 'visibilitychange', () => this._releaseInputs());
    }
    if (this.win) this._on(this.win, 'blur', () => this._releaseInputs());
  }

  _releaseInputs() {
    this._keys.clear();
    this._mouse.left = false;
    this._mouse.right = false;
    this._placeAcc = 0;
    this._eraseAcc = 0;
  }

  _requestLock() {
    const c = this.canvas;
    if (!c || typeof c.requestPointerLock !== 'function') return;
    try {
      const p = c.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { /* Chrome rejects re-lock right after Esc */ });
    } catch { /* lock unavailable */ }
  }

  _onMouseDown(e) {
    if (!this.canvas) return;
    if (this._isTouch()) return; // touch devices use pointer events; never ask for pointer lock
    this.sfx.unlock();
    if (!this._locked()) {
      if (e.button === 0) this._requestLock();
      return;
    }
    if (e.button === 0) { this._mouse.left = true; this._placeAcc = PLACE_INTERVAL; }
    else if (e.button === 2) { this._mouse.right = true; this._eraseAcc = PLACE_INTERVAL; }
  }

  _onMouseUp(e) {
    if (e.button === 0) this._mouse.left = false;
    else if (e.button === 2) this._mouse.right = false;
  }

  _onMouseMove(e) {
    if (!this._locked()) return;
    const dx = e.movementX || 0, dy = e.movementY || 0;
    if (!dx && !dy) return;
    cancelIntro(this.cam);
    applyLook(this.cam, dx, dy, this.sensitivity);
  }

  _onWheel(e) {
    e.preventDefault?.();
    if (!e.deltaY) return;
    this.setBrush(this.brush + (e.deltaY < 0 ? 1 : -1));
  }

  _onKeyDown(e) {
    const code = e.code;
    if (MOVE_CODES.has(code)) {
      // Let browser shortcuts like Ctrl+R / Ctrl+W through; Ctrl alone is "move down".
      if (e.ctrlKey && code !== 'ControlLeft' && code !== 'ControlRight') return;
      this._keys.add(code);
      if (code === 'Space' || code.startsWith('Arrow')) e.preventDefault?.();
      cancelIntro(this.cam);
      this.sfx.unlock();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key;
    if (key === 'Escape') { this._releaseInputs(); return; }
    if (key >= '1' && key <= '9') { this.select(HOTBAR[Number(key) - 1]); return; }
    if (key === '[') { this.cycle(-1); return; }
    if (key === ']') { this.cycle(1); return; }
    const lower = String(key).toLowerCase();
    if (lower === 'r') this.reset();
    else if (lower === 'p') this.togglePause();
    else if (lower === 'h') this.help();
    else if (lower === 'm') this.toggleAudio();
  }

  _onKeyUp(e) { this._keys.delete(e.code); }

  _onLockChange() {
    if (!this._locked()) this._releaseInputs();
  }

  _onAction(action) {
    switch (action) {
      case 'reset': this.reset(); break;
      case 'pause': this.togglePause(); break;
      case 'audio': this.toggleAudio(); break;
      case 'help': this._releaseInputs(); break; // shell shows the overlay; H key emits 'help'
      case 'close-help': this._hideHelp(); break;
      case 'photo': this._requestPhoto(); break;
      case 'touch-erase': this.toggleTouchErase(); break;
      case 'brush-down': this.setBrush(this.brush - 1); break;
      case 'brush-up': this.setBrush(this.brush + 1); break;
      default: break;
    }
  }

  toggleTouchErase() {
    this.touchErase = !this.touchErase;
    ui.setMode(this.touchErase ? 'erase' : 'place');
    ui.toast(this.touchErase ? 'Tap to erase' : 'Tap to place');
    this.sfx.click();
    return this.touchErase;
  }

  _isTouch() {
    if (this.touchOverride != null) return !!this.touchOverride;
    const win = this.win;
    if (win?.matchMedia?.('(pointer: coarse)')?.matches) return true;
    const nav = globalThis.navigator;
    return (nav?.maxTouchPoints ?? 0) > 0 && win?.matchMedia?.('(pointer: fine)')?.matches === false;
  }

  _now() {
    return this.win?.performance?.now?.() ?? globalThis.performance?.now?.() ?? Date.now();
  }

  // ---- touch: virtual joystick (#touch-stick / #touch-knob) -----------------

  _attachStick() {
    const stick = this.doc?.getElementById?.('touch-stick');
    if (!stick) return;
    this.stickEl = stick;
    this.knobEl = this.doc.getElementById('touch-knob');
    if (stick.style) stick.style.touchAction = 'none';
    this._on(stick, 'pointerdown', (e) => this._onStickDown(e));
    this._on(stick, 'pointermove', (e) => this._onStickMove(e));
    this._on(stick, 'pointerup', (e) => this._onStickUp(e));
    this._on(stick, 'pointercancel', (e) => this._onStickUp(e));
    this._on(stick, 'lostpointercapture', (e) => this._onStickUp(e));
  }

  _onStickDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.sfx.unlock();
    const rect = this.stickEl?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 120, height: 120 };
    this._stick = {
      id: e.pointerId,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      radius: Math.max(24, Math.min(rect.width, rect.height) / 2),
      x: 0, y: 0,
    };
    try { this.stickEl?.setPointerCapture?.(e.pointerId); } catch { /* capture is best-effort */ }
    e.preventDefault?.();
    this._updateStick(e.clientX, e.clientY);
  }

  _onStickMove(e) {
    if (!this._stick || e.pointerId !== this._stick.id) return;
    e.preventDefault?.();
    this._updateStick(e.clientX, e.clientY);
  }

  _updateStick(px, py) {
    const s = this._stick;
    if (!s) return;
    const v = stickVector(px - s.cx, py - s.cy, s.radius);
    s.x = v.x;
    s.y = v.y;
    if (this.knobEl?.style) this.knobEl.style.transform = `translate(${v.px.toFixed(1)}px, ${v.py.toFixed(1)}px)`;
  }

  _onStickUp(e) {
    if (!this._stick || e.pointerId !== this._stick.id) return;
    this._resetStick();
  }

  _resetStick() {
    this._stick = null;
    if (this.knobEl?.style) this.knobEl.style.transform = 'translate(0px, 0px)';
  }

  // ---- touch: drag on the canvas to look, tap to place / erase --------------

  _onCanvasPointerDown(e) {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (e.target !== this.canvas) return; // ignore UI overlays stacked above the canvas
    this.sfx.unlock();
    if (this._look) return; // one look finger at a time
    this._look = {
      id: e.pointerId,
      x: e.clientX, y: e.clientY,
      startX: e.clientX, startY: e.clientY,
      t: this._now(),
      moved: 0,
    };
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* capture is best-effort */ }
    e.preventDefault?.();
  }

  _onCanvasPointerMove(e) {
    const l = this._look;
    if (!l || e.pointerId !== l.id) return;
    const dx = e.clientX - l.x, dy = e.clientY - l.y;
    l.x = e.clientX;
    l.y = e.clientY;
    l.moved += Math.hypot(dx, dy);
    if (l.moved > TAP_SLOP) {
      cancelIntro(this.cam);
      applyLook(this.cam, dx, dy, this.sensitivity * TOUCH_LOOK_SCALE);
    }
    e.preventDefault?.();
  }

  _onCanvasPointerUp(e) {
    const l = this._look;
    if (!l || e.pointerId !== l.id) return;
    this._look = null;
    try { this.canvas.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    const held = this._now() - l.t;
    if (l.moved <= TAP_SLOP && held <= TAP_MAX_MS) this._tap();
  }

  _onCanvasPointerCancel(e) {
    if (this._look && e.pointerId === this._look.id) this._look = null;
  }

  // A tap paints at the crosshair: refresh the raycast, then place or erase once.
  _tap() {
    if (this._paused) return 0;
    this._updateSelection();
    return this._paint(this.touchErase);
  }

  _hideHelp() {
    const overlay = this.doc?.getElementById?.('help-overlay');
    if (overlay) overlay.hidden = true;
  }

  // The shell's main.js already saves a PNG on 'photo'; Game only forwards to an injected hook or
  // renderer capture hook, and otherwise broadcasts a DOM event so nothing is saved twice.
  _requestPhoto() {
    if (typeof this.onPhoto === 'function') { this.onPhoto(); return; }
    if (typeof this.renderer?.capturePhoto === 'function') { this.renderer.capturePhoto(); return; }
    try { this.doc?.dispatchEvent?.(new CustomEvent('elemental:photo')); } catch { /* no DOM events available */ }
  }

  _readMove() {
    const k = this._keys;
    const input = {
      forward: k.has('KeyW') || k.has('ArrowUp'),
      back: k.has('KeyS') || k.has('ArrowDown'),
      left: k.has('KeyA') || k.has('ArrowLeft'),
      right: k.has('KeyD') || k.has('ArrowRight'),
      up: k.has('Space'),
      down: k.has('KeyC') || k.has('ControlLeft') || k.has('ControlRight'),
      sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
      axisX: this._stick ? this._stick.x : 0,
      axisY: this._stick ? -this._stick.y : 0, // stick up = forward
    };
    input.any = input.forward || input.back || input.left || input.right || input.up || input.down
      || Math.abs(input.axisX) > 0 || Math.abs(input.axisY) > 0;
    return input;
  }

  _updateSelection() {
    const sim = this.sim;
    const view = this._view;
    let hit = null;
    if (sim && typeof sim.raycast === 'function') {
      const maxDist = Math.hypot(this.dims.w, this.dims.h, this.dims.d) * 2;
      hit = decodeRaycast(sim.raycast(
        view.pos[0], view.pos[1], view.pos[2],
        view.forward[0], view.forward[1], view.forward[2],
        maxDist,
      ));
    }
    if (!hit) {
      this._selection = null;
      this._setHover(null);
      return;
    }
    const normal = faceNormal(hit);
    const tx = clampInt(hit.x + normal[0], 0, this.dims.w - 1);
    const ty = clampInt(hit.y + normal[1], 0, this.dims.h - 1);
    const tz = clampInt(hit.z + normal[2], 0, this.dims.d - 1);
    this._selection = {
      hit: true, x: tx, y: ty, z: tz, normal, radius: this.brush,
      mat: hit.material, material: hit.material, hitX: hit.x, hitY: hit.y, hitZ: hit.z,
    };
    this._setHover({ hit: true, mat: hit.material, matName: MATERIAL_BY_ID(hit.material).name, x: hit.x, y: hit.y, z: hit.z });
  }

  _setHover(info) {
    const key = info ? `${info.mat}|${info.x}|${info.y}|${info.z}` : 'none';
    if (key === this._hoverKey) return;
    this._hoverKey = key;
    ui.setHover(info);
  }

  _paint(erase) {
    const sel = this._selection;
    if (!sel || !this.sim || typeof this.sim.place !== 'function') return 0;
    let changed;
    if (erase) changed = this.sim.place(sel.hitX, sel.hitY, sel.hitZ, MAT.AIR, this.brush, 2);
    else changed = this.sim.place(sel.x, sel.y, sel.z, this.selected, this.brush, 0);
    changed = Number(changed) || 0;
    if (changed > 0) this.sfx.pour(erase ? MAT.AIR : this.selected);
    return changed;
  }

  _updateAudio(dt) {
    this._pollAcc += dt;
    if (this._pollAcc < 0.35) return;
    this._pollAcc = 0;
    const sim = this.sim, sfx = this.sfx;
    if (!sfx.enabled || !sim || typeof sim.count !== 'function') return;
    const n = (m) => Number(sim.count(m)) || 0;
    const counts = { fire: n(MAT.FIRE), lava: n(MAT.LAVA), water: n(MAT.WATER), acid: n(MAT.ACID), gunpowder: n(MAT.GUNPOWDER) };
    const prev = this._counts;
    if (prev) {
      const gpDrop = prev.gunpowder - counts.gunpowder;
      if (gpDrop > 20 && counts.fire > prev.fire + 8) sfx.explosion();
      else if (counts.fire - prev.fire > 60) sfx.fire();
    }
    if (counts.fire > 0 && Math.random() < Math.min(0.85, counts.fire / 500)) sfx.fire();
    if (counts.water + counts.acid > 0 && Math.random() < 0.3) sfx.bubble();
    if (counts.lava > 0 && Math.random() < 0.35) sfx.pour(MAT.LAVA);
    this._counts = counts;
  }
}

export { PRESETS };
