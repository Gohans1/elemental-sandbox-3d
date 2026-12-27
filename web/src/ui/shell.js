// Shell-only DOM helpers: boot overlay, error panel, help overlay, photo export.
// Keeps bridge.js untouched (it stays the gameplay <-> HUD contract).

const $ = (id) => document.getElementById(id);

const BOOT_STEPS = ['sim', 'gpu', 'scene', 'game'];

export function setBoot(status, pct, activeStep) {
  const s = $('boot-status'); if (s && status) s.textContent = status;
  const bar = $('boot-progress'); if (bar && pct != null) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  if (activeStep) {
    const order = BOOT_STEPS.indexOf(activeStep);
    document.querySelectorAll('.boot-steps [data-step]').forEach((n) => {
      const i = BOOT_STEPS.indexOf(n.dataset.step);
      n.classList.toggle('is-done', i < order);
      n.classList.toggle('is-active', i === order);
    });
  }
}

export function hideBoot() {
  const b = $('boot-screen'); if (!b) return;
  setBoot('Ready', 100, 'game');
  document.querySelectorAll('.boot-steps [data-step]').forEach((n) => { n.classList.add('is-done'); n.classList.remove('is-active'); });
  b.classList.add('is-hidden');
  document.body.classList.add('is-ready');
  setTimeout(() => { b.hidden = true; }, 700);
}

export function showBoot() {
  const b = $('boot-screen'); if (!b) return;
  b.hidden = false; b.classList.remove('is-hidden');
  document.body.classList.remove('is-ready');
}

export function showError({ badge = 'Startup failed', title = 'Something went wrong', message = '', detail = '', hint = '' } = {}) {
  const panel = $('error-panel'); if (!panel) return;
  const set = (id, text) => { const n = $(id); if (n) { n.textContent = text; n.hidden = !text; } };
  set('error-badge', badge);
  set('error-title', title);
  set('error-message', message);
  set('error-detail', detail);
  set('error-hint', hint);
  panel.hidden = false;
  const boot = $('boot-screen'); if (boot) boot.classList.add('is-hidden');
}

export function hideError() { const p = $('error-panel'); if (p) p.hidden = true; }

export function isHelpOpen() { const o = $('help-overlay'); return !!o && !o.hidden; }

export function openHelp() {
  const o = $('help-overlay'); if (!o) return;
  o.hidden = false;
  if (document.pointerLockElement) document.exitPointerLock?.();
  o.querySelector('.help-close')?.focus({ preventScroll: true });
}

export function closeHelp() {
  const o = $('help-overlay'); if (!o) return;
  o.hidden = true;
}

export function toggleHelp() { if (isHelpOpen()) closeHelp(); else openHelp(); }

export function setPresetActive(id) {
  document.querySelectorAll('[data-preset]').forEach((n) => {
    const on = n.dataset.preset === id;
    n.classList.toggle('is-active', on);
    n.setAttribute('aria-pressed', String(on));
  });
}

/** Saves the WebGPU canvas as a PNG. renderFn draws one fresh frame first. */
export async function savePhoto(canvas, renderFn) {
  try {
    if (typeof renderFn === 'function') renderFn();
    await new Promise((r) => requestAnimationFrame(() => r()));
    const blob = await new Promise((resolve) => {
      if (typeof canvas.toBlob === 'function') canvas.toBlob(resolve, 'image/png');
      else resolve(null);
    });
    if (!blob) throw new Error('canvas.toBlob returned no data');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = url; a.download = `elemental-sandbox-${stamp}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch (err) {
    console.warn('[shell] photo export failed', err);
    return false;
  }
}

export function bindShellUi({ onPhoto } = {}) {
  $('error-retry')?.addEventListener('click', () => location.reload());
  $('error-dismiss')?.addEventListener('click', hideError);
  const overlay = $('help-overlay');
  overlay?.addEventListener('click', (ev) => { if (ev.target === overlay) closeHelp(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && isHelpOpen()) { ev.preventDefault(); closeHelp(); }
  });
  return { onPhoto };
}
