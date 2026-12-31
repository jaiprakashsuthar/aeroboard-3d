// ============================================================================
// AEROBOARD-3D · PHASE 1 — TypeScript reference implementation.
// Mirrors assembly/physics.ts line-for-line (f64 instead of f32). Used for
// unit tests, the WASM parity check, and as a graceful runtime fallback when
// WebAssembly is unavailable. The renderer only ever talks to FlightEngine.
// ============================================================================

export const STATE_FLOATS = 24;

export const PX = 0, PY = 1, PZ = 2;
export const VX = 3, VY = 4, VZ = 5;
export const YAW = 6, PITCH = 7, ROLL = 8;
export const THRUST = 9, ROT0 = 10, SPEED = 20;
export const FLAGS = 21, TIME = 22, IMAG = 23;

export interface InputState {
  ix: number;    // strafe  (-1 left … +1 right)
  iz: number;    // forward (-1 back  … +1 forward)
  yawIn: number; // yaw     (-1 left  … +1 right)
  upIn: number;  // lift    (-1 down  … +1 up)
}

export const ZERO_INPUT: InputState = { ix: 0, iz: 0, yawIn: 0, upIn: 0 };

export interface DynParams {
  hoverHeight: number;
  maxSpeed: number;
  response: number;
}

export type CameraMode = "orbit" | "chase" | "deck" | "cinematic" | "top";
export type Quality = "low" | "medium" | "high";
export type ThemeId = "neon" | "ember" | "viridian" | "solar";

export interface FlightParams extends DynParams {
  timeScale: number;
  cameraMode: CameraMode;
  camDist: number;
  fov: number;
  bloom: number;
  fog: number;
  rotorGlow: number;
  theme: ThemeId;
  quality: Quality;
  wireframe: boolean;
  particles: boolean;
  trail: boolean;
  grid: boolean;
  hoverHold: boolean;
  lightPillars: boolean;
  ringRadius: number;
}

export const DEFAULT_PARAMS: FlightParams = {
  hoverHeight: 8,
  maxSpeed: 32,
  response: 3.8,
  timeScale: 1,
  cameraMode: "chase",
  camDist: 12.5,
  fov: 60,
  bloom: 0.78,
  fog: 0.0036,
  rotorGlow: 1.85,
  theme: "neon",
  quality: "high",
  wireframe: false,
  particles: true,
  trail: true,
  grid: true,
  hoverHold: true,
  lightPillars: true,
  ringRadius: 7.0,
};

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Canyon half-width — identical formula in WASM, TS and the renderer. */
export function canyonHalfWidth(z: number): number {
  return 24 + 7 * Math.sin(z * 0.018) + 3 * Math.sin(z * 0.043 + 1.7);
}

export function tsReset(s: Float32Array): void {
  s.fill(0);
  s[PY] = 6;
  s[THRUST] = 0.35;
  for (let i = 0; i < 10; i++) s[ROT0 + i] = 0.35;
}

/** Returns collision bitmask: 1 = wall, 2 = floor, 4 = ceiling. */
export function tsStep(
  s: Float32Array,
  dt: number,
  inp: InputState,
  p: DynParams
): number {
  const t = s[TIME];
  const yaw = s[YAW];
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);

  const tvx = (cy * inp.ix + sy * inp.iz) * p.maxSpeed;
  const tvz = (sy * inp.ix - cy * inp.iz) * p.maxSpeed;

  const blend = 1 - Math.exp(-p.response * dt);
  let vx = s[VX] + (tvx - s[VX]) * blend;
  let vz = s[VZ] + (tvz - s[VZ]) * blend;

  const targetY = clamp(p.hoverHeight + inp.upIn * 14, 1.5, 55);
  let vy = s[VY] + ((targetY - s[PY]) * 6 - s[VY] * 3) * dt;
  vy = clamp(vy, -22, 22);

  const newYaw = yaw + inp.yawIn * 1.9 * dt;

  const fs = vx * sy - vz * cy;
  const speed = Math.sqrt(vx * vx + vz * vz);
  const pitchT = clamp((-fs / p.maxSpeed) * 0.38, -0.45, 0.45);
  const rollT = clamp(-inp.ix * 0.35 - inp.yawIn * 0.15, -0.5, 0.5);
  const att = Math.min(1, dt * 5);
  const pitch = s[PITCH] + (pitchT - s[PITCH]) * att;
  const roll = s[ROLL] + (rollT - s[ROLL]) * att;

  const climb = Math.abs(targetY - s[PY]);
  const thrustT = clamp(
    0.32 + (speed / p.maxSpeed) * 0.45 + Math.abs(inp.upIn) * 0.18 + climb * 0.02,
    0,
    1
  );
  const thrust = s[THRUST] + (thrustT - s[THRUST]) * Math.min(1, dt * 4);

  let px = s[PX] + vx * dt;
  let py = s[PY] + vy * dt;
  let pz = s[PZ] + vz * dt;

  let flags = 0;
  const hw = canyonHalfWidth(pz) - 1.2;
  if (px > hw) { px = hw; vx = -Math.abs(vx) * 0.4; flags |= 1; }
  if (px < -hw) { px = -hw; vx = Math.abs(vx) * 0.4; flags |= 1; }
  if (py < 1.2) { py = 1.2; vy = Math.abs(vy) * 0.3; flags |= 2; }
  if (py > 55) { py = 55; vy = -Math.abs(vy) * 0.3; flags |= 4; }

  const nt = t + dt;
  for (let i = 0; i < 10; i++) {
    const side = i < 5 ? -1 : 1;
    const diff = roll * side * 0.12 + inp.yawIn * side * 0.08 + 0.05 * Math.sin(nt * 4 + i * 1.3);
    s[ROT0 + i] = clamp(0.25 + thrust * 0.75 + diff, 0.05, 1.25);
  }

  s[PX] = px; s[PY] = py; s[PZ] = pz;
  s[VX] = vx; s[VY] = vy; s[VZ] = vz;
  s[YAW] = newYaw; s[PITCH] = pitch; s[ROLL] = roll;
  s[THRUST] = thrust; s[SPEED] = speed; s[FLAGS] = flags;
  s[TIME] = nt;
  s[IMAG] = clamp(Math.abs(inp.ix) + Math.abs(inp.iz) + Math.abs(inp.yawIn) * 0.5 + Math.abs(inp.upIn) * 0.5, 0, 2);
  return flags;
}

// ---------------------------------------------------------------------------
// Rings / scoring (game layer — lives in TS on both WASM and fallback paths)
// ---------------------------------------------------------------------------

export interface Ring {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export const RING_COUNT = 8;
export const WORLD_WRAP_Z = -760;
export const WORLD_WRAP_LEN = 800;

/** Deterministic LCG so ring layouts are reproducible across runs/tests. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function ringSpot(rand: () => number, z: number): { x: number; y: number } {
  const room = Math.max(1.5, canyonHalfWidth(z) - 8.5);
  const x = (rand() * 2 - 1) * room;
  const y = 5 + rand() * 9;
  return { x, y };
}

export function makeRings(seed = 1337): Ring[] {
  const rand = makeRng(seed);
  const rings: Ring[] = [];
  for (let i = 0; i < RING_COUNT; i++) {
    const z = -(60 + i * 85);
    const { x, y } = ringSpot(rand, z);
    rings.push({ x, y, z, radius: 6.5 });
  }
  return rings;
}