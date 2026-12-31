// ============================================================================
// AEROBOARD-3D · PHASE 1 — verification suite ("blood test" equivalent).
// Covers the TS reference core, the compiled wasm32 core, WASM↔TS parity,
// and the FlightEngine bridge (scoring, endless wrap, fallback path).
// ============================================================================

import { describe, it, expect } from "vitest";
import {
  STATE_FLOATS, PX, PY, PZ, VX, VY, VZ, YAW, THRUST, ROT0, SPEED, FLAGS, TIME,
  type InputState, type DynParams,
  tsReset, tsStep, canyonHalfWidth, makeRings, RING_COUNT,
  WORLD_WRAP_Z, WORLD_WRAP_LEN,
} from "./physics";
import { FlightEngine } from "./bridge";
import { PHYSICS_WASM_B64 } from "../generated/physics.wasm.b64";

const DT = 1 / 60;
const NO_INPUT: InputState = { ix: 0, iz: 0, yawIn: 0, upIn: 0 };
const DYN: DynParams = { hoverHeight: 6, maxSpeed: 26, response: 3.2 };

function freshTs(): Float32Array {
  const s = new Float32Array(STATE_FLOATS);
  tsReset(s);
  return s;
}

function runTs(s: Float32Array, steps: number, inp: InputState = NO_INPUT, p: DynParams = DYN): number {
  let flags = 0;
  for (let i = 0; i < steps; i++) flags = tsStep(s, DT, inp, p);
  return flags;
}

async function freshWasm() {
  const bin = atob(PHYSICS_WASM_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { abort: () => undefined },
  });
  const ex = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    reset(): void;
    step(dt: number, ix: number, iz: number, yawIn: number, upIn: number, h: number, m: number, r: number): number;
    statePtr(): number;
    canyonHalfWidth(z: number): number;
  };
  ex.reset();
  const view = new Float32Array(ex.memory.buffer, ex.statePtr(), STATE_FLOATS);
  return { ex, view };
}

function runWasm(
  ex: { step(dt: number, ix: number, iz: number, yawIn: number, upIn: number, h: number, m: number, r: number): number },
  steps: number,
  inp: InputState = NO_INPUT,
  p: DynParams = DYN
): number {
  let flags = 0;
  for (let i = 0; i < steps; i++) {
    flags = ex.step(DT, inp.ix, inp.iz, inp.yawIn, inp.upIn, p.hoverHeight, p.maxSpeed, p.response);
  }
  return flags;
}

describe("TS reference core", () => {
  it("reset() places the board at the origin hover altitude with idle rotors", () => {
    const s = freshTs();
    expect(s[PX]).toBe(0);
    expect(s[PY]).toBe(6);
    expect(s[PZ]).toBe(0);
    expect(s[THRUST]).toBeCloseTo(0.35, 5);
    for (let i = 0; i < 10; i++) expect(s[ROT0 + i]).toBeCloseTo(0.35, 5);
    expect(s[TIME]).toBe(0);
  });

  it("flies forward (−Z) and converges to maxSpeed", () => {
    const s = freshTs();
    runTs(s, 240, { ...NO_INPUT, iz: 1 });
    expect(s[PZ]).toBeLessThan(-60);
    expect(s[SPEED]).toBeGreaterThan(DYN.maxSpeed * 0.97);
    expect(s[SPEED]).toBeLessThanOrEqual(DYN.maxSpeed * 1.001);
  });

  it("hover spring converges to hoverHeight with no input", () => {
    const s = freshTs();
    s[PY] = 20; // start displaced
    runTs(s, 600);
    expect(Math.abs(s[PY] - DYN.hoverHeight)).toBeLessThan(0.2);
    expect(Math.abs(s[VY])).toBeLessThan(0.2);
  });

  it("yaw frame rotates the forward vector (yaw=π/2 → +X)", () => {
    const s = freshTs();
    s[YAW] = Math.PI / 2;
    runTs(s, 120, { ...NO_INPUT, iz: 1 });
    expect(s[PX]).toBeGreaterThan(15);
    expect(Math.abs(s[PZ])).toBeLessThan(2);
  });

  it("strafe and lift inputs work", () => {
    const s = freshTs();
    runTs(s, 120, { ...NO_INPUT, ix: 1 });
    expect(s[PX]).toBeGreaterThan(10);
    const s2 = freshTs();
    runTs(s2, 90, { ...NO_INPUT, upIn: 1 });
    expect(s2[PY]).toBeGreaterThan(DYN.hoverHeight + 5);
    const s3 = freshTs();
    runTs(s3, 90, { ...NO_INPUT, upIn: -1 });
    expect(s3[PY]).toBeLessThan(DYN.hoverHeight - 3);
  });

  it("wall collision clamps inside the canyon and reflects velocity (flag 1)", () => {
    const s = freshTs();
    s[PX] = 50;
    s[VX] = 12;
    const flags = tsStep(s, DT, NO_INPUT, DYN);
    expect(flags & 1).toBe(1);
    const hw = canyonHalfWidth(s[PZ]) - 1.2;
    expect(s[PX]).toBeLessThanOrEqual(hw + 1e-4);
    expect(s[VX]).toBeLessThan(0);
  });

  it("floor and ceiling collisions clamp altitude (flags 2 / 4)", () => {
    const s = freshTs();
    s[PY] = 0.4;
    s[VY] = -6;
    const f1 = tsStep(s, DT, NO_INPUT, DYN);
    expect(f1 & 2).toBe(2);
    expect(s[PY]).toBeGreaterThanOrEqual(1.2 - 1e-4);
    expect(s[VY]).toBeGreaterThan(0);
    const s2 = freshTs();
    s2[PY] = 58;
    s2[VY] = 6;
    const f2 = tsStep(s2, DT, NO_INPUT, DYN);
    expect(f2 & 4).toBe(4);
    expect(s2[PY]).toBeLessThanOrEqual(55 + 1e-4);
  });

  it("keeps thrust, speed and all 10 rotor channels inside physical bounds", () => {
    const s = freshTs();
    const inp: InputState = { ix: 1, iz: 1, yawIn: -1, upIn: 1 };
    for (let i = 0; i < 900; i++) {
      tsStep(s, DT, inp, DYN);
      expect(s[THRUST]).toBeGreaterThanOrEqual(0);
      expect(s[THRUST]).toBeLessThanOrEqual(1);
      for (let r = 0; r < 10; r++) {
        expect(s[ROT0 + r]).toBeGreaterThanOrEqual(0.05 - 1e-4);
        expect(s[ROT0 + r]).toBeLessThanOrEqual(1.25 + 1e-4);
      }
    }
    // roll differential: left-side rotors (0..4) differ from right-side (5..9)
    const left = (s[ROT0] + s[ROT0 + 4]) / 2;
    const right = (s[ROT0 + 5] + s[ROT0 + 9]) / 2;
    expect(Math.abs(left - right)).toBeGreaterThan(0.001);
  });

  it("is deterministic for identical input scripts", () => {
    const a = freshTs();
    const b = freshTs();
    const script: InputState[] = [
      { ...NO_INPUT, iz: 1 }, { ...NO_INPUT, ix: -1 }, { ...NO_INPUT, yawIn: 1 },
      { ...NO_INPUT, upIn: 1 }, NO_INPUT,
    ];
    for (let i = 0; i < 600; i++) {
      tsStep(a, DT, script[i % script.length], DYN);
      tsStep(b, DT, script[i % script.length], DYN);
    }
    for (let i = 0; i < STATE_FLOATS; i++) expect(a[i]).toBe(b[i]);
  });
});

describe("compiled wasm32 core", () => {
  it("exports the expected surface and matches TS flight behavior", async () => {
    const { ex, view } = await freshWasm();
    expect(typeof ex.step).toBe("function");
    expect(ex.canyonHalfWidth(0)).toBeCloseTo(canyonHalfWidth(0), 2);
    runWasm(ex, 240, { ...NO_INPUT, iz: 1 });
    expect(view[PZ]).toBeLessThan(-60);
    expect(view[SPEED]).toBeGreaterThan(25);
    expect(view[PY]).toBeCloseTo(6, 0);
    for (let r = 0; r < 10; r++) {
      expect(view[ROT0 + r]).toBeGreaterThan(0.04);
      expect(view[ROT0 + r]).toBeLessThan(1.26);
    }
  });

  it("collision flags and clamping behave identically to TS", async () => {
    const { ex, view } = await freshWasm();
    view[PX] = 50;
    view[VX] = 12;
    const flags = ex.step(DT, 0, 0, 0, 0, 6, 26, 3.2);
    expect(flags & 1).toBe(1);
    expect(view[PX]).toBeLessThanOrEqual(canyonHalfWidth(view[PZ]) - 1.2 + 1e-3);
    expect(view[VX]).toBeLessThan(0);
    view[PY] = 0.4;
    view[VY] = -6;
    expect(ex.step(DT, 0, 0, 0, 0, 6, 26, 3.2) & 2).toBe(2);
  });

  it("matches the TS reference within f32 tolerance over 900 mixed steps", async () => {
    const { ex, view } = await freshWasm();
    const ts = freshTs();
    const script: InputState[] = [
      { ...NO_INPUT, iz: 1 }, { ...NO_INPUT, ix: 0.6 }, { ...NO_INPUT, yawIn: -1 },
      { ...NO_INPUT, upIn: 1 }, { ...NO_INPUT, iz: -0.4, ix: -1 }, NO_INPUT,
    ];
    let maxDiff = 0;
    for (let i = 0; i < 900; i++) {
      const inp = script[i % script.length];
      ex.step(DT, inp.ix, inp.iz, inp.yawIn, inp.upIn, DYN.hoverHeight, DYN.maxSpeed, DYN.response);
      tsStep(ts, DT, inp, DYN);
      for (let k = 0; k < STATE_FLOATS; k++) {
        maxDiff = Math.max(maxDiff, Math.abs(view[k] - ts[k]));
      }
    }
    // f32 vs f64 accumulation — position drift must stay well under 5 cm.
    expect(maxDiff).toBeLessThan(0.05);
  });
});

describe("FlightEngine bridge", () => {
  it("loads the wasm32 core by default", async () => {
    const engine = await FlightEngine.create();
    expect(engine.kind).toBe("wasm");
    expect(engine.rings).toHaveLength(RING_COUNT);
    expect(engine.state).toHaveLength(STATE_FLOATS);
  });

  it("falls back cleanly to the TS core when forced", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    expect(engine.kind).toBe("ts");
    const ev = engine.step(DT, { ...NO_INPUT, iz: 1 }, DYN);
    expect(ev.flags).toBe(0);
    expect(engine.state[PZ]).toBeLessThan(0);
  });

  it("scores ring gates, respawns them ahead, and advances laps", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    const r0 = engine.rings[0];
    // Put the board just above the plane of ring 0, aligned with its center.
    engine.state[PX] = r0.x;
    engine.state[PY] = r0.y;
    engine.state[PZ] = r0.z + 0.2;
    engine.state[VZ] = -26;
    const ev = engine.step(DT, NO_INPUT, DYN);
    expect(ev.collected).toContain(0);
    expect(engine.score).toBe(1);
    // respawned ahead of every other ring
    const minZ = Math.min(...engine.rings.map((q) => q.z));
    expect(engine.rings[0].z).toBeLessThanOrEqual(minZ + 1e-6);
    // collect the remaining 7 → lap advances
    for (let n = 0; n < 7; n++) {
      const r = engine.rings[n + 1];
      engine.state[PX] = r.x;
      engine.state[PY] = r.y;
      engine.state[PZ] = r.z + 0.2;
      engine.state[VZ] = -26;
      engine.step(DT, NO_INPUT, DYN);
    }
    expect(engine.score).toBe(8);
    expect(engine.lap).toBe(2);
  });

  it("misses a gate when passing outside its radius", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    const r0 = engine.rings[0];
    engine.state[PX] = r0.x + r0.radius + 4;
    engine.state[PY] = r0.y;
    engine.state[PZ] = r0.z + 0.2;
    engine.state[VZ] = -26;
    const ev = engine.step(DT, NO_INPUT, DYN);
    expect(ev.collected).toHaveLength(0);
    expect(engine.score).toBe(0);
  });

  it("wraps the endless canyon and shifts the ring field", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    const before = engine.rings.map((r) => r.z);
    engine.state[PZ] = WORLD_WRAP_Z - 0.5;
    engine.state[VZ] = -26;
    const ev = engine.step(DT, NO_INPUT, DYN);
    expect(ev.wrapped).toBe(true);
    expect(engine.state[PZ]).toBeGreaterThan(WORLD_WRAP_Z);
    expect(engine.state[PZ]).toBeCloseTo(WORLD_WRAP_Z - 0.5 + WORLD_WRAP_LEN, 0);
    engine.rings.forEach((r, i) => expect(r.z).toBeCloseTo(before[i] + WORLD_WRAP_LEN, 3));
  });

  it("reset() restores origin, score and ring layout deterministically", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    engine.step(DT, { ...NO_INPUT, iz: 1 }, DYN);
    engine.score = 42;
    engine.reset();
    expect(engine.state[PX]).toBe(0);
    expect(engine.state[PY]).toBe(6);
    expect(engine.state[PZ]).toBe(0);
    expect(engine.score).toBe(0);
    expect(engine.lap).toBe(1);
    const fresh = makeRings(1337);
    engine.rings.forEach((r, i) => {
      expect(r.x).toBeCloseTo(fresh[i].x, 6);
      expect(r.z).toBeCloseTo(fresh[i].z, 6);
    });
  });

  it("wasm and ts engines produce matching scores on the same script", async () => {
    const a = await FlightEngine.create(42);
    const b = await FlightEngine.create(42, { forceTs: true });
    const script: InputState[] = [
      { ...NO_INPUT, iz: 1 }, { ...NO_INPUT, ix: 0.5 }, NO_INPUT, { ...NO_INPUT, yawIn: 0.4 },
    ];
    for (let i = 0; i < 1200; i++) {
      const inp = script[i % script.length];
      a.step(DT, inp, DYN);
      b.step(DT, inp, DYN);
    }
    expect(a.score).toBe(b.score);
    expect(a.state[PZ]).toBeCloseTo(b.state[PZ], 0);
    expect(a.state[FLAGS]).toBe(b.state[FLAGS]);
  });
});