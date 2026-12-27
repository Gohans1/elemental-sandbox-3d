// Real-browser smoke test for the 100% Blood app (app.wasm + web/host.js).
// Self-contained: starts scripts/serve.mjs on a random port, launches its own headed Chrome/Edge
// with WebGPU + remote debugging (raw CDP, no Playwright/Puppeteer/agent-browser), drives the
// desktop and mobile profiles, writes qa-output/browser-smoke.json + .md + PNG screenshots,
// then closes its browser and server.
//
//   bun tests/browser-smoke.mjs [--no-mobile] [--port 4317] [--chrome <path>]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const OUT = join(ROOT, 'qa-output');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const NO_MOBILE = flag('--no-mobile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  send(method, params = {}, timeoutMs = 30000) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, timeoutMs);
      this.pending.set(id, { res, rej, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws?.close(); } catch { /* closed */ } }
}

const cleanup = { chrome: null, server: null, profileDir: null };
function killTree(proc) {
  if (!proc?.pid) return;
  try { spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
}
function cleanupAll() {
  killTree(cleanup.chrome); cleanup.chrome = null;
  killTree(cleanup.server); cleanup.server = null;
  if (cleanup.profileDir) { try { rmSync(cleanup.profileDir, { recursive: true, force: true }); } catch { /* locked */ } cleanup.profileDir = null; }
}

async function startServer() {
  const port = Number(opt('--port', 0)) || 4400 + Math.floor(Math.random() * 500);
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

async function launchChrome() {
  const exe = findBrowser();
  if (!exe) throw new Error('No Chrome/Edge found. Pass --chrome <path> or set CHROME_PATH.');
  let dbgPort = 9360 + Math.floor(Math.random() * 60);
  const profileDir = mkdtempSync(join(tmpdir(), 'elemental-smoke-'));
  cleanup.profileDir = profileDir;
  const args = [
    '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + profileDir,
    '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-features=WebGPU',
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    '--window-size=1440,900', '--window-position=40,40',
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
  return { cdp, proc, exe };
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail) });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
}

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function main() {
  mkdirSync(OUT, { recursive: true });
  const base = await startServer();
  const url = base + '/index.html';
  const { cdp } = await launchChrome();
  const consoleErrors = [];
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error' || p.type === 'assert') consoleErrors.push((p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')); });
  cdp.on('Runtime.exceptionThrown', (p) => consoleErrors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'exception')));

  const evaluate = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, 60000);
    if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };
  const evalJson = async (expr) => JSON.parse(await evaluate('JSON.stringify(' + expr + ')'));
  const dbg = async () => evalJson('window.__elemental.debug()');
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickEl = async (selector) => {
    const rect = await evalJson('(() => { const n = document.querySelector(' + JSON.stringify(selector) + '); if (!n) return null; n.scrollIntoView({ block: "nearest", inline: "center" }); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
    if (!rect) throw new Error('missing element ' + selector);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(40);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(180);
  };
  const pressKey = async (key, code, vk) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(40);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(160);
  };
  const setViewport = async (width, height, { mobile = false, touch = false, dpr = 1 } = {}) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile, screenWidth: width, screenHeight: height });
    await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await cdp.send('Emulation.setEmitTouchEventsForMouse', touch ? { enabled: true, configuration: 'mobile' } : { enabled: false });
  };
  const waitReady = async () => {
    let st = null;
    for (let i = 0; i < 80; i++) {
      st = await evalJson('(() => { const e = window.__elemental; const p = document.getElementById("error-panel"); const hidden = !p || p.hidden; return { hasEl: !!e, ready: !!(e && e.ready), errors: (e && e.errors) || [], errorPanel: !hidden, errorText: hidden ? "" : (p.innerText || "").slice(0, 300) }; })()');
      if (st.ready || st.errorPanel) break;
      await sleep(300);
    }
    return st;
  };
  const boot = async ({ mobile = false } = {}) => {
    if (mobile) await cdp.send('Emulation.setUserAgentOverride', { userAgent: ANDROID_UA, platform: 'Linux armv8l' });
    else await cdp.send('Emulation.setUserAgentOverride', { userAgent: '' });
    await cdp.send('Page.navigate', { url });
    const st = await waitReady();
    if (st?.ready) {
      for (let i = 0; i < 80; i++) {
        const d = await dbg();
        const bootGone = await evaluate('(() => { const b = document.getElementById("boot-screen"); return !!b && b.classList.contains("is-hidden") && (b.hidden || getComputedStyle(b).display === "none"); })()');
        if (d.tick > 0 && d.fps > 0 && bootGone) break;
        await sleep(150);
      }
    }
    return st;
  };

  // ------------------------------------------------------------ desktop
  await setViewport(1440, 900, { dpr: 1 });
  const st = await boot();
  check('app reaches ready state', st?.ready, st?.ready ? 'ready' : JSON.stringify(st));
  if (st?.ready) {
    const d = await dbg();
    check('WebGPU renderer active', d.renderW > 0 && d.renderH > 0 && !!d.gpu, 'gpu=' + d.gpu + ' ' + d.renderW + 'x' + d.renderH + ' profile=' + d.profile);
    check('simulation ticking', d.tick > 0, 'tick=' + d.tick);
    check('fps reported', d.fps > 0, 'fps=' + d.fps + ' frameMs=' + d.frameMs);
    const dom = await evalJson('(() => ({ slots: document.querySelectorAll("#hotbar [data-material]").length, chips: document.querySelectorAll("#mat-filters .chip").length, presets: document.querySelectorAll("[data-preset]").length, actions: document.querySelectorAll(".dock [data-action]").length, touchActions: document.querySelectorAll("#touch-ui [data-action]").length, reactions: document.querySelectorAll("#reactions-list .reaction").length, particles: document.getElementById("hud-particles").textContent, bootHidden: document.getElementById("boot-screen").classList.contains("is-hidden"), errorHidden: document.getElementById("error-panel").hidden, selected: document.querySelector(".slot.is-selected")?.dataset.material, matName: document.getElementById("hud-material-name").textContent }))()');
    check('108 hotbar slots, 6 chips, 6 presets, 5 dock + 3 touch actions', dom.slots === 108 && dom.chips === 6 && dom.presets === 6 && dom.actions === 5 && dom.touchActions === 3, JSON.stringify({ slots: dom.slots, chips: dom.chips, presets: dom.presets, actions: dom.actions, touch: dom.touchActions }));
    check('reactions legend populated', dom.reactions >= 15, 'rows=' + dom.reactions);
    check('diorama loaded (~45866 cells)', Number(dom.particles.replace(/,/g, '')) > 40000, 'hud=' + dom.particles);
    check('boot overlay hidden, error panel hidden', dom.bootHidden && dom.errorHidden, JSON.stringify({ bootHidden: dom.bootHidden, errorHidden: dom.errorHidden }));
    check('initial selection Sand', dom.selected === '2' && dom.matName === 'Sand', JSON.stringify({ selected: dom.selected, matName: dom.matName }));

    await clickEl('#hotbar [data-material="4"]');
    let s = await evalJson('(() => ({ selected: window.__elemental.debug().selected, name: document.getElementById("hud-material-name").textContent }))()');
    check('click hotbar slot selects Lava (4)', s.selected === 4 && s.name === 'Lava', JSON.stringify(s));
    await pressKey('1', 'Digit1', 49);
    s = await evalJson('window.__elemental.debug().selected');
    check('key 1 selects Sand (2)', s === 2, 'selected=' + s);

    await clickEl('[data-preset="volcano"]');
    await sleep(400);
    s = await evalJson('(() => ({ preset: window.__elemental.debug().preset, label: document.getElementById("hud-preset").textContent }))()');
    check('preset Volcano applies', s.preset === 1 && s.label === 'Volcano', JSON.stringify(s));

    await clickEl('#btn-pause');
    const t1 = await evalJson('window.__elemental.debug().tick');
    await sleep(350);
    s = await evalJson('(() => ({ paused: window.__elemental.debug().paused, tick: window.__elemental.debug().tick }))()');
    check('pause freezes simulation', s.paused === true && s.tick === t1, JSON.stringify(s));
    await clickEl('#btn-pause');
    await sleep(350);
    s = await evalJson('(() => ({ paused: window.__elemental.debug().paused, tick: window.__elemental.debug().tick }))()');
    check('resume advances simulation', s.paused === false && s.tick > t1, JSON.stringify(s));

    await clickEl('#btn-audio');
    s = await evalJson('(() => ({ audio: window.__elemental.debug().audio, pressed: document.getElementById("btn-audio").getAttribute("aria-pressed") }))()');
    check('audio toggle on', s.audio === true && s.pressed === 'true', JSON.stringify(s));
    await clickEl('#btn-audio');

    await evaluate('(() => { const i = document.getElementById("mat-search"); i.value = "tnt"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await sleep(200);
    s = await evalJson('(() => ({ visible: [...document.querySelectorAll("#hotbar [data-material]")].filter(n => !n.hidden).length, count: document.getElementById("mat-count").textContent }))()');
    check('search filters hotbar', s.visible >= 1 && s.visible < 10 && /of 108/.test(s.count), JSON.stringify(s));
    await evaluate('(() => { const i = document.getElementById("mat-search"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await sleep(200);

    await clickEl('#mat-filters .chip[data-filter="powder"]');
    s = await evalJson('(() => ({ visible: [...document.querySelectorAll("#hotbar [data-material]")].filter(n => !n.hidden).length, active: document.querySelector("#mat-filters .chip.is-active")?.dataset.filter }))()');
    check('category chip filters hotbar', s.visible > 0 && s.visible < 108 && s.active === 'powder', JSON.stringify(s));
    await clickEl('#mat-filters .chip[data-filter="all"]');

    await clickEl('[data-action="help"]');
    s = await evalJson('(() => ({ open: !document.getElementById("help-overlay").hidden }))()');
    check('help overlay opens', s.open === true, JSON.stringify(s));
    await pressKey('Escape', 'Escape', 27);
    s = await evalJson('(() => ({ open: !document.getElementById("help-overlay").hidden }))()');
    check('Escape closes help overlay', s.open === false, JSON.stringify(s));

    await clickEl('[data-preset="diorama"]');
    await sleep(500);
    await shot('desktop-1440x900.png');

    // pointer lock + look + move + place + erase + photo
    const cx = 712, cy = 400;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(60);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(450);
    const d0 = await dbg();
    check('click canvas locks pointer', d0.locked === true, 'locked=' + d0.locked);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + 140, y: cy + 20, button: 'none' });
    await sleep(200);
    const d1 = await dbg();
    check('mouse look turns camera', Math.abs(d1.yaw - d0.yaw) > 0.05, 'yaw ' + d0.yaw + ' -> ' + d1.yaw);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
    await sleep(450);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
    await sleep(150);
    const d2 = await dbg();
    const moved = Math.hypot(d2.px - d1.px, d2.pz - d1.pz);
    check('W moves camera forward', moved > 1, 'moved=' + moved.toFixed(2));
    const p0 = await evalJson('document.getElementById("hud-particles").textContent');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(500);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(300);
    const p1 = await evalJson('document.getElementById("hud-particles").textContent');
    check('hold LMB places material', Number(p1.replace(/,/g, '')) > Number(p0.replace(/,/g, '')), p0 + ' -> ' + p1);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: -100 });
    await sleep(200);
    const d3 = await dbg();
    check('wheel changes brush size', d3.brush > d2.brush, 'brush ' + d2.brush + ' -> ' + d3.brush);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'right', clickCount: 1 });
    await sleep(400);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'right', clickCount: 1 });
    await sleep(250);
    const p2 = await evalJson('document.getElementById("hud-particles").textContent');
    check('hold RMB erases material', Number(p2.replace(/,/g, '')) < Number(p1.replace(/,/g, '')), p1 + ' -> ' + p2);
    await pressKey('Escape', 'Escape', 27);
    await sleep(300);
    check('Escape releases pointer lock', (await dbg()).locked === false, 'locked=' + (await dbg()).locked);
    await clickEl('[data-action="photo"]');
    s = { toast: '', visible: false };
    for (let i = 0; i < 25; i++) {
      s = await evalJson('(() => ({ toast: document.getElementById("hud-toast").textContent, visible: document.getElementById("hud-toast").classList.contains("is-visible") }))()');
      if (s.visible && /Screenshot saved/.test(s.toast)) break;
      await sleep(100);
    }
    check('photo action saves PNG', /Screenshot saved/.test(s.toast) && s.visible, JSON.stringify(s));

    // 1024x768 layout
    await setViewport(1024, 768, { dpr: 1 });
    await sleep(700);
    await shot('desktop-1024x768.png');
    check('1024x768 layout renders', (await dbg()).renderW > 0, 'render=' + (await dbg()).renderW + 'x' + (await dbg()).renderH);
    await setViewport(1440, 900, { dpr: 1 });
    await sleep(500);

    // ------------------------------------------------------------ mobile
    if (!NO_MOBILE) {
      await setViewport(390, 844, { mobile: true, touch: true, dpr: 2 });
      const mst = await boot({ mobile: true });
      check('mobile profile boots', mst?.ready, mst?.ready ? 'ready' : JSON.stringify(mst));
      if (mst?.ready) {
        const md = await dbg();
        check('mobile profile detected', md.profile === 1 && md.renderW > 0 && md.renderH > 0, 'profile=' + md.profile + ' render=' + md.renderW + 'x' + md.renderH + ' scale=' + md.renderScale);
        check('mobile fps reported', md.fps > 0, 'fps=' + md.fps + ' frameMs=' + md.frameMs);
        const mdom = await evalJson('(() => { const t = document.getElementById("touch-ui"); const cs = getComputedStyle(t); return { display: cs.display, vis: cs.visibility, slots: document.querySelectorAll("#hotbar [data-material]").length }; })()');
        check('touch UI visible on mobile', mdom.display !== 'none' && mdom.vis !== 'hidden' && mdom.slots === 108, JSON.stringify(mdom));
        await shot('mobile-390x844.png');

        const rectOf = async (sel) => evalJson('(() => { const n = document.querySelector(' + JSON.stringify(sel) + '); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
        const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
        const stick = await rectOf('#touch-stick');
        const md0 = await dbg();
        await touch('touchStart', [{ x: stick.x, y: stick.y, id: 1 }]);
        await sleep(80);
        await touch('touchMove', [{ x: stick.x, y: stick.y - 40, id: 1 }]);
        await sleep(120);
        const knob = await evalJson('document.getElementById("touch-knob").style.transform');
        await sleep(550);
        await touch('touchEnd', []);
        await sleep(200);
        const md1 = await dbg();
        check('touch joystick moves forward', md1.pz < md0.pz - 1 && /-40px/.test(knob), 'pz ' + md0.pz + ' -> ' + md1.pz + ' knob=' + knob);
        await touch('touchStart', [{ x: 200, y: 300, id: 2 }]);
        await sleep(60);
        await touch('touchMove', [{ x: 260, y: 310, id: 2 }]);
        await sleep(80);
        await touch('touchMove', [{ x: 320, y: 320, id: 2 }]);
        await sleep(80);
        await touch('touchEnd', []);
        await sleep(200);
        const md2 = await dbg();
        check('touch drag looks around', Math.abs(md2.yaw - md1.yaw) > 0.1, 'yaw ' + md1.yaw + ' -> ' + md2.yaw);
        const mp0 = await evalJson('document.getElementById("hud-particles").textContent');
        await touch('touchStart', [{ x: 200, y: 300, id: 3 }]);
        await sleep(60);
        await touch('touchEnd', []);
        await sleep(500);
        const mp1 = await evalJson('document.getElementById("hud-particles").textContent');
        check('tap places material', Number(mp1.replace(/,/g, '')) > Number(mp0.replace(/,/g, '')), mp0 + ' -> ' + mp1);
        const er = await rectOf('[data-action="touch-erase"]');
        await touch('touchStart', [{ x: er.x, y: er.y, id: 4 }]);
        await sleep(60);
        await touch('touchEnd', []);
        await sleep(300);
        const pressed = await evalJson('document.querySelector(\'[data-action="touch-erase"]\').getAttribute("aria-pressed")');
        await touch('touchStart', [{ x: 200, y: 300, id: 5 }]);
        await sleep(60);
        await touch('touchEnd', []);
        await sleep(500);
        const mp2 = await evalJson('document.getElementById("hud-particles").textContent');
        check('erase toggle + tap erases', pressed === 'true' && Number(mp2.replace(/,/g, '')) < Number(mp1.replace(/,/g, '')), 'pressed=' + pressed + ' ' + mp1 + ' -> ' + mp2);
      }
      await setViewport(844, 390, { mobile: true, touch: true, dpr: 2 });
      const lst = await boot({ mobile: true });
      check('mobile landscape boots', lst?.ready, lst?.ready ? 'ready' : JSON.stringify(lst));
      if (lst?.ready) {
        await sleep(1200);
        await shot('mobile-844x390.png');
        const ld = await dbg();
        check('mobile landscape renders', ld.profile === 1 && ld.renderW > 0 && ld.fps > 0, 'render=' + ld.renderW + 'x' + ld.renderH + ' fps=' + ld.fps);
      }
      await setViewport(1440, 900, { dpr: 1 });
      await cdp.send('Emulation.setUserAgentOverride', { userAgent: '' });
    }

    const errs = await evalJson('window.__elemental.errors');
    check('no runtime errors', errs.length === 0 && consoleErrors.length === 0, errs.concat(consoleErrors).slice(0, 4).join('; '));
  }

  cdp.close();
  return { url, consoleErrors };
}

let result = null;
try {
  result = await main();
} catch (err) {
  check('smoke run completed', false, String(err?.stack || err));
} finally {
  cleanupAll();
}

const failed = checks.filter((c) => !c.ok);
const report = {
  ok: failed.length === 0,
  passed: checks.length - failed.length,
  failed: failed.length,
  finishedAt: new Date().toISOString(),
  url: result?.url ?? null,
  checks,
};
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'browser-smoke.json'), JSON.stringify(report, null, 2));
const md = ['# Browser smoke — Elemental Sandbox 3D (Blood app)', '', 'Result: **' + (report.ok ? 'PASS' : 'FAIL') + '** — ' + report.passed + ' passed, ' + report.failed + ' failed.', '', ...checks.map((c) => '- ' + (c.ok ? 'PASS' : 'FAIL') + ' — ' + c.name + (c.detail ? ' — ' + c.detail : ''))].join('\n') + '\n';
writeFileSync(join(OUT, 'browser-smoke.md'), md);
console.log('\n' + (report.ok ? 'PASS' : 'FAIL') + ': ' + report.passed + ' passed, ' + report.failed + ' failed. Report: qa-output/browser-smoke.json');
process.exit(report.ok ? 0 : 1);
