// ============================================================================
// AEROBOARD-3D · PHASE 1 — flight dynamics core (AssemblyScript → wasm32)
// Compile:
//   asc assembly/physics.ts -o /tmp/aeroboard-physics.wasm \
//       --optimize -O3 --runtime stub --noAssert
// State layout (24 x f32), read via statePtr() + exported memory:
//   0..2  position (x, y, z)          3..5  velocity (x, y, z)
//   6     yaw                         7     pitch (visual)
//   8     roll (visual)               9     smoothed thrust 0..1
//   10..19 rotor speeds [10]          20    horizontal speed
//   21    last collision flags        22    sim time
//   23    input magnitude (HUD glow)
// ============================================================================

export const STATE_FLOATS: i32 = 24;

const S = new Float32Array(STATE_FLOATS);

// --- indices ---------------------------------------------------------------
const PX: i32 = 0, PY: i32 = 1, PZ: i32 = 2;
const VX: i32 = 3, VY: i32 = 4, VZ: i32 = 5;
const YAW: i32 = 6, PITCH: i32 = 7, ROLL: i32 = 8;
const THRUST: i32 = 9, ROT0: i32 = 10, SPEED: i32 = 20;
const FLAGS: i32 = 21, TIME: i32 = 22, IMAG: i32 = 23;

@inline function clampf(v: f32, lo: f32, hi: f32): f32 {
  return Mathf.max(lo, Mathf.min(hi, v));
}

// Canyon half-width — shared with the renderer so walls match collisions.
export function canyonHalfWidth(z: f32): f32 {
  return 24.0 + 7.0 * Mathf.sin(z * 0.018) + 3.0 * Mathf.sin(z * 0.043 + 1.7);
}

export function reset(): void {
  S[PX] = 0; S[PY] = 6; S[PZ] = 0;
  S[VX] = 0; S[VY] = 0; S[VZ] = 0;
  S[YAW] = 0; S[PITCH] = 0; S[ROLL] = 0;
  S[THRUST] = 0.35;
  for (let i = 0; i < 10; i++) S[ROT0 + i] = 0.35;
  S[SPEED] = 0; S[FLAGS] = 0; S[TIME] = 0; S[IMAG] = 0;
}

// Returns collision bitmask: 1 = wall, 2 = floor, 4 = ceiling.
export function step(
  dt: f32,
  ix: f32, iz: f32, yawIn: f32, upIn: f32,
  hover: f32, maxSpeed: f32, response: f32
): i32 {
  const t: f32 = S[TIME];
  const yaw: f32 = S[YAW];
  const sy: f32 = Mathf.sin(yaw);
  const cy: f32 = Mathf.cos(yaw);

  // Desired velocity in the yaw frame. forward = (sin, 0, -cos), right = (cos, 0, sin)
  const tvx: f32 = (cy * ix + sy * iz) * maxSpeed;
  const tvz: f32 = (sy * ix - cy * iz) * maxSpeed;

  const blend: f32 = 1.0 - Mathf.exp(-response * dt);
  let vx: f32 = S[VX] + (tvx - S[VX]) * blend;
  let vz: f32 = S[VZ] + (tvz - S[VZ]) * blend;

  // Vertical spring toward hover altitude (+ manual up/down offset)
  const targetY: f32 = clampf(hover + upIn * 14.0, 1.5, 55.0);
  let vy: f32 = S[VY] + ((targetY - S[PY]) * 6.0 - S[VY] * 3.0) * dt;
  vy = clampf(vy, -22.0, 22.0);

  // Yaw integrates directly
  const newYaw: f32 = yaw + yawIn * 1.9 * dt;

  // Attitude (visual) — pitch from local forward speed, roll from strafe/yaw
  const fs: f32 = vx * sy - vz * cy;
  const speed: f32 = Mathf.sqrt(vx * vx + vz * vz);
  const pitchT: f32 = clampf(-fs / maxSpeed * 0.38, -0.45, 0.45);
  const rollT: f32 = clampf(-ix * 0.35 - yawIn * 0.15, -0.5, 0.5);
  const att: f32 = Mathf.min(1.0, dt * 5.0);
  const pitch: f32 = S[PITCH] + (pitchT - S[PITCH]) * att;
  const roll: f32 = S[ROLL] + (rollT - S[ROLL]) * att;

  // Thrust smoothing — idle + speed + climb effort
  const climb: f32 = Mathf.abs(targetY - S[PY]);
  const thrustT: f32 = clampf(
    0.32 + speed / maxSpeed * 0.45 + Mathf.abs(upIn) * 0.18 + climb * 0.02,
    0.0, 1.0
  );
  const thrust: f32 = S[THRUST] + (thrustT - S[THRUST]) * Mathf.min(1.0, dt * 4.0);

  // Integrate position
  let px: f32 = S[PX] + vx * dt;
  let py: f32 = S[PY] + vy * dt;
  let pz: f32 = S[PZ] + vz * dt;

  // ---- collisions ---------------------------------------------------------
  let flags: i32 = 0;
  const hw: f32 = canyonHalfWidth(pz) - 1.2;
  if (px > hw)  { px = hw;  vx = -Mathf.abs(vx) * 0.4; flags |= 1; }
  if (px < -hw) { px = -hw; vx =  Mathf.abs(vx) * 0.4; flags |= 1; }
  if (py < 1.2) { py = 1.2; vy =  Mathf.abs(vy) * 0.3; flags |= 2; }
  if (py > 55.0){ py = 55.0; vy = -Mathf.abs(vy) * 0.3; flags |= 4; }

  // ---- 10-rotor allocation -------------------------------------------------
  const nt: f32 = t + dt;
  for (let i = 0; i < 10; i++) {
    const side: f32 = i < 5 ? -1.0 : 1.0;
    const diff: f32 =
      roll * side * 0.12 + yawIn * side * 0.08 + 0.05 * Mathf.sin(nt * 4.0 + <f32>i * 1.3);
    S[ROT0 + i] = clampf(0.25 + thrust * 0.75 + diff, 0.05, 1.25);
  }

  // ---- write back ----------------------------------------------------------
  S[PX] = px; S[PY] = py; S[PZ] = pz;
  S[VX] = vx; S[VY] = vy; S[VZ] = vz;
  S[YAW] = newYaw; S[PITCH] = pitch; S[ROLL] = roll;
  S[THRUST] = thrust; S[SPEED] = speed; S[FLAGS] = <f32>flags;
  S[TIME] = nt;
  S[IMAG] = clampf(Mathf.abs(ix) + Mathf.abs(iz) + Mathf.abs(yawIn) * 0.5 + Mathf.abs(upIn) * 0.5, 0.0, 2.0);
  return flags;
}

export function statePtr(): usize {
  return S.dataStart;
}