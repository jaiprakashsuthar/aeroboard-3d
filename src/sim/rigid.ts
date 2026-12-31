// ============================================================================
// AEROBOARD-3D · PHASE 3 — JavaScript wrapper for the Blood WASM32 core.
//
// The module is blood/physics.blood compiled to out/aeroboard_3d.wasm and
// embedded as base64 so the single-file build works offline with no fetch.
// Top-level `let` bindings + BigInt(i) wrappers keep i64 WASM exports safe
// and explicit.
// ============================================================================

import { AEROBOARD_3D_WASM_B64 } from "../generated/aeroboard_3d.wasm.b64";

/** Field order must match `pub struct RigidBody` in blood/physics.blood. */
export const RIGID_FIELD_NAMES = [
  "px", "py", "pz",
  "vx", "vy", "vz",
  "pitch", "roll", "yaw",
  "wp", "wr", "wy",
  "thrust", "mode", "time", "flags", "tilt",
  "boost", "boost_mix", "energy", "hover_hold", "hover_alt",
] as const;

export type RigidField = (typeof RIGID_FIELD_NAMES)[number];
export type RigidSnapshot = Record<RigidField, number>;

const IDX = Object.fromEntries(RIGID_FIELD_NAMES.map((n, i) => [n, i])) as Record<RigidField, number>;

/** Peak lift command in newtons (LIFT_MAX_N in physics.blood). */
export const LIFT_MAX_N = 15.7;
/** Hard attitude limit in radians (MAX_ATTITUDE_RAD in physics.blood). */
export const MAX_ATTITUDE_RAD = 1.05;
/** AMO lean command ceiling in radians (AMO_MAX_LEAN_RAD in physics.blood). */
export const AMO_MAX_LEAN_RAD = 0.5;

/** Contact bits returned by aero_step. */
export const CONTACT_GROUND = 1;
export const CONTACT_ATTITUDE = 2;
export const CONTACT_WALL = 4;

export type ControlLaw = "raw" | "amo";

/** Pilot inputs, each in its native range. */
export interface RigidInput {
  /** Space = +1 (climb), Shift = -1 (dive), 0 = idle/hover-hold */
  lift: number;
  /** W = +1 (tilt nose-down, thrust forward), S = -1 */
  fwd: number;
  /** D = +1 (right), A = -1 (left) */
  strafe: number;
  /** E = +1, Q = -1 */
  yaw: number;
  /** B / F / Boost button */
  boost?: boolean;
}

export const NO_RIGID_INPUT: RigidInput = { lift: 0, fwd: 0, strafe: 0, yaw: 0, boost: false };

export const COURSE_STRUCT_BYTES = 280; // 24*8 + 3*8 + 3*8 + 8 = 248..280 bytes (padded safely)
export const COURSE_RING_COUNT = 8;
export const COURSE_PASS_RADIUS_M = 6.5;

export interface CourseRing {
  x: number;
  y: number;
  z: number;
}

export interface Course {
  readonly kind: "blood-wasm32" | "ts";
  readonly radius: number;
  init(): void;
  step(dt: number, px: number, py: number, pz: number): boolean;
  ring(idx: number): CourseRing;
  setRadius(r: number): void;
  shiftZ(dz: number): void;
  readonly active: number;
  readonly cleared: number;
  readonly time: number;
  readonly bestTime: number;
  readonly lastSplit: number;
  readonly laps: number;
}

export interface RigidExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  aero_field_count(): number;
  aero_init(ptr: number, h0: number, amo: number): void;
  aero_set_mode(ptr: number, amo: number): number;
  aero_toggle_mode(ptr: number): number;
  aero_step(ptr: number, dt: number, lift: number, fwd: number, strafe: number, yaw: number): number;
  aero_set_boost(ptr: number, active: number): number;
  aero_set_hover_hold(ptr: number, active: number, targetAlt: number): void;
  aero_shift_z(ptr: number, dz: number): void;
  // Phase 3 course exports (i64 args/returns cross as BigInt)
  course_init(ptr: number): void;
  course_step(ptr: number, dt: number, px: number, py: number, pz: number): bigint;
  course_shift_z(ptr: number, dz: number): void;
  course_set_radius(ptr: number, r: number): void;
  ring_x(ptr: number, idx: bigint): number;
  ring_y(ptr: number, idx: bigint): number;
  ring_z(ptr: number, idx: bigint): number;
  active_ring(ptr: number): bigint;
  rings_cleared(ptr: number): bigint;
  course_time(ptr: number): number;
  course_best_time(ptr: number): number;
  course_last_split(ptr: number): number;
  course_laps(ptr: number): bigint;
}

// Top-level `let` slots for shared top-level i64 BigInt wrappers.
let activeCoursePtr = 0;
let activeCourseEx: RigidExports | null = null;

export let callRingX = (i: number): number =>
  activeCourseEx ? activeCourseEx.ring_x(activeCoursePtr, BigInt(i)) : 0;
export let callRingY = (i: number): number =>
  activeCourseEx ? activeCourseEx.ring_y(activeCoursePtr, BigInt(i)) : 0;
export let callRingZ = (i: number): number =>
  activeCourseEx ? activeCourseEx.ring_z(activeCoursePtr, BigInt(i)) : 0;
export let callActiveRing = (): number =>
  activeCourseEx ? Number(activeCourseEx.active_ring(activeCoursePtr)) : 0;
export let callRingsCleared = (): number =>
  activeCourseEx ? Number(activeCourseEx.rings_cleared(activeCoursePtr)) : 0;
export let callCourseTime = (): number =>
  activeCourseEx ? activeCourseEx.course_time(activeCoursePtr) : 0;

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Blood/WASM course sharing the live RigidFlight wasm instance. */
export class BloodCourse implements Course {
  readonly kind = "blood-wasm32" as const;
  private readonly ex: RigidExports;
  private readonly ptr: number;
  private radiusVal = COURSE_PASS_RADIUS_M;

  static create(ex: RigidExports): BloodCourse {
    const need = [
      "course_init", "course_step", "ring_x", "ring_y", "ring_z",
      "active_ring", "rings_cleared", "course_time",
    ];
    for (const n of need) {
      if (typeof (ex as unknown as Record<string, unknown>)[n] !== "function") {
        throw new Error(`aeroboard course: missing wasm export ${n}`);
      }
    }
    const ptr = ex.blood_alloc(COURSE_STRUCT_BYTES, 16) >>> 0;
    if (ptr === 0) throw new Error("aeroboard course: blood_alloc failed");
    const c = new BloodCourse(ex, ptr);
    activeCourseEx = ex;
    activeCoursePtr = ptr;
    c.init();
    return c;
  }

  private constructor(ex: RigidExports, ptr: number) {
    this.ex = ex;
    this.ptr = ptr;
  }

  init(): void {
    this.ex.course_init(this.ptr);
    if (this.radiusVal !== COURSE_PASS_RADIUS_M && typeof this.ex.course_set_radius === "function") {
      this.ex.course_set_radius(this.ptr, this.radiusVal);
    }
    activeCourseEx = this.ex;
    activeCoursePtr = this.ptr;
  }

  step(dt: number, px: number, py: number, pz: number): boolean {
    return this.ex.course_step(this.ptr, dt, px, py, pz) === 1n;
  }

  ring(idx: number): CourseRing {
    const i = BigInt(idx);
    return {
      x: this.ex.ring_x(this.ptr, i),
      y: this.ex.ring_y(this.ptr, i),
      z: this.ex.ring_z(this.ptr, i),
    };
  }

  setRadius(r: number): void {
    this.radiusVal = Math.max(3.5, Math.min(12, r));
    if (typeof this.ex.course_set_radius === "function") {
      this.ex.course_set_radius(this.ptr, this.radiusVal);
    }
  }

  shiftZ(dz: number): void {
    if (typeof this.ex.course_shift_z === "function") {
      this.ex.course_shift_z(this.ptr, dz);
    }
  }

  get radius(): number {
    return this.radiusVal;
  }
  get active(): number {
    return Number(this.ex.active_ring(this.ptr));
  }
  get cleared(): number {
    return Number(this.ex.rings_cleared(this.ptr));
  }
  get time(): number {
    return this.ex.course_time(this.ptr);
  }
  get bestTime(): number {
    return typeof this.ex.course_best_time === "function" ? this.ex.course_best_time(this.ptr) : 0;
  }
  get lastSplit(): number {
    return typeof this.ex.course_last_split === "function" ? this.ex.course_last_split(this.ptr) : 0;
  }
  get laps(): number {
    return typeof this.ex.course_laps === "function" ? Number(this.ex.course_laps(this.ptr)) : Math.floor(this.cleared / COURSE_RING_COUNT);
  }
}

/** TypeScript mirror of the Blood course, used when WebAssembly is unavailable. */
export class TsCourse implements Course {
  readonly kind = "ts" as const;
  private radiusVal = COURSE_PASS_RADIUS_M;
  private rings: CourseRing[];
  private activeIdx = 0;
  private clearedCount = 0;
  private timer = 0;
  private best = 0;
  private split = 0;
  private lapCount = 0;

  constructor() {
    this.rings = Array.from({ length: COURSE_RING_COUNT }, (_, i) => ({
      x: 12 * Math.sin(i * 0.9),
      y: 8 + 4 * Math.sin(i * 1.3 + 0.5),
      z: -(60 + i * 85),
    }));
  }

  init(): void {
    this.activeIdx = 0;
    this.clearedCount = 0;
    this.timer = 0;
    this.split = 0;
    this.rings = Array.from({ length: COURSE_RING_COUNT }, (_, i) => ({
      x: 12 * Math.sin(i * 0.9),
      y: 8 + 4 * Math.sin(i * 1.3 + 0.5),
      z: -(60 + i * 85),
    }));
  }

  step(dt: number, px: number, py: number, pz: number): boolean {
    this.timer += dt;
    const r = this.rings[this.activeIdx];
    const dx = px - r.x;
    const dy = py - r.y;
    const dz = pz - r.z;
    if (dx * dx + dy * dy + dz * dz < this.radiusVal * this.radiusVal) {
      this.split = this.timer;
      this.clearedCount += 1;
      this.activeIdx += 1;
      if (this.activeIdx >= COURSE_RING_COUNT) {
        this.activeIdx = 0;
        this.lapCount += 1;
        if (this.best <= 0 || this.timer < this.best) this.best = this.timer;
        this.timer = 0;
      }
      return true;
    }
    return false;
  }

  ring(idx: number): CourseRing {
    const c = Math.max(0, Math.min(COURSE_RING_COUNT - 1, idx));
    return this.rings[c];
  }

  setRadius(r: number): void {
    this.radiusVal = Math.max(3.5, Math.min(12, r));
  }

  shiftZ(dz: number): void {
    for (const r of this.rings) r.z += dz;
  }

  get radius(): number { return this.radiusVal; }
  get active(): number { return this.activeIdx; }
  get cleared(): number { return this.clearedCount; }
  get time(): number { return this.timer; }
  get bestTime(): number { return this.best; }
  get lastSplit(): number { return this.split; }
  get laps(): number { return this.lapCount; }
}

export class RigidFlight {
  readonly kind = "blood-wasm32" as const;
  private readonly ex: RigidExports;
  private readonly ptr: number;
  private buf: ArrayBuffer;
  private f: Float64Array;

  private constructor(ex: RigidExports, ptr: number) {
    this.ex = ex;
    this.ptr = ptr;
    this.buf = ex.memory.buffer;
    this.f = new Float64Array(this.buf, ptr, RIGID_FIELD_NAMES.length);
  }

  /** Instantiate the embedded module. Throws if the layout does not match. */
  static create(): RigidFlight {
    const mod = new WebAssembly.Module(base64ToBytes(AEROBOARD_3D_WASM_B64));
    const inst = new WebAssembly.Instance(mod, {});
    const ex = inst.exports as unknown as RigidExports;
    ex.__wasm_call_ctors?.();
    const count = ex.aero_field_count();
    if (count !== RIGID_FIELD_NAMES.length) {
      throw new Error(`aeroboard rigid core: layout mismatch (wasm ${count}, js ${RIGID_FIELD_NAMES.length})`);
    }
    const ptr = ex.blood_alloc(count * 8, 16) >>> 0;
    if (ptr === 0) throw new Error("aeroboard rigid core: blood_alloc failed");
    return new RigidFlight(ex, ptr);
  }

  private fields(): Float64Array {
    if (this.buf !== this.ex.memory.buffer) {
      this.buf = this.ex.memory.buffer;
      this.f = new Float64Array(this.buf, this.ptr, RIGID_FIELD_NAMES.length);
    }
    return this.f;
  }

  get law(): ControlLaw {
    return this.fields()[IDX.mode] > 0.5 ? "amo" : "raw";
  }

  init(h0: number, law: ControlLaw, hoverHold = false): void {
    this.ex.aero_init(this.ptr, h0, law === "amo" ? 1 : 0);
    if (hoverHold) this.setHoverHold(true, h0);
  }

  setLaw(law: ControlLaw): ControlLaw {
    this.ex.aero_set_mode(this.ptr, law === "amo" ? 1 : 0);
    return this.law;
  }

  toggleLaw(): ControlLaw {
    this.ex.aero_toggle_mode(this.ptr);
    return this.law;
  }

  setBoost(active: boolean): void {
    this.ex.aero_set_boost(this.ptr, active ? 1 : 0);
  }

  setHoverHold(active: boolean, targetAlt: number): void {
    this.ex.aero_set_hover_hold(this.ptr, active ? 1 : 0, targetAlt);
  }

  step(dt: number, input: RigidInput): number {
    if (input.boost !== undefined) this.setBoost(input.boost);
    return this.ex.aero_step(this.ptr, dt, input.lift, input.fwd, input.strafe, input.yaw);
  }

  snapshot(): RigidSnapshot {
    const f = this.fields();
    const out = {} as RigidSnapshot;
    for (const name of RIGID_FIELD_NAMES) out[name] = f[IDX[name]];
    return out;
  }

  shiftZ(delta: number): void {
    this.ex.aero_shift_z(this.ptr, delta);
  }

  course(): BloodCourse {
    return BloodCourse.create(this.ex);
  }
}
