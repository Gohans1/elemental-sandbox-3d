// Elemental Sandbox 3D — thin browser host shim for app.wasm (docs/HOST_ABI.md).
// Implements the env imports (raw WebGPU calls, DOM mutations/events, WebAudio PCM output,
// rAF, wasm loading). All game logic lives in Blood (app/src/*.blood).
(async function () {
  'use strict';

  const canvas = document.getElementById('game-canvas');
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  let ex = null;
  let memory = null;
  let appHandle = 0n;

  // ---------------------------------------------------------------- helpers
  function bytesView(ptr, len) {
    return new Uint8Array(memory.buffer, ptr >>> 0, len >>> 0);
  }
  function readStr(ptr, len) {
    return decoder.decode(bytesView(ptr, len));
  }
  function writeStr(ptr, cap, str) {
    const src = encoder.encode(str);
    const n = Math.min(src.length, cap >>> 0);
    if (n > 0) bytesView(ptr, n).set(src.subarray(0, n));
    return n;
  }
  function writeF32(ptr, values) {
    const out = new Float32Array(memory.buffer, ptr >>> 0, values.length);
    for (let i = 0; i < values.length; i++) out[i] = values[i];
  }

  // Handle tables: index 0 is always null so 0 means "none".
  function makeTable() { return [null]; }
  function addHandle(table, obj) { table.push(obj); return table.length - 1; }
  function getHandle(table, id) { return table[id >>> 0] || null; }
  function dropHandle(table, id) {
    const i = id >>> 0;
    const obj = table[i] || null;
    if (i > 0 && i < table.length) table[i] = null;
    return obj;
  }

  const elHandles = new Map();
  const elTable = makeTable();
  function elHandle(el) {
    if (!el) return 0;
    let id = elHandles.get(el);
    if (!id) { id = addHandle(elTable, el); elHandles.set(el, id); }
    return id;
  }
  function getEl(id) { return getHandle(elTable, id); }
  const listTable = makeTable();
  const bufTable = makeTable();
  const texTable = makeTable();
  const viewTable = makeTable();
  const samplerTable = makeTable();
  const bglTable = makeTable();
  const plTable = makeTable();
  const pipelineTable = makeTable();
  const bgTable = makeTable();
  const shaderTable = makeTable();

  // ---------------------------------------------------------------- WebGPU state
  let adapter = null;
  let device = null;
  let context = null;
  let swapFormat = 'bgra8unorm';
  let adapterInfo = '';
  let gpuLost = 0;
  let gpuLostMsg = '';
  let lastError = '';
  let currentEncoder = null;
  let currentPass = null;
  let submittedDone = false;

  function formatOf(code) {
    if (code === 1) return 'rgba8unorm';
    if (code === 2) return 'rgba16float';
    return swapFormat;
  }

  async function initGpu() {
    if (!navigator.gpu) return 1;
    try {
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 2; }
    if (!adapter) return 2;
    try {
      device = await adapter.requestDevice({ label: 'elemental-renderer' });
    } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 3; }
    context = canvas.getContext('webgpu');
    if (!context) return 4;
    swapFormat = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format: swapFormat, alphaMode: 'opaque' });
    let info = adapter.info || null;
    if (!info && typeof adapter.requestAdapterInfo === 'function') {
      try { info = await adapter.requestAdapterInfo(); } catch { info = null; }
    }
    if (info) {
      adapterInfo = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ');
    }
    device.lost.then((i) => { gpuLost = 1; gpuLostMsg = i?.message || String(i?.reason ?? 'unknown'); });
    device.addEventListener?.('uncapturederror', (ev) => { lastError = ev.error?.message || String(ev.error); console.error('[wgpu uncaptured]', lastError); });
    return 0;
  }

  // ---------------------------------------------------------------- audio state
  let audioCtx = null;
  let audioMaster = null;
  let audioEnabled = false;
  let audioNext = 0;
  let lastMeasure = [0, 0, 0, 0];
  let swapViewSlot = 0;
  let pipelinesPending = 0;
  let pipelinesFailed = false;

  // ---------------------------------------------------------------- DOM event mapping
  const KEY_CODES = {
    KeyW: 1, KeyA: 2, KeyS: 3, KeyD: 4, ArrowUp: 5, ArrowDown: 6, ArrowLeft: 7, ArrowRight: 8,
    Space: 9, KeyC: 10, ControlLeft: 11, ControlRight: 12, ShiftLeft: 13, ShiftRight: 14,
    Escape: 15, BracketLeft: 16, BracketRight: 17, Enter: 18, Tab: 19,
    Digit1: 20, Digit2: 21, Digit3: 22, Digit4: 23, Digit5: 24, Digit6: 25, Digit7: 26, Digit8: 27, Digit9: 28,
    KeyR: 30, KeyP: 31, KeyH: 32, KeyM: 33, KeyE: 34, KeyQ: 35,
  };
  function keyCode(code) { return KEY_CODES[code] || 0; }
  function ptype(ev) { return ev.pointerType === 'touch' ? 1 : ev.pointerType === 'pen' ? 2 : 0; }

  function sendEvent(kind, a, b, c, d, e, f) {
    if (!ex || !appHandle) return;
    ex.app_event(appHandle, kind, +a || 0, +b || 0, +c || 0, +d || 0, +e || 0, +f || 0);
  }

  // ---------------------------------------------------------------- env imports
  const env = {
    // ---- WebGPU
    wgpu_format() { return 0; },
    wgpu_info(out, cap) { return writeStr(out, cap, adapterInfo); },
    wgpu_create_shader(ptr, len) {
      try {
        const mod = device.createShaderModule({ label: 'shader', code: readStr(ptr, len) });
        return addHandle(shaderTable, mod);
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); console.error('[wgpu shader]', lastError); return 0; }
    },
    wgpu_create_buffer(size, usage) {
      try {
        const buf = device.createBuffer({ size: Math.max(16, size >>> 0), usage: usage >>> 0 });
        return addHandle(bufTable, buf);
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_texture(w, h, format, usage) {
      try {
        const tex = device.createTexture({ size: [Math.max(1, w | 0), Math.max(1, h | 0)], format: formatOf(format), usage: usage >>> 0 });
        return addHandle(texTable, tex);
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_view(tex) {
      const t = getHandle(texTable, tex);
      if (!t) return 0;
      try { return addHandle(viewTable, t.createView()); } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_sampler(mag, min, addrU, addrV) {
      try {
        const s = device.createSampler({
          magFilter: mag ? 'linear' : 'nearest',
          minFilter: min ? 'linear' : 'nearest',
          addressModeU: addrU ? 'repeat' : 'clamp-to-edge',
          addressModeV: addrV ? 'repeat' : 'clamp-to-edge',
        });
        return addHandle(samplerTable, s);
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_bgl(entriesPtr, len) {
      try {
        const count = (len >>> 0) / 4 | 0;
        const raw = new Uint32Array(memory.buffer, entriesPtr >>> 0, len >>> 0);
        const entries = [];
        for (let i = 0; i < count; i++) {
          const o = i * 4;
          const binding = raw[o], visibility = raw[o + 1], kind = raw[o + 2];
          if (kind === 0) entries.push({ binding, visibility, buffer: { type: 'uniform' } });
          else if (kind === 1) entries.push({ binding, visibility, buffer: { type: 'read-only-storage' } });
          else if (kind === 2) entries.push({ binding, visibility, buffer: { type: 'storage' } });
          else if (kind === 3) entries.push({ binding, visibility, texture: { sampleType: 'float' } });
          else entries.push({ binding, visibility, sampler: { type: 'filtering' } });
        }
        return addHandle(bglTable, device.createBindGroupLayout({ entries }));
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); console.error('[wgpu bgl]', lastError); return 0; }
    },
    wgpu_create_pl(bglPtr, len) {
      try {
        const raw = new Uint32Array(memory.buffer, bglPtr >>> 0, len >>> 0);
        const layouts = [];
        for (let i = 0; i < len; i++) { const l = getHandle(bglTable, raw[i]); if (l) layouts.push(l); }
        return addHandle(plTable, device.createPipelineLayout({ bindGroupLayouts: layouts }));
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_pipeline(shader, vsPtr, vsLen, fsPtr, fsLen, layout, format, blend, cull) {
      try {
        const mod = getHandle(shaderTable, shader);
        const pl = getHandle(plTable, layout);
        if (!mod || !pl) return 0;
        const blendDesc = blend === 1
          ? { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } }
          : blend === 2
            ? { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } }
            : undefined;
        const target = { format: formatOf(format) };
        if (blendDesc) target.blend = blendDesc;
        const desc = {
          layout: pl,
          vertex: { module: mod, entryPoint: readStr(vsPtr, vsLen) },
          fragment: { module: mod, entryPoint: readStr(fsPtr, fsLen), targets: [target] },
          primitive: { topology: 'triangle-list', cullMode: cull === 1 ? 'back' : cull === 2 ? 'front' : 'none' },
        };
        const handle = addHandle(pipelineTable, null);
        pipelinesPending += 1;
        device.createRenderPipelineAsync(desc).then((pipe) => {
          pipelineTable[handle] = pipe;
          pipelinesPending -= 1;
        }).catch((err) => {
          lastError = String(err?.message || err);
          console.error('[wgpu pipeline]', lastError);
          pipelinesFailed = true;
          pipelinesPending -= 1;
        });
        return handle;
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); return 0; }
    },
    wgpu_create_bg(layout, entriesPtr, len) {
      try {
        const pl = getHandle(bglTable, layout);
        if (!pl) return 0;
        const count = (len >>> 0) / 3 | 0;
        const raw = new Uint32Array(memory.buffer, entriesPtr >>> 0, len >>> 0);
        const entries = [];
        for (let i = 0; i < count; i++) {
          const o = i * 3;
          const binding = raw[o], kind = raw[o + 1], handle = raw[o + 2];
          if (kind === 0) { const b = getHandle(bufTable, handle); if (b) entries.push({ binding, resource: { buffer: b } }); }
          else if (kind === 1) { const v = getHandle(viewTable, handle); if (v) entries.push({ binding, resource: v }); }
          else { const s = getHandle(samplerTable, handle); if (s) entries.push({ binding, resource: s }); }
        }
        return addHandle(bgTable, device.createBindGroup({ layout: pl, entries }));
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); console.error('[wgpu bg]', lastError); return 0; }
    },
    wgpu_write_buffer(buf, offset, ptr, len) {
      const b = getHandle(bufTable, buf);
      if (!b) return;
      device.queue.writeBuffer(b, offset >>> 0, bytesView(ptr, len));
    },
    wgpu_write_buffer_f32(buf, offset, ptr, len) {
      const b = getHandle(bufTable, buf);
      if (!b) return;
      device.queue.writeBuffer(b, offset >>> 0, new Float32Array(memory.buffer, ptr >>> 0, len >>> 0));
    },
    wgpu_write_buffer_u32(buf, offset, ptr, len) {
      const b = getHandle(bufTable, buf);
      if (!b) return;
      device.queue.writeBuffer(b, offset >>> 0, new Uint32Array(memory.buffer, ptr >>> 0, len >>> 0));
    },
    wgpu_write_texture(tex, ptr, len, bytesPerRow, w, h) {
      const t = getHandle(texTable, tex);
      if (!t) return;
      device.queue.writeTexture({ texture: t }, bytesView(ptr, len), { bytesPerRow: bytesPerRow >>> 0 }, [w >>> 0, h >>> 0]);
    },
    wgpu_begin_frame() {
      try {
        currentEncoder = device.createCommandEncoder({ label: 'frame' });
        const tex = context.getCurrentTexture();
        if (!swapViewSlot) swapViewSlot = addHandle(viewTable, null);
        viewTable[swapViewSlot] = tex.createView();
        return swapViewSlot;
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); currentEncoder = null; return 0; }
    },
    wgpu_begin_pass(target, loadOp, r, g, b, a) {
      const view = getHandle(viewTable, target);
      if (!view || !currentEncoder) return;
      try {
        currentPass = currentEncoder.beginRenderPass({
          colorAttachments: [{
            view,
            loadOp: loadOp ? 'load' : 'clear',
            storeOp: 'store',
            clearValue: { r, g, b, a },
          }],
        });
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); currentPass = null; }
    },
    wgpu_set_pipeline(pipeline) {
      const p = getHandle(pipelineTable, pipeline);
      if (currentPass && p) currentPass.setPipeline(p);
    },
    wgpu_set_bind_group(index, bg) {
      const g = getHandle(bgTable, bg);
      if (currentPass && g) currentPass.setBindGroup(index >>> 0, g);
    },
    wgpu_draw(vertexCount, instanceCount) {
      if (currentPass) currentPass.draw(vertexCount >>> 0, Math.max(1, instanceCount >>> 0));
    },
    wgpu_end_pass() {
      if (currentPass) { currentPass.end(); currentPass = null; }
    },
    wgpu_submit() {
      if (!currentEncoder) return;
      const enc = currentEncoder;
      currentEncoder = null;
      try {
        device.queue.submit([enc.finish()]);
        submittedDone = false;
        device.queue.onSubmittedWorkDone().then(() => { submittedDone = true; }).catch(() => {});
      } catch (err) { lastError = String(err?.message || err); console.error('[wgpu catch]', lastError); }
    },
    wgpu_on_submitted() { return submittedDone ? 1 : 0; },
    wgpu_pipelines_ready() { if (pipelinesPending > 0) return 0; return pipelinesFailed ? 2 : 1; },
    wgpu_take_error(out, cap) {
      const msg = lastError;
      lastError = '';
      return msg ? writeStr(out, cap, msg) : 0;
    },
    wgpu_lost() { return gpuLost; },
    wgpu_lost_msg(out, cap) { return gpuLostMsg ? writeStr(out, cap, gpuLostMsg) : 0; },
    wgpu_destroy_buffer(h) { dropHandle(bufTable, h)?.destroy?.(); },
    wgpu_destroy_texture(h) { dropHandle(texTable, h)?.destroy?.(); },
    wgpu_destroy_view(h) { dropHandle(viewTable, h); },
    wgpu_destroy_pipeline(h) { dropHandle(pipelineTable, h); },
    wgpu_destroy_bg(h) { dropHandle(bgTable, h); },
    wgpu_destroy_bgl(h) { dropHandle(bglTable, h); },
    wgpu_destroy_pl(h) { dropHandle(plTable, h); },
    wgpu_destroy_shader(h) { dropHandle(shaderTable, h); },
    wgpu_destroy_sampler(h) { dropHandle(samplerTable, h); },
    wgpu_canvas_size(w, h) { canvas.width = Math.max(1, w | 0); canvas.height = Math.max(1, h | 0); },
    wgpu_destroy() {
      try { context?.unconfigure?.(); } catch {}
      try { device?.destroy?.(); } catch {}
    },

    // ---- DOM
    dom_el(idPtr, idLen) { return elHandle(document.getElementById(readStr(idPtr, idLen))); },
    dom_create(tagPtr, tagLen, parent, before) {
      const el = document.createElement(readStr(tagPtr, tagLen));
      const p = getEl(parent);
      if (p) {
        const b = getEl(before);
        if (b) p.insertBefore(el, b); else p.appendChild(el);
      }
      return elHandle(el);
    },
    dom_remove(el) { const n = getEl(el); if (n) { elHandles.delete(n); n.remove?.(); } dropHandle(elTable, el); },
    dom_clear(el) { getEl(el)?.replaceChildren?.(); },
    dom_set_text(el, ptr, len) { const n = getEl(el); if (n) n.textContent = readStr(ptr, len); },
    dom_set_html(el, ptr, len) { const n = getEl(el); if (n) n.innerHTML = readStr(ptr, len); },
    dom_set_class(el, namePtr, nameLen, on) { getEl(el)?.classList?.toggle(readStr(namePtr, nameLen), !!on); },
    dom_set_attr(el, namePtr, nameLen, valPtr, valLen) { getEl(el)?.setAttribute?.(readStr(namePtr, nameLen), readStr(valPtr, valLen)); },
    dom_set_style(el, propPtr, propLen, valPtr, valLen) { getEl(el)?.style?.setProperty?.(readStr(propPtr, propLen), readStr(valPtr, valLen)); },
    dom_set_hidden(el, hidden) { const n = getEl(el); if (n) n.hidden = !!hidden; },
    dom_set_value(el, ptr, len) { const n = getEl(el); if (n) n.value = readStr(ptr, len); },
    dom_get_value(el, out, cap) { const n = getEl(el); return n ? writeStr(out, cap, String(n.value ?? '')) : 0; },
    dom_get_data(el, keyPtr, keyLen, out, cap) {
      const n = getEl(el);
      if (!n) return 0;
      const v = n.dataset?.[readStr(keyPtr, keyLen)];
      return v == null ? 0 : writeStr(out, cap, String(v));
    },
    dom_set_data(el, keyPtr, keyLen, valPtr, valLen) {
      const n = getEl(el);
      if (n) n.dataset[readStr(keyPtr, keyLen)] = readStr(valPtr, valLen);
    },
    dom_closest(el, selPtr, selLen) { return elHandle(getEl(el)?.closest?.(readStr(selPtr, selLen))); },
    dom_query(selPtr, selLen) { return elHandle(document.querySelector(readStr(selPtr, selLen))); },
    dom_query_all(selPtr, selLen) {
      const list = Array.from(document.querySelectorAll(readStr(selPtr, selLen)));
      return addHandle(listTable, list);
    },
    dom_list_len(list) { const l = getHandle(listTable, list); return l ? l.length : 0; },
    dom_list_get(list, i) { const l = getHandle(listTable, list); return l ? elHandle(l[i >>> 0]) : 0; },
    dom_list_free(list) { dropHandle(listTable, list); },
    dom_listen(el, eventPtr, eventLen, kind, flags) {
      const n = getEl(el);
      if (!n) return;
      const event = readStr(eventPtr, eventLen);
      const opts = { passive: !(flags & 2) };
      n.addEventListener(event, (ev) => {
        if (flags & 1) ev.preventDefault();
        if (flags & 4) {
          if (event === 'pointerdown') { try { n.setPointerCapture(ev.pointerId); } catch {} }
          if (event === 'pointerup' || event === 'pointercancel') { try { n.releasePointerCapture(ev.pointerId); } catch {} }
        }
        if (!ex || !appHandle) return;
        let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
        switch (kind) {
          case 1: case 2: case 3: case 4: case 20: case 21: case 22: case 23: case 24:
            a = ev.clientX; b = ev.clientY; c = ev.button || 0; d = ev.buttons || 0; e = ptype(ev); f = ev.pointerId || 0; break;
          case 5: a = ev.clientX; b = ev.clientY; c = ev.button || 0; d = ev.buttons || 0; break;
          case 6: a = ev.movementX || 0; b = ev.movementY || 0; c = ev.clientX; d = ev.clientY; break;
          case 7: a = ev.clientX; b = ev.clientY; c = ev.button || 0; d = ev.buttons || 0; break;
          case 8: a = ev.deltaY; b = ev.deltaX; c = ev.deltaMode; break;
          case 9: case 10: {
            a = keyCode(ev.code);
            b = (ev.ctrlKey ? 1 : 0) | (ev.shiftKey ? 2 : 0) | (ev.altKey ? 4 : 0) | (ev.metaKey ? 8 : 0);
            c = ev.repeat ? 1 : 0;
            d = (ev.key && ev.key.length === 1) ? ev.key.charCodeAt(0) : 0;
            if (kind === 9) {
              const t = ev.target;
              const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
              if (typing && a !== 15 && a !== 18) return;
              if ((ev.code === 'Space' || ev.code.startsWith('Arrow')) && !typing) ev.preventDefault();
            }
            break;
          }
          case 11: case 12: a = elHandle(ev.target); break;
          case 13: a = window.innerWidth; b = window.innerHeight; c = window.devicePixelRatio || 1; break;
          case 14: a = document.pointerLockElement === canvas ? 1 : 0; break;
          case 15: a = document.hidden ? 1 : 0; break;
          case 16: break;
          default: break;
        }
        try {
          ex.app_event(appHandle, kind, +a || 0, +b || 0, +c || 0, +d || 0, +e || 0, +f || 0);
        } catch (err) { hostCrash(err); }
      }, opts);
    },
    dom_focus(el) { try { getEl(el)?.focus?.({ preventScroll: true }); } catch {} },
    dom_blur(el) { getEl(el)?.blur?.(); },
    dom_scroll_left(el, x) { const n = getEl(el); if (n) n.scrollLeft = x >>> 0; },
    dom_measure(el) {
      const n = getEl(el);
      const r = n ? n.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      lastMeasure = [r.left, r.top, r.width, r.height];
      return 1;
    },
    dom_measure_get(i) { return lastMeasure[i >>> 0] || 0; },
    dom_body_class(ptr, len, on) { document.body.classList.toggle(readStr(ptr, len), !!on); },
    dom_pointer_lock(on) {
      try {
        if (on) { const p = canvas.requestPointerLock?.(); if (p && p.catch) p.catch(() => {}); }
        else document.exitPointerLock?.();
      } catch {}
    },
    dom_pointer_locked() { return document.pointerLockElement === canvas ? 1 : 0; },
    dom_canvas_to_blob() {
      const finish = (ok) => { if (ex && appHandle) { try { ex.app_photo_result(appHandle, ok ? 1 : 0); } catch (err) { hostCrash(err); } } };
      try {
        canvas.toBlob((blob) => {
          if (!blob) { finish(false); return; }
          try {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            a.href = url; a.download = 'elemental-sandbox-' + stamp + '.png';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            finish(true);
          } catch { finish(false); }
        }, 'image/png');
      } catch { finish(false); }
    },
    dom_reload() { location.reload(); },
    dom_set_timeout(ms, kind) {
      setTimeout(() => sendEvent(kind, 0, 0, 0, 0, 0, 0), ms >>> 0);
    },
    dom_raf() {
      requestAnimationFrame((now) => {
        if (!ex || !appHandle) return;
        try { const r = ex.app_frame(appHandle, now); if (r === 1 && window.__elemental && !window.__elemental.ready) window.__elemental.ready = true; } catch (err) { hostCrash(err); }
      });
    },
    dom_viewport(i) {
      const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      const uaMobile = navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(navigator.userAgent || '');
      const sw = (typeof screen !== 'undefined' && screen.width) || 9999;
      const sh = (typeof screen !== 'undefined' && screen.height) || 9999;
      const v = [
        window.innerWidth, window.innerHeight, window.devicePixelRatio || 1,
        coarse ? 1 : 0, navigator.maxTouchPoints || 0, reduced ? 1 : 0,
        uaMobile ? 1 : 0, Math.min(sw, sh) <= 900 ? 1 : 0,
      ];
      return v[i >>> 0] || 0;
    },
    dom_canvas() { return elHandle(canvas); },
    dom_document() { return elHandle(document); },
    dom_window() { return elHandle(window); },

    // ---- Audio
    audio_unlock() {
      try {
        if (!audioCtx) {
          const Ctor = window.AudioContext || window.webkitAudioContext;
          if (!Ctor) return 0;
          audioCtx = new Ctor();
          audioMaster = audioCtx.createGain();
          audioMaster.gain.value = audioEnabled ? 0.5 : 0;
          audioMaster.connect(audioCtx.destination);
          audioNext = audioCtx.currentTime;
        }
        audioCtx.resume?.();
        return audioCtx.sampleRate | 0;
      } catch { return 0; }
    },
    audio_set_enabled(on) {
      audioEnabled = !!on;
      if (audioMaster && audioCtx) {
        try { audioMaster.gain.setTargetAtTime(audioEnabled ? 0.5 : 0, audioCtx.currentTime, 0.02); }
        catch { audioMaster.gain.value = audioEnabled ? 0.5 : 0; }
      }
    },
    audio_submit(ptr, frames, channels) {
      if (!audioCtx || !audioMaster) return;
      const n = frames >>> 0;
      const ch = Math.max(1, channels >>> 0);
      if (n === 0) return;
      try {
        const data = new Float32Array(memory.buffer, ptr >>> 0, n * ch);
        const buf = audioCtx.createBuffer(ch, n, audioCtx.sampleRate);
        for (let c = 0; c < ch; c++) buf.copyToChannel(data.subarray(c * n, (c + 1) * n), c);
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        src.connect(audioMaster);
        const now = audioCtx.currentTime;
        if (audioNext < now || audioNext > now + 0.5) audioNext = now + 0.02;
        src.start(audioNext);
        audioNext += n / audioCtx.sampleRate;
      } catch {}
    },
    audio_state() {
      if (!audioCtx) return 0;
      if (audioCtx.state === 'running') return 2;
      if (audioCtx.state === 'suspended') return 1;
      return 3;
    },

    // ---- Misc
    host_now_ms() { return performance.now(); },
    host_log(level, ptr, len) {
      const msg = readStr(ptr, len);
      if (level === 2) console.error('[app]', msg);
      else if (level === 1) console.warn('[app]', msg);
      else console.log('[app]', msg);
    },
    host_storage_get(keyPtr, keyLen, out, cap) {
      try {
        const v = localStorage.getItem(readStr(keyPtr, keyLen));
        return v == null ? 0 : writeStr(out, cap, v);
      } catch { return 0; }
    },
    host_storage_set(keyPtr, keyLen, valPtr, valLen) {
      try { localStorage.setItem(readStr(keyPtr, keyLen), readStr(valPtr, valLen)); } catch {}
    },
  };

  // ---------------------------------------------------------------- host fallback error panel
  function hostFail(badge, title, message, detail) {
    const set = (id, text) => { const n = document.getElementById(id); if (n) { n.textContent = text; n.hidden = !text; } };
    set('error-badge', badge);
    set('error-title', title);
    set('error-message', message);
    set('error-detail', detail);
    const p = document.getElementById('error-panel');
    if (p) p.hidden = false;
    const b = document.getElementById('boot-screen');
    if (b) b.classList.add('is-hidden');
  }
  let crashed = false;
  function hostCrash(err) {
    if (crashed) return;
    crashed = true;
    console.error('[elemental] host crash:', err);
    if (window.__elemental) window.__elemental.errors.push(String(err?.message ?? err));
    hostFail('Startup failed', 'The sandbox could not start', 'An unexpected error interrupted the app.', String(err?.message ?? err));
  }

  // ---------------------------------------------------------------- debug bridge (tests / console)
  window.__elemental = {
    host: true,
    ready: false,
    errors: [],
    debug() {
      if (!ex || !appHandle || typeof ex.app_debug_json !== 'function') return null;
      const cap = 8192;
      const ptr = ex.blood_alloc ? ex.blood_alloc(cap, 8) >>> 0 : 0;
      if (!ptr) return null;
      let out = null;
      try {
        const n = ex.app_debug_json(appHandle, ptr, cap) >>> 0;
        out = JSON.parse(readStr(ptr, n));
      } catch (err) { out = { error: String(err?.message ?? err) }; }
      try { if (ex.blood_free) ex.blood_free(ptr); } catch { /* ignore */ }
      return out;
    },
  };

  // ---------------------------------------------------------------- boot
  try {
    const res = await fetch('./public/app.wasm', { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to fetch ./public/app.wasm: HTTP ' + res.status);
    const bytes = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, { env });
    ex = instance.exports;
    memory = ex.memory;
    if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors();
    const gpuStatus = await initGpu();
    const seed = 0xE1E3E17A;
    appHandle = ex.app_boot(seed >>> 0, gpuStatus >>> 0);
    if (!appHandle) {
      hostFail('Startup failed', 'The sandbox could not start', 'app_boot returned no state.', lastError || '');
    }
  } catch (err) {
    console.error('[elemental] boot failed:', err);
    hostFail('Startup failed', 'The sandbox could not start', 'app.wasm could not be loaded or initialized.', String(err?.message ?? err));
  }
})();
