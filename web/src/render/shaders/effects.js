// WGSL for the effects layer: screen-space post distortion (heat shimmer, shockwave refraction,
// flash, chromatic pulse, shake) + instanced particle billboards (smoke/steam/dust alpha, sparks/glow/ring/droplets/bubbles/motes additive).
// Kept as a JS string so the renderer works on any static server.

export const EFFECTS_WGSL = String.raw`// ---------------------------------------------------------------- shared

struct Particle {
  a: vec4f, // pos.xyz, size
  b: vec4f, // color.rgb, alpha
  c: vec4f, // kind, age01, seed, param
  d: vec4f, // vel.xyz, growth
  e: vec4f, // life, unused
};

struct FxFrame {
  screen: vec4f, // width, height, time, aspect
  shake: vec4f,  // uv offset x, y, flash r, g
  flash: vec4f,  // flash b, intensity, caPulse, heatGlobal
  cam: vec4f,    // camPos.xyz, tanHalf
  camR: vec4f,   // right.xyz, unused
  camU: vec4f,   // up.xyz, unused
  camF: vec4f,   // fwd.xyz, unused
  heat: array<vec4f, 16>,  // uv.xy, radiusUV, strength
  waves: array<vec4f, 8>,  // uv.xy, radiusUV, strength
  waveT: array<vec4f, 8>,  // thicknessUV, rim, 0, 0
};

@group(0) @binding(0) var<uniform> F: FxFrame;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;
@group(0) @binding(3) var<storage, read> parts: array<Particle>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut;
  o.pos = vec4f(p[vi], 0.0, 1.0);
  o.uv = vec2f(p[vi].x * 0.5 + 0.5, 0.5 - p[vi].y * 0.5);
  return o;
}

fn postHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn postNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = postHash(i);
  let b = postHash(i + vec2f(1.0, 0.0));
  let c = postHash(i + vec2f(0.0, 1.0));
  let d = postHash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// ---------------------------------------------------------------- post distortion pass

@fragment
fn post_fs(in: VsOut) -> @location(0) vec4f {
  let aspect = F.screen.x / max(F.screen.y, 1.0);
  let t = F.screen.z;
  let uv = in.uv + F.shake.xy;
  let p = (uv - 0.5) * vec2f(aspect, 1.0);
  var off = vec2f(0.0);
  var rim = 0.0;

  // Heat shimmer: refractive wobble around hot voxel clusters, strongest at the core, fading to the rim.
  let hg = F.flash.w;
  if (hg > 0.001) {
    for (var i = 0; i < 16; i++) {
      let s = F.heat[i];
      if (s.w <= 0.001) { continue; }
      let c = (s.xy - 0.5) * vec2f(aspect, 1.0);
      let dv = p - c;
      let r = length(dv) / max(s.z, 1e-4);
      if (r < 1.0) {
        let fall = 1.0 - r * r;
        let fall2 = fall * fall;
        let q = p * 24.0 + vec2f(0.0, -t * 3.4);
        let nx = postNoise(q) - 0.5;
        let ny = postNoise(q * 1.13 + vec2f(17.3, 4.1) + vec2f(0.0, -t * 1.9)) - 0.5;
        off += vec2f(nx, ny * 0.75) * fall2 * s.w * 0.022 * hg;
        off.y -= fall2 * s.w * 0.0045 * hg * sin(p.y * 70.0 + t * 9.0 + nx * 7.0);
      }
    }
  }

  // Shockwaves: radial refraction ring with a bright warm rim.
  for (var i = 0; i < 8; i++) {
    let w = F.waves[i];
    if (w.w <= 0.001) { continue; }
    let c = (w.xy - 0.5) * vec2f(aspect, 1.0);
    let dv = p - c;
    let r = length(dv);
    let th = max(F.waveT[i].x, 1e-4);
    let x = (r - w.z) / th;
    if (abs(x) < 3.0) {
      let band = exp(-x * x);
      let dir = dv / max(r, 1e-4);
      off += dir * band * w.w * 0.05;
      rim += band * w.w * F.waveT[i].y;
    }
  }

  let suv = clamp(uv + off, vec2f(0.001), vec2f(0.999));
  let c = suv - 0.5;
  let r2 = dot(c, c);
  let ca = (0.0012 + F.flash.z) * r2 * 2.0;
  let cr = textureSample(srcTex, srcSmp, clamp(suv + c * ca * 2.0, vec2f(0.001), vec2f(0.999))).r;
  let cg = textureSample(srcTex, srcSmp, suv).g;
  let cb = textureSample(srcTex, srcSmp, clamp(suv - c * ca * 2.0, vec2f(0.001), vec2f(0.999))).b;
  var col = vec3f(cr, cg, cb);

  col += vec3f(1.0, 0.82, 0.6) * rim * 0.32;

  let fl = F.flash.y;
  if (fl > 0.001) {
    let fc = vec3f(F.shake.z, F.shake.w, F.flash.x);
    col = col + fc * fl * (1.0 - col * 0.35);
  }
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}

// ---------------------------------------------------------------- particle billboards

struct PvOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) misc: vec4f, // kind, age01, seed, time
};

fn collapse() -> PvOut {
  var o: PvOut;
  o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
  o.uv = vec2f(0.0);
  o.color = vec4f(0.0);
  o.misc = vec4f(0.0);
  return o;
}

fn buildParticle(vi: u32, ii: u32, additive: bool) -> PvOut {
  let p = parts[ii];
  let kind = p.c.x;
  let alpha = p.b.w;
  let size = p.a.w;
  // alpha-blended kinds: 1 smoke, 2 steam, 6 dust. Everything else is additive.
  let isAlpha = (kind > 0.5 && kind < 2.5) || (kind > 5.5 && kind < 6.5);
  if (isAlpha == additive) { return collapse(); }
  if (alpha <= 0.001 || size <= 0.0) { return collapse(); }

  let view = p.a.xyz - F.cam.xyz;
  let cz = dot(view, F.camF.xyz);
  if (cz < 0.2) { return collapse(); }

  let tanHalf = F.cam.w;
  let aspect = F.screen.x / max(F.screen.y, 1.0);
  let cx = dot(view, F.camR.xyz);
  let cy = dot(view, F.camU.xyz);
  let ndc = vec2f(cx / (cz * tanHalf * aspect), cy / (cz * tanHalf));

  var q = vec2f(-1.0, -1.0);
  let ci = vi % 6u;
  if (ci == 1u) { q = vec2f(1.0, -1.0); }
  else if (ci == 2u) { q = vec2f(-1.0, 1.0); }
  else if (ci == 3u) { q = vec2f(-1.0, 1.0); }
  else if (ci == 4u) { q = vec2f(1.0, -1.0); }
  else if (ci == 5u) { q = vec2f(1.0, 1.0); }

  let sx = size / (cz * tanHalf * aspect);
  let sy = size / (cz * tanHalf);
  var off = vec2f(q.x * sx, q.y * sy);

  // sparks (0) and droplets (3) stretch along their screen-space velocity; sparks only.
  if (kind < 0.5 || (kind > 2.5 && kind < 3.5)) {
    let v = p.d.xyz;
    let vx = dot(v, F.camR.xyz);
    let vy = dot(v, F.camU.xyz);
    let sp = length(vec2f(vx, vy));
    if (sp > 0.05) {
      let dir = normalize(vec2f(vx / (tanHalf * aspect), vy / tanHalf) + vec2f(1e-5, 0.0));
      let perp = vec2f(-dir.y, dir.x);
      let stretch = select(0.0, p.c.w, kind < 0.5);
      let len = sy + sp * stretch / (cz * tanHalf);
      let wid = sx * select(1.0, 0.85, kind < 0.5);
      off = dir * (q.x * len) + perp * (q.y * wid);
    }
  }

  var o: PvOut;
  o.pos = vec4f(ndc + off, 0.0, 1.0);
  o.uv = q;
  o.color = vec4f(p.b.rgb, alpha);
  o.misc = vec4f(kind, p.c.y, p.c.z, F.screen.z);
  return o;
}

@vertex
fn pvs_alpha(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PvOut {
  return buildParticle(vi, ii, false);
}

@vertex
fn pvs_add(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PvOut {
  return buildParticle(vi, ii, true);
}

fn hash21(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn vnoise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), u.x), mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x), u.y);
}

fn fbm2(p: vec2f) -> f32 {
  return 0.55 * vnoise2(p) + 0.30 * vnoise2(p * 2.07 + vec2f(5.2, 1.3)) + 0.15 * vnoise2(p * 4.1 + vec2f(9.1, 7.7));
}

@fragment
fn pfs_alpha(in: PvOut) -> @location(0) vec4f {
  let kind = in.misc.x;
  let age = in.misc.y;
  let seed = in.misc.z;
  let t = in.misc.w;
  let d = length(in.uv);
  if (d > 1.0) { discard; }
  let flow = vec2f(seed * 37.0, seed * 19.0) + vec2f(t * 0.25, -t * 0.45);
  let n = fbm2(in.uv * 1.9 + flow);
  let n2 = fbm2(in.uv * 3.6 + flow * 1.7 + vec2f(11.0, 5.0));
  // billowing silhouette: radial falloff perturbed by two noise octaves, soft to the rim
  let shape = d + (n - 0.5) * 0.78 + (n2 - 0.5) * 0.36;
  let edge = smoothstep(1.0, 0.12, shape);
  let body = exp(-d * d * 1.5);
  var a = edge * in.color.a;
  var col = in.color.rgb;
  if (kind < 1.5) {
    // smoke: dense dark core, warm underlight while young, lit rim
    let core = exp(-d * d * 2.6);
    col *= 1.0 - 0.32 * age;
    col = mix(col, col * 0.62, core * 0.55);
    let young = 1.0 - age;
    col += vec3f(0.42, 0.16, 0.05) * young * young * young * 0.75 * core;
    a *= (0.3 + 0.7 * body) * (0.4 + 0.6 * n);
  } else if (kind < 2.5) {
    // steam: bright, wispy, thin
    col = mix(col, vec3f(0.97, 0.99, 1.0), 0.45 * n);
    a *= (0.25 + 0.75 * body) * (0.35 + 0.65 * n);
  } else {
    // dust
    a *= (0.3 + 0.7 * body) * (0.45 + 0.55 * n);
  }
  return vec4f(col, clamp(a, 0.0, 1.0));
}

@fragment
fn pfs_add(in: PvOut) -> @location(0) vec4f {
  let kind = in.misc.x;
  let seed = in.misc.z;
  let t = in.misc.w;
  let d = length(in.uv);
  if (d > 1.0) { discard; }
  var rgb = in.color.rgb * in.color.a;
  if (kind < 0.5) {
    // spark / ember
    let g = exp(-d * d * 4.5);
    let flick = 0.72 + 0.28 * sin(t * 43.0 + seed * 61.0);
    rgb *= g * flick;
  } else if (kind < 3.5) {
    // droplet: bright glint
    let g = exp(-d * d * 5.0);
    let spec = pow(max(0.0, 1.0 - d), 5.0);
    rgb *= g * 0.85 + spec * 1.5;
  } else if (kind < 4.5) {
    // bubble ring with a highlight
    let band = smoothstep(0.26, 0.03, abs(d - 0.72));
    let hp = in.uv - vec2f(-0.26, 0.28);
    let hl = exp(-dot(hp, hp) * 22.0);
    let inner = smoothstep(0.72, 0.15, d) * 0.2;
    rgb *= (band * 1.0 + hl * 1.1 + inner) * 1.35;
  } else if (kind < 5.5) {
    // mote
    let g = exp(-d * d * 6.0);
    let tw = 0.55 + 0.45 * sin(t * 2.6 + seed * 47.0);
    rgb *= g * tw;
  } else if (kind < 7.5) {
    // shockwave ring sprite
    let band = exp(-pow((d - 0.8) / 0.13, 2.0));
    let haze = smoothstep(0.8, 0.2, d) * 0.10;
    rgb *= band + haze;
  } else {
    // glow core
    let g = pow(max(0.0, 1.0 - d), 2.4);
    rgb *= g;
  }
  return vec4f(rgb, 1.0);
}
`;
