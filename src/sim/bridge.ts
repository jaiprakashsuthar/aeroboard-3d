// ============================================================================
// AEROBOARD-3D — renderer bridge.
//
// FlightEngine is the single surface the renderer reads. It owns the 24-float
// state view and the checkpoint course layer. Two physics sources feed it:
//   * Phase 2/3 rigid body  — blood/physics.blood (wasm32) via RigidFlight.
//   * Phase 1  hover model  — assembly/physics.ts (wasm32) or the TS mirror.
// ============================================================================

import { PHYSICS_WASM_B64 } from "../generated/physics.wasm.b64";
import {
  STATE_FLOATS, PX, PY, PZ, THRUST, SPEED, YAW, PITCH, ROLL, FLAGS, TIME, IMAG, ROT0,
  type InputState, type DynParams, type Ring,
  tsReset, tsStep, makeRings, makeRng, ringSpot,
  RING_COUNT, WORLD_WRAP_Z, WORLD_WRAP_LEN, VX, VY, VZ,
} from "./physics";
import {
  type RigidFlight, type RigidInput, type RigidSnapshot, type Course,
  LIFT_MAX_N, CONTACT_GROUND, CONTACT_WALL, COURSE_RING_COUNT, COURSE_PASS_RADIUS_M,
} from "./rigid";

export interface WasmModule {
  memory: WebAssembly.Memory;
  reset(): void;
  step(
    dt: number, ix: number, iz: number, yawIn: number, upIn: number,
    hover: number, maxSpeed: number, response: number
  ): number;
  statePtr(): number;
  canyonHalfWidth(z: number): number;
}

export interface StepEvents {
  /** Renderer event bits: 1 wall · 2 floor · 4 ceiling */
  flags: number;
  /** indices of rings collected this step */
  collected: number[];
  /** world wrapped (endless canyon) */
  wrapped: boolean;
  /** Phase 3: index of the active checkpoint ring, or -1 for legacy gates. */
  activeRing: number;
  /** True on the exact frame a full 8-ring lap completes. */
  courseFinished: boolean;
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Map Blood contact bits onto the renderer's event bits (wall = 1, floor = 2). */
function rendererEventBits(contact: number): number {
  return (contact & CONTACT_WALL ? 1 : 0) | (contact & CONTACT_GROUND ? 2 : 0);
}

export class FlightEngine {
  readonly kind: "wasm" | "ts";
  readonly seed: number;
  rings: Ring[];
  score = 0;
  lap = 1;
  boostMix = 0;
  energy = 1;

  private wasm: WasmModule | null;
  private tsState = new Float32Array(STATE_FLOATS);
  private view: Float32Array;
  private rand: () => number;
  private course: Course | null = null;
  private coursePassedIdx = -1;
  private courseFinished = false;

  private constructor(kind: "wasm" | "ts", wasm: WasmModule | null, seed: number) {
    this.kind = kind;
    this.wasm = wasm;
    this.seed = seed;
    this.view = wasm
      ? new Float32Array(wasm.memory.buffer, wasm.statePtr(), STATE_FLOATS)
      : this.tsState;
    this.rand = makeRng(seed ^ 0x9e3779b9);
    this.rings = makeRings(seed);
    this.reset();
  }

  static async create(seed = 1337, opts: { forceTs?: boolean } = {}): Promise<FlightEngine> {
    if (!opts.forceTs && typeof WebAssembly !== "undefined") {
      try {
        const bytes = base64ToBytes(PHYSICS_WASM_B64);
        const instance = new WebAssembly.Instance(
          new WebAssembly.Module(bytes),
          {
            env: {
              abort: () => {
                throw new Error("aeroboard wasm: abort");
              },
            },
          }
        );
        const ex = instance.exports as unknown as WasmModule;
        if (
          typeof ex.step !== "function" ||
          typeof ex.reset !== "function" ||
          typeof ex.statePtr !== "function" ||
          !(ex.memory instanceof WebAssembly.Memory)
        ) {
          throw new Error("aeroboard wasm: unexpected export surface");
        }
        return new FlightEngine("wasm", ex, seed);
      } catch (err) {
        console.warn("[aeroboard] WebAssembly unavailable — using TS fallback.", err);
      }
    }
    return new FlightEngine("ts", null, seed);
  }

  get state(): Float32Array {
    return this.view;
  }

  reset(): void {
    if (this.wasm) this.wasm.reset();
    else tsReset(this.tsState);
    if (this.course) {
      this.course.init();
      this.syncCourseRings();
    } else {
      this.rings = makeRings(this.seed);
    }
    this.score = 0;
    this.lap = 1;
    this.boostMix = 0;
    this.energy = 1;
    this.coursePassedIdx = -1;
    this.courseFinished = false;
    this.rand = makeRng(this.seed ^ 0x9e3779b9);
  }

  attachCourse(course: Course): void {
    this.course = course;
    course.init();
    this.rings = Array.from({ length: COURSE_RING_COUNT }, (_, i) => {
      const r = course.ring(i);
      return { x: r.x, y: r.y, z: r.z, radius: course.radius };
    });
    this.score = 0;
    this.lap = 1;
    this.coursePassedIdx = -1;
    this.courseFinished = false;
  }

  setCourseRadius(r: number): void {
    if (!this.course) return;
    this.course.setRadius(r);
    this.syncCourseRings();
  }

  get hasCourse(): boolean { return this.course !== null; }
  get courseActive(): number { return this.course?.active ?? 0; }
  get courseCleared(): number { return this.course?.cleared ?? 0; }
  get courseTime(): number { return this.course?.time ?? 0; }
  get courseBestTime(): number { return this.course?.bestTime ?? 0; }
  get courseLastSplit(): number { return this.course?.lastSplit ?? 0; }
  get courseRadius(): number { return this.course?.radius ?? COURSE_PASS_RADIUS_M; }

  private syncCourseRings(): void {
    if (!this.course) return;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.course.ring(i);
      this.rings[i].x = r.x;
      this.rings[i].y = r.y;
      this.rings[i].z = r.z;
      this.rings[i].radius = this.course.radius;
    }
  }

  /** Phase 1 hover model. */
  step(dt: number, inp: InputState, p: DynParams): StepEvents {
    const prevZ = this.view[PZ];
    const flags = this.wasm
      ? this.wasm.step(dt, inp.ix, inp.iz, inp.yawIn, inp.upIn, p.hoverHeight, p.maxSpeed, p.response)
      : tsStep(this.tsState, dt, inp, p);
    this.boostMix = Math.max(0, this.boostMix - dt * 4);
    if (this.course) return this.settleCourse(dt, flags, () => undefined);
    return this.settle(prevZ, flags, () => undefined);
  }

  /** Phase 2/3 Blood rigid-body model. */
  stepRigid(dt: number, rb: RigidFlight, input: RigidInput): StepEvents {
    const prevZ = this.view[PZ];
    const contact = rb.step(dt, input);
    const snap = rb.snapshot();
    this.boostMix = snap.boost_mix;
    this.energy = snap.energy;
    this.mirrorRigid(snap, contact, input);
    const flags = rendererEventBits(contact);
    if (this.course) return this.settleCourse(dt, flags, (d) => rb.shiftZ(d));
    return this.settle(prevZ, flags, (d) => rb.shiftZ(d));
  }

  private settleCourse(dt: number, flags: number, shiftBody: (delta: number) => void): StepEvents {
    const c = this.course;
    if (!c) return { flags, collected: [], wrapped: false, activeRing: -1, courseFinished: false };
    const v = this.view;
    const beforeActive = c.active;
    const beforeLaps = c.laps;
    const passed = c.step(dt, v[PX], v[PY], v[PZ]);
    this.coursePassedIdx = passed ? beforeActive : -1;
    this.courseFinished = passed && c.laps > beforeLaps;
    this.score = c.cleared;
    this.lap = c.laps + 1;

    // Keep the finite 8-ring course aligned with the canyon if the pilot flies far downrange.
    let wrapped = false;
    if (v[PZ] < WORLD_WRAP_Z) {
      v[PZ] += WORLD_WRAP_LEN;
      shiftBody(WORLD_WRAP_LEN);
      c.shiftZ(WORLD_WRAP_LEN);
      wrapped = true;
    }
    this.syncCourseRings();
    return {
      flags,
      collected: this.coursePassedIdx >= 0 ? [this.coursePassedIdx] : [],
      wrapped,
      activeRing: c.active,
      courseFinished: this.courseFinished,
    };
  }

  private mirrorRigid(s: RigidSnapshot, contact: number, input: RigidInput): void {
    const v = this.view;
    v[PX] = s.px;
    v[PY] = s.py;
    v[PZ] = s.pz;
    v[VX] = s.vx;
    v[VY] = s.vy;
    v[VZ] = s.vz;
    v[YAW] = s.yaw;
    v[PITCH] = s.pitch;
    v[ROLL] = s.roll;
    const thrustFrac = clamp(s.thrust / LIFT_MAX_N, 0, 1.45);
    v[THRUST] = clamp(thrustFrac, 0, 1);
    v[SPEED] = Math.hypot(s.vx, s.vz);
    v[FLAGS] = contact;
    v[TIME] = s.time;
    v[IMAG] = clamp(Math.abs(input.lift) + Math.abs(input.fwd) + Math.abs(input.strafe) + 0.5 * Math.abs(input.yaw) + s.boost_mix, 0, 2);
    for (let i = 0; i < 10; i++) {
      const side = i < 5 ? -1 : 1;
      const diff = s.roll * side * 0.14 + input.yaw * side * 0.08 + 0.04 * Math.sin(s.time * 4.5 + i * 1.3);
      v[ROT0 + i] = clamp(0.24 + thrustFrac * 0.72 + diff + s.boost_mix * 0.2, 0.08, 1.25);
    }
  }

  private settle(prevZ: number, flags: number, shiftBody: (delta: number) => void): StepEvents {
    let wrapped = false;
    if (this.view[PZ] < WORLD_WRAP_Z) {
      this.view[PZ] += WORLD_WRAP_LEN;
      shiftBody(WORLD_WRAP_LEN);
      for (const r of this.rings) r.z += WORLD_WRAP_LEN;
      wrapped = true;
    }

    const z = this.view[PZ];
    const px = this.view[PX];
    const py = this.view[PY];
    const collected: number[] = [];
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (prevZ > r.z && z <= r.z) {
        const dx = px - r.x;
        const dy = py - r.y;
        if (dx * dx + dy * dy < r.radius * r.radius) {
          collected.push(i);
          this.score++;
          this.lap = Math.floor(this.score / RING_COUNT) + 1;
          let minZ = Infinity;
          for (const q of this.rings) minZ = Math.min(minZ, q.z);
          const nz = minZ - 90 - this.rand() * 40;
          const spot = ringSpot(this.rand, nz);
          r.x = spot.x;
          r.y = spot.y;
          r.z = nz;
        }
      }
    }
    return { flags, collected, wrapped, activeRing: -1, courseFinished: false };
  }
}

export {
  STATE_FLOATS, PX, PY, PZ, THRUST, SPEED, YAW, PITCH, ROLL, FLAGS, TIME, IMAG, ROT0,
  RING_COUNT, WORLD_WRAP_Z, WORLD_WRAP_LEN,
};
export type { InputState, Ring };
