// WebGPU effects layer (thin): pipelines, buffers, bind groups, post distortion + particle draw.
// ALL effects simulation (grid detection, particle pool/physics, emission, explosion impulses,
// screen projection) lives in Blood and is driven through the fx_* exports in docs/ABI.md.
// JS here only forwards camera/time to Blood, uploads the Blood particle array zero-copy to the
// GPU buffer, copies the Blood projection block into the frame uniform, and draws.
import { EFFECTS_WGSL } from '../render/shaders/effects.js';

const MAX_HEAT = 16;
const MAX_WAVES = 8;
const FRAME_FLOATS = 156; // 7 vec4 header + 16 heat + 8 waves + 8 waveT
const FRAME_BYTES = FRAME_FLOATS * 4;
const PARTICLE_FLOATS = 20;
const PARTICLE_BYTES = PARTICLE_FLOATS * 4;
const CAM_FLOATS = 16;
const CAM_BYTES = CAM_FLOATS * 4;
const FRAME_BLOCK_FLOATS = 128; // 16 heat + 8 waves + 8 waveT, written by fx_project
const FX_KIND = Object.freeze({ gunpowder: 0, tnt: 1, hydrogen: 2 });

export class Effects {
  static async create(device, format, options = {}) {
    if (!device) throw new Error('Effects.create: a WebGPU device is required.');
    const fx = new Effects(device, format, options);
    fx._init();
    return fx;
  }

  constructor(device, format, options = {}) {
    this.device = device;
    this.format = format || 'bgra8unorm';
    const profile = options.profile || 'desktop';
    this.profile = profile;
    this.mobile = profile === 'mobile' || profile === 'low';
    // Profile knobs are passed to Blood every frame; Blood owns the pool and the spawn budget.
    this.capacity = Math.max(64, options.capacity ?? (this.mobile ? 512 : 2048));
    this.maxHeat = this.mobile ? 8 : MAX_HEAT;
    this.maxWaves = this.mobile ? 4 : MAX_WAVES;
    this.spawnBudget = this.mobile ? 20 : 64;
    this.rateQ16 = this.mobile ? 29491 : 65536; // 0.45x on mobile, 1.0x on desktop
    this.ready = false;
    this.destroyed = false;

    this.sim = null;
    this.exports = null;
    this.memory = null;
    this.handle = 0n;
    this.camPtr = 0;
    this._memBuf = null;
    this._camView = null;
    this._frameView = null;
    this._statsU32 = null;
    this._statsF32 = null;
    this._lastTick = -1;
    this.bloodFx = false;

    this.particleCount = 0;
    this.stats = { particles: 0, heat: 0, waves: 0, explosions: 0, trauma: 0, flash: 0, caPulse: 0 };
    this.width = 1; this.height = 1; this.dpr = 1;
    this._srcTex = null;
    this._frameData = new Float32Array(FRAME_FLOATS);
    this._heatCount = 0;
    this._waveCount = 0;
    this._fallbackTex = null;
  }

  _init() {
    const device = this.device;
    const module = device.createShaderModule({ label: 'effects', code: EFFECTS_WGSL });
    this.bgl = device.createBindGroupLayout({
      label: 'effects-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
    const blendAlpha = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const blendAdd = {
      color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    };
    device.pushErrorScope('validation');
    this.postPipeline = device.createRenderPipeline({
      label: 'effects-post',
      layout,
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'post_fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.alphaPipeline = device.createRenderPipeline({
      label: 'effects-particles-alpha',
      layout,
      vertex: { module, entryPoint: 'pvs_alpha' },
      fragment: { module, entryPoint: 'pfs_alpha', targets: [{ format: this.format, blend: blendAlpha }] },
      primitive: { topology: 'triangle-list' },
    });
    this.addPipeline = device.createRenderPipeline({
      label: 'effects-particles-add',
      layout,
      vertex: { module, entryPoint: 'pvs_add' },
      fragment: { module, entryPoint: 'pfs_add', targets: [{ format: this.format, blend: blendAdd }] },
      primitive: { topology: 'triangle-list' },
    });
    this._initError = null;
    device.popErrorScope().then((err) => {
      if (err) { this._initError = err.message || String(err); console.error('[Effects] pipeline validation error:', this._initError); }
    });

    this.frameBuf = device.createBuffer({ label: 'effects-frame', size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.particleBuf = device.createBuffer({ label: 'effects-particles', size: this.capacity * PARTICLE_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this._fallbackTex = device.createTexture({ label: 'effects-fallback', size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this._fallbackTex }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4 }, [1, 1]);
    this._rebuildBindGroup();
    this.ready = true;
  }

  _rebuildBindGroup() {
    const tex = this._srcTex || this._fallbackTex;
    this.bindGroup = this.device.createBindGroup({
      label: 'effects-bg',
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: tex.createView() },
        { binding: 2, resource: this.sampler },
        { binding: 3, resource: { buffer: this.particleBuf } },
      ],
    });
  }

  resize(w, h, dpr = 1) {
    this.width = Math.max(1, w | 0);
    this.height = Math.max(1, h | 0);
    this.dpr = dpr;
  }

  // ------------------------------------------------------------------ Blood bridge

  _attachSim(sim) {
    this.sim = sim;
    this.exports = sim?.exports || null;
    this.memory = sim?.memory || null;
    this.handle = typeof sim?.handle === 'bigint' ? sim.handle : BigInt(sim?.handle ?? 0);
    this._memBuf = null;
    this._camView = null;
    this._frameView = null;
    this._statsU32 = null;
    this._statsF32 = null;
    this._lastTick = -1;
    this.camPtr = 0;
    this.bloodFx = false;
    const ex = this.exports;
    if (!ex || typeof ex.fx_update !== 'function' || typeof ex.blood_alloc !== 'function') return;
    this.camPtr = ex.blood_alloc(CAM_BYTES, 16) >>> 0;
    this.bloodFx = this.camPtr !== 0;
    if (this.bloodFx && typeof ex.fx_reset === 'function') ex.fx_reset(this.handle);
  }

  _refreshViews() {
    const buf = this.memory.buffer;
    if (buf === this._memBuf) return;
    this._memBuf = buf;
    this._camView = this.camPtr ? new Float32Array(buf, this.camPtr, CAM_FLOATS) : null;
    const ex = this.exports;
    const framePtr = ex.fx_frame_ptr(this.handle) >>> 0;
    const statsPtr = ex.fx_stats_ptr(this.handle) >>> 0;
    this._frameView = framePtr ? new Float32Array(buf, framePtr, FRAME_BLOCK_FLOATS) : null;
    this._statsU32 = statsPtr ? new Uint32Array(buf, statsPtr, 8) : null;
    this._statsF32 = statsPtr ? new Float32Array(buf, statsPtr, 8) : null;
  }

  /** Forward one frame to Blood: fx_update -> fx_project -> copy particle/frame/stats views. */
  update(dt, ctx = {}) {
    if (!this.ready || this.destroyed) return;
    const sim = ctx.sim || this.sim;
    if (!sim) return;
    if (sim !== this.sim) this._attachSim(sim);
    if (!this.bloodFx) return;
    const ex = this.exports;
    const handle = this.handle;

    // preset/reset rewinds the tick: clear Blood's particle pool and detector history
    const tick = typeof sim.tick === 'function' ? sim.tick() : 0;
    if (tick < this._lastTick && typeof ex.fx_reset === 'function') ex.fx_reset(handle);
    this._lastTick = tick;

    const dtUs = Math.max(0, Math.round((Number(dt) || 0) * 1e6)) >>> 0;
    const timeMs = Math.max(0, Math.round((Number(ctx.time) || 0) * 1000)) >>> 0;
    const count = ex.fx_update(handle, dtUs, timeMs, this.maxHeat, this.maxWaves, this.spawnBudget, this.rateQ16) >>> 0;
    this._refreshViews();

    // camera -> WASM memory -> fx_project (writes the 128-float heat/wave block)
    const cam = ctx.camera;
    if (cam && this._camView) {
      const c = this._camView;
      const tanHalf = Math.tan((cam.fovY ?? (Math.PI / 3)) * 0.5);
      c[0] = cam.pos[0]; c[1] = cam.pos[1]; c[2] = cam.pos[2]; c[3] = tanHalf;
      c[4] = cam.right[0]; c[5] = cam.right[1]; c[6] = cam.right[2]; c[7] = 0;
      c[8] = cam.up[0]; c[9] = cam.up[1]; c[10] = cam.up[2]; c[11] = 0;
      c[12] = cam.forward[0]; c[13] = cam.forward[1]; c[14] = cam.forward[2]; c[15] = 0;
      const packed = ex.fx_project(handle, this.width >>> 0, this.height >>> 0, this.camPtr) >>> 0;
      this._heatCount = Math.min(packed & 0xFFFF, this.maxHeat);
      this._waveCount = Math.min((packed >>> 16) & 0xFFFF, this.maxWaves);
    }

    if (this._frameView) this._frameData.set(this._frameView, 28);

    // zero-copy view over Blood's particle array -> GPU storage buffer
    const live = Math.min(count, this.capacity);
    this.particleCount = live;
    if (live > 0) {
      const pPtr = ex.fx_particles_ptr(handle) >>> 0;
      if (pPtr) {
        const view = new Float32Array(this.memory.buffer, pPtr, live * PARTICLE_FLOATS);
        this.device.queue.writeBuffer(this.particleBuf, 0, view, 0, live * PARTICLE_FLOATS);
      }
    }

    const s = this._statsU32, f = this._statsF32;
    if (s && f) {
      const st = this.stats;
      st.particles = s[0]; st.heat = s[1]; st.waves = s[2]; st.explosions = s[3];
      st.trauma = f[4]; st.flash = f[5]; st.caPulse = f[6];
    }
  }

  /** Spawn a full explosion effect in Blood. kind: 'gunpowder' | 'tnt' | 'hydrogen' (or 0/1/2). */
  explode(x, y, z, power = 6, kind = 'gunpowder') {
    if (!this.bloodFx || typeof this.exports.fx_explode !== 'function') return 0;
    const k = typeof kind === 'string' ? (FX_KIND[kind] ?? 0) : (kind | 0);
    return this.exports.fx_explode(this.handle, +x, +y, +z, +power, k >>> 0) >>> 0;
  }

  // ------------------------------------------------------------------ render side

  render(encoder, targetView, opts = {}) {
    if (!this.ready || this.destroyed || !encoder || !targetView) return;
    const { camera, time = 0, width = this.width, height = this.height, srcTex = null } = opts;
    if (srcTex && srcTex !== this._srcTex) {
      this._srcTex = srcTex;
      this._rebuildBindGroup();
    }
    const w = Math.max(1, width | 0), h = Math.max(1, height | 0);
    const aspect = w / h;
    const t = Number(time) || 0;

    // frame uniform: header from Blood's screen impulses + JS camera/res; heat/wave block already copied in update()
    const fd = this._frameData;
    const st = this.stats;
    const tr = st.trauma * st.trauma;
    const shx = tr * 0.016 * (Math.sin(t * 47.3) + 0.5 * Math.sin(t * 89.1 + 1.3));
    const shy = tr * 0.016 * (Math.cos(t * 53.7) + 0.5 * Math.sin(t * 97.3 + 2.1));
    const isHyd = st.flashKind === 2;
    fd[0] = w; fd[1] = h; fd[2] = t; fd[3] = aspect;
    fd[4] = shx; fd[5] = shy; fd[6] = isHyd ? 0.92 : 1.0; fd[7] = isHyd ? 0.95 : 0.86;
    fd[8] = isHyd ? 1.0 : 0.66; fd[9] = st.flash; fd[10] = st.caPulse; fd[11] = 1;
    if (camera) {
      const tanHalf = Math.tan((camera.fovY ?? (Math.PI / 3)) * 0.5);
      fd[12] = camera.pos[0]; fd[13] = camera.pos[1]; fd[14] = camera.pos[2]; fd[15] = tanHalf;
      fd[16] = camera.right[0]; fd[17] = camera.right[1]; fd[18] = camera.right[2]; fd[19] = 0;
      fd[20] = camera.up[0]; fd[21] = camera.up[1]; fd[22] = camera.up[2]; fd[23] = 0;
      fd[24] = camera.forward[0]; fd[25] = camera.forward[1]; fd[26] = camera.forward[2]; fd[27] = 0;
    }
    // zero unused heat/wave slots so stale Blood projections never linger
    for (let i = this._heatCount; i < MAX_HEAT; i++) { const o = 28 + i * 4; fd[o + 3] = 0; }
    for (let i = this._waveCount; i < MAX_WAVES; i++) { const o = 28 + MAX_HEAT * 4 + i * 4; fd[o + 3] = 0; }
    this.device.queue.writeBuffer(this.frameBuf, 0, fd, 0, FRAME_FLOATS);

    const count = this.particleCount;
    const hasSrc = !!srcTex;
    if (hasSrc) {
      const pass = encoder.beginRenderPass({
        label: 'effects-post',
        colorAttachments: [{ view: targetView, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(this.postPipeline);
      pass.setBindGroup(0, this.bindGroup);
      pass.draw(3);
      pass.end();
    }
    if (count > 0) {
      const pass = encoder.beginRenderPass({
        label: 'effects-particles',
        colorAttachments: [{ view: targetView, loadOp: 'load', storeOp: 'store' }],
      });
      pass.setBindGroup(0, this.bindGroup);
      pass.setPipeline(this.alphaPipeline);
      pass.draw(6, count);
      pass.setPipeline(this.addPipeline);
      pass.draw(6, count);
      pass.end();
    }
  }

  getStats() {
    const st = this.stats;
    return {
      ready: this.ready,
      profile: this.profile,
      mobile: this.mobile,
      blood: this.bloodFx,
      particles: this.particleCount,
      capacity: this.capacity,
      heatSources: this._heatCount,
      waves: this._waveCount,
      explosions: st.explosions,
      trauma: st.trauma,
      flash: st.flash,
      caPulse: st.caPulse,
      spawnBudget: this.spawnBudget,
      rateQ16: this.rateQ16,
      initError: this._initError || null,
    };
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    this.frameBuf?.destroy();
    this.particleBuf?.destroy();
    this._fallbackTex?.destroy();
    this.particleCount = 0;
    this.sim = null;
    this.exports = null;
    this.memory = null;
  }
}
