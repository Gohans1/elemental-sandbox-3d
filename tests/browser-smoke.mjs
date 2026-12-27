#!/usr/bin/env bun
// End-to-end browser smoke test for Elemental Sandbox 3D.
//
// Launches its own headed Chrome (or Edge) with remote debugging + WebGPU enabled,
// drives it over the Chrome DevTools Protocol (no Playwright/Puppeteer, no agent-browser
// daemon), and serves the game from a private local server on a random port.
//
//   bun tests/browser-smoke.mjs [--no-mobile] [--port 4317] [--chrome <path>]
//
// Outputs: qa-output/browser-smoke.json, qa-output/browser-smoke.md and PNG screenshots.
// Always closes its own browser and server, even on failure.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'qa-output');
mkdirSync(OUT, { recursive: true });

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const MOBILE = !flag('--no-mobile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  startedAt: new Date().toISOString(), url: null, browser: {}, checks: [], screenshots: [],
  consoleErrors: [], pageErrors: [], info: null, mobile: {}, notes: [],
};
let failed = 0;
function check(name, ok, detail = '') {
  report.checks.push({ name, ok: !!ok, detail: String(detail) });
  if (!ok) failed++;
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? '  — ' + detail : ''));
  return !!ok;
}
function note(msg) { report.notes.push(msg); console.log('  note  ' + msg); }

// ---------- browser discovery ----------
function findBrowser() {
  const explicit = opt('--chrome', process.env.CHROME_PATH || '');
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    explicit,
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local && join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

// ---------- server (separate process so blocking calls never stall it) ----------
let serverProc = null;
async function startServer(port) {
  serverProc = spawn('bun', [join(ROOT, 'scripts', 'serve.mjs'), '--port', String(port)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  serverProc.stdout.on('data', (d) => { out += String(d); });
  serverProc.stderr.on('data', (d) => { out += String(d); });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (m) return m[0];
    if (serverProc.exitCode != null) break;
    await sleep(120);
  }
  throw new Error('local server did not start: ' + out.slice(0, 300));
}
function stopServer() {
  if (!serverProc) return;
  try { spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
  serverProc = null;
}

// ---------- minimal CDP client ----------
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); this.ws = null;
  }
  async open() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('CDP connect timeout')), 10000);
      this.ws.onopen = () => { clearTimeout(t); res(); };
      this.ws.onerror = () => { clearTimeout(t); rej(new Error('CDP socket error')); };
    });
    this.ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej, timer } = this.pending.get(msg.id);
        clearTimeout(timer); this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error))); else res(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers.get(msg.method) ?? []) { try { h(msg.params); } catch { /* ignore */ } }
      }
    };
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}, timeoutMs = 20000) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, timeoutMs);
      this.pending.set(id, { res, rej, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws?.close(); } catch { /* already closed */ } }
}

let cdp = null;
let chromeProc = null;
let profileDir = null;
const consoleErrors = [];
const pageErrors = [];

function hookConsole(c) {
  c.on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error' && p.type !== 'assert') return;
    const text = (p.args ?? []).map((a) => a.value ?? a.description ?? a.unserializableValue ?? '').join(' ');
    consoleErrors.push(text || '(console.error)');
  });
  c.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails ?? {};
    pageErrors.push(String(d.exception?.description ?? d.text ?? 'exception'));
  });
  c.on('Log.entryAdded', (p) => {
    const e = p.entry ?? {};
    if (e.level === 'error') consoleErrors.push(String(e.text ?? '') + (e.url ? ' @ ' + e.url : ''));
  });
}

async function evaluate(js) {
  const r = await cdp.send('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}
async function screenshot(name) {
  try {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const path = join(OUT, name);
    writeFileSync(path, Buffer.from(r.data, 'base64'));
    report.screenshots.push({ name, path: 'qa-output/' + name, bytes: statSync(path).size });
    return path;
  } catch (e) { note('screenshot failed (' + name + '): ' + e.message); return null; }
}
async function mouseMove(x, y) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }); }
async function mouseDown(x, y, button = 'left') { await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 }); }
async function mouseUp(x, y, button = 'left') { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 }); }
async function click(x, y, button = 'left') { await mouseMove(x, y); await mouseDown(x, y, button); await sleep(60); await mouseUp(x, y, button); }
async function keyHold(code, key, vk, ms) {
  const base = { code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: key.length === 1 ? key : undefined });
  await sleep(ms);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function touch(type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i + 1, radiusX: 6, radiusY: 6, force: 1 })) });
}
async function touchTap(x, y, holdMs = 70) { await touch('touchStart', [{ x, y, id: 1 }]); await sleep(holdMs); await touch('touchEnd', []); }
async function setViewport(width, height, { mobile = false, touch = false, dpr = 1 } = {}) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile, screenWidth: width, screenHeight: height });
  await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  if (touch) await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  else await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: false });
}
async function clickSelector(sel) {
  const box = await evaluate("(() => { const n = document.querySelector(" + JSON.stringify(sel) + "); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()");
  if (!box || box.w < 2) throw new Error('element not found/visible: ' + sel);
  await click(box.x, box.y);
  return box;
}

async function main() {
  const exe = findBrowser();
  if (!exe) throw new Error('No Chrome/Edge found. Pass --chrome <path> or set CHROME_PATH.');
  const port = Number(opt('--port', 4300 + Math.floor(Math.random() * 600)));
  const base = await startServer(port);
  report.url = base + '/';
  const dbgPort = 9300 + Math.floor(Math.random() * 500);
  profileDir = mkdtempSync(join(tmpdir(), 'elemental-qa-'));
  const args = [
    '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + profileDir,
    '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=WebGPU',
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    '--window-size=1440,900', '--window-position=40,40', '--app=' + report.url,
  ];
  report.browser = { exe, args: args.join(' '), debugPort: dbgPort };
  console.log('server: ' + report.url + '  browser: ' + exe + '  cdp: ' + dbgPort);
  chromeProc = spawn(exe, args, { stdio: 'ignore', windowsHide: false });

  // Wait for the page target and attach.
  let target = null;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !target) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + dbgPort + '/json')).json();
      target = list.find((t) => t.type === 'page' && t.url && t.url.includes('127.0.0.1:' + port)) || list.find((t) => t.type === 'page');
    } catch { /* not up yet */ }
    if (!target) await sleep(250);
  }
  if (!target) throw new Error('Chrome DevTools endpoint did not expose a page target');
  cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.open();
  hookConsole(cdp);
  await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Page.enable');
  try { await cdp.send('Page.bringToFront'); } catch { /* optional */ }
  try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* optional */ }
  if (!target.url || !target.url.includes('127.0.0.1:' + port)) { await cdp.send('Page.navigate', { url: report.url }); await sleep(500); }

  // 1. Wait for window.__elemental.ready (or the error panel).
  let st = null;
  const bootDeadline = Date.now() + 90000;
  while (Date.now() < bootDeadline) {
    try {
      st = await evaluate("(() => { const e = window.__elemental; const p = document.getElementById('error-panel'); const hidden = !p || p.hidden; return { hasEl: !!e, ready: !!(e && e.ready), errors: (e && e.errors) || [], errorPanel: !hidden, errorText: hidden ? '' : (p.innerText || '').slice(0, 600), gpu: !!navigator.gpu, href: location.href }; })()");
    } catch (e) { st = { __error: String(e.message) }; }
    if (st?.ready || st?.errorPanel) break;
    await sleep(700);
  }
  report.boot = st;
  const ready = check('app boots: window.__elemental.ready', !!st?.ready, st?.ready ? '' : JSON.stringify(st).slice(0, 500));
  if (!ready) { await screenshot('boot-failure.png'); return; }

  // 2. Backend + runtime info.
  const appInfo = await evaluate("(() => { const e = window.__elemental; const s = e.renderer.getStats ? e.renderer.getStats() : {}; const g = e.game.getState ? e.game.getState() : {}; return { stats: s, game: g, dims: e.sim.dims, tick: e.sim.tick(), particles: e.sim.particleCount(), title: document.title, ua: navigator.userAgent, inner: [innerWidth, innerHeight], dpr: devicePixelRatio, coarse: matchMedia('(pointer: coarse)').matches, maxTouch: navigator.maxTouchPoints, bootMs: e.bootMs ?? null, errorPanel: !document.getElementById('error-panel')?.hidden }; })()");
  report.info = appInfo;
  check('WebGPU backend active', /webgpu/i.test(String(appInfo?.stats?.backend ?? '')), 'backend=' + appInfo?.stats?.backend + ' gpu=' + appInfo?.stats?.gpu);
  check('simulation grid loaded', appInfo?.dims?.w > 0 && appInfo?.particles > 0, JSON.stringify(appInfo?.dims) + ' particles=' + appInfo?.particles + ' tick=' + appInfo?.tick);
  check('no error panel shown', appInfo?.errorPanel === false);

  // 3. Desktop 1440x900.
  console.log('\n[desktop 1440x900]');
  await setViewport(1440, 900);
  await sleep(1000);
  const d1 = await evaluate("({ inner: [innerWidth, innerHeight], coarse: matchMedia('(pointer: coarse)').matches, touchUi: getComputedStyle(document.getElementById('touch-ui') || document.body).display })");
  check('desktop viewport 1440x900', d1.inner?.[0] === 1440 && d1.inner?.[1] === 900, JSON.stringify(d1.inner));
  await screenshot('desktop-1440x900.png');

  // Click on the canvas first: this focuses the window and captures the pointer (real player flow).
  const before = await evaluate("window.__elemental.sim.particleCount()");
  await mouseMove(720, 450);
  await mouseDown(720, 450); await sleep(80); await mouseUp(720, 450);
  await sleep(500);
  const locked = await evaluate("window.__elemental.game.getState().locked");
  check('click: pointer lock captured on canvas click', locked === true, 'locked=' + locked);
  // Frame loop must be running (tick advances) before input checks.
  const tA = await evaluate("window.__elemental.sim.tick()");
  let tB = tA;
  for (let i = 0; i < 20 && tB <= tA; i++) { await sleep(150); tB = await evaluate("window.__elemental.sim.tick()"); }
  check('frame loop: simulation tick advances', tB > tA, 'tick ' + tA + ' -> ' + tB);

  // WASD: hold W, then D.
  const pos0 = await evaluate("window.__elemental.game.getState().pos");
  await keyHold('KeyW', 'w', 87, 700);
  await sleep(200);
  const pos1 = await evaluate("window.__elemental.game.getState().pos");
  const moved = Math.hypot(pos1[0] - pos0[0], pos1[1] - pos0[1], pos1[2] - pos0[2]);
  check('WASD: holding W moves the camera', moved > 0.5, 'moved ' + moved.toFixed(2) + ' units');
  const posA0 = await evaluate("window.__elemental.game.getState().pos");
  await keyHold('KeyD', 'd', 68, 400);
  await sleep(150);
  const posA1 = await evaluate("window.__elemental.game.getState().pos");
  const strafed = Math.hypot(posA1[0] - posA0[0], posA1[1] - posA0[1], posA1[2] - posA0[2]);
  check('WASD: holding D strafes the camera', strafed > 0.3, 'moved ' + strafed.toFixed(2) + ' units');

  // Hold LMB to place material at the crosshair.
  const hitBefore = await evaluate("window.__elemental.game.selection?.hit ?? false");
  await mouseDown(720, 450); await sleep(450); await mouseUp(720, 450);
  await sleep(350);
  const after = await evaluate("window.__elemental.sim.particleCount()");
  check('click: holding LMB places material at the crosshair', typeof after === 'number' && after > before, 'particles ' + before + ' -> ' + after + ' (crosshair hit=' + hitBefore + ')');
  if (locked) { await evaluate("document.exitPointerLock && document.exitPointerLock()"); await sleep(250); }

  // Dynamic hotbar: 96 materials, category chips, search box.
  const hb = await evaluate("({ slots: document.querySelectorAll('#hotbar [data-material]').length, count: document.getElementById('mat-count')?.textContent ?? '', chips: [...document.querySelectorAll('#mat-filters .chip')].map(c => c.dataset.filter), hasSearch: !!document.getElementById('mat-search') })");
  report.hotbar = hb;
  check('hotbar: dynamic hotbar lists all 108 materials', hb.slots === 108, 'slots=' + hb.slots + ' count="' + hb.count + '"');
  const newIds = await evaluate("[96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107].every(id => !!document.querySelector('#hotbar [data-material=\"' + id + '\"]'))");
  check('hotbar: accurate-chemistry materials 96..107 present', newIds === true);
  check('hotbar: category filter chips present', Array.isArray(hb.chips) && hb.chips.length >= 5 && hb.chips.includes('all'), JSON.stringify(hb.chips));
  check('hotbar: search box present', hb.hasSearch === true);
  if (hb.hasSearch) {
    // Search "TNT" -> only matching slots stay visible, then click TNT (id 65).
    await evaluate("(() => { const s = document.getElementById('mat-search'); s.value = 'tnt'; s.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await sleep(300);
    const sr = await evaluate("(() => { const vis = [...document.querySelectorAll('#hotbar [data-material]')].filter(b => !b.hidden); return { visible: vis.map(b => Number(b.dataset.material)), count: document.getElementById('mat-count')?.textContent ?? '' }; })()");
    check('hotbar: search "tnt" filters to the TNT slot', sr.visible.length >= 1 && sr.visible.includes(65) && sr.visible.length < 108, JSON.stringify(sr));
    await clickSelector('#hotbar [data-material="65"]');
    await sleep(300);
    const selTnt = await evaluate("({ selected: window.__elemental.game.getState().selected, name: document.getElementById('hud-material-name')?.textContent ?? '' })");
    check('hotbar: clicking TNT selects material 65', selTnt.selected === 65, JSON.stringify(selTnt));
    // Search a new accurate-chemistry material: "chloramine" (id 104).
    await evaluate("(() => { const s = document.getElementById('mat-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); s.value = 'chloramine'; s.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await sleep(300);
    const sr2 = await evaluate("(() => { const vis = [...document.querySelectorAll('#hotbar [data-material]')].filter(b => !b.hidden); return { visible: vis.map(b => Number(b.dataset.material)), count: document.getElementById('mat-count')?.textContent ?? '' }; })()");
    check('hotbar: search "chloramine" finds material 104', sr2.visible.length === 1 && sr2.visible[0] === 104, JSON.stringify(sr2));
    await evaluate("(() => { const s = document.getElementById('mat-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await sleep(250);
  }
  // Category chip: Gases.
  const gasChip = await evaluate("!!document.querySelector('#mat-filters .chip[data-filter=\"gas\"]')");
  if (gasChip) {
    await clickSelector('#mat-filters .chip[data-filter="gas"]');
    await sleep(300);
    const gr = await evaluate("(() => { const vis = [...document.querySelectorAll('#hotbar [data-material]')].filter(b => !b.hidden); return { n: vis.length, allGas: vis.every(b => b.dataset.category === 'gas'), count: document.getElementById('mat-count')?.textContent ?? '' }; })()");
    check('hotbar: Gases chip shows only gas materials', gr.n > 0 && gr.n < 108 && gr.allGas === true, JSON.stringify(gr));
    await clickSelector('#mat-filters .chip[data-filter="all"]');
    await sleep(250);
  }
  // Select Lava (id 4) via the HUD button.
  await clickSelector('#hotbar [data-material="4"]');
  await sleep(300);
  const sel = await evaluate("({ selected: window.__elemental.game.getState().selected, hud: document.getElementById('hud-material')?.textContent, cls: document.querySelector('#hotbar [data-material=\"4\"]')?.classList.contains('is-selected') })");
  check('hotbar: clicking Lava selects material 4', sel.selected === 4 && sel.cls === true, JSON.stringify(sel));

  // Preset: click Volcano and confirm the grid changes.
  const presetBefore = await evaluate("({ preset: window.__elemental.game.getState().preset, particles: window.__elemental.sim.particleCount(), tick: window.__elemental.sim.tick() })");
  await clickSelector('[data-preset="volcano"]');
  await sleep(1000);
  const presetAfter = await evaluate("({ preset: window.__elemental.game.getState().preset, particles: window.__elemental.sim.particleCount(), tick: window.__elemental.sim.tick() })");
  check('preset: Volcano loads', presetAfter.preset === 'volcano' && presetAfter.particles !== presetBefore.particles, JSON.stringify(presetBefore) + ' -> ' + JSON.stringify(presetAfter));
  await screenshot('desktop-volcano-1440x900.png');

  // Chemistry preset (added by the shell when the 96-material set lands).
  const hasChem = await evaluate("!!document.querySelector('[data-preset=\"chemistry\"]')");
  report.chemistryPreset = hasChem;
  if (hasChem) {
    const cb = await evaluate("({ preset: window.__elemental.game.getState().preset, particles: window.__elemental.sim.particleCount() })");
    await clickSelector('[data-preset="chemistry"]');
    await sleep(1200);
    const ca = await evaluate("({ preset: window.__elemental.game.getState().preset, particles: window.__elemental.sim.particleCount(), tick: window.__elemental.sim.tick() })");
    check('preset: Chemistry loads', ca.preset === 'chemistry' && ca.particles !== cb.particles && ca.particles > 0, JSON.stringify(cb) + ' -> ' + JSON.stringify(ca));
    await screenshot('desktop-chemistry-1440x900.png');
  } else {
    note('no [data-preset="chemistry"] button in the HUD yet; chemistry preset check skipped');
  }

  // Pause: tick must stop advancing, then resume.
  await clickSelector('#btn-pause');
  await sleep(400);
  const p1 = await evaluate("({ paused: window.__elemental.game.paused, tick: window.__elemental.sim.tick() })");
  await sleep(700);
  const p2 = await evaluate("({ paused: window.__elemental.game.paused, tick: window.__elemental.sim.tick() })");
  check('pause: Pause button freezes the simulation', p1.paused === true && p2.tick === p1.tick, 'paused=' + p1.paused + ' tick ' + p1.tick + ' -> ' + p2.tick);
  await clickSelector('#btn-pause');
  let p3 = { paused: true, tick: p2.tick };
  for (let i = 0; i < 20; i++) { await sleep(150); p3 = await evaluate("({ paused: window.__elemental.game.paused, tick: window.__elemental.sim.tick() })"); if (!p3.paused && p3.tick > p2.tick) break; }
  check('pause: clicking again resumes the simulation', p3.paused === false && p3.tick > p2.tick, 'tick ' + p2.tick + ' -> ' + p3.tick);

  // Reset: tick restarts from a low value and the preset is rebuilt.
  await clickSelector('[data-action="reset"]');
  await sleep(500);
  const r1 = await evaluate("({ tick: window.__elemental.sim.tick(), preset: window.__elemental.game.getState().preset, particles: window.__elemental.sim.particleCount() })");
  check('reset: Reset button rebuilds the scene and restarts the tick', r1.tick < 60 && r1.particles > 0, JSON.stringify(r1));

  // Help overlay opens and closes.
  await clickSelector('[data-action="help"]');
  await sleep(350);
  const helpOpen = await evaluate("!document.getElementById('help-overlay')?.hidden");
  await clickSelector('[data-action="close-help"]');
  await sleep(300);
  const helpClosed = await evaluate("document.getElementById('help-overlay')?.hidden");
  check('help: overlay opens and closes', helpOpen === true && helpClosed === true, 'open=' + helpOpen + ' closed=' + helpClosed);

  // 4. Desktop narrow 1024x768.
  console.log('\n[desktop 1024x768]');
  await setViewport(1024, 768);
  await sleep(1000);
  const d2 = await evaluate("({ inner: [innerWidth, innerHeight], coarse: matchMedia('(pointer: coarse)').matches })");
  check('narrow viewport 1024x768', d2.inner?.[0] === 1024 && d2.inner?.[1] === 768, JSON.stringify(d2.inner));
  await screenshot('desktop-1024x768.png');
  const overflow = await evaluate("(() => { const b = document.body; return { sw: b.scrollWidth, cw: b.clientWidth, sh: b.scrollHeight, ch: b.clientHeight }; })()");
  check('narrow viewport: no page scrollbars / overflow', overflow.sw <= overflow.cw + 1 && overflow.sh <= overflow.ch + 1, JSON.stringify(overflow));

  // 5. Mobile coverage.
  if (MOBILE) {
    await mobilePass('portrait', 390, 844, 2);
    await mobilePass('landscape', 844, 390, 2);
    await setViewport(1440, 900);
    await sleep(500);
  }

  // 6. Console / page errors across the whole run.
  console.log('\n[console]');
  report.consoleErrors = [...consoleErrors]; report.pageErrors = [...pageErrors];
  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const finalState = await evaluate("({ ready: !!window.__elemental?.ready, errors: window.__elemental?.errors ?? [], fps: window.__elemental?.fps, frameMs: window.__elemental?.frameMs, stats: window.__elemental?.renderer?.getStats?.() })");
  report.finalState = finalState;
  check('app still healthy at end of run', finalState.ready === true && (finalState.errors?.length ?? 0) === 0, 'fps=' + (finalState.fps != null ? finalState.fps.toFixed(1) : '?') + ' frameMs=' + (finalState.frameMs != null ? finalState.frameMs.toFixed(2) : '?'));
}

async function mobilePass(label, width, height, dpr) {
  console.log('\n[mobile ' + label + ' ' + width + 'x' + height + ']');
  const m = report.mobile[label] = {};
  await setViewport(width, height, { mobile: true, touch: true, dpr });
  await sleep(1400);
  const env = await evaluate("({ inner: [innerWidth, innerHeight], dpr: devicePixelRatio, coarse: matchMedia('(pointer: coarse)').matches, maxTouch: navigator.maxTouchPoints, ontouch: 'ontouchstart' in window, ready: !!window.__elemental?.ready, errorPanel: !document.getElementById('error-panel')?.hidden })");
  m.env = env;
  check(label + ': viewport ' + width + 'x' + height + ' with coarse pointer + touch', env.inner?.[0] === width && env.inner?.[1] === height && env.coarse === true && env.maxTouch > 0, JSON.stringify(env));
  check(label + ': page still ready, no error panel', env.ready === true && env.errorPanel === false);

  // Touch controls visible and on-screen.
  const controls = await evaluate("(() => { const ids = { stick: '#touch-stick', erase: '[data-action=\"touch-erase\"]', brushDown: '[data-action=\"brush-down\"]', brushUp: '[data-action=\"brush-up\"]' }; const out = {}; for (const [k, sel] of Object.entries(ids)) { const n = document.querySelector(sel); if (!n) { out[k] = { found: false }; continue; } const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; out[k] = { found: true, visible, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) }; } return out; })()");
  m.controls = controls;
  for (const k of ['stick', 'erase', 'brushDown', 'brushUp']) check(label + ': touch control visible — ' + k, controls?.[k]?.visible === true, JSON.stringify(controls?.[k]));
  await screenshot('mobile-' + label + '-' + width + 'x' + height + '.png');

  // Tap placement on the canvas (centre-ish, away from HUD).
  const tapX = Math.round(width / 2), tapY = Math.round(height * 0.42);
  const before = await evaluate("({ particles: window.__elemental.sim.particleCount(), selected: window.__elemental.game.getState().selected, brush: window.__elemental.game.getState().brush, hit: window.__elemental.game.selection?.hit ?? false })");
  await touchTap(tapX, tapY, 80);
  await sleep(600);
  const after = await evaluate("({ particles: window.__elemental.sim.particleCount(), hit: window.__elemental.game.selection?.hit ?? false, toast: document.getElementById('hud-toast')?.textContent ?? '' })");
  m.tap = { at: [tapX, tapY], before, after };
  check(label + ': tap on canvas places material', after.particles > before.particles, 'particles ' + before.particles + ' -> ' + after.particles + ' (hit=' + before.hit + ')');

  // Joystick drag moves the camera.
  const stick = controls?.stick;
  if (stick?.visible) {
    const pos0 = await evaluate("window.__elemental.game.getState().pos");
    const cx = stick.x, cy = stick.y;
    await touch('touchStart', [{ x: cx, y: cy, id: 11 }]);
    await sleep(60);
    for (let i = 1; i <= 4; i++) { await touch('touchMove', [{ x: cx, y: cy - i * 9, id: 11 }]); await sleep(50); }
    await sleep(700);
    const knob = await evaluate("document.getElementById('touch-knob')?.style.transform ?? ''");
    await touch('touchEnd', []);
    await sleep(250);
    const pos1 = await evaluate("window.__elemental.game.getState().pos");
    const moved = Math.hypot(pos1[0] - pos0[0], pos1[1] - pos0[1], pos1[2] - pos0[2]);
    m.stick = { moved, knob };
    check(label + ': joystick drag moves the camera', moved > 0.3, 'moved ' + moved.toFixed(2) + ' units, knob=' + knob);
  }

  // Erase toggle + brush +/- buttons.
  if (controls?.erase?.visible) {
    await touchTap(controls.erase.x, controls.erase.y);
    await sleep(400);
    const er = await evaluate("({ erase: window.__elemental.game.touchErase === true, pressed: document.querySelector('[data-action=\"touch-erase\"]')?.getAttribute('aria-pressed'), cls: document.querySelector('[data-action=\"touch-erase\"]')?.classList.contains('is-active') ?? false })");
    m.erase = er;
    check(label + ': touch-erase toggles erase mode', er.erase === true, JSON.stringify(er));
    check(label + ': touch-erase button shows active state', er.pressed === 'true' || er.cls === true, 'aria-pressed=' + er.pressed + ' is-active=' + er.cls);
    await touchTap(controls.erase.x, controls.erase.y);
    await sleep(350);
    const er2 = await evaluate("window.__elemental.game.touchErase === true");
    check(label + ': touch-erase toggles back to place mode', er2 === false, 'touchErase=' + er2);
  }
  if (controls?.brushUp?.visible && controls?.brushDown?.visible) {
    const b0 = await evaluate("window.__elemental.game.getState().brush");
    await touchTap(controls.brushUp.x, controls.brushUp.y);
    await sleep(350);
    const b1 = await evaluate("window.__elemental.game.getState().brush");
    await touchTap(controls.brushDown.x, controls.brushDown.y);
    await sleep(350);
    const b2 = await evaluate("window.__elemental.game.getState().brush");
    m.brush = { b0, b1, b2 };
    check(label + ': brush + / - buttons change brush radius', b1 === b0 + 1 && b2 === b0, 'brush ' + b0 + ' -> ' + b1 + ' -> ' + b2);
  }

  // Layout sanity: no page overflow.
  const layout = await evaluate("(() => { const b = document.body; const dock = document.querySelector('.dock')?.getBoundingClientRect(); const top = document.querySelector('.topbar')?.getBoundingClientRect(); return { sw: b.scrollWidth, cw: b.clientWidth, sh: b.scrollHeight, ch: b.clientHeight, dock: dock ? [Math.round(dock.left), Math.round(dock.top), Math.round(dock.right), Math.round(dock.bottom)] : null, top: top ? [Math.round(top.left), Math.round(top.top), Math.round(top.right), Math.round(top.bottom)] : null }; })()");
  m.layout = layout;
  check(label + ': no page overflow', layout.sw <= layout.cw + 1 && layout.sh <= layout.ch + 1, JSON.stringify(layout));
  check(label + ': no console/page errors', consoleErrors.length === 0 && pageErrors.length === 0, JSON.stringify({ consoleErrors: consoleErrors.slice(0, 3), pageErrors: pageErrors.slice(0, 3) }));
}

// ---------- run + cleanup ----------
let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  console.error('FATAL: ' + (err?.stack || err));
  report.fatal = String(err?.message ?? err);
  try { if (cdp) await screenshot('fatal.png'); } catch { /* ignore */ }
} finally {
  report.consoleErrors = [...consoleErrors]; report.pageErrors = [...pageErrors];
  if (cdp) { try { await cdp.send('Browser.close', {}, 3000); } catch { /* ignore */ } try { cdp.close(); } catch { /* ignore */ } }
  if (chromeProc?.pid) { try { spawnSync('taskkill', ['/pid', String(chromeProc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ } }
  stopServer();
  if (profileDir) { await sleep(400); try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* Chrome may still hold a lock; temp dir is harmless */ } }
  report.finishedAt = new Date().toISOString();
  report.passed = report.checks.filter((c) => c.ok).length;
  report.failed = report.checks.filter((c) => !c.ok).length;
  report.ok = !fatal && report.failed === 0;
  writeFileSync(join(OUT, 'browser-smoke.json'), JSON.stringify(report, null, 2));
  const md = ['# Browser smoke report', '', '- When: ' + report.startedAt + ' → ' + report.finishedAt, '- URL: ' + report.url, '- Browser: ' + (report.browser.exe ?? '?'), '- Result: ' + (report.ok ? 'PASS' : 'FAIL') + ' (' + report.passed + ' passed, ' + report.failed + ' failed)', '', '## Checks', '', ...report.checks.map((c) => '- ' + (c.ok ? 'PASS' : 'FAIL') + ' — ' + c.name + (c.detail ? ' — ' + c.detail : '')), '', '## Screenshots', '', ...report.screenshots.map((s) => '- ' + s.path + ' (' + s.bytes + ' bytes)'), '', '## Notes', '', ...(report.notes.length ? report.notes.map((n) => '- ' + n) : ['- none']), ''].join('\n');
  writeFileSync(join(OUT, 'browser-smoke.md'), md);
  console.log('\n' + (report.ok ? 'PASS' : 'FAIL') + ': ' + report.passed + ' passed, ' + report.failed + ' failed. Report: qa-output/browser-smoke.json');
  process.exit(report.ok ? 0 : 1);
}
