// Stable DOM bridge between gameplay/shell and the HUD. Shell worker may extend, never break this API.
const listeners = new Map();
let materialEls = null; // Map<id, button>, registered by the hotbar or built lazily from the DOM
let selectedEl = null;
let selectedId = null;
let lastHover = null;
let lastPaused = null;

function el(id) { return document.getElementById(id); }

function materialMap() {
  if (!materialEls) {
    materialEls = new Map();
    document.querySelectorAll('[data-material]').forEach((n) => materialEls.set(Number(n.dataset.material), n));
  }
  return materialEls;
}

export const ui = {
  setText(id, text) { const n = el(id); if (n) n.textContent = String(text); },
  /** Hotbar hands over its id -> button map so setSelected is O(1) instead of scanning every slot. */
  setMaterialButtons(map) {
    materialEls = map instanceof Map ? map : null;
    selectedEl = null;
    selectedId = null;
  },
  setSelected(id) {
    const n = Number(id);
    if (n === selectedId && selectedEl?.isConnected) return;
    const next = materialMap().get(n) ?? null;
    if (selectedEl && selectedEl !== next) selectedEl.classList.remove('is-selected');
    if (next) next.classList.add('is-selected');
    selectedEl = next;
    selectedId = n;
    const m = el('hud-material'); if (m) m.textContent = String(id);
  },
  setBrush(radius) { this.setText('hud-brush', radius); },
  setPaused(paused) {
    const on = !!paused;
    if (on === lastPaused) return;
    lastPaused = on;
    const b = el('btn-pause'); if (b) { b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); }
    document.body.classList.toggle('is-paused', on);
  },
  setStats(obj) {
    if (obj.fps != null) this.setText('hud-fps', Math.round(obj.fps));
    if (obj.particles != null) this.setText('hud-particles', obj.particles.toLocaleString());
    if (obj.tick != null) this.setText('hud-tick', obj.tick);
    if (obj.frameMs != null) this.setText('hud-frame-ms', obj.frameMs.toFixed(1));
  },
  setHover(info) {
    const n = el('hud-hover');
    if (!n) return;
    const text = info && info.hit ? `${info.matName ?? 'Cell'} · ${info.x}, ${info.y}, ${info.z}` : 'Aim at the tank';
    if (text === lastHover) return;
    lastHover = text;
    n.textContent = text;
  },
  toast(text) {
    const n = el('hud-toast'); if (!n) return;
    n.textContent = text; n.classList.add('is-visible');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => n.classList.remove('is-visible'), 2200);
  },
  setAudio(on) { const b = el('btn-audio'); if (b) { b.classList.toggle('is-active', !!on); b.setAttribute('aria-pressed', String(!!on)); } },
  setMode(mode) {
    this.setText('hud-mode', mode);
    const b = document.querySelector('[data-action="touch-erase"]');
    if (b) { const on = mode === 'erase'; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); }
  },
  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(cb);
    return () => listeners.get(event)?.delete(cb);
  },
  emit(event, detail) { for (const cb of listeners.get(event) ?? []) cb(detail); },
};

// Delegate clicks on data-material / data-preset / data-action elements to the bridge.
if (typeof document !== 'undefined') {
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest?.('[data-material],[data-preset],[data-action]');
    if (!t) return;
    if (t.dataset.material != null) ui.emit('select', Number(t.dataset.material));
    else if (t.dataset.preset != null) ui.emit('preset', t.dataset.preset);
    else if (t.dataset.action != null) ui.emit('action', t.dataset.action);
  });
}
