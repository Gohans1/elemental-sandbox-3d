#!/usr/bin/env bun
// Performance benchmark for Elemental Sandbox 3D.
//
//   bun scripts/perf.mjs [--sim-only] [--web-only] [--quick] [--out perf/perf-report.json]
//
// Part 1 (sim): loads web/public/sim.wasm with zero imports and times sim_step(1) on an empty
// world, the diorama, the shipped presets, and a busy mixed 96-material grid. Also times the
// per-frame copyGrid + 4-byte packing the shell does every frame.
// Part 2 (web): serves web/ on a private port, launches its own headed Chrome with WebGPU and
// remote debugging (CDP, no Playwright/agent-browser), and samples boot time, FPS / frame time,
// renderer stats (window.__elemental.debug()) and JS heap at 1440x900 and 1920x1080 on the
// desktop profile and on the forced mobile profile (touch + Android UA + mobile viewport).
// A second uncapped launch (--disable-frame-rate-limit) measures raw frame cost without vsync.
// Always closes its own browser and server, even on failure.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, freemem, platform, release, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WASM_PATH = join(ROOT, 'web', 'public', 'sim.wasm');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const QUICK = flag('--quick');
const SIM_ONLY = flag('--sim-only');
const WEB_ONLY = flag('--web-only');
const OUT_PATH = resolve(ROOT, opt('--out', 'perf/perf-report.json'));
const SEED = 0xE1E3E17A;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  startedAt: new Date().toISOString(),
  env: {
    platform: platform(), release: release(), bun: Bun.version,
    cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length,
    totalMemGB: +(totalmem() / 1073741824).toFixed(1), freeMemGB: +(freemem() / 1073741824).toFixed(1),
  },
  sim: null,
  web: null,
};

// ===========================================================================
// Part 1 — Blood WASM simulation
// ===========================================================================

function summarize(samples) {
  const s = Array.from(samples).sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    runs: s.length,
    meanMs: +(sum / s.length).toFixed(3),
    p50Ms: +pct(0.5).toFixed(3),
    p95Ms: +pct(0.95).toFixed(3),
    minMs: +s[0].toFixed(3),
    maxMs: +s[s.length - 1].toFixed(3),
  };
}

// Highest material id the loaded sim.wasm accepts (docs/CHEMISTRY.md is 107; older builds stop at 95).
function probeMaxMat(sim) {
  for (let m = 107; m >= 1; m--) {
    if (sim.setCell(0, 0, 0, m) === 1) { sim.setCell(0, 0, 0, 0); return m; }
  }
  return 0;
}

function fillBusy96(sim, maxMat) {
  const { w, h, d } = sim.dims;
  let placed = 0;
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = x + w * (y + h * z);
        // splitmix32 finalizer: well-mixed low bits so the air gap and material ids are uniform
        let hv = (i + 0x9e3779b9) >>> 0;
        hv = Math.imul(hv ^ (hv >>> 16), 0x21f0aaad) >>> 0;
        hv = Math.imul(hv ^ (hv >>> 15), 0x735a2d97) >>> 0;
        hv = (hv ^ (hv >>> 15)) >>> 0;
        if (hv % 100 < 8) continue; // 8% air so powders/liquids/gases can move
        placed += sim.setCell(x, y, z, 1 + ((hv >>> 8) % maxMat));
      }
    }
  }
  return placed;
}

function gridSummary(sim, maxMat) {
  let nonAir = 0, distinct = 0;
  for (let m = 1; m <= maxMat; m++) {
    const c = sim.count(m);
    if (c > 0) { distinct++; nonAir += c; }
  }
  return { nonAir, distinct };
}

const PRESET_META = [
  { id: 'diorama', name: 'Alchemist Lab' },
  { id: 'volcano', name: 'Volcano' },
  { id: 'geyser', name: 'Geyser' },
  { id: 'glacier', name: 'Glacier' },
  { id: 'reactor', name: 'Reactor' },
  { id: 'chemistry', name: 'Chemistry Lab' },
];

// Raw wrapper over web/public/sim.wasm (zero imports) — the same calls web/host.js makes.
class RawSim {
  constructor(instance, seed) {
    const ex = instance.exports;
    this.ex = ex;
    this.memory = ex.memory;
    if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
    if ((ex.sim_root() >>> 0) !== 0x454C454D) throw new Error('sim_root mismatch');
    const packed = ex.sim_dims();
    this.w = Number(packed & 0xFFFFn);
    this.h = Number((packed >> 16n) & 0xFFFFn);
    this.d = Number((packed >> 32n) & 0xFFFFn);
    this.dims = { w: this.w, h: this.h, d: this.d };
    this.cells = this.w * this.h * this.d;
    this.handle = ex.sim_init(seed >>> 0);
    if (this.handle === 0n) throw new Error('sim_init returned null handle');
    this.gridPtr = ex.blood_alloc(this.cells, 16) >>> 0;
    if (!this.gridPtr) throw new Error('blood_alloc failed');
    this._view = null;
    this._buf = null;
  }
  reset() { this.ex.sim_reset(this.handle); }
  sceneDiorama() { return this.ex.scene_diorama(this.handle) >>> 0; }
  scenePreset(i) { return this.ex.scene_preset(this.handle, i >>> 0) >>> 0; }
  step(n = 1) { this.ex.sim_step(this.handle, n >>> 0); }
  tick() { return Number(this.ex.sim_tick(this.handle)); }
  count(m) { return this.ex.sim_count(this.handle, m >>> 0) >>> 0; }
  setCell(x, y, z, m) { return this.ex.sim_set_cell(this.handle, x | 0, y | 0, z | 0, m >>> 0) >>> 0; }
  copyGrid() {
    const n = this.ex.sim_copy_grid(this.handle, this.gridPtr, this.cells) >>> 0;
    if (n !== this.cells) throw new Error('sim_copy_grid copied ' + n + ' of ' + this.cells + ' bytes');
    const buf = this.memory.buffer;
    if (this._buf !== buf) { this._buf = buf; this._view = new Uint8Array(buf, this.gridPtr, this.cells); }
    return this._view;
  }
}

async function benchSim() {
  if (!existsSync(WASM_PATH)) throw new Error('missing ' + WASM_PATH + ' — run bun scripts/build-sim.mjs first');
  const bytes = readFileSync(WASM_PATH);
  const module = await WebAssembly.compile(bytes);
  const imports = WebAssembly.Module.imports(module);
  const instance = await WebAssembly.instantiate(module, {});
  const sim = new RawSim(instance, SEED);
  const { w, h, d } = sim.dims;
  const cells = w * h * d;
  const maxMat = probeMaxMat(sim);
  const warmup = QUICK ? 3 : 6;
  const runs = QUICK ? 20 : 60;
  const copyIters = QUICK ? 10 : 30;

  const scenarios = [
    { id: 'empty', label: 'Empty world (all air)', build: () => { sim.reset(); return 0; } },
    { id: 'diorama', label: 'Alchemist lab diorama', build: () => sim.sceneDiorama() },
    ...PRESET_META.slice(1).map((p, i) => ({
      id: 'preset:' + p.id, label: 'Preset — ' + p.name,
      build: () => sim.scenePreset(i + 1),
    })),
    { id: 'busy96', label: 'Busy mixed ' + (maxMat + 1) + '-material grid (uniform, 8% air)', build: () => { sim.reset(); return fillBusy96(sim, maxMat); } },
  ];

  const results = [];
  for (const sc of scenarios) {
    const placed = sc.build();
    const before = gridSummary(sim, maxMat);
    for (let i = 0; i < warmup; i++) sim.step(1);
    const samples = new Float64Array(runs);
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      sim.step(1);
      samples[i] = performance.now() - t0;
    }
    const after = gridSummary(sim, maxMat);
    const step = summarize(samples);

    // Per-frame shell work: sim_copy_grid + packing 4 bytes into u32 words (same loop as render.blood's grid upload).
    const words = new Uint32Array(Math.ceil(cells / 4));
    let copySum = 0, packSum = 0;
    for (let k = 0; k < copyIters; k++) {
      let t0 = performance.now();
      const g = sim.copyGrid();
      copySum += performance.now() - t0;
      t0 = performance.now();
      const full = cells & ~3;
      let j = 0;
      for (let i = 0; i < full; i += 4, j++) words[j] = (g[i] | (g[i + 1] << 8) | (g[i + 2] << 16) | (g[i + 3] << 24)) >>> 0;
      packSum += performance.now() - t0;
    }

    const row = {
      id: sc.id, label: sc.label, placed,
      nonAirBefore: before.nonAir, distinctBefore: before.distinct,
      nonAirAfter: after.nonAir, distinctAfter: after.distinct,
      tickAfter: sim.tick(),
      stepMs: step,
      copyGridMs: +(copySum / copyIters).toFixed(3),
      packWordsMs: +(packSum / copyIters).toFixed(3),
      wasmMemoryBytes: sim.memory.buffer.byteLength,
    };
    results.push(row);
    console.log(
      '  sim ' + sc.id.padEnd(18) + ' step(1) mean ' + step.meanMs.toFixed(2).padStart(6) + ' ms  p95 ' + step.p95Ms.toFixed(2).padStart(6)
      + ' ms  max ' + step.maxMs.toFixed(2).padStart(6) + ' ms  | copyGrid ' + row.copyGridMs.toFixed(2) + ' ms  pack ' + row.packWordsMs.toFixed(2)
      + ' ms  | nonAir ' + before.nonAir + ' (' + before.distinct + ' mats) -> ' + after.nonAir,
    );
  }

  const mem = process.memoryUsage();
  return {
    wasm: {
      path: 'web/public/sim.wasm',
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      imports: imports.length,
      exports: WebAssembly.Module.exports(module).map((e) => e.name),
    },
    dims: { w, h, d, cells },
    maxMaterialIdAccepted: maxMat,
    wasmMemoryBytes: sim.memory.buffer.byteLength,
    processMemoryMB: { rss: +(mem.rss / 1048576).toFixed(1), heapUsed: +(mem.heapUsed / 1048576).toFixed(1), external: +(mem.external / 1048576).toFixed(1) },
    warmup, runs, scenarios: results,
  };
}

// ===========================================================================
// Part 2 — WebGPU app in Chrome over CDP
// ===========================================================================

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

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); this.ws = null; }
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

const cleanup = { chrome: null, server: null, profileDir: null };
function killTree(proc) {
  if (!proc?.pid) return;
  try { spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
}
function cleanupAll() {
  killTree(cleanup.chrome); cleanup.chrome = null;
  killTree(cleanup.server); cleanup.server = null;
  if (cleanup.profileDir) { try { rmSync(cleanup.profileDir, { recursive: true, force: true }); } catch { /* chrome may hold a lock */ } cleanup.profileDir = null; }
}

async function startServer() {
  const port = 4400 + Math.floor(Math.random() * 500);
  const proc = spawn('bun', [join(ROOT, 'scripts', 'serve.mjs'), '--port', String(port)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  cleanup.server = proc;
  let out = '';
  proc.stdout.on('data', (d) => { out += String(d); });
  proc.stderr.on('data', (d) => { out += String(d); });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (m) return m[0];
    if (proc.exitCode != null) break;
    await sleep(120);
  }
  throw new Error('local server did not start: ' + out.slice(0, 300));
}

async function portBusy(port) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 400);
    await fetch('http://127.0.0.1:' + port + '/json/version', { signal: ctl.signal });
    clearTimeout(t);
    return true;
  } catch { return false; }
}

async function launchChrome({ uncapped }) {
  const exe = findBrowser();
  if (!exe) throw new Error('No Chrome/Edge found. Pass --chrome <path> or set CHROME_PATH.');
  let dbgPort = Number(opt('--cdp-port', 9340));
  if (await portBusy(dbgPort)) dbgPort = 9350 + Math.floor(Math.random() * 60);
  const profileDir = mkdtempSync(join(tmpdir(), 'elemental-perf-'));
  cleanup.profileDir = profileDir;
  const args = [
    '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + profileDir,
    '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=WebGPU',
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    '--window-size=1440,900', '--window-position=40,40',
    ...(uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
    'about:blank',
  ];
  const proc = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
  cleanup.chrome = proc;
  let target = null;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !target) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + dbgPort + '/json')).json();
      target = list.find((t) => t.type === 'page');
    } catch { /* not up yet */ }
    if (!target) await sleep(250);
  }
  if (!target) throw new Error('Chrome DevTools endpoint did not expose a page target');
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
  try { await cdp.send('Page.bringToFront'); } catch { /* optional */ }
  try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* optional */ }
  let version = '';
  try { version = (await cdp.send('Browser.getVersion')).product; } catch { /* optional */ }
  return { cdp, proc, dbgPort, exe, version, uncapped };
}

async function evaluate(cdp, js) {
  const r = await cdp.send('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true }, 60000);
  if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}

async function waitReady(cdp, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let st = null;
  while (Date.now() < deadline) {
    try {
      st = await evaluate(cdp, "(() => { const e = window.__elemental; const p = document.getElementById('error-panel'); const hidden = !p || p.hidden; return { hasEl: !!e, ready: !!(e && e.ready), bootMs: e?.bootMs ?? null, errors: (e && e.errors) || [], errorPanel: !hidden, errorText: hidden ? '' : (p.innerText || '').slice(0, 400), gpu: !!navigator.gpu }; })()");
    } catch (e) { st = { __error: String(e.message) }; }
    if (st?.ready || st?.errorPanel) break;
    await sleep(300);
  }
  if (!st?.ready) throw new Error('app did not become ready: ' + JSON.stringify(st).slice(0, 600));
  return st;
}

function sampleExpr(ms) {
  return "(async () => { const e = window.__elemental; const times = []; const t0 = performance.now(); let last = t0; await new Promise((resolve) => { function tick(now) { times.push(now - last); last = now; if (now - t0 < " + ms + ") requestAnimationFrame(tick); else resolve(); } requestAnimationFrame(tick); }); const dur = performance.now() - t0; const sorted = times.slice().sort((a, b) => a - b); const sum = times.reduce((a, b) => a + b, 0); const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0; const d = e.debug(); const heap = performance.memory ? { usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(2), totalMB: +(performance.memory.totalJSHeapSize / 1048576).toFixed(2) } : null; return { frames: times.length, durationMs: +dur.toFixed(1), fps: +(times.length / (dur / 1000)).toFixed(1), frameMs: { mean: +(sum / times.length).toFixed(2), p50: +pct(0.5).toFixed(2), p95: +pct(0.95).toFixed(2), p99: +pct(0.99).toFixed(2), max: +sorted[sorted.length - 1].toFixed(2) }, long25: times.filter((t) => t > 25).length, long50: times.filter((t) => t > 50).length, stats: { width: d.renderW, height: d.renderH, gpu: d.gpu, profile: d.profile, renderScale: d.renderScale, fxParticles: d.fxParticles, tick: d.tick, bootMs: d.bootMs }, appFps: +Number(d.fps).toFixed(1), appFrameMs: +Number(d.frameMs).toFixed(2), heap, tick: d.tick, viewport: { innerW: innerWidth, innerH: innerHeight, dpr: devicePixelRatio, canvasW: d.renderW, canvasH: d.renderH }, profile: d.profile, renderScale: d.renderScale }; })()";
}

async function sample(cdp, ms) {
  return await evaluate(cdp, sampleExpr(ms));
}

// Wait for shader-compile warmup and steady-state play before sampling.
async function settle(cdp, { minFrames = 150, minMs = 2500, maxMs = 14000 } = {}) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < maxMs) {
    last = await evaluate(cdp, "(() => { const d = window.__elemental.debug(); return { tick: d.tick, scale: d.renderScale, w: d.renderW, h: d.renderH, fps: d.fps }; })()");
    if (last.tick >= minFrames && Date.now() - t0 >= minMs) return last;
    await sleep(250);
  }
  return last;
}

// Frame intervals of the very first frames after boot (before warmup): shows the shader-compile hitch.
async function firstFrames(cdp, n = 12) {
  return await evaluate(cdp, "(async () => { const times = []; let last = performance.now(); await new Promise((res) => { let k = 0; function tick(now) { times.push(+(now - last).toFixed(1)); last = now; if (++k < " + n + ") requestAnimationFrame(tick); else res(); } requestAnimationFrame(tick); }); return { intervals: times, maxMs: Math.max(...times), totalMs: +times.reduce((a, b) => a + b, 0).toFixed(1) }; })()");
}

async function setViewport(cdp, width, height, { mobile = false, touch = false, dpr = 1 } = {}) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile, screenWidth: width, screenHeight: height });
  await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await cdp.send('Emulation.setEmitTouchEventsForMouse', touch ? { enabled: true, configuration: 'mobile' } : { enabled: false });
}

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function runWebSession({ uncapped }) {
  const base = await startServer();
  const url = base + '/';
  const chrome = await launchChrome({ uncapped });
  const { cdp } = chrome;
  const consoleErrors = [];
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error' || p.type === 'assert') consoleErrors.push((p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')); });
  cdp.on('Runtime.exceptionThrown', (p) => consoleErrors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'exception')));

  const sampleMs = QUICK ? 3000 : 6000;
  const settleMs = QUICK ? 1800 : 3200;
  const results = [];
  const record = (id, label, data, extra = {}) => {
    const row = { id, label, ...extra, ...data };
    results.push(row);
    const fm = data.frameMs;
    console.log(
      '  web ' + id.padEnd(30) + ' fps ' + String(data.fps).padStart(6) + '  frame mean ' + fm.mean.toFixed(2).padStart(6) + ' ms  p95 ' + fm.p95.toFixed(2).padStart(6)
      + '  max ' + fm.max.toFixed(2).padStart(7)
      + '  | ' + data.stats.width + 'x' + data.stats.height + ' scale ' + data.renderScale + ' profile ' + data.profile
      + '  heap ' + (data.heap ? data.heap.usedMB + 'MB' : 'n/a'),
    );
  };

  async function boot(url, { mobile = false } = {}) {
    if (mobile) {
      await cdp.send('Emulation.setUserAgentOverride', { userAgent: ANDROID_UA, platform: 'Linux armv8l' });
    } else {
      await cdp.send('Emulation.setUserAgentOverride', { userAgent: '' });
    }
    const t0 = Date.now();
    await cdp.send('Page.navigate', { url });
    const st = await waitReady(cdp);
    const wallMs = Date.now() - t0;
    const hitch = await firstFrames(cdp, 12);
    return { bootMs: st.bootMs, navToReadyMs: wallMs, firstFrames: hitch };
  }

  // --- desktop profile ---
  await setViewport(cdp, 1440, 900, { dpr: 1 });
  const bootDesktop = await boot(url);
  await settle(cdp, { minFrames: 150, minMs: settleMs });
  record('desktop-1440x900', 'Desktop profile, 1440x900, default diorama', await sample(cdp, sampleMs), { boot: bootDesktop });

  await setViewport(cdp, 1920, 1080, { dpr: 1 });
  await settle(cdp, { minFrames: 90, minMs: settleMs });
  record('desktop-1920x1080', 'Desktop profile, 1920x1080, default diorama', await sample(cdp, sampleMs));

  // Busy scene: chemistry preset (16 reaction trays, all 108 materials in the table).
  await evaluate(cdp, "(() => { const n = document.querySelector('[data-preset=\"chemistry\"]'); if (!n) return false; n.click(); return true; })()");
  await sleep(settleMs);
  record('desktop-1920x1080-chemistry', 'Desktop profile, 1920x1080, Chemistry Lab preset', await sample(cdp, sampleMs));
  await evaluate(cdp, "(() => { const n = document.querySelector('[data-preset=\"diorama\"]'); if (!n) return false; n.click(); return true; })()");
  await sleep(800);

  // --- forced mobile profile (touch + Android UA + mobile viewport, page reloaded) ---
  await setViewport(cdp, 844, 390, { mobile: true, touch: true, dpr: 2 });
  const bootMobile = await boot(url, { mobile: true });
  await settle(cdp, { minFrames: 150, minMs: settleMs });
  const mobLand = await sample(cdp, sampleMs);
  record('mobile-844x390', 'Mobile profile (forced), 844x390 landscape, dpr 2', mobLand, { boot: bootMobile });

  await setViewport(cdp, 390, 844, { mobile: true, touch: true, dpr: 2 });
  const bootPortrait = await boot(url, { mobile: true });
  await settle(cdp, { minFrames: 150, minMs: settleMs });
  record('mobile-390x844', 'Mobile profile (forced), 390x844 portrait, dpr 2', await sample(cdp, sampleMs), { boot: bootPortrait });

  // JS heap via CDP (authoritative) on the last page.
  let heapCdp = null;
  try { heapCdp = await cdp.send('Runtime.getHeapUsage'); } catch { /* optional */ }
  let metrics = null;
  try { await cdp.send('Performance.enable'); metrics = (await cdp.send('Performance.getMetrics')).metrics?.filter((m) => /Heap|Nodes|Documents|Frames/.test(m.name)) ?? null; } catch { /* optional */ }

  const info = await evaluate(cdp, "(() => { const d = window.__elemental.debug(); return { gpu: d.gpu, profile: d.profile, initError: d.initError, renderW: d.renderW, renderH: d.renderH, renderScale: d.renderScale, ua: navigator.userAgent, coarse: matchMedia('(pointer: coarse)').matches, maxTouch: navigator.maxTouchPoints }; })()");

  cdp.close();
  killTree(chrome.proc); cleanup.chrome = null;
  killTree(cleanup.server); cleanup.server = null;
  try { rmSync(cleanup.profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  cleanup.profileDir = null;

  return {
    mode: uncapped ? 'uncapped' : 'vsync',
    browser: { exe: chrome.exe, version: chrome.version, debugPort: chrome.dbgPort, uncapped },
    url, info, consoleErrors, heapCdp, metrics, scenarios: results,
  };
}

async function benchWeb() {
  const out = { vsync: null, uncapped: null };
  console.log('  [web] vsync-capped launch (shipped behaviour)');
  out.vsync = await runWebSession({ uncapped: false });
  if (!QUICK) {
    console.log('  [web] uncapped launch (--disable-frame-rate-limit, raw frame cost)');
    out.uncapped = await runWebSession({ uncapped: true });
  }
  return out;
}

// ===========================================================================
// Main
// ===========================================================================

const watchdog = setTimeout(() => {
  console.error('[perf] watchdog timeout — cleaning up');
  cleanupAll();
  process.exit(2);
}, 420000);
watchdog.unref?.();

try {
  if (!WEB_ONLY) {
    console.log('[perf] simulation benchmarks');
    report.sim = await benchSim();
  }
  if (!SIM_ONLY) {
    console.log('[perf] web benchmarks');
    report.web = await benchWeb();
  }
  report.finishedAt = new Date().toISOString();
  mkdirSync(resolve(OUT_PATH, '..'), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  console.log('[perf] wrote ' + OUT_PATH);
} catch (err) {
  console.error('[perf] failed:', err?.stack || err);
  process.exitCode = 1;
} finally {
  cleanupAll();
}
