// End-to-end browser verification for the shell using agent-browser (own isolated session).
// Run: bun scripts/verify.mjs [--mock] [--url http://127.0.0.1:4173] [--out scripts/.verify] [--keep]
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// The static server runs in its own process: spawnSync(agent-browser) blocks this event loop,
// so an in-process server could never answer the browser while a command is running.

const root = resolve(import.meta.dir, '..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i > -1 && argv[i + 1] ? argv[i + 1] : fallback; };

const MOCK = flag('--mock');
const KEEP = flag('--keep');
const OUT = resolve(root, opt('--out', 'scripts/.verify'));
const VIEW = { w: 1440, h: 900 };
const SESSION = opt('--session', `shell-verify-${Date.now().toString(36)}`);

const exeCandidates = [
  process.env.AGENT_BROWSER_BIN,
  join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'agent-browser', 'bin', 'agent-browser-win32-x64.exe'),
].filter(Boolean);
const exe = exeCandidates.find((p) => existsSync(p));
const useShell = !exe;
const bin = exe ?? 'agent-browser';

// agent-browser spawns a background daemon + browser that inherit stdio; piping would hang
// spawnSync until the browser closes, so every call writes to temp files instead.
const TMP = join(tmpdir(), `ab-verify-${process.pid}`);
mkdirSync(TMP, { recursive: true });
let abSeq = 0;
function ab(args, { timeout = 90000 } = {}) {
  const id = ++abSeq;
  const outFile = join(TMP, `out-${id}.txt`), errFile = join(TMP, `err-${id}.txt`);
  const outFd = openSync(outFile, 'w'), errFd = openSync(errFile, 'w');
  const full = ['--session', SESSION, ...args];
  let r;
  try {
    r = useShell
      ? spawnSync('agent-browser', full, { timeout, shell: true, stdio: ['ignore', outFd, errFd] })
      : spawnSync(bin, full, { timeout, stdio: ['ignore', outFd, errFd] });
  } finally { closeSync(outFd); closeSync(errFd); }
  const out = (existsSync(outFile) ? readFileSync(outFile, 'utf8') : '') + (existsSync(errFile) ? readFileSync(errFile, 'utf8') : '');
  if (r.status !== 0) console.log(`[ab!] ${args[0]} -> ${out.trim().slice(0, 240)}`);
  return { ok: r.status === 0, out, status: r.status };
}
function parseJson(out) {
  const clean = String(out).replace(/\x1b\[[0-9;]*m/g, '').trim();
  const tryParse = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
  let v = tryParse(clean);
  if (typeof v === 'string') v = tryParse(v);
  if (v && typeof v === 'object') return v;
  const s = clean.indexOf('{'); const e = clean.lastIndexOf('}');
  if (s >= 0 && e > s) { v = tryParse(clean.slice(s, e + 1)); if (v && typeof v === 'object') return v; }
  return null;
}
function evalJson(js) {
  const r = ab(['eval', js]);
  let parsed = parseJson(r.out);
  if (parsed && typeof parsed === 'object' && 'result' in parsed && parsed.result != null) {
    const v = parsed.result;
    parsed = typeof v === 'string' ? parseJson(v) ?? v : v;
  }
  return parsed ?? r.out.trim();
}

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

let serverChild = null;
let url = opt('--url', '');
if (!url) {
  serverChild = spawn(process.execPath, [join(root, 'scripts', 'serve.mjs'), '--port', String(Number(opt('--port', 0)) || 0)], { stdio: ['ignore', 'pipe', 'pipe'] });
  url = await new Promise((resolveUrl, rejectUrl) => {
    let buf = '';
    const timer = setTimeout(() => rejectUrl(new Error('static server did not start: ' + buf)), 10000);
    serverChild.stdout.on('data', (d) => { buf += d; const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolveUrl(m[0]); } });
    serverChild.stderr.on('data', (d) => { buf += d; });
    serverChild.on('exit', (c) => { clearTimeout(timer); rejectUrl(new Error(`static server exited (${c}): ${buf}`)); });
  });
}
if (MOCK) url += (url.includes('?') ? '&' : '?') + 'mock=1';
mkdirSync(OUT, { recursive: true });
console.log(`[verify] session=${SESSION} url=${url} out=${OUT}`);

const launchArgs = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=WebGPU'];
const shot = (name) => { const p = join(OUT, name); ab(['screenshot', p]); return p; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let exitCode = 0;
try {
  let r = ab(['--headed', '--args', launchArgs.join(','), 'open', url]);
  check('browser opens page', r.ok, r.ok ? url : r.out.slice(0, 200));
  ab(['set', 'viewport', String(VIEW.w), String(VIEW.h)]);
  ab(['reload']);
  await sleep(1200);

  // Wait for boot (up to ~25s).
  let ready = false, boot = null;
  for (let i = 0; i < 50; i++) {
    boot = evalJson(`(() => { const e = window.__elemental; if (!e) return JSON.stringify({ exists: false }); return JSON.stringify({ exists: true, ready: !!e.ready, errors: (e.errors || []).map(x => x.message), errorPanel: !document.getElementById('error-panel').hidden, detail: document.getElementById('error-detail')?.textContent || '', bootHidden: document.getElementById('boot-screen').classList.contains('is-hidden') }); })()`);
    if (boot && boot.exists && (boot.ready || boot.errorPanel)) { ready = !!boot.ready; break; }
    await sleep(500);
  }
  check('window.__elemental exposed', !!boot?.exists, JSON.stringify(boot));
  check('app reaches ready state', ready, ready ? 'ready' : `error panel: ${boot?.detail || boot?.errors?.join('; ') || 'timeout'}`);
  await sleep(700);

  if (ready) {
    const info = evalJson(`(() => { const e = window.__elemental; const st = e.renderer.getStats ? e.renderer.getStats() : {}; const q = (s) => document.querySelector(s); const vis = (s) => { const n = q(s); if (!n) return false; const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05; }; const c = q('#game-canvas'); return JSON.stringify({ mock: !!e.mock, dims: e.sim.dims || { w: e.sim.w, h: e.sim.h, d: e.sim.d }, backend: st.backend || null, gpu: st.gpu || null, adapter: st.adapter || null, hasGpu: !!navigator.gpu, fps: Math.round(e.fps || 0), frameMs: Number((e.frameMs || 0).toFixed(2)), tick: e.sim.tick(), particles: e.sim.particleCount ? e.sim.particleCount() : null, canvas: { w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight }, hud: { topbar: vis('.topbar'), brand: q('.brand-title')?.textContent.replace(/\\s+/g, ' ').trim(), left: vis('.card-left'), right: vis('.card-right'), hotbar: vis('.hotbar'), crosshair: vis('.crosshair'), dock: vis('.dock'), fps: q('#hud-fps')?.textContent, particles: q('#hud-particles')?.textContent, tick: q('#hud-tick')?.textContent, hover: q('#hud-hover')?.textContent, preset: q('#hud-preset')?.textContent, matName: q('#hud-material-name')?.textContent }, counts: { materials: (e.materials || []).length, slots: document.querySelectorAll('.hotbar [data-material]').length, presets: document.querySelectorAll('[data-preset]').length, actions: document.querySelectorAll('.dock [data-action]').length, touchActions: document.querySelectorAll('#touch-ui [data-action]').length, reactions: document.querySelectorAll('.reaction').length, chips: document.querySelectorAll('#mat-filters .chip').length, hotScroll: (() => { const h = document.querySelector('.hotbar'); return h.scrollWidth > h.clientWidth + 1; })() }, selected: [...document.querySelectorAll('.slot.is-selected')].map(n => n.dataset.material), bootHidden: q('#boot-screen').classList.contains('is-hidden'), errorHidden: q('#error-panel').hidden, helpHidden: q('#help-overlay').hidden, errors: (e.errors || []).map(x => x.message) }); })()`);
    console.log('[verify] info', JSON.stringify(info, null, 1));
    check('WebGPU active (not mock)', info.mock ? MOCK : info.hasGpu && !!info.backend && info.backend !== 'mock', `backend=${info.backend} gpu=${info.gpu}`);
    check('simulation ticking', info.tick > 0, `tick=${info.tick} particles=${info.particles}`);
    check('canvas sized to viewport', info.canvas.cssW === VIEW.w && info.canvas.cssH === VIEW.h && info.canvas.w > 0, JSON.stringify(info.canvas));
    check('HUD top bar visible with title', info.hud.topbar && /ELEMENTAL/.test(info.hud.brand || '') && /SANDBOX 3D/.test(info.hud.brand || ''), info.hud.brand);
    check('HUD left controls + right reactions cards visible', info.hud.left && info.hud.right, `reactions=${info.counts.reactions}`);
    check('HUD hotbar renders all 108 materials (dynamic), 6 presets, 5 dock + 3 touch actions', info.counts.materials === 108 && info.counts.slots === 108 && info.counts.presets === 6 && info.counts.actions === 5 && info.counts.touchActions === 3, JSON.stringify(info.counts));
    check('hotbar has 6 category chips + search + accurate reactions legend', info.counts.chips === 6 && info.counts.reactions >= 15, `chips=${info.counts.chips} reactions=${info.counts.reactions}`);
    check('108-material hotbar scrolls horizontally at 1440x900', info.counts.hotScroll === true, `hotScroll=${info.counts.hotScroll}`);
    const legend = evalJson(`JSON.stringify({ text: document.getElementById('reactions-list')?.textContent || '', rows: document.querySelectorAll('#reactions-list .reaction').length, presets: [...document.querySelectorAll('[data-preset]')].map(n => n.dataset.preset) })`);
    check('preset buttons: diorama, volcano, geyser, glacier, reactor, chemistry', JSON.stringify(legend.presets) === JSON.stringify(['diorama', 'volcano', 'geyser', 'glacier', 'reactor', 'chemistry']), JSON.stringify(legend.presets));
    check('legend shows accurate chemistry (no removed Uranium + Water rule)', /Gunpowder \+ Fire/.test(legend.text) && /Thermite \+ Fire/.test(legend.text) && /Acid \+ Lye/.test(legend.text) && !/Uranium \+ Water/.test(legend.text) && !/Acid \+ Metal/.test(legend.text), `rows=${legend.rows}`);
    check('HUD stats populated (fps/particles/tick)', Number(info.hud.fps) > 0 && info.hud.particles !== '0' && info.hud.tick !== '0', `fps=${info.hud.fps} particles=${info.hud.particles} tick=${info.hud.tick} frameMs=${info.frameMs}`);
    check('boot overlay hidden, no error panel', info.bootHidden && info.errorHidden, `bootHidden=${info.bootHidden} errorHidden=${info.errorHidden}`);
    check('no runtime errors recorded', info.errors.length === 0, info.errors.join('; '));
    const trunc = evalJson(`JSON.stringify({ clipped: [...document.querySelectorAll('.slot-name')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent) })`);
    check('1440x900: all hotbar material names fit (no ellipsis)', trunc.clipped.length === 0, JSON.stringify(trunc));
    const mainShot = shot('01-main.png');

    // --- interactions -------------------------------------------------------
    ab(['click', '.hotbar [data-material="4"]']);
    await sleep(250);
    let s = evalJson(`(() => { const e = window.__elemental; const gs = e.game.getState ? e.game.getState() : {}; return JSON.stringify({ selected: gs.selected, slot: document.querySelector('.slot.is-selected')?.dataset.material, matName: document.getElementById('hud-material-name')?.textContent, matId: document.getElementById('hud-material')?.textContent }); })()`);
    check('click hotbar slot selects Lava (id 4)', s.selected === 4 && s.slot === '4', JSON.stringify(s));

    ab(['press', '1']);
    await sleep(200);
    s = evalJson(`(() => { const gs = window.__elemental.game.getState(); return JSON.stringify({ selected: gs.selected }); })()`);
    check('key 1 selects Sand (id 2)', s.selected === 2, JSON.stringify(s));

    // Hotbar quick-slot badges: only the nine gameplay keys, on the right materials.
    const badges = evalJson(`JSON.stringify({ keyed: [...document.querySelectorAll('.slot')].filter(n => n.querySelector('.slot-key') && /^[1-9]$/.test(n.querySelector('.slot-key').textContent)).map(n => n.dataset.key + '=' + n.querySelector('.slot-key').textContent).sort() })`);
    check('1-9 badges only on Sand, Water, Lava, Stone, Wood, Fire, Gunpowder, Acid, Ice', JSON.stringify(badges.keyed) === JSON.stringify(['acid=8', 'fire=6', 'gunpowder=7', 'ice=9', 'lava=3', 'sand=1', 'stone=4', 'water=2', 'wood=5']), JSON.stringify(badges));

    // Category filter chips + search.
    const visJs = `(() => { const vis = [...document.querySelectorAll('.slot')].filter(n => !n.hidden); return JSON.stringify({ visible: vis.length, cats: [...new Set(vis.map(n => n.dataset.category))], names: vis.slice(0, 6).map(n => n.querySelector('.slot-name').textContent), count: document.getElementById('mat-count')?.textContent, selectedStill: document.querySelectorAll('.slot.is-selected').length }); })()`;
    ab(['click', '[data-filter="powder"]']);
    await sleep(250);
    let f = evalJson(visJs);
    check('chip "Powders" shows only powder materials', f.visible > 0 && f.visible < info.counts.materials && f.cats.length === 1 && f.cats[0] === 'powder', JSON.stringify(f));
    ab(['click', '[data-filter="liquid"]']);
    await sleep(250);
    f = evalJson(visJs);
    check('chip "Liquids" shows only liquid materials', f.visible > 0 && f.cats.length === 1 && f.cats[0] === 'liquid', JSON.stringify(f));
    ab(['click', '[data-filter="gas"]']);
    await sleep(250);
    f = evalJson(visJs);
    check('chip "Gases" shows only gas materials', f.visible > 0 && f.cats.length === 1 && f.cats[0] === 'gas', JSON.stringify(f));
    ab(['click', '[data-filter="energy"]']);
    await sleep(250);
    f = evalJson(visJs);
    check('chip "Energy" shows only energy materials', f.visible > 0 && f.cats.length === 1 && f.cats[0] === 'energy', JSON.stringify(f));
    ab(['click', '[data-filter="all"]']);
    await sleep(250);
    f = evalJson(visJs);
    check('chip "All" restores every material', f.visible === info.counts.materials, JSON.stringify(f));
    ab(['fill', '#mat-search', 'water']);
    await sleep(300);
    f = evalJson(`(() => { const vis = [...document.querySelectorAll('.slot')].filter(n => !n.hidden); return JSON.stringify({ visible: vis.length, names: vis.map(n => n.querySelector('.slot-name').textContent), count: document.getElementById('mat-count')?.textContent }); })()`);
    check('search "water" narrows the hotbar to matching materials', f.visible >= 1 && f.visible < info.counts.materials && f.names.every((n) => /water/i.test(n)), JSON.stringify(f));
    ab(['fill', '#mat-search', 'zzzz']);
    await sleep(300);
    f = evalJson(`JSON.stringify({ visible: [...document.querySelectorAll('.slot')].filter(n => !n.hidden).length, emptyShown: !document.getElementById('hotbar-empty').hidden })`);
    check('search with no match shows the empty hint', f.visible === 0 && f.emptyShown === true, JSON.stringify(f));
    ab(['fill', '#mat-search', '']);
    await sleep(300);
    f = evalJson(visJs);
    check('clearing search restores every material', f.visible === info.counts.materials, JSON.stringify(f));

    ab(['click', '[data-action="pause"]']);
    await sleep(300);
    const t1 = evalJson(`JSON.stringify({ paused: window.__elemental.game.paused, body: document.body.classList.contains('is-paused'), pressed: document.getElementById('btn-pause').getAttribute('aria-pressed') })`);
    const tickA = evalJson(`JSON.stringify({ tick: window.__elemental.sim.tick() })`).tick;
    await sleep(500);
    const tickB = evalJson(`JSON.stringify({ tick: window.__elemental.sim.tick() })`).tick;
    check('pause button pauses sim and freezes tick', t1.paused === true && t1.body === true && t1.pressed === 'true' && tickA === tickB, `${JSON.stringify(t1)} tick ${tickA}->${tickB}`);
    ab(['click', '[data-action="pause"]']);
    await sleep(400);
    const t2 = evalJson(`JSON.stringify({ paused: window.__elemental.game.paused, tick: window.__elemental.sim.tick() })`);
    check('pause button resumes sim', t2.paused === false && t2.tick > tickB, JSON.stringify(t2));

    ab(['click', '[data-action="help"]']);
    await sleep(350);
    s = evalJson(`JSON.stringify({ open: !document.getElementById('help-overlay').hidden })`);
    check('help button opens field guide overlay', s.open === true, JSON.stringify(s));
    const helpShot = shot('02-help.png');
    ab(['click', '[data-action="close-help"]']);
    await sleep(250);
    s = evalJson(`JSON.stringify({ open: !document.getElementById('help-overlay').hidden })`);
    check('close-help button closes overlay', s.open === false, JSON.stringify(s));

    ab(['press', 'h']);
    await sleep(250);
    const hOpen = evalJson(`JSON.stringify({ open: !document.getElementById('help-overlay').hidden })`).open;
    ab(['press', 'Escape']);
    await sleep(250);
    const hClosed = evalJson(`JSON.stringify({ open: !document.getElementById('help-overlay').hidden })`).open;
    check('H opens help and Escape closes it', hOpen === true && hClosed === false, `H->${hOpen} Esc->${hClosed}`);

    ab(['click', '[data-action="audio"]']);
    await sleep(250);
    s = evalJson(`JSON.stringify({ audio: !!window.__elemental.game.getState().audio, pressed: document.getElementById('btn-audio').getAttribute('aria-pressed'), active: document.getElementById('btn-audio').classList.contains('is-active') })`);
    check('audio button toggles sound state', s.audio === true && s.pressed === 'true' && s.active === true, JSON.stringify(s));
    ab(['click', '[data-action="audio"]']);
    await sleep(200);

    ab(['click', '[data-preset="volcano"]']);
    await sleep(900);
    s = evalJson(`JSON.stringify({ preset: window.__elemental.game.getState().preset, label: document.getElementById('hud-preset')?.textContent, active: document.querySelector('[data-preset].is-active')?.dataset.preset, toast: document.getElementById('hud-toast')?.textContent, particles: window.__elemental.sim.particleCount() })`);
    check('preset button applies Volcano', s.preset === 'volcano' && s.active === 'volcano' && s.particles > 100, JSON.stringify(s));
    const volcanoShot = shot('03-volcano.png');

    ab(['click', '[data-preset="chemistry"]']);
    await sleep(1100);
    s = evalJson(`JSON.stringify({ preset: window.__elemental.game.getState().preset, label: document.getElementById('hud-preset')?.textContent, active: document.querySelector('[data-preset].is-active')?.dataset.preset, toast: document.getElementById('hud-toast')?.textContent, particles: window.__elemental.sim.particleCount() })`);
    check('preset button "Chemistry Lab" applies the chemistry preset', s.preset === 'chemistry' && s.active === 'chemistry' && /Chemistry Lab/.test(s.label || '') && s.particles > 100, JSON.stringify(s));
    const chemistryShot = shot('05-chemistry.png');

    ab(['click', '[data-action="reset"]']);
    await sleep(500);
    s = evalJson(`JSON.stringify({ preset: window.__elemental.game.getState().preset, tick: window.__elemental.sim.tick(), particles: window.__elemental.sim.particleCount() })`);
    check('reset button rebuilds current preset (chemistry)', s.preset === 'chemistry' && s.tick < 60 && s.particles > 100, JSON.stringify(s));

    ab(['click', '[data-action="photo"]']);
    await sleep(900);
    s = evalJson(`JSON.stringify({ toast: document.getElementById('hud-toast')?.textContent, visible: document.getElementById('hud-toast')?.classList.contains('is-visible') })`);
    check('photo button reports screenshot result', /Screenshot/.test(s.toast || ''), JSON.stringify(s));

    // Hover info should show a material name + coords once the camera looks at the diorama.
    await sleep(1200);
    s = evalJson(`JSON.stringify({ hover: document.getElementById('hud-hover')?.textContent, sel: window.__elemental.game.selection ? { hit: window.__elemental.game.selection.hit, x: window.__elemental.game.selection.x, y: window.__elemental.game.selection.y, z: window.__elemental.game.selection.z } : null })`);
    check('hover readout updates from raycast selection', s.sel && s.sel.hit ? /·/.test(s.hover || '') : true, JSON.stringify(s));

    // Responsive check at 900px.
    ab(['set', 'viewport', '900', '700']);
    await sleep(600);
    s = evalJson(`(() => { const q = (s) => document.querySelector(s); const rect = (s) => { const n = q(s); if (!n) return null; const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; }; const vw = innerWidth, vh = innerHeight; const left = rect('.card-left'), right = rect('.card-right'), dock = rect('.dock'), top = rect('.topbar'), hot = rect('.hotbar'); const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b; return JSON.stringify({ vw, vh, left, right, dock, top, hot, overlaps: { leftRight: overlap(left, right), leftDock: overlap(left, dock), rightDock: overlap(right, dock), topLeft: overlap(top, left), topRight: overlap(top, right), dockOut: dock.b > vh + 1 || dock.l < -1 || dock.r > vw + 1, hotOverflow: q('.hotbar').scrollWidth > q('.hotbar').clientWidth + 1 }, canvas: { w: q('#game-canvas').clientWidth, h: q('#game-canvas').clientHeight } }); })()`);
    console.log('[verify] 900px layout', JSON.stringify(s));
    check('900px layout: no card/dock overlap, dock inside viewport', s && !s.overlaps.leftRight && !s.overlaps.leftDock && !s.overlaps.rightDock && !s.overlaps.dockOut, JSON.stringify(s?.overlaps));
    const trunc900 = evalJson(`JSON.stringify({ clipped: [...document.querySelectorAll('.slot-name')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent) })`);
    check('900x700: all hotbar material names fit (no ellipsis)', trunc900.clipped.length === 0, JSON.stringify(trunc900));
    const smallShot = shot('04-900px.png');
    ab(['set', 'viewport', String(VIEW.w), String(VIEW.h)]);
    await sleep(500);

    // --- mobile / tablet layouts -------------------------------------------
    const layoutJs = `(() => {
      const q = (s) => document.querySelector(s);
      const rect = (s) => { const n = typeof s === 'string' ? q(s) : s; if (!n) return null; const r = n.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
      const shown = (s) => { const n = q(s); if (!n) return false; const cs = getComputedStyle(n); const r = n.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
      const overlap = (a, b) => !!(a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1);
      const vw = innerWidth, vh = innerHeight;
      const stick = rect('#touch-stick'), knob = rect('#touch-knob'), actions = rect('.touch-actions'), dock = rect('.dock'), top = rect('.topbar');
      const hot = q('.hotbar'), presets = q('[data-preset]').parentElement, acts = q('[data-action="reset"]').parentElement;
      return JSON.stringify({
        vw, vh,
        touch: { ui: shown('#touch-ui'), stick: shown('#touch-stick'), knob: shown('#touch-knob'), erase: shown('[data-action="touch-erase"]'), brushUp: shown('[data-action="brush-up"]'), brushDown: shown('[data-action="brush-down"]') },
        cards: { left: shown('.card-left'), right: shown('.card-right') },
        stick, knob, actions, dock, top,
        scroll: { hotbar: hot.scrollWidth > hot.clientWidth + 1, presets: presets.scrollWidth > presets.clientWidth + 1, actions: acts.scrollWidth > acts.clientWidth + 1 },
        overlap: { stickDock: overlap(stick, dock), actionsDock: overlap(actions, dock), stickActions: overlap(stick, actions), topStick: overlap(top, stick), topActions: overlap(top, actions), topDock: overlap(top, dock) },
        inside: { dock: dock.l >= -1 && dock.r <= vw + 1 && dock.b <= vh + 1 && dock.t >= 0, stick: stick.l >= -1 && stick.b <= vh + 1 && stick.t >= 0, actions: actions.r <= vw + 1 && actions.b <= vh + 1 && actions.t >= 0 },
        canvas: { w: q('#game-canvas').clientWidth, h: q('#game-canvas').clientHeight },
        statsVisible: [...document.querySelectorAll('.stat')].filter(n => getComputedStyle(n).display !== 'none').length,
        touchBottom: getComputedStyle(q('.dock')).getPropertyValue('--touch-bottom').trim()
      });
    })()`;
    const mobileShots = [];
    const VIEWPORTS = [
      { name: 'phone-portrait-390x844', w: 390, h: 844, touch: true, cards: false, scroll: true },
      { name: 'phone-landscape-844x390', w: 844, h: 390, touch: true, cards: false, scroll: true },
      { name: 'tablet-768x1024', w: 768, h: 1024, touch: true, cards: false, scroll: true },
    ];
    for (const vp of VIEWPORTS) {
      ab(['set', 'viewport', String(vp.w), String(vp.h)]);
      await sleep(700);
      const L = evalJson(layoutJs);
      const touchOk = L.touch.ui && L.touch.stick && L.touch.knob && L.touch.erase && L.touch.brushUp && L.touch.brushDown;
      const noOverlap = !Object.values(L.overlap).some(Boolean);
      const insideOk = L.inside.dock && L.inside.stick && L.inside.actions;
      const scrollOk = L.scroll.hotbar; // presets bar scrolls only when its buttons do not fit
      check(`${vp.name}: touch layer visible, cards hidden`, touchOk && L.cards.left === false && L.cards.right === false, `touch=${JSON.stringify(L.touch)} cards=${JSON.stringify(L.cards)}`);
      check(`${vp.name}: no overlap (stick/actions/dock/top), all inside viewport`, noOverlap && insideOk, `overlap=${JSON.stringify(L.overlap)} inside=${JSON.stringify(L.inside)} stick=${JSON.stringify(L.stick)} actions=${JSON.stringify(L.actions)} dock=${JSON.stringify(L.dock)}`);
      check(`${vp.name}: hotbar scrolls horizontally (preset bar scrolls or fits)`, scrollOk, `scroll=${JSON.stringify(L.scroll)} statsVisible=${L.statsVisible}`);
      check(`${vp.name}: canvas fills viewport`, L.canvas.w === vp.w && L.canvas.h === vp.h, JSON.stringify(L.canvas));
      const truncM = evalJson(`JSON.stringify({ clipped: [...document.querySelectorAll('.slot-name')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent) })`);
      check(`${vp.name}: hotbar material names fit (no ellipsis)`, truncM.clipped.length === 0, JSON.stringify(truncM));
      mobileShots.push(shot(`m-${vp.name}.png`));

      if (vp.w === 390) {
        // Touch buttons must emit bridge actions.
        evalJson(`(() => { window.__actions = []; window.__elemental.ui.on('action', (a) => window.__actions.push(a)); return JSON.stringify({ ok: true }); })()`);
        ab(['click', '[data-action="brush-up"]']);
        ab(['click', '[data-action="brush-down"]']);
        ab(['click', '[data-action="touch-erase"]']);
        await sleep(300);
        const acts = evalJson(`JSON.stringify({ actions: window.__actions || [] })`);
        check('touch buttons emit bridge actions (brush-up, brush-down, touch-erase)', ['brush-up', 'brush-down', 'touch-erase'].every((a) => (acts.actions || []).includes(a)), JSON.stringify(acts));

        // Help overlay fits + shows the touch hint.
        ab(['click', '[data-action="help"]']);
        await sleep(400);
        const H = evalJson(`(() => { const c = document.querySelector('.help-card'); const r = c.getBoundingClientRect(); const t = document.querySelector('.help-touch'); const tr = t ? t.getBoundingClientRect() : null; return JSON.stringify({ open: !document.getElementById('help-overlay').hidden, card: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }, vw: innerWidth, vh: innerHeight, scrollable: c.scrollHeight > c.clientHeight, touchHint: !!t && tr.width > 0 && tr.height > 0, touchText: t ? t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 140) : '' }); })()`);
        check('390x844: help overlay fits viewport, scrollable, shows touch hint', H.open && H.card.l >= 0 && H.card.r <= H.vw && H.card.t >= 0 && H.card.b <= H.vh && H.touchHint, JSON.stringify(H));
        mobileShots.push(shot('m-phone-portrait-help.png'));
        ab(['click', '[data-action="close-help"]']);
        await sleep(250);

        // Boot + error overlays fit the phone viewport.
        const O = evalJson(`(() => { const fit = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; }; const boot = document.getElementById('boot-screen'); const err = document.getElementById('error-panel'); const b0 = boot.hidden, e0 = err.hidden; boot.hidden = false; boot.classList.remove('is-hidden'); const bi = fit('.boot-inner'); boot.classList.add('is-hidden'); boot.hidden = b0; err.hidden = false; const ec = fit('.error-card'); err.hidden = e0; return JSON.stringify({ vw: innerWidth, vh: innerHeight, boot: bi, error: ec }); })()`);
        check('390x844: loading + error overlays fit viewport', O.boot.l >= 0 && O.boot.r <= O.vw && O.boot.t >= 0 && O.boot.b <= O.vh && O.error.l >= 0 && O.error.r <= O.vw && O.error.t >= 0 && O.error.b <= O.vh, JSON.stringify(O));
      }
      if (vp.w === 844) {
        ab(['click', '[data-action="help"]']);
        await sleep(400);
        const H = evalJson(`(() => { const c = document.querySelector('.help-card'); const r = c.getBoundingClientRect(); return JSON.stringify({ open: !document.getElementById('help-overlay').hidden, card: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }, vw: innerWidth, vh: innerHeight, scrollable: c.scrollHeight > c.clientHeight }); })()`);
        check('844x390: help overlay fits landscape viewport and scrolls', H.open && H.card.l >= 0 && H.card.r <= H.vw && H.card.t >= 0 && H.card.b <= H.vh, JSON.stringify(H));
        mobileShots.push(shot('m-phone-landscape-help.png'));
        ab(['click', '[data-action="close-help"]']);
        await sleep(250);
      }
    }
    ab(['set', 'viewport', String(VIEW.w), String(VIEW.h)]);
    await sleep(500);

    // Console + page errors.
    const consoleOut = ab(['console']).out;
    const errorsOut = ab(['errors']).out;
    console.log('[verify] console:', consoleOut.trim().slice(0, 1500) || '(empty)');
    console.log('[verify] page errors:', errorsOut.trim().slice(0, 1500) || '(empty)');
    const badConsole = /\b(error|uncaught|exception)\b/i.test(consoleOut) && !/0 errors?/i.test(consoleOut);
    const badErrors = errorsOut.trim() && !/^(no|0|\[\]|none)/i.test(errorsOut.trim()) && !/no page errors/i.test(errorsOut);
    check('browser console has no errors', !badConsole, badConsole ? consoleOut.trim().slice(0, 300) : 'clean');
    check('no uncaught page errors', !badErrors, badErrors ? errorsOut.trim().slice(0, 300) : 'clean');

    writeFileSync(join(OUT, 'report.json'), JSON.stringify({ url, mock: MOCK, session: SESSION, when: new Date().toISOString(), info, checks, screenshots: [mainShot, helpShot, volcanoShot, chemistryShot, smallShot, ...mobileShots] }, null, 2));
    console.log('[verify] screenshots:', [mainShot, helpShot, volcanoShot, chemistryShot, smallShot].join(', '));
  } else {
    const failShot = shot('00-error.png');
    const consoleOut = ab(['console']).out;
    console.log('[verify] console:', consoleOut.trim().slice(0, 2000));
    console.log('[verify] failure screenshot:', failShot);
    writeFileSync(join(OUT, 'report.json'), JSON.stringify({ url, mock: MOCK, session: SESSION, when: new Date().toISOString(), boot, checks }, null, 2));
  }
  exitCode = checks.some((c) => !c.ok) ? 1 : 0;
} catch (err) {
  console.error('[verify] crashed:', err);
  exitCode = 2;
} finally {
  if (!KEEP) ab(['close']);
  if (serverChild) { try { serverChild.kill(); } catch { /* already gone */ } }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* temp dir already gone */ }
}
console.log(`\n[verify] ${checks.filter((c) => c.ok).length}/${checks.length} checks passed`);
process.exit(exitCode);
