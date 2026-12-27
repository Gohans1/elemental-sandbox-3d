// End-to-end browser verification for the 100% Blood app (app.wasm + web/host.js) over raw CDP.
// Usage: bun scripts/e2e.mjs [--url http://127.0.0.1:4180/index.html] [--port 9333] [--out scripts/.verify]
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i > -1 && argv[i + 1] ? argv[i + 1] : fallback; };
const URL_ = opt('--url', 'http://127.0.0.1:4180/index.html');
const PORT = Number(opt('--port', process.env.CDP_PORT || 9333));
const OUT = resolve(root, opt('--out', 'scripts/.verify'));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail: String(detail) }); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : '')); };

async function connect() {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json();
  const t = list.find((x) => x.type === 'page') || list[0];
  if (!t) throw new Error('no page target on port ' + PORT);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
    else if (m.method) events.push(m);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  return { ws, send, events };
}

const c = await connect();
const evaluate = async (expr) => {
  const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};
const evalJson = async (expr) => JSON.parse(await evaluate('JSON.stringify(' + expr + ')'));
const clickEl = async (selector) => {
  const rect = await evalJson('(() => { const n = document.querySelector(' + JSON.stringify(selector) + '); if (!n) return null; n.scrollIntoView({ block: "nearest", inline: "center" }); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  if (!rect) throw new Error('missing element ' + selector);
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await sleep(40);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await sleep(160);
};
const pressKey = async (key, code, vk) => {
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(40);
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(160);
};
const shot = async (name) => {
  const r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const p = resolve(OUT, name);
  writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
};

try {
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Page.bringToFront');
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  try { await c.send('Page.setWebLifecycleState', { state: 'active' }); } catch {}
  await c.send('Page.navigate', { url: URL_ });
  await sleep(1500);

  let boot = null;
  for (let i = 0; i < 60; i++) {
    boot = await evalJson('(() => { const e = window.__elemental; const p = document.getElementById("error-panel"); return { exists: !!e, ready: !!(e && e.ready), errors: (e && e.errors) || [], errorPanel: !!(p && !p.hidden), detail: (document.getElementById("error-detail") || {}).textContent || "", bootHidden: !!document.querySelector("#boot-screen.is-hidden") }; })()');
    if (boot.exists && (boot.ready || boot.errorPanel)) break;
    await sleep(400);
  }
  check('window.__elemental exposed', boot?.exists, JSON.stringify(boot));
  check('app reaches ready state', boot?.ready, boot?.ready ? 'ready' : 'error: ' + (boot?.detail || boot?.errors?.join('; ') || 'timeout'));
  await sleep(900);

  if (boot?.ready) {
    const dbg = await evaluate('window.__elemental.debug()');
    console.log('[e2e] debug', JSON.stringify(dbg));
    check('WebGPU renderer active', dbg && dbg.renderW > 0 && dbg.renderH > 0 && !!dbg.gpu, 'gpu=' + (dbg && dbg.gpu) + ' ' + (dbg && dbg.renderW) + 'x' + (dbg && dbg.renderH) + ' profile=' + (dbg && dbg.profile));
    check('simulation ticking', dbg && dbg.tick > 0, 'tick=' + (dbg && dbg.tick));
    check('diorama loaded (~45866 cells)', dbg && dbg.fxParticles >= 0 && (await evalJson('(() => { const n = document.getElementById("hud-particles"); return { text: n ? n.textContent : "" }; })()')).text.replace(/,/g, '') > 40000, 'hud=' + (await evalJson('document.getElementById("hud-particles").textContent')));
    check('fps reported', dbg && dbg.fps > 0, 'fps=' + (dbg && dbg.fps) + ' frameMs=' + (dbg && dbg.frameMs));

    const dom = await evalJson('(() => ({ slots: document.querySelectorAll("#hotbar [data-material]").length, chips: document.querySelectorAll("#mat-filters .chip").length, presets: document.querySelectorAll("[data-preset]").length, actions: document.querySelectorAll(".dock [data-action]").length, touchActions: document.querySelectorAll("#touch-ui [data-action]").length, reactions: document.querySelectorAll("#reactions-list .reaction").length, hotScroll: (() => { const h = document.getElementById("hotbar"); return h.scrollWidth > h.clientWidth + 1; })(), bootHidden: document.getElementById("boot-screen").classList.contains("is-hidden"), errorHidden: document.getElementById("error-panel").hidden, selected: [...document.querySelectorAll(".slot.is-selected")].map(n => n.dataset.material), matName: document.getElementById("hud-material-name").textContent, presetName: document.getElementById("hud-preset").textContent, legend: document.getElementById("reactions-list").textContent }))()');
    check('108 hotbar slots, 6 chips, 6 presets, 5 dock + 3 touch actions', dom.slots === 108 && dom.chips === 6 && dom.presets === 6 && dom.actions === 5 && dom.touchActions === 3, JSON.stringify({ slots: dom.slots, chips: dom.chips, presets: dom.presets, actions: dom.actions, touch: dom.touchActions }));
    check('reactions legend accurate', dom.reactions >= 15 && /Gunpowder \+ Fire/.test(dom.legend) && !/Uranium \+ Water/.test(dom.legend), 'rows=' + dom.reactions);
    check('hotbar scrolls horizontally', dom.hotScroll === true, 'hotScroll=' + dom.hotScroll);
    check('boot overlay hidden, error panel hidden', dom.bootHidden && dom.errorHidden, JSON.stringify({ bootHidden: dom.bootHidden, errorHidden: dom.errorHidden }));
    check('initial selection Sand', dom.selected.includes('2') && dom.matName === 'Sand', JSON.stringify({ selected: dom.selected, matName: dom.matName }));

    await clickEl('#hotbar [data-material="4"]');
    let s = await evalJson('(() => ({ selected: window.__elemental.debug().selected, slot: document.querySelector(".slot.is-selected")?.dataset.material, name: document.getElementById("hud-material-name").textContent, id: document.getElementById("hud-material").textContent }))()');
    check('click hotbar slot selects Lava (4)', s.selected === 4 && s.slot === '4' && s.name === 'Lava' && s.id === '4', JSON.stringify(s));

    await pressKey('1', 'Digit1', 49);
    s = await evalJson('window.__elemental.debug().selected');
    check('key 1 selects Sand (2)', s === 2, 'selected=' + s);

    await clickEl('[data-preset="volcano"]');
    await sleep(400);
    s = await evalJson('(() => ({ preset: window.__elemental.debug().preset, label: document.getElementById("hud-preset").textContent, active: document.querySelector("[data-preset].is-active")?.dataset.preset, particles: document.getElementById("hud-particles").textContent }))()');
    check('preset Volcano applies', s.preset === 1 && s.label === 'Volcano' && s.active === 'volcano', JSON.stringify(s));

    await clickEl('#btn-pause');
    const t1 = await evalJson('window.__elemental.debug().tick');
    await sleep(350);
    s = await evalJson('(() => ({ paused: window.__elemental.debug().paused, body: document.body.classList.contains("is-paused"), pressed: document.getElementById("btn-pause").getAttribute("aria-pressed"), tick: window.__elemental.debug().tick }))()');
    check('pause freezes simulation', s.paused === true && s.body === true && s.pressed === 'true' && s.tick === t1, JSON.stringify(s));
    await clickEl('#btn-pause');
    await sleep(350);
    s = await evalJson('(() => ({ paused: window.__elemental.debug().paused, tick: window.__elemental.debug().tick }))()');
    check('resume advances simulation', s.paused === false && s.tick > t1, JSON.stringify(s));

    await clickEl('#btn-audio');
    s = await evalJson('(() => ({ audio: window.__elemental.debug().audio, pressed: document.getElementById("btn-audio").getAttribute("aria-pressed"), active: document.getElementById("btn-audio").classList.contains("is-active") }))()');
    check('audio toggle on', s.audio === true && s.pressed === 'true' && s.active === true, JSON.stringify(s));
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
    const p = await shot('blood-main.png');
    console.log('[e2e] screenshot', p);
    const errs = await evalJson('window.__elemental.errors');
    check('no runtime errors', errs.length === 0, errs.join('; '));
  }
} catch (err) {
  check('e2e run completed', false, String(err?.stack || err));
} finally {
  c.ws.close();
}
const failed = checks.filter((x) => !x.ok);
console.log('\n[e2e] ' + (checks.length - failed.length) + '/' + checks.length + ' checks passed');
process.exit(failed.length ? 1 : 0);
