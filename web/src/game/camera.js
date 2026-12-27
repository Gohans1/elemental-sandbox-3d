// Free-fly camera math. World units are voxel cells.
// yaw 0 looks down -Z, positive yaw turns right (toward +X), positive pitch looks up.

export const DEFAULT_FOV = 1.15;
export const PITCH_LIMIT = 1.45;
export const MOVE_SPEED = 16;
export const SPRINT_SPEED = 30;
export const ACCEL_RATE = 14;
export const DECEL_RATE = 10;
export const DEFAULT_SENSITIVITY = 0.0022;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createCameraState(spawn = {}) {
  return {
    pos: spawn.pos ? [...spawn.pos] : [40, 30, 64],
    vel: [0, 0, 0],
    yaw: spawn.yaw ?? 0,
    pitch: spawn.pitch ?? -0.25,
    fovY: spawn.fovY ?? DEFAULT_FOV,
    near: 0.1,
    far: 512,
    intro: null,
  };
}

export function cameraBasis(yaw, pitch) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  return {
    forward: [sy * cp, sp, -cy * cp],
    right: [cy, 0, sy],
    up: [-sy * sp, cp, cy * sp],
  };
}

export function buildCameraView(state) {
  const { forward, right, up } = cameraBasis(state.yaw, state.pitch);
  return {
    pos: [...state.pos],
    forward, right, up,
    fovY: state.fovY,
    near: state.near,
    far: state.far,
  };
}

export function applyLook(state, dx, dy, sensitivity = DEFAULT_SENSITIVITY) {
  state.yaw += dx * sensitivity;
  state.pitch = clamp(state.pitch - dy * sensitivity, -PITCH_LIMIT, PITCH_LIMIT);
  if (state.yaw > Math.PI) state.yaw -= Math.PI * 2;
  else if (state.yaw < -Math.PI) state.yaw += Math.PI * 2;
}

export function lookAt(from, target) {
  const dx = target[0] - from[0];
  const dy = target[1] - from[1];
  const dz = target[2] - from[2];
  return {
    yaw: Math.atan2(dx, -dz),
    pitch: clamp(Math.atan2(dy, Math.hypot(dx, dz)), -PITCH_LIMIT, PITCH_LIMIT),
  };
}

// Virtual joystick math: dx/dy are pixels from the stick centre. Returns the clamped knob
// offset (px, py) and a dead-zoned unit-disc vector (x = strafe, y = screen-down).
export function stickVector(dx, dy, radius, deadzone = 0.12) {
  const r = Math.max(1, radius);
  const len = Math.hypot(dx, dy);
  const k = len > r ? r / len : 1;
  const px = dx * k, py = dy * k;
  const nx = px / r, ny = py / r;
  const mag = Math.hypot(nx, ny);
  if (mag <= deadzone) return { x: 0, y: 0, px, py };
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const f = scaled / mag;
  return { x: nx * f, y: ny * f, px, py };
}

export function integrateCamera(state, input, dt, bounds) {
  const { forward, right } = cameraBasis(state.yaw, 0);
  const f = clamp((input.forward ? 1 : 0) - (input.back ? 1 : 0) + (input.axisY || 0), -1, 1);
  const r = clamp((input.right ? 1 : 0) - (input.left ? 1 : 0) + (input.axisX || 0), -1, 1);
  const u = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  let wx = forward[0] * f + right[0] * r;
  let wy = u;
  let wz = forward[2] * f + right[2] * r;
  const len = Math.hypot(wx, wy, wz);
  const moving = len > 1e-6;
  if (moving) { wx /= len; wy /= len; wz /= len; }
  const speed = input.sprint ? SPRINT_SPEED : MOVE_SPEED;
  const k = 1 - Math.exp(-dt * (moving ? ACCEL_RATE : DECEL_RATE));
  state.vel[0] += (wx * speed - state.vel[0]) * k;
  state.vel[1] += (wy * speed - state.vel[1]) * k;
  state.vel[2] += (wz * speed - state.vel[2]) * k;
  for (let i = 0; i < 3; i++) {
    state.pos[i] += state.vel[i] * dt;
    if (bounds) {
      const lo = bounds.min[i], hi = bounds.max[i];
      if (state.pos[i] < lo) { state.pos[i] = lo; if (state.vel[i] < 0) state.vel[i] = 0; }
      else if (state.pos[i] > hi) { state.pos[i] = hi; if (state.vel[i] > 0) state.vel[i] = 0; }
    }
  }
  return moving;
}

export function startIntro(state, { center, duration = 2.8, sweep = 0.85, radiusScale = 1.3, heightLift = 5 }) {
  const to = { pos: [...state.pos], yaw: state.yaw, pitch: state.pitch };
  const dx = to.pos[0] - center[0], dz = to.pos[2] - center[2];
  const r1 = Math.max(1, Math.hypot(dx, dz));
  const a1 = Math.atan2(dz, dx);
  state.intro = {
    t: 0,
    duration,
    to,
    center: [...center],
    a0: a1 + sweep,
    a1,
    r0: r1 * radiusScale,
    r1,
    h0: to.pos[1] - center[1] + heightLift,
    h1: to.pos[1] - center[1],
    yaw0: to.yaw - sweep * 0.8,
    pitch0: to.pitch - 0.12,
  };
  state.vel[0] = state.vel[1] = state.vel[2] = 0;
  updateIntro(state, 0);
}

export function updateIntro(state, dt) {
  const it = state.intro;
  if (!it) return false;
  it.t = Math.min(it.duration, it.t + dt);
  const u = easeInOut(it.t / it.duration);
  const a = it.a0 + (it.a1 - it.a0) * u;
  const r = it.r0 + (it.r1 - it.r0) * u;
  const h = it.h0 + (it.h1 - it.h0) * u;
  state.pos[0] = it.center[0] + Math.cos(a) * r;
  state.pos[1] = it.center[1] + h;
  state.pos[2] = it.center[2] + Math.sin(a) * r;
  state.yaw = it.yaw0 + (it.to.yaw - it.yaw0) * u;
  state.pitch = it.pitch0 + (it.to.pitch - it.pitch0) * u;
  if (it.t >= it.duration) {
    state.pos = [...it.to.pos];
    state.yaw = it.to.yaw;
    state.pitch = it.to.pitch;
    state.intro = null;
    return false;
  }
  return true;
}

export function cancelIntro(state) {
  state.intro = null;
}
