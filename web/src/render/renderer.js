// Raw WebGPU voxel ray-marcher + HDR post stack. No external libraries, no network assets.
// Contract: docs/CONTRACTS.md ("Renderer — web/src/render/renderer.js").
import { MATERIALS, materialBufferFloats } from '../scene/materials.js';
import { RAYMARCH_WGSL } from './shaders/raymarch.js';
import { POST_WGSL } from './shaders/post.js';

const UNIFORM_FLOATS = 52; // 13 x vec4f
const UNIFORM_BYTES = UNIFORM_FLOATS * 4;
const POST_FLOATS = 8; // 2 x vec4f
const POST_BYTES = POST_FLOATS * 4;
const HDR_FORMAT = 'rgba16float';

// Quality profiles. The public API is unchanged: Renderer.create(canvas, materials) picks one
// automatically from pointer type, screen size, UA and adapter info (override with options.profile).
export const RENDER_PROFILES = Object.freeze({
  desktop: Object.freeze({ name: 'desktop', maxDpr: 2, initialScale: 1, minScale: 0.55, quality: 1, shadowTaps: 2, bloomPasses: 1 }),
  mobile: Object.freeze({ name: 'mobile', maxDpr: 1.25, initialScale: 0.5, minScale: 0.35, quality: 0, shadowTaps: 1, bloomPasses: 1 }),
  low: Object.freeze({ name: 'low', maxDpr: 1, initialScale: 0.5, minScale: 0.4, quality: 0, shadowTaps: 1, bloomPasses: 1 }),
});

export function detectProfile(adapterInfo, options = {}) {
  if (options.profile && RENDER_PROFILES[options.profile]) {
    return { ...RENDER_PROFILES[options.profile], reason: 'forced' };
  }
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const info = adapterInfo || {};
  const gpu = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ').toLowerCase();
  if (info.isFallbackAdapter === true || /swiftshader|llvmpipe|software|basic render/.test(gpu)) {
    return { ...RENDER_PROFILES.low, reason: 'software-adapter' };
  }
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const touch = (nav.maxTouchPoints || 0) > 0;
  // a small screen only counts as mobile when it is also a touch device (desktops can have small displays)
  const smallTouch = touch && typeof screen !== 'undefined' && Math.min(screen.width || 9999, screen.height || 9999) <= 900;
  const uaMobile = nav.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(nav.userAgent || '');
  const mobileGpu = /mali|adreno|powervr|imagination|apple gpu/.test(gpu);
  if (coarse || smallTouch || uaMobile || mobileGpu) {
    return { ...RENDER_PROFILES.mobile, reason: coarse ? 'coarse-pointer' : smallTouch ? 'small-touch-screen' : uaMobile ? 'mobile-ua' : 'mobile-gpu' };
  }
  return { ...RENDER_PROFILES.desktop, reason: 'desktop' };
}

export const RENDER_DEFAULTS = Object.freeze({
  sunDir: [-0.58, 0.55, 0.42],
  sunColor: [1.0, 0.89, 0.76],
  sunIntensity: 2.05,
  ambient: 0.24,
  fogColor: [0.30, 0.32, 0.40],
  fogDensity: 0.001,
  exposure: 0.88,
  bloomThreshold: 1.1,
  bloomKnee: 0.5,
  bloomStrength: 0.4,
  vignette: 0.38,
  grain: 0.012,
  chromaticAberration: 0.006,
  clouds: 0.85,
  debug: 0,
});

function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export class Renderer {
  static async create(canvas, materials = MATERIALS, options = {}) {
    if (!canvas) throw new Error('Renderer.create: a canvas element is required.');
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('WebGPU is not available in this browser. Use Chrome/Edge 113+ on a WebGPU-capable GPU (or enable chrome://flags/#enable-unsafe-webgpu).');
    }
    let adapter = null;
    try {
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    } catch (err) {
      throw new Error('WebGPU adapter request failed: ' + (err?.message || err));
    }
    if (!adapter) {
      throw new Error('WebGPU adapter unavailable: no compatible GPU was found (check chrome://gpu and your graphics drivers).');
    }
    let device;
    try {
      device = await adapter.requestDevice({ label: 'elemental-renderer' });
    } catch (err) {
      throw new Error('WebGPU device request failed: ' + (err?.message || err));
    }
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('WebGPU canvas context unavailable: canvas.getContext("webgpu") returned null.');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });

    let info = adapter.info ?? null;
    if (!info && typeof adapter.requestAdapterInfo === 'function') {
      try { info = await adapter.requestAdapterInfo(); } catch { info = null; }
    }
    const renderer = new Renderer({ canvas, adapter, device, context, format, materials, options, adapterInfo: info });
    renderer._init();
    return renderer;
  }

  constructor({ canvas, adapter, device, context, format, materials, options, adapterInfo }) {
    this.canvas = canvas;
    this.adapter = adapter;
    this.device = device;
    this.context = context;
    this.format = format;
    this.materials = materials;
    this.options = { ...RENDER_DEFAULTS, ...(options || {}) };
    this.adapterInfo = adapterInfo || {};
    this.profile = detectProfile(this.adapterInfo, options || {});
    this.maxDpr = this.profile.maxDpr;
    this.minScale = this.profile.minScale;
    this.quality = this.profile.quality;
    this.shadowTaps = this.profile.shadowTaps;
    this.bloomPasses = this.profile.bloomPasses;
    this.gpuName = [this.adapterInfo.vendor, this.adapterInfo.architecture, this.adapterInfo.device, this.adapterInfo.description].filter(Boolean).join(' ') || 'WebGPU GPU';
    this.backend = 'webgpu';
    this.w = 0; this.h = 0; this.d = 0;
    this.cssW = 1; this.cssH = 1; this.dpr = 1;
    this.renderScale = this.profile.initialScale;
    this.renderW = 1; this.renderH = 1;
    this.adaptive = true;
    this.destroyed = false;
    this.lost = false;
    this.lostReason = '';
    this.onLost = null;
    this._frame = 0;
    this._ema = 16.7;
    this._lastFrame = 0;
    this._fps = 0;
    this._scaleCooldown = 0;
    this._gridDirty = false;
    this._gridWords = new Uint32Array(4);
    this._gridWordCount = 4;
    this.effects = null;
    this._finalTex = null;
    this._finalView = null;
    this._postScratch = new Float32Array(POST_FLOATS);
    this._uniformData = new Float32Array(UNIFORM_FLOATS);
    this._sunDir = norm3(this.options.sunDir);
  }

  _init() {
    const device = this.device;
    device.lost.then((info) => {
      if (this.destroyed) return;
      this.lost = true;
      this.lostReason = info?.message || String(info?.reason ?? 'unknown');
      console.error('[Renderer] WebGPU device lost:', this.lostReason);
      this.onLost?.(info);
    });
    device.addEventListener?.('uncapturederror', (ev) => {
      console.error('[Renderer] WebGPU error:', ev.error?.message || ev.error);
    });

    this.uniformBuf = device.createBuffer({ label: 'globals', size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.postBufs = {
      bright: device.createBuffer({ label: 'post-bright', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      blurH: device.createBuffer({ label: 'post-blur-h', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      blurV: device.createBuffer({ label: 'post-blur-v', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      blurH2: device.createBuffer({ label: 'post-blur-h2', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      blurV2: device.createBuffer({ label: 'post-blur-v2', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      comp: device.createBuffer({ label: 'post-comp', size: POST_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    };

    const matFloats = materialBufferFloats(this.materials);
    this.matBuf = device.createBuffer({ label: 'materials', size: Math.max(16, matFloats.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.matBuf, 0, matFloats);

    this.gridBuf = device.createBuffer({ label: 'grid', size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    this.sceneBGL = device.createBindGroupLayout({
      label: 'scene-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.postBGL = device.createBindGroupLayout({
      label: 'post-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });

    const sceneModule = device.createShaderModule({ label: 'raymarch', code: RAYMARCH_WGSL });
    const postModule = device.createShaderModule({ label: 'post', code: POST_WGSL });

    device.pushErrorScope('validation');
    const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [this.sceneBGL] });
    this.scenePipeline = device.createRenderPipeline({
      label: 'scene-pipeline',
      layout: sceneLayout,
      vertex: { module: sceneModule, entryPoint: 'vs' },
      fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list' },
    });
    const postLayout = device.createPipelineLayout({ bindGroupLayouts: [this.postBGL] });
    const mkPost = (label, entryPoint, format) => device.createRenderPipeline({
      label,
      layout: postLayout,
      vertex: { module: postModule, entryPoint: 'vs' },
      fragment: { module: postModule, entryPoint, targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.brightPipeline = mkPost('bright-pipeline', 'bright_fs', HDR_FORMAT);
    this.blurPipeline = mkPost('blur-pipeline', 'blur_fs', HDR_FORMAT);
    this.compositePipeline = mkPost('composite-pipeline', 'composite_fs', this.format);
    this._initError = null;
    device.popErrorScope().then((err) => {
      if (err) {
        this._initError = err.message || String(err);
        console.error('[Renderer] pipeline validation error:', this._initError);
      }
    });

    this._rebuildSceneBindGroup();
    this._ensureTargets(1, 1);
  }

  _rebuildSceneBindGroup() {
    this.sceneBG = this.device.createBindGroup({
      label: 'scene-bg',
      layout: this.sceneBGL,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.gridBuf } },
        { binding: 2, resource: { buffer: this.matBuf } },
      ],
    });
  }

  _ensureTargets(w, h) {
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    if (this.sceneTex && this._tw === w && this._th === h) return;
    this._tw = w; this._th = h;
    for (const t of [this.sceneTex, this.bloomA, this.bloomB, this._finalTex]) t?.destroy();
    const device = this.device;
    const mk = (tw, th, label) => device.createTexture({
      label, size: [tw, th], format: HDR_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    // LDR target for the composite when an effects layer is attached (it distorts this image into the swapchain).
    this._finalTex = device.createTexture({
      label: 'final-ldr', size: [w, h], format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this._finalView = this._finalTex.createView();
    this.sceneTex = mk(w, h, 'scene-hdr');
    const bw = Math.max(1, w >> 1);
    const bh = Math.max(1, h >> 1);
    this.bloomW = bw; this.bloomH = bh;
    this.bloomA = mk(bw, bh, 'bloom-a');
    this.bloomB = mk(bw, bh, 'bloom-b');
    this.sceneView = this.sceneTex.createView();
    this.bloomAView = this.bloomA.createView();
    this.bloomBView = this.bloomB.createView();
    this._buildPostBindGroups();
  }

  _buildPostBindGroups() {
    const d = this.device;
    const bg = (ub, src, bloom) => d.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: src.createView() },
        { binding: 2, resource: this.sampler },
        { binding: 3, resource: bloom.createView() },
      ],
    });
    this.brightBG = bg(this.postBufs.bright, this.sceneTex, this.sceneTex);
    this.blurHBG = bg(this.postBufs.blurH, this.bloomA, this.bloomA);
    this.blurVBG = bg(this.postBufs.blurV, this.bloomB, this.bloomB);
    this.blurH2BG = bg(this.postBufs.blurH2, this.bloomA, this.bloomA);
    this.blurV2BG = bg(this.postBufs.blurV2, this.bloomB, this.bloomB);
    this.compositeBG = bg(this.postBufs.comp, this.sceneTex, this.bloomA);
  }

  setDims({ w, h, d }) {
    w = Math.floor(w); h = Math.floor(h); d = Math.floor(d);
    if (!(w > 0 && h > 0 && d > 0)) throw new Error('Renderer.setDims: w, h, d must be positive integers.');
    if (this.w === w && this.h === h && this.d === d) return;
    this.w = w; this.h = h; this.d = d;
    const cells = w * h * d;
    this._gridWordCount = Math.max(4, Math.ceil(cells / 4));
    this._gridWords = new Uint32Array(this._gridWordCount);
    this.gridBuf?.destroy();
    this.gridBuf = this.device.createBuffer({
      label: 'grid',
      size: this._gridWordCount * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._rebuildSceneBindGroup();
    this._gridDirty = true;
  }

  updateGrid(gridU8) {
    if (this.destroyed || this.lost) return;
    if (!this.w) throw new Error('Renderer.updateGrid: call setDims({ w, h, d }) before updateGrid().');
    const g = gridU8 instanceof Uint8Array ? gridU8 : new Uint8Array(gridU8);
    const n = this.w * this.h * this.d;
    if (g.length < n) throw new Error('Renderer.updateGrid: expected ' + n + ' cells (' + this.w + 'x' + this.h + 'x' + this.d + '), got ' + g.length + '.');
    const words = this._gridWords;
    const full = n & ~3;
    let j = 0;
    for (let i = 0; i < full; i += 4, j++) {
      words[j] = (g[i] | (g[i + 1] << 8) | (g[i + 2] << 16) | (g[i + 3] << 24)) >>> 0;
    }
    if (full < n) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (full + k < n) w |= g[full + k] << (k * 8);
      words[j] = w >>> 0;
    }
    this.device.queue.writeBuffer(this.gridBuf, 0, words, 0, this._gridWordCount);
    this._gridDirty = false;
  }

  resize(cssWidth, cssHeight, dpr) {
    if (this.destroyed) return;
    this.cssW = Math.max(1, Number(cssWidth) || 1);
    this.cssH = Math.max(1, Number(cssHeight) || 1);
    this.dpr = Math.min(Math.max(Number(dpr) || 1, 0.5), this.maxDpr);
    this._applySize();
  }

  _applySize() {
    const w = Math.max(1, Math.round(this.cssW * this.dpr * this.renderScale));
    const h = Math.max(1, Math.round(this.cssH * this.dpr * this.renderScale));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.renderW = w; this.renderH = h;
    this._ensureTargets(w, h);
  }

  setAdaptive(on) { this.adaptive = !!on; }
  /** Attach an effects layer (web/src/effects/effects.js). It renders after the composite pass into the same frame. */
  setEffects(effects) { this.effects = effects || null; }
  setOption(key, value) {
    if (key === 'sunDir') { this.options.sunDir = value; this._sunDir = norm3(value); return; }
    this.options[key] = value;
  }

  render(camera, selection, time = 0) {
    if (this.destroyed || this.lost || !camera) return;
    const now = performance.now();
    if (this._lastFrame > 0) {
      const dt = Math.min(now - this._lastFrame, 250);
      this._ema = this._ema * 0.9 + dt * 0.1;
      this._frame++;
      // adaptive resolution: wait out shader-compile warmup, then trade pixels for frame time.
      // A vsync-locked 60 Hz frame measures 17.5-18.5 ms, so the raise threshold must sit above
      // that jitter (19.5 ms) or a dropped scale can never climb back. Reset the EMA after every
      // scale change so the slow frames that caused a drop cannot trigger another drop.
      if (this._frame > 90 && this.adaptive && this._scaleCooldown <= 0) {
        if (this._ema > 21 && this.renderScale > this.minScale) {
          this.renderScale = Math.max(this.minScale, this.renderScale - 0.1);
          this._scaleCooldown = 45;
          this._ema = 16.7;
          this._applySize();
        } else if (this._ema < 19.5 && this.renderScale < 1) {
          this.renderScale = Math.min(1, this.renderScale + 0.05);
          this._scaleCooldown = 45;
          this._ema = 16.7;
          this._applySize();
        }
      }
      if (this._scaleCooldown > 0) this._scaleCooldown--;
      this._fps = 1000 / Math.max(this._ema, 0.01);
    }
    this._lastFrame = now;

    const o = this.options;
    const u = this._uniformData;
    const pos = camera.pos, fwd = camera.forward, right = camera.right, up = camera.up;
    const fovY = camera.fovY ?? (Math.PI / 3);
    const aspect = this.renderW / this.renderH;
    const tanHalf = Math.tan(fovY * 0.5);
    u[0] = pos[0]; u[1] = pos[1]; u[2] = pos[2]; u[3] = time;
    u[4] = fwd[0]; u[5] = fwd[1]; u[6] = fwd[2]; u[7] = tanHalf;
    u[8] = right[0]; u[9] = right[1]; u[10] = right[2]; u[11] = aspect;
    u[12] = up[0]; u[13] = up[1]; u[14] = up[2]; u[15] = camera.near ?? 0.05;
    u[16] = this.w; u[17] = this.h; u[18] = this.d; u[19] = camera.far ?? 400;
    const sel = selection && selection.hit ? selection : null;
    u[20] = sel ? 1 : 0;
    u[21] = sel ? sel.x : 0; u[22] = sel ? sel.y : 0; u[23] = sel ? sel.z : 0;
    const sn = sel && sel.normal ? sel.normal : [0, 1, 0];
    u[24] = sn[0]; u[25] = sn[1]; u[26] = sn[2]; u[27] = sel ? (sel.radius ?? 0) : 0;
    u[28] = this._sunDir[0]; u[29] = this._sunDir[1]; u[30] = this._sunDir[2]; u[31] = o.sunIntensity;
    u[32] = o.sunColor[0]; u[33] = o.sunColor[1]; u[34] = o.sunColor[2]; u[35] = o.ambient;
    u[36] = o.fogColor[0]; u[37] = o.fogColor[1]; u[38] = o.fogColor[2]; u[39] = o.fogDensity;
    u[40] = o.exposure; u[41] = this._frame; u[42] = this.renderW; u[43] = this.renderH;
    u[44] = this.quality > 0.5 ? o.clouds : 0; u[45] = 1; u[46] = this.quality; u[47] = this.shadowTaps;
    u[48] = o.debug || 0; u[49] = 0; u[50] = 0; u[51] = 0;

    const q = this.device.queue;
    q.writeBuffer(this.uniformBuf, 0, u, 0, UNIFORM_FLOATS);

    const ps = this._postScratch;
    const sw = this.renderW, sh = this.renderH, bw = this.bloomW, bh = this.bloomH;
    ps[0] = o.bloomThreshold; ps[1] = o.bloomKnee; ps[2] = 1 / sw; ps[3] = 1 / sh;
    q.writeBuffer(this.postBufs.bright, 0, ps, 0, 4);
    ps[0] = 1; ps[1] = 0; ps[2] = 1 / bw; ps[3] = 1 / bh;
    q.writeBuffer(this.postBufs.blurH, 0, ps, 0, 4);
    ps[0] = 0; ps[1] = 1;
    q.writeBuffer(this.postBufs.blurV, 0, ps, 0, 4);
    ps[0] = 2; ps[1] = 0;
    q.writeBuffer(this.postBufs.blurH2, 0, ps, 0, 4);
    ps[0] = 0; ps[1] = 2;
    q.writeBuffer(this.postBufs.blurV2, 0, ps, 0, 4);
    ps[0] = o.exposure; ps[1] = o.bloomStrength; ps[2] = o.vignette; ps[3] = o.grain;
    ps[4] = time; ps[5] = o.chromaticAberration; ps[6] = aspect; ps[7] = 0;
    q.writeBuffer(this.postBufs.comp, 0, ps, 0, POST_FLOATS);

    let swapView;
    try {
      swapView = this.context.getCurrentTexture().createView();
    } catch (err) {
      console.warn('[Renderer] getCurrentTexture failed:', err?.message || err);
      return;
    }

    const enc = this.device.createCommandEncoder({ label: 'frame' });
    const clear = { r: 0, g: 0, b: 0, a: 1 };
    const fullscreen = (pipeline, bg, view) => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view, clearValue: clear, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    };
    fullscreen(this.scenePipeline, this.sceneBG, this.sceneView);
    fullscreen(this.brightPipeline, this.brightBG, this.bloomAView);
    fullscreen(this.blurPipeline, this.blurHBG, this.bloomBView);
    fullscreen(this.blurPipeline, this.blurVBG, this.bloomAView);
    if (this.bloomPasses > 1) {
      fullscreen(this.blurPipeline, this.blurH2BG, this.bloomBView);
      fullscreen(this.blurPipeline, this.blurV2BG, this.bloomAView);
    }
    const fx = this.effects;
    if (fx && fx.ready) {
      fullscreen(this.compositePipeline, this.compositeBG, this._finalView);
      fx.render(enc, swapView, { camera, time, width: sw, height: sh, srcTex: this._finalTex, srcView: this._finalView });
    } else {
      fullscreen(this.compositePipeline, this.compositeBG, swapView);
    }
    q.submit([enc.finish()]);
  }

  getStats() {
    return {
      fps: this._fps,
      frameMs: this._ema,
      gpu: this.gpuName,
      backend: this.backend,
      width: this.renderW,
      height: this.renderH,
      cssWidth: this.cssW,
      cssHeight: this.cssH,
      dpr: this.dpr,
      renderScale: this.renderScale,
      materialCount: this.materials.length,
      profile: this.profile.name,
      profileReason: this.profile.reason,
      quality: this.quality,
      maxDpr: this.maxDpr,
      shadowTaps: this.shadowTaps,
      bloomPasses: this.bloomPasses,
      frames: this._frame,
      lost: this.lost,
      lostReason: this.lostReason,
      initError: this._initError,
    };
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    try { this.context.unconfigure(); } catch { /* already gone */ }
    for (const t of [this.sceneTex, this.bloomA, this.bloomB, this._finalTex]) t?.destroy();
    for (const b of [this.uniformBuf, this.matBuf, this.gridBuf, ...Object.values(this.postBufs)]) b?.destroy();
    try { this.device.destroy(); } catch { /* already gone */ }
  }
}
