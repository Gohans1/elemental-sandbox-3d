// WGSL source for the voxel ray-marcher. Kept as a JS string so the renderer works on any static server.
export const RAYMARCH_WGSL = String.raw`// Voxel ray-marcher (WebGPU / WGSL). One fullscreen triangle, one ray per pixel.
// Grid layout: idx = x + W * (y + H * z), y = 0 at the bottom. 4 cells are packed per u32.

struct Globals {
  camPos: vec4f,    // xyz, time
  camFwd: vec4f,    // xyz, tan(fovY * 0.5)
  camRight: vec4f,  // xyz, aspect
  camUp: vec4f,     // xyz, near
  dims: vec4f,      // w, h, d, far
  sel: vec4f,       // hit, x, y, z
  selN: vec4f,      // nx, ny, nz, radius
  sunDir: vec4f,    // xyz (toward sun), intensity
  sunCol: vec4f,    // rgb, ambient
  fogCol: vec4f,    // rgb, density
  misc: vec4f,      // exposure, frame, renderW, renderH
  sky: vec4f,       // cloud amount, wind, quality, shadowTaps
  debug: vec4f,     // debug view: 0 off, 1 albedo, 2 shadow, 3 ao, 4 normal, 5 local glow
};

struct Material {
  albedo: vec4f,    // rgb, opacity
  emissive: vec4f,  // rgb, strength
  params: vec4f,    // roughness, metalness, density, category
};

@group(0) @binding(0) var<uniform> G: Globals;
@group(0) @binding(1) var<storage, read> grid: array<u32>;
@group(0) @binding(2) var<storage, read> mats: array<Material>;

struct Hit {
  t: f32,
  cell: vec3i,
  normal: vec3f,
  mat: u32,
  hit: bool,
};

// ---------------------------------------------------------------- grid access

fn cellAt(p: vec3i) -> u32 {
  let w = i32(G.dims.x);
  let h = i32(G.dims.y);
  let d = i32(G.dims.z);
  if (p.x < 0 || p.y < 0 || p.z < 0 || p.x >= w || p.y >= h || p.z >= d) { return 0u; }
  let idx = u32(p.x) + u32(w) * (u32(p.y) + u32(h) * u32(p.z));
  let word = grid[idx >> 2u];
  return (word >> ((idx & 3u) * 8u)) & 255u;
}

// Material lookup by id, clamped to the table length so a grid id newer than the table never reads out of bounds.
fn matOf(m: u32) -> Material {
  let last = max(1u, arrayLength(&mats)) - 1u;
  return mats[min(m, last)];
}

// See-through is derived from the material table, not from a fixed id list:
// gases (category 4) and energy (5) are volumetric, anything with opacity < 0.97 (water, glass, ice, ...) is translucent.
fn isOpaque(m: u32) -> bool {
  let mat = matOf(m);
  let cat = u32(mat.params.w + 0.5);
  return !(cat == 4u || cat == 5u || mat.albedo.w < 0.97);
}

// How much sunlight survives a cell of material m (used by shadow rays).
fn transAtten(m: u32) -> f32 {
  let mat = matOf(m);
  let cat = u32(mat.params.w + 0.5);
  let op = mat.albedo.w;
  if (cat == 5u) { return 0.15; }                                  // energy (fire)
  if (cat == 4u) { return clamp(0.3 + op * 0.6, 0.2, 0.9); }       // gases
  if (cat == 1u) { return clamp(op * 0.6, 0.1, 0.9); }             // glass / ice
  return clamp(op * 0.85, 0.1, 0.95);                              // liquids
}

// ---------------------------------------------------------------- noise

fn hash31(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn vnoise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash31(i);
  let b = hash31(i + vec3f(1.0, 0.0, 0.0));
  let c = hash31(i + vec3f(0.0, 1.0, 0.0));
  let d = hash31(i + vec3f(1.0, 1.0, 0.0));
  let e = hash31(i + vec3f(0.0, 0.0, 1.0));
  let g = hash31(i + vec3f(1.0, 0.0, 1.0));
  let h = hash31(i + vec3f(0.0, 1.0, 1.0));
  let k = hash31(i + vec3f(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}

fn fbm(p: vec3f) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var q = p;
  for (var i = 0; i < 3; i++) {
    s += a * vnoise(q);
    q = q * 2.03 + vec3f(17.1, 3.7, 9.2);
    a *= 0.5;
  }
  return s;
}

// ---------------------------------------------------------------- sky

fn skyColor(rd: vec3f) -> vec3f {
  let sunDir = normalize(G.sunDir.xyz);
  let y = rd.y;
  let zenith = vec3f(0.014, 0.04, 0.14);
  let mid = vec3f(0.085, 0.19, 0.46);
  let horizon = vec3f(0.80, 0.42, 0.24);
  let ground = vec3f(0.016, 0.018, 0.03);
  var col: vec3f;
  if (y >= 0.0) {
    let t1 = smoothstep(0.0, 0.13, y);
    let t2 = smoothstep(0.05, 0.62, y);
    col = mix(horizon, mid, t1);
    col = mix(col, zenith, t2);
  } else {
    col = mix(horizon * 0.42, ground, smoothstep(0.0, 0.3, -y));
  }
  let sd = max(dot(rd, sunDir), 0.0);
  let sunWarm = vec3f(1.0, 0.68, 0.38);
  col += sunWarm * pow(sd, 6.0) * 0.32;
  col += sunWarm * pow(sd, 48.0) * 0.85;
  col += vec3f(1.0, 0.9, 0.74) * smoothstep(0.9992, 0.99975, sd) * 42.0;
  if (y > 0.012 && G.sky.x > 0.001) {
    let wind = G.camPos.w * 0.008 * G.sky.y;
    let cp = rd.xz / (y + 0.14) * 1.25 + vec2f(wind, wind * 0.35);
    let n1 = fbm(vec3f(cp.x, cp.y, 0.0));
    let n2 = fbm(vec3f(cp.x * 2.3 + 5.0, cp.y * 2.3, 1.7));
    let c = smoothstep(0.46, 0.78, n1 * 0.72 + n2 * 0.28);
    let lit = pow(sd, 2.5);
    let cloudLit = mix(vec3f(0.16, 0.2, 0.32), vec3f(1.05, 0.62, 0.38), 0.2 + 0.8 * lit);
    let fade = smoothstep(0.012, 0.18, y);
    col = mix(col, cloudLit, c * fade * 0.8 * G.sky.x);
  }
  return col;
}

// Cheap sky without clouds, used for environment reflections.
fn skyColorFast(rd: vec3f) -> vec3f {
  let sunDir = normalize(G.sunDir.xyz);
  let y = rd.y;
  var col: vec3f;
  if (y >= 0.0) {
    let t1 = smoothstep(0.0, 0.13, y);
    let t2 = smoothstep(0.05, 0.62, y);
    col = mix(vec3f(0.80, 0.42, 0.24), vec3f(0.085, 0.19, 0.46), t1);
    col = mix(col, vec3f(0.014, 0.04, 0.14), t2);
  } else {
    col = mix(vec3f(0.80, 0.42, 0.24) * 0.42, vec3f(0.016, 0.018, 0.03), smoothstep(0.0, 0.3, -y));
  }
  let sd = max(dot(rd, sunDir), 0.0);
  col += vec3f(1.0, 0.68, 0.38) * pow(sd, 6.0) * 0.32;
  col += vec3f(1.0, 0.68, 0.38) * pow(sd, 48.0) * 0.85;
  col += vec3f(1.0, 0.9, 0.74) * smoothstep(0.9992, 0.99975, sd) * 42.0;
  return col;
}

// ---------------------------------------------------------------- DDA helpers

fn traceOpaque(ro: vec3f, rd: vec3f, maxT: f32) -> Hit {
  var out: Hit;
  out.hit = false;
  out.t = maxT;
  out.cell = vec3i(0);
  out.normal = vec3f(0.0, 1.0, 0.0);
  out.mat = 0u;
  let dims = vec3f(G.dims.x, G.dims.y, G.dims.z);
  let dimsI = vec3i(dims);
  let zeroMask = abs(rd) < vec3f(1e-7);
  let inv = 1.0 / select(rd, vec3f(1.0), zeroMask);
  let t0 = (vec3f(0.0) - ro) * inv;
  let t1 = (dims - ro) * inv;
  let tmin = min(t0, t1);
  let tmax = max(t0, t1);
  let tn = max(max(tmin.x, tmin.y), tmin.z);
  let tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf < max(tn, 0.0)) { return out; }
  var t = max(tn, 0.0) + 1e-4;
  if (t >= maxT) { return out; }
  var cell = min(max(vec3i(floor(ro + rd * t)), vec3i(0)), dimsI - vec3i(1));
  let stepI = vec3i(sign(rd));
  let tDelta = select(abs(inv), vec3f(1e30), zeroMask);
  let nextB = vec3f(cell) + max(vec3f(stepI), vec3f(0.0));
  var tMax = select((nextB - ro) * inv, vec3f(1e30), zeroMask);
  let maxSteps = select(90, 130, G.sky.z > 0.5);
  // face normal of the cell we are currently in: the axis we crossed to enter it
  var nrm = vec3f(0.0, 1.0, 0.0);
  if (tn > 0.0) {
    if (tmin.x >= tmin.y && tmin.x >= tmin.z) { nrm = vec3f(-f32(stepI.x), 0.0, 0.0); }
    else if (tmin.y >= tmin.z) { nrm = vec3f(0.0, -f32(stepI.y), 0.0); }
    else { nrm = vec3f(0.0, 0.0, -f32(stepI.z)); }
  }
  for (var i = 0; i < 220; i++) {
    if (i >= maxSteps) { break; }
    let m = cellAt(cell);
    if (m != 0u && isOpaque(m)) {
      out.hit = true;
      out.t = t;
      out.cell = cell;
      out.mat = m;
      out.normal = nrm;
      return out;
    }
    if (tMax.x < tMax.y && tMax.x < tMax.z) {
      cell.x += stepI.x; t = tMax.x; tMax.x += tDelta.x; nrm = vec3f(-f32(stepI.x), 0.0, 0.0);
    } else if (tMax.y < tMax.z) {
      cell.y += stepI.y; t = tMax.y; tMax.y += tDelta.y; nrm = vec3f(0.0, -f32(stepI.y), 0.0);
    } else {
      cell.z += stepI.z; t = tMax.z; tMax.z += tDelta.z; nrm = vec3f(0.0, 0.0, -f32(stepI.z));
    }
    if (t > maxT || cell.x < 0 || cell.y < 0 || cell.z < 0 || cell.x >= dimsI.x || cell.y >= dimsI.y || cell.z >= dimsI.z) { break; }
  }
  return out;
}

fn shadowRay(ro: vec3f, rd: vec3f, maxT: f32) -> f32 {
  let dims = vec3f(G.dims.x, G.dims.y, G.dims.z);
  let dimsI = vec3i(dims);
  let zeroMask = abs(rd) < vec3f(1e-7);
  let inv = 1.0 / select(rd, vec3f(1.0), zeroMask);
  let t0 = (vec3f(0.0) - ro) * inv;
  let t1 = (dims - ro) * inv;
  let tmin = min(t0, t1);
  let tmax = max(t0, t1);
  let tn = max(max(tmin.x, tmin.y), tmin.z);
  let tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf < max(tn, 0.0)) { return 1.0; }
  var t = max(tn, 0.0) + 1e-3;
  if (t >= maxT) { return 1.0; }
  var cell = min(max(vec3i(floor(ro + rd * t)), vec3i(0)), dimsI - vec3i(1));
  let stepI = vec3i(sign(rd));
  let tDelta = select(abs(inv), vec3f(1e30), zeroMask);
  let nextB = vec3f(cell) + max(vec3f(stepI), vec3f(0.0));
  var tMax = select((nextB - ro) * inv, vec3f(1e30), zeroMask);
  var trans = 1.0;
  let maxSteps = select(48, 72, G.sky.z > 0.5);
  for (var i = 0; i < 96; i++) {
    if (i >= maxSteps) { break; }
    let m = cellAt(cell);
    if (m != 0u) {
      if (isOpaque(m)) { return 0.0; }
      trans *= transAtten(m);
      if (trans < 0.03) { return 0.0; }
    }
    if (tMax.x < tMax.y && tMax.x < tMax.z) {
      cell.x += stepI.x; t = tMax.x; tMax.x += tDelta.x;
    } else if (tMax.y < tMax.z) {
      cell.y += stepI.y; t = tMax.y; tMax.y += tDelta.y;
    } else {
      cell.z += stepI.z; t = tMax.z; tMax.z += tDelta.z;
    }
    if (t > maxT || cell.x < 0 || cell.y < 0 || cell.z < 0 || cell.x >= dimsI.x || cell.y >= dimsI.y || cell.z >= dimsI.z) { break; }
  }
  return trans;
}

fn softShadow(pos: vec3f, n: vec3f, jitter: vec2f) -> f32 {
  let L = normalize(G.sunDir.xyz);
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(L.y) > 0.9);
  let T = normalize(cross(L, up));
  let B = cross(L, T);
  let o = pos + n * 0.02;
  if (G.sky.w < 1.5) { return shadowRay(o, L, 120.0); }
  let spread = 0.05;
  if (G.sky.w < 2.5) {
    // 2-tap tier (desktop default): two jittered rays, no centre ray.
    let a = shadowRay(o, normalize(L + T * (jitter.x * spread) + B * (jitter.y * spread)), 120.0);
    let b = shadowRay(o, normalize(L - T * (jitter.x * spread) - B * (jitter.y * spread)), 120.0);
    return (a + b) * 0.5;
  }
  var acc = shadowRay(o, normalize(L + T * (jitter.x * spread) + B * (jitter.y * spread)), 120.0);
  acc += shadowRay(o, normalize(L - T * (jitter.y * spread) + B * (jitter.x * spread)), 120.0);
  acc += shadowRay(o, L, 120.0);
  return acc * 0.3333333;
}

fn neighborAO(cell: vec3i, n: vec3f) -> f32 {
  let ni = vec3i(round(n));
  let base = cell + ni;
  var t1 = vec3i(1, 0, 0);
  var t2 = vec3i(0, 1, 0);
  if (ni.x != 0) { t1 = vec3i(0, 1, 0); t2 = vec3i(0, 0, 1); }
  else if (ni.y != 0) { t1 = vec3i(1, 0, 0); t2 = vec3i(0, 0, 1); }
  var occ = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      if (i == 0 && j == 0) { continue; }
      let c = base + t1 * i + t2 * j;
      let m = cellAt(c);
      if (m != 0u && isOpaque(m)) {
        occ += select(0.55, 1.0, i == 0 || j == 0);
      }
    }
  }
  return clamp(1.0 - occ * 0.13, 0.16, 1.0);
}

fn localGlow(pos: vec3f, n: vec3f, cell: vec3i) -> vec3f {
  var sum = vec3f(0.0);
  let base = cell + vec3i(round(n));
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let c = base + vec3i(x, y, z);
        let m = cellAt(c);
        if (m != 0u) {
          let em = matOf(m).emissive;
          if (em.w > 0.05) {
            let d = (vec3f(c) + 0.5) - pos;
            let dist2 = dot(d, d) + 0.25;
            let ndl = max(dot(n, d * inverseSqrt(dist2)), 0.0) * 0.8 + 0.2;
            sum += em.rgb * em.w * ndl / (0.6 + dist2 * 0.9);
          }
        }
      }
    }
  }
  if (G.sky.z < 0.5) { return sum * 0.3; }
  // The wider ring is only worth its 6 extra cell lookups on the 3-tap tier.
  if (G.sky.w < 2.5) { return sum * 0.22; }
  // wider ring: 6 axis neighbours at stride 2 (cheap stand-in for a full 5x5x5 kernel)
  for (var a = 0; a < 6; a++) {
    var off = vec3i(2, 0, 0);
    if (a == 1) { off = vec3i(-2, 0, 0); }
    else if (a == 2) { off = vec3i(0, 2, 0); }
    else if (a == 3) { off = vec3i(0, -2, 0); }
    else if (a == 4) { off = vec3i(0, 0, 2); }
    else if (a == 5) { off = vec3i(0, 0, -2); }
    let c = base + off;
    let m = cellAt(c);
    if (m != 0u) {
      let em = matOf(m).emissive;
      if (em.w > 0.05) {
        let d = (vec3f(c) + 0.5) - pos;
        let dist2 = dot(d, d) + 0.5;
        let ndl = max(dot(n, d * inverseSqrt(dist2)), 0.0) * 0.8 + 0.2;
        sum += em.rgb * em.w * ndl / (0.8 + dist2 * 0.35);
      }
    }
  }
  return sum * 0.22;
}

// ---------------------------------------------------------------- procedural materials

fn albedoAt(m: u32, pos: vec3f, n: vec3f, base: vec3f, fade: f32) -> vec3f {
  var c = base;
  let cat = u32(matOf(m).params.w + 0.5);
  switch (m) {
    case 1u: { // stone: mottled + strata
      let n1 = fbm(pos * 0.5 + vec3f(3.1, 7.7, 1.3));
      let n2 = vnoise(pos * 1.5 + vec3f(11.0));
      let strata = 0.5 + 0.5 * sin(pos.y * 2.2 + n1 * 5.0);
      c *= 0.46 + 0.38 * n1 + 0.14 * (n2 - 0.5) + 0.08 * strata;
      c = mix(c, c * vec3f(1.08, 1.0, 0.88), n1);
    }
    case 2u: { // sand grains
      let g = hash31(floor(pos * 5.0) + vec3f(0.5));
      let n1 = vnoise(pos * 1.1);
      c *= 0.72 + 0.2 * g + 0.18 * (n1 - 0.5);
      c = mix(c, c * vec3f(1.1, 0.95, 0.8), g);
    }
    case 7u: { // wood grain
      let g = sin((pos.x + pos.z) * 9.0 + vnoise(pos * 0.8) * 6.0) * 0.5 + 0.5;
      c *= 0.70 + 0.42 * g;
    }
    case 12u: { // plant
      let n1 = vnoise(pos * 3.0);
      c *= 0.68 + 0.55 * n1;
      c = mix(c, vec3f(0.36, 0.64, 0.16), n1 * 0.35);
    }
    case 15u: { // brushed metal
      let s = vnoise(vec3f(pos.x * 1.2, pos.y * 14.0, pos.z * 1.2));
      c *= 0.82 + 0.3 * s;
    }
    case 18u: { // crystal facets
      let f = vnoise(pos * 2.2 + vec3f(4.0));
      c *= 0.72 + 0.55 * f;
    }
    case 21u: { // wall panels with seams
      var uv = vec2f(pos.x, pos.y);
      if (abs(n.y) > 0.5) { uv = vec2f(pos.x, pos.z); }
      else if (abs(n.x) > 0.5) { uv = vec2f(pos.z, pos.y); }
      let fx = fract(uv.x * 0.5);
      let fy = fract(uv.y * 0.5);
      let seam = min(min(fx, 1.0 - fx), min(fy, 1.0 - fy));
      c *= 0.72 + 0.4 * smoothstep(0.0, 0.035, seam);
    }
    case 14u: { c *= 0.94 + 0.1 * vnoise(pos * 2.0); }
    default: {
      // generic detail by category so every new material id (22..95) gets a fitting surface
      if (cat == 2u) { // powders: fine grain
        let g = hash31(floor(pos * 5.0) + vec3f(0.5));
        let n1 = vnoise(pos * 1.1);
        c *= 0.78 + 0.18 * g + 0.16 * (n1 - 0.5);
      } else if (cat == 1u) { // static solids: mottled mineral
        let n1 = fbm(pos * 0.6 + vec3f(1.7, 4.1, 8.3));
        let n2 = vnoise(pos * 1.7 + vec3f(5.0));
        c *= 0.72 + 0.36 * n1 + 0.12 * (n2 - 0.5);
      } else if (cat == 3u) { // liquids: soft swirl
        let n1 = vnoise(pos * 1.3 + vec3f(0.0, G.camPos.w * 0.15, 0.0));
        c *= 0.86 + 0.24 * n1;
      } else {
        c *= 0.9 + 0.2 * vnoise(pos * 1.7);
      }
    }
  }
  // fade procedural detail with distance so high-frequency noise never aliases into moire
  return mix(base * 0.72, c, fade);
}

fn emissiveAt(m: u32, pos: vec3f, base: Material) -> vec3f {
  let e = base.emissive;
  if (e.w <= 0.001) { return vec3f(0.0); }
  let t = G.camPos.w;
  var k = 1.0;
  var col = e.rgb;
  let cat = u32(base.params.w + 0.5);
  if (cat == 5u) { // energy (fire): flicker
    let n1 = fbm(pos * 1.6 + vec3f(0.0, -t * 2.2, 0.0));
    let n2 = vnoise(pos * 4.0 + vec3f(t * 1.3, -t * 3.0, 0.0));
    k = 0.2 + 0.55 * smoothstep(0.25, 0.75, n1 * 0.6 + n2 * 0.4);
    col = mix(vec3f(1.0, 0.3, 0.04), vec3f(1.0, 0.8, 0.35), k * 0.7);
  } else if (m == 10u) { // acid shimmer
    let n1 = vnoise(pos * 2.0 + vec3f(0.0, t * 0.6, 0.0));
    k = 0.3 + 0.4 * n1;
  } else if (m == 18u) { // crystal pulse
    let n1 = vnoise(pos * 1.8 + vec3f(2.0));
    k = 0.16 + 0.2 * n1 + 0.05 * sin(t * 1.7 + pos.y * 0.6);
  } else if (cat == 3u && e.w > 1.2) { // hot glowing liquids (lava, molten): flowing crust
    let n1 = fbm(pos * 0.9 + vec3f(t * 0.12, -t * 0.05, t * 0.08));
    let n2 = vnoise(pos * 2.4 + vec3f(0.0, t * 0.25, 0.0));
    let hot = smoothstep(0.30, 0.72, n1 * 0.7 + n2 * 0.3);
    k = 0.08 + 0.5 * hot;
    col = mix(vec3f(1.0, 0.12, 0.01), vec3f(1.0, 0.52, 0.1), hot);
  } else { // any other glowing material (crystal-like solids, uranium, ...): gentle pulse
    let n1 = vnoise(pos * 1.6 + vec3f(2.0));
    k = 0.78 + 0.22 * n1 + 0.08 * sin(t * 2.0 + pos.x * 0.7 + pos.y * 0.5 + pos.z * 0.6);
  }
  return col * e.w * k;
}

// ---------------------------------------------------------------- shading

fn shadeOpaque(pos: vec3f, n: vec3f, cell: vec3i, m: u32, rd: vec3f, jitter: vec2f, quality: f32, dist: f32) -> vec3f {
  let mat = matOf(m);
  let fade = clamp(1.0 - (dist - 16.0) / 52.0, 0.0, 1.0);
  let albedo = albedoAt(m, pos, n, mat.albedo.rgb, fade);
  let rough = clamp(mat.params.x, 0.04, 1.0);
  let metal = clamp(mat.params.y, 0.0, 1.0);
  let V = -rd;
  let L = normalize(G.sunDir.xyz);
  let sunC = G.sunCol.rgb * G.sunDir.w;
  let ndl = max(dot(n, L), 0.0);
  let ao = neighborAO(cell, n);
  var shadow = 0.0;
  if (ndl > 0.0) {
    if (quality > 0.5 && G.sky.w > 1.5) { shadow = softShadow(pos, n, jitter); }
    else { shadow = shadowRay(pos + n * 0.02, L, 120.0); }
  }
  let F0 = mix(vec3f(0.04), albedo, metal);
  let H = normalize(L + V);
  let ndh = max(dot(n, H), 0.0);
  let ndv = max(dot(n, V), 0.0);
  let shin = mix(220.0, 6.0, rough);
  let specNorm = (shin + 8.0) / 25.13;
  let spec = pow(ndh, shin) * specNorm * (0.25 + 0.75 * (1.0 - rough));
  let fres = F0 + (vec3f(1.0) - F0) * pow(1.0 - ndv, 5.0);
  let diffuse = albedo * (1.0 - metal);
  var col = (diffuse * ndl + fres * spec * ndl) * sunC * shadow;
  // hemisphere sky ambient
  let skyUp = vec3f(0.24, 0.36, 0.62);
  let skyDown = vec3f(0.11, 0.08, 0.06);
  let hemi = mix(skyDown, skyUp, n.y * 0.5 + 0.5);
  col += diffuse * hemi * ao * G.sunCol.w;
  // environment reflection (sky) for glossy / metallic surfaces
  let envF = fres * (1.0 - rough * 0.85) * ao;
  if (max(envF.r, max(envF.g, envF.b)) > 0.004) {
    let env = skyColorFast(reflect(rd, n));
    col += env * envF * (0.35 + 0.65 * metal);
  }
  // emissive
  col += emissiveAt(m, pos, mat);
  // local glow from nearby emissive voxels
  if (quality > 0.5) {
    col += localGlow(pos, n, cell) * (diffuse + fres * 0.25) * ao;
  }
  return col;
}

// Returns premultiplied radiance (rgb) and coverage (a) for a see-through cell.
fn shadeTransparent(pos: vec3f, n: vec3f, cell: vec3i, m: u32, rd: vec3f, thickness: f32, first: bool) -> vec4f {
  let mat = matOf(m);
  let cat = u32(mat.params.w + 0.5);
  let op = mat.albedo.w;
  let t = G.camPos.w;
  let V = -rd;
  let L = normalize(G.sunDir.xyz);
  let sunC = G.sunCol.rgb * G.sunDir.w;
  let ndv = max(dot(n, V), 0.0);
  let ndl = max(dot(n, L), 0.0);
  let rough = clamp(mat.params.x, 0.03, 1.0);
  let base = mat.albedo.rgb;

  if (cat == 4u) { // any gas (steam, smoke, CO2, chlorine, ...): wispy volume
    let n1 = fbm(pos * 0.8 + vec3f(t * 0.15, -t * 0.35, t * 0.1));
    let dens = smoothstep(0.22, 0.8, n1);
    let k = -log(max(1.0 - op, 0.001)) * 0.55;
    let alpha = 1.0 - exp(-k * thickness * (0.3 + 0.95 * dens));
    let lit = base * (0.3 + 0.7 * ndl) * sunC * 0.5 + base * vec3f(0.34, 0.42, 0.56) * 0.55;
    return vec4f(lit, clamp(alpha, 0.0, 0.92));
  }
  if (cat == 5u) { // any energy material (fire, plasma, ...): flickering emissive flame
    let n1 = fbm(pos * 1.4 + vec3f(0.0, -t * 2.4, 0.0));
    let flick = 0.45 + 0.9 * smoothstep(0.25, 0.8, n1);
    let strength = max(mat.emissive.w, 1.0);
    let emis = mix(vec3f(1.0, 0.3, 0.04), vec3f(1.0, 0.86, 0.42), flick * 0.55) * strength * flick;
    let alpha = clamp(0.5 + 0.42 * flick, 0.0, 0.95);
    return vec4f(emis, alpha);
  }

  // liquids, ice, glass
  // animated ripples on upward-facing liquid surfaces so water catches the sun and sky
  var nn = n;
  if (cat == 3u && n.y > 0.5) {
    let amp = select(0.2, 0.07, op > 0.8);
    let p = pos.xz * 1.7;
    let tt = G.camPos.w;
    let h0 = vnoise(vec3f(p.x, p.y + tt * 0.6, 0.0)) + 0.5 * vnoise(vec3f(p.x * 2.3 + 4.0, p.y * 2.3 - tt * 1.1, 1.0));
    let hx = vnoise(vec3f(p.x + 0.12, p.y + tt * 0.6, 0.0)) + 0.5 * vnoise(vec3f((p.x + 0.12) * 2.3 + 4.0, p.y * 2.3 - tt * 1.1, 1.0));
    let hz = vnoise(vec3f(p.x, p.y + 0.12 + tt * 0.6, 0.0)) + 0.5 * vnoise(vec3f(p.x * 2.3 + 4.0, (p.y + 0.12) * 2.3 - tt * 1.1, 1.0));
    nn = normalize(vec3f(-(hx - h0) / 0.12 * amp, 1.0, -(hz - h0) / 0.12 * amp));
  }
  let ndvR = max(dot(nn, V), 0.0);
  let F0 = mix(vec3f(0.02), base, mat.params.y);
  let fres = F0 + (vec3f(1.0) - F0) * pow(1.0 - ndvR, 5.0);
  let H = normalize(L + V);
  let shin = mix(420.0, 12.0, rough);
  let spec = pow(max(dot(nn, H), 0.0), shin) * ((shin + 8.0) / 25.13) * (1.0 - rough * 0.7) * 0.5;

  // glass-like static solids (opacity < 0.5) are mostly clear: thinner absorption and a dimmer body
  let glassy = cat == 1u && op < 0.5;

  // mirror reflection of the scene (only worth tracing on the first surface or at grazing angles).
  // Mobile (quality 0) skips it; glass reflects the sky only, without a secondary trace.
  let R = reflect(rd, nn);
  var reflCol = vec3f(0.0);
  if (G.sky.z > 0.5 && (first || dot(fres, vec3f(0.3333)) > 0.04)) {
    reflCol = skyColorFast(R);
    if (!glassy) {
      let refl = traceOpaque(pos + nn * 0.02, R, 44.0);
      if (refl.hit) {
        reflCol = shadeOpaque(pos + R * refl.t + refl.normal * 0.01, refl.normal, refl.cell, refl.mat, R, vec2f(0.5, 0.5), 0.0, refl.t);
      }
    }
  }
  let k = -log(max(1.0 - op, 0.001)) * select(1.0, 0.5, glassy);
  var alpha = 1.0 - exp(-k * thickness);
  let absorb = (vec3f(1.0) - base) * 0.6;
  let tint = exp(-absorb * thickness * 1.2);
  let amb = mix(vec3f(0.11, 0.08, 0.06), vec3f(0.24, 0.36, 0.62), n.y * 0.5 + 0.5) * G.sunCol.w;
  let body = select(1.0, 0.3, glassy);
  let lit = base * tint * (amb + sunC * (0.25 + 0.75 * ndl) * 0.3) * body;
  let emis = emissiveAt(m, pos, mat);
  let surf = reflCol * fres + sunC * spec * (0.3 + 0.7 * ndl);
  let rgb = lit * (1.0 - fres) + surf + emis;
  let fresLum = dot(fres, vec3f(0.3333));
  alpha = clamp(max(alpha, fresLum * 0.9), 0.0, 1.0);
  return vec4f(rgb, alpha);
}

// ---------------------------------------------------------------- fullscreen triangle

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut;
  o.pos = vec4f(p[vi], 0.0, 1.0);
  o.uv = p[vi] * 0.5 + 0.5;
  return o;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
  let res = vec2f(G.misc.z, G.misc.w);
  let ndc = in.uv * 2.0 - 1.0;
  let tanHalf = G.camFwd.w;
  let aspect = G.camRight.w;
  let rd = normalize(G.camFwd.xyz + G.camRight.xyz * (ndc.x * aspect * tanHalf) + G.camUp.xyz * (ndc.y * tanHalf));
  let ro = G.camPos.xyz;
  let far = G.dims.w;
  let jitter = vec2f(
    hash31(vec3f(in.pos.xy, G.misc.y * 1.37)),
    hash31(vec3f(in.pos.yx + vec2f(17.0, 31.0), G.misc.y * 0.71 + 3.0))
  );

  let dims = vec3f(G.dims.x, G.dims.y, G.dims.z);
  let dimsI = vec3i(dims);
  let zeroMask = abs(rd) < vec3f(1e-7);
  let inv = 1.0 / select(rd, vec3f(1.0), zeroMask);
  let t0 = (vec3f(0.0) - ro) * inv;
  let t1 = (dims - ro) * inv;
  let tmin = min(t0, t1);
  let tmax = max(t0, t1);
  let tn = max(max(tmin.x, tmin.y), tmin.z);
  let tf = min(min(tmax.x, tmax.y), tmax.z);

  var col = vec3f(0.0);
  var trans = 1.0;
  var tHit = far;
  var hit = false;
  var hitCell = vec3i(0);
  var hitNormal = vec3f(0.0, 1.0, 0.0);
  var hitMat = 0u;

  if (tf >= max(tn, 0.0)) {
    var t = max(tn, 0.0) + 1e-4;
    var cell = min(max(vec3i(floor(ro + rd * t)), vec3i(0)), dimsI - vec3i(1));
    let stepI = vec3i(sign(rd));
    let tDelta = select(abs(inv), vec3f(1e30), zeroMask);
    let nextB = vec3f(cell) + max(vec3f(stepI), vec3f(0.0));
    var tMax = select((nextB - ro) * inv, vec3f(1e30), zeroMask);
    let maxSteps = select(120, 240, G.sky.z > 0.5);
    // face normal of the cell we are currently in: the axis we crossed to enter it
    var faceN = vec3f(0.0, 1.0, 0.0);
    if (tn > 0.0) {
      if (tmin.x >= tmin.y && tmin.x >= tmin.z) { faceN = vec3f(-f32(stepI.x), 0.0, 0.0); }
      else if (tmin.y >= tmin.z) { faceN = vec3f(0.0, -f32(stepI.y), 0.0); }
      else { faceN = vec3f(0.0, 0.0, -f32(stepI.z)); }
    }

    for (var i = 0; i < 460; i++) {
      if (i >= maxSteps) { break; }
      let m = cellAt(cell);
      if (m != 0u) {
        if (isOpaque(m)) {
          let pos = ro + rd * t;
          col += trans * shadeOpaque(pos + faceN * 0.002, faceN, cell, m, rd, jitter, 1.0, t);
          trans = 0.0;
          hit = true;
          tHit = t;
          hitCell = cell;
          hitNormal = faceN;
          hitMat = m;
          break;
        } else {
          let tExit = min(tMax.x, min(tMax.y, tMax.z));
          let thickness = max(tExit - t, 0.02);
          let pos = ro + rd * (t + thickness * 0.5);
          let c = shadeTransparent(pos, faceN, cell, m, rd, thickness, trans > 0.85);
          col += trans * c.rgb * c.a;
          trans *= (1.0 - c.a);
          if (trans < 0.015) { trans = 0.0; break; }
        }
      }
      if (tMax.x < tMax.y && tMax.x < tMax.z) {
        cell.x += stepI.x; t = tMax.x; tMax.x += tDelta.x; faceN = vec3f(-f32(stepI.x), 0.0, 0.0);
      } else if (tMax.y < tMax.z) {
        cell.y += stepI.y; t = tMax.y; tMax.y += tDelta.y; faceN = vec3f(0.0, -f32(stepI.y), 0.0);
      } else {
        cell.z += stepI.z; t = tMax.z; tMax.z += tDelta.z; faceN = vec3f(0.0, 0.0, -f32(stepI.z));
      }
      if (t > far || cell.x < 0 || cell.y < 0 || cell.z < 0 || cell.x >= dimsI.x || cell.y >= dimsI.y || cell.z >= dimsI.z) { break; }
    }
  }

  // sky behind everything
  col += trans * skyColor(rd);

  // distance fog on geometry only
  if (hit) {
    let fogAmt = 1.0 - exp(-tHit * G.fogCol.w);
    let fogSky = skyColorFast(normalize(vec3f(rd.x, 0.06, rd.z)));
    let fogC = mix(G.fogCol.rgb, fogSky, 0.55);
    col = mix(col, fogC, clamp(fogAmt, 0.0, 0.85));
  }

  // debug views (dev only; G.debug.x = 0 in normal use)
  if (G.debug.x > 0.5) {
    if (hit) {
      let dp = ro + rd * tHit + hitNormal * 0.002;
      let dm = matOf(hitMat);
      if (G.debug.x < 1.5) {
        col = albedoAt(hitMat, dp, hitNormal, dm.albedo.rgb, 1.0);
      } else if (G.debug.x < 2.5) {
        let s = softShadow(dp, hitNormal, jitter);
        col = vec3f(s);
      } else if (G.debug.x < 3.5) {
        col = vec3f(neighborAO(hitCell, hitNormal));
      } else if (G.debug.x < 4.5) {
        col = hitNormal * 0.5 + 0.5;
      } else if (G.debug.x < 5.5) {
        col = localGlow(dp, hitNormal, hitCell);
      } else {
        let L = normalize(G.sunDir.xyz);
        let V = -rd;
        let ndl = max(dot(hitNormal, L), 0.0);
        let ndv = max(dot(hitNormal, V), 0.0);
        let rough = clamp(dm.params.x, 0.04, 1.0);
        let metal = clamp(dm.params.y, 0.0, 1.0);
        let alb = albedoAt(hitMat, dp, hitNormal, dm.albedo.rgb, 1.0);
        let F0 = mix(vec3f(0.04), alb, metal);
        let H = normalize(L + V);
        let shin = mix(220.0, 6.0, rough);
        let spec = pow(max(dot(hitNormal, H), 0.0), shin) * ((shin + 8.0) / 25.13) * (0.25 + 0.75 * (1.0 - rough));
        let fres = F0 + (vec3f(1.0) - F0) * pow(1.0 - ndv, 5.0);
        let diffuse = alb * (1.0 - metal);
        let sh = softShadow(dp, hitNormal, jitter);
        if (G.debug.x < 6.5) { col = diffuse * ndl * G.sunCol.rgb * G.sunDir.w * sh; }
        else if (G.debug.x < 7.5) { col = diffuse * mix(vec3f(0.11, 0.08, 0.06), vec3f(0.24, 0.36, 0.62), hitNormal.y * 0.5 + 0.5) * neighborAO(hitCell, hitNormal) * G.sunCol.w; }
        else if (G.debug.x < 8.5) { col = skyColor(reflect(rd, hitNormal)) * fres * (1.0 - rough * 0.85) * neighborAO(hitCell, hitNormal) * (0.35 + 0.65 * metal); }
        else if (G.debug.x < 9.5) { col = fres * spec * ndl * G.sunCol.rgb * G.sunDir.w * sh; }
        else if (G.debug.x < 10.5) { col = vec3f(ndl, ndv, sh); }
        else if (G.debug.x < 11.5) { col = vec3f(shadowRay(dp + hitNormal * 0.02, L, 120.0)); }
        else if (G.debug.x < 12.5) {
          let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(L.y) > 0.9);
          let T = normalize(cross(L, up));
          let B = cross(L, T);
          let o = dp + hitNormal * 0.02;
          let s1 = shadowRay(o, normalize(L + T * (jitter.x * 0.05) + B * (jitter.y * 0.05)), 120.0);
          let s2 = shadowRay(o, normalize(L - T * (jitter.y * 0.05) + B * (jitter.x * 0.05)), 120.0);
          col = vec3f(s1, s2, shadowRay(o, L, 120.0));
        } else if (G.debug.x < 13.5) {
          col = vec3f(step(0.5, ndl), step(0.5, ndv), step(0.5, sh));
        } else if (G.debug.x < 14.5) {
          col = vec3f(step(0.5, sh), step(0.5, softShadow(dp, hitNormal, vec2f(0.5, 0.5))), step(0.5, shadowRay(dp + hitNormal * 0.02, L, 120.0)));
        } else {
          col = vec3f(step(0.5, softShadow(dp, hitNormal, jitter)), step(0.5, softShadow(dp, hitNormal, vec2f(0.5, 0.5))), step(0.5, shadowRay(dp + hitNormal * 0.02, L, 120.0)));
        }
      }
    } else {
      col = vec3f(0.0);
    }
    return vec4f(max(col, vec3f(0.0)), 1.0);
  }

  // brush / selection highlight
  if (G.sel.x > 0.5) {
    let pulse = 0.78 + 0.22 * sin(G.camPos.w * 4.5);
    let center = vec3f(G.sel.y, G.sel.z, G.sel.w) + 0.5;
    let R = G.selN.w + 0.55;
    let oc = ro - center;
    let b = dot(oc, rd);
    let cc = dot(oc, oc) - R * R;
    let disc = b * b - cc;
    if (disc > 0.0) {
      let ts = -b - sqrt(disc);
      if (ts > 0.0 && ts < tHit) {
        let p = ro + rd * ts;
        let n = normalize(p - center);
        let rim = pow(1.0 - abs(dot(n, rd)), 2.0);
        let lat = abs(fract(n.y * 4.0 + 0.5) - 0.5);
        let lon = abs(fract(atan2(n.z, n.x) * 1.2732 + 0.5) - 0.5);
        let line = max(smoothstep(0.07, 0.02, lat), smoothstep(0.07, 0.02, lon));
        let a = clamp(0.08 + rim * 0.5 + line * 0.32, 0.0, 0.9) * pulse;
        let sc = vec3f(0.3, 0.82, 1.0) * (1.1 + rim * 2.4 + line * 1.4);
        col = mix(col, sc, a);
      }
    }
    if (hit && hitCell.x == i32(G.sel.y) && hitCell.y == i32(G.sel.z) && hitCell.z == i32(G.sel.w)) {
      let p = ro + rd * tHit;
      let lp = fract(p);
      var uv2 = vec2f(lp.x, lp.y);
      if (abs(hitNormal.y) > 0.5) { uv2 = vec2f(lp.x, lp.z); }
      else if (abs(hitNormal.x) > 0.5) { uv2 = vec2f(lp.z, lp.y); }
      let e = min(min(uv2.x, 1.0 - uv2.x), min(uv2.y, 1.0 - uv2.y));
      let outline = smoothstep(0.1, 0.03, e);
      col = mix(col, vec3f(0.55, 0.95, 1.0) * 2.4, outline * 0.85 * pulse);
    }
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
`;
