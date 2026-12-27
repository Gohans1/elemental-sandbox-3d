// WGSL source for the HDR post-processing stack.
export const POST_WGSL = String.raw`// HDR post stack: bright-pass -> separable Gaussian bloom -> ACES composite.

struct PostParams {
  a: vec4f, // pass specific
  b: vec4f, // pass specific
};

@group(0) @binding(0) var<uniform> P: PostParams;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;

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

fn softThreshold(c: vec3f, threshold: f32, knee: f32) -> vec3f {
  let br = max(c.r, max(c.g, c.b));
  let soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  let soft2 = soft * soft / (4.0 * knee + 1e-5);
  let contrib = max(soft2, br - threshold) / max(br, 1e-5);
  return c * max(contrib, 0.0);
}

// P.a = (threshold, knee, 1/srcW, 1/srcH)
@fragment
fn bright_fs(in: VsOut) -> @location(0) vec4f {
  let o = P.a.zw * 0.5;
  var c = textureSample(srcTex, srcSmp, in.uv + vec2f(o.x, o.y)).rgb;
  c += textureSample(srcTex, srcSmp, in.uv + vec2f(-o.x, o.y)).rgb;
  c += textureSample(srcTex, srcSmp, in.uv + vec2f(o.x, -o.y)).rgb;
  c += textureSample(srcTex, srcSmp, in.uv + vec2f(-o.x, -o.y)).rgb;
  c *= 0.25;
  c = min(c, vec3f(24.0)); // tame sun-disc fireflies before blurring
  return vec4f(softThreshold(c, P.a.x, P.a.y), 1.0);
}

// P.a = (dirX, dirY, 1/srcW, 1/srcH)
@fragment
fn blur_fs(in: VsOut) -> @location(0) vec4f {
  let step = P.a.xy * P.a.zw;
  let w0 = 0.2270270270;
  let w1 = 0.1945945946;
  let w2 = 0.1216216216;
  let w3 = 0.0540540541;
  let w4 = 0.0162162162;
  var c = textureSample(srcTex, srcSmp, in.uv).rgb * w0;
  c += textureSample(srcTex, srcSmp, in.uv + step * 1.0).rgb * w1;
  c += textureSample(srcTex, srcSmp, in.uv - step * 1.0).rgb * w1;
  c += textureSample(srcTex, srcSmp, in.uv + step * 2.0).rgb * w2;
  c += textureSample(srcTex, srcSmp, in.uv - step * 2.0).rgb * w2;
  c += textureSample(srcTex, srcSmp, in.uv + step * 3.0).rgb * w3;
  c += textureSample(srcTex, srcSmp, in.uv - step * 3.0).rgb * w3;
  c += textureSample(srcTex, srcSmp, in.uv + step * 4.0).rgb * w4;
  c += textureSample(srcTex, srcSmp, in.uv - step * 4.0).rgb * w4;
  return vec4f(c, 1.0);
}

fn aces(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

fn grainHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// P.a = (exposure, bloomStrength, vignette, grain)
// P.b = (time, chromaticAberration, aspect, unused)
@fragment
fn composite_fs(in: VsOut) -> @location(0) vec4f {
  let uv = in.uv;
  let c = uv - 0.5;
  let r2 = dot(c, c);
  let ca = c * P.b.y * r2;
  let sceneR = textureSample(srcTex, srcSmp, uv + ca).r;
  let sceneG = textureSample(srcTex, srcSmp, uv).g;
  let sceneB = textureSample(srcTex, srcSmp, uv - ca).b;
  var col = vec3f(sceneR, sceneG, sceneB);
  let bloom = textureSample(bloomTex, srcSmp, uv).rgb;
  col += bloom * P.a.y;
  col *= P.a.x;
  col = aces(col);
  // vignette (in display-referred linear)
  let vd = length(c * vec2f(P.b.z, 1.0)) * 1.42;
  let vig = smoothstep(0.35, 1.08, vd);
  col *= 1.0 - P.a.z * vig;
  // film grain (luma weighted so blacks stay clean)
  let g = grainHash(uv * vec2f(1920.0, 1080.0) + vec2f(fract(P.b.x * 7.13) * 311.0, fract(P.b.x * 3.71) * 173.0)) - 0.5;
  let luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col += g * P.a.w * (0.35 + 0.65 * (1.0 - luma));
  // gamma encode
  col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // gentle grade: a touch of saturation and an S-curve for punch
  let lum = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = mix(vec3f(lum), col, 1.1);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.16);
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;
