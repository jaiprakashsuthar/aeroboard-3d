// ============================================================================
// AEROBOARD-3D · PHASE 2 — JS-side verification of the Blood rigid-body core.
// These run against the embedded wasm the app ships, through the same RigidFlight
// wrapper the app uses. The authoritative physics tests are the Blood tests in
// blood/physics.blood (run by scripts/build-blood.sh); these confirm the artifact
// and the bridge.
// ============================================================================

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { RigidFlight, RIGID_FIELD_NAMES, NO_RIGID_INPUT, CONTACT_GROUND, CONTACT_WALL, type RigidInput } from "./rigid";
import { AEROBOARD_3D_WASM_B64 } from "../generated/aeroboard_3d.wasm.b64";
import { FlightEngine } from "./bridge";
import { PY, PZ, VZ } from "./physics";

const DT = 1 / 60;
const HOVER = 9.81 / 15.7;
const HOLD = (over: Partial<RigidInput>): RigidInput => ({ ...NO_RIGID_INPUT, ...over });

function run(rb: RigidFlight, frames: number, input: RigidInput): void {
  for (let i = 0; i < frames; i++) rb.step(DT, input);
}

describe("embedded artifact", () => {
  it("matches out/aeroboard_3d.wasm on disk byte for byte", () => {
    const onDisk = fs.readFileSync(path.resolve(__dirname, "../../out/aeroboard_3d.wasm"));
    const embedded = Buffer.from(AEROBOARD_3D_WASM_B64, "base64");
    expect(embedded.equals(onDisk)).toBe(true);
  });

  it("is a wasm32 module with the RigidBody field layout", () => {
    const rb = RigidFlight.create();
    expect(Object.keys(rb.snapshot())).toEqual([...RIGID_FIELD_NAMES]);
    expect(rb.snapshot().py).toBeGreaterThanOrEqual(0);
  });
});

describe("RigidFlight wrapper", () => {
  it("starts in RAW manual and toggles with toggleLaw()", () => {
    const rb = RigidFlight.create();
    rb.init(5, "raw");
    expect(rb.law).toBe("raw");
    expect(rb.toggleLaw()).toBe("amo");
    expect(rb.toggleLaw()).toBe("raw");
  });

  it("Space (lift) climbs; no input falls", () => {
    const up = RigidFlight.create();
    up.init(10, "raw");
    run(up, 60, HOLD({ lift: 1 }));
    expect(up.snapshot().vy).toBeGreaterThan(3);

    const down = RigidFlight.create();
    down.init(10, "raw");
    run(down, 60, NO_RIGID_INPUT);
    expect(down.snapshot().vy).toBeLessThan(-8);
  });

  it("W tilts the board nose-down and drives it forward (-Z)", () => {
    const rb = RigidFlight.create();
    rb.init(30, "raw");
    run(rb, 30, HOLD({ lift: HOVER, fwd: 1 }));
    const s = rb.snapshot();
    expect(s.pitch).toBeLessThan(-0.1);
    expect(s.vz).toBeLessThan(-0.1);
  });

  it("A strafes left through roll", () => {
    const rb = RigidFlight.create();
    rb.init(30, "raw");
    run(rb, 30, HOLD({ lift: HOVER, strafe: -1 }));
    const s = rb.snapshot();
    expect(s.roll).toBeGreaterThan(0.1);
    expect(s.vx).toBeLessThan(-0.1);
  });

  it("RAW keeps its lean after release", () => {
    const rb = RigidFlight.create();
    rb.init(30, "raw");
    run(rb, 30, HOLD({ lift: HOVER, fwd: 1 }));
    run(rb, 120, HOLD({ lift: HOVER }));
    expect(rb.snapshot().pitch).toBeLessThan(-0.2);
  });

  it("AMO auto-stabilizer damps the lean back to level after release", () => {
    const rb = RigidFlight.create();
    rb.init(30, "amo");
    run(rb, 30, HOLD({ lift: HOVER, fwd: 1 }));
    expect(rb.snapshot().pitch).toBeLessThan(-0.1);
    run(rb, 120, HOLD({ lift: HOVER }));
    const s = rb.snapshot();
    expect(Math.abs(s.pitch)).toBeLessThan(0.02);
    expect(Math.abs(s.wp)).toBeLessThan(0.05);
  });

  it("AMO bleeds horizontal drift far faster than RAW", () => {
    const raw = RigidFlight.create();
    raw.init(30, "raw");
    const amo = RigidFlight.create();
    amo.init(30, "amo");
    // Kick sideways with a single raw-free impulse: set vx via a short strafe tilt, then release.
    run(raw, 12, HOLD({ lift: HOVER, strafe: 1 }));
    run(amo, 12, HOLD({ lift: HOVER, strafe: 1 }));
    const rawV = Math.abs(raw.snapshot().vx);
    const amoV = Math.abs(amo.snapshot().vx);
    run(raw, 180, HOLD({ lift: HOVER }));
    run(amo, 180, HOLD({ lift: HOVER }));
    expect(Math.abs(amo.snapshot().vx)).toBeLessThan(Math.abs(raw.snapshot().vx) * 0.5 + 0.2);
    expect(amoV).toBeGreaterThan(0);
    expect(rawV).toBeGreaterThan(0);
  });

  it("a canyon-wall hit reports the wall contact bit", () => {
    const rb = RigidFlight.create();
    rb.init(30, "amo");
    // Push the board outward far beyond the canyon profile at this depth.
    const snap = rb.snapshot();
    expect(snap.pz).toBeCloseTo(0, 6);
    let contact = 0;
    for (let i = 0; i < 900; i++) {
      contact = rb.step(DT, HOLD({ lift: HOVER, strafe: 1 }));
      if (contact & CONTACT_WALL) break;
    }
    expect(contact & CONTACT_WALL).toBeGreaterThan(0);
  });

  it("ground contact reports the ground bit and never sinks below y = 0", () => {
    const rb = RigidFlight.create();
    rb.init(1, "raw");
    let contact = 0;
    for (let i = 0; i < 120; i++) contact = rb.step(DT, NO_RIGID_INPUT);
    expect(rb.snapshot().py).toBeGreaterThanOrEqual(0);
    expect(rb.snapshot().py).toBeLessThan(0.01);
    expect(contact & CONTACT_GROUND).toBeGreaterThan(0);
  });

  it("AMO hover-hold maintains altitude hands-free and afterburner boost surges speed", () => {
    const rb = RigidFlight.create();
    rb.init(8.0, "amo", true);
    run(rb, 120, NO_RIGID_INPUT);
    expect(rb.snapshot().py).toBeCloseTo(8.0, 0);

    const boosted = RigidFlight.create();
    boosted.init(8.0, "amo", true);
    run(boosted, 60, HOLD({ fwd: 1, boost: true }));
    const plain = RigidFlight.create();
    plain.init(8.0, "amo", true);
    run(plain, 60, HOLD({ fwd: 1, boost: false }));
    expect(Math.abs(boosted.snapshot().vz)).toBeGreaterThan(Math.abs(plain.snapshot().vz));
    expect(boosted.snapshot().energy).toBeLessThan(0.95);
  });

  it("BloodCourse tracks 8 rings via BigInt exports, best time, laps, and radius", () => {
    const rb = RigidFlight.create();
    const course = rb.course();
    expect(course.kind).toBe("blood-wasm32");
    expect(course.active).toBe(0);
    expect(course.cleared).toBe(0);

    course.setRadius(7.0);
    expect(course.radius).toBeCloseTo(7.0, 5);

    for (let i = 0; i < 8; i++) {
      const r = course.ring(i);
      expect(course.step(0.5, r.x, r.y, r.z)).toBe(true);
    }
    expect(course.cleared).toBe(8);
    expect(course.active).toBe(0);
    expect(course.laps).toBe(1);
    expect(course.bestTime).toBeCloseTo(4.0, 4);
    expect(course.time).toBeCloseTo(0, 5);
  });
});

describe("FlightEngine.stepRigid bridge", () => {
  it("mirrors the rigid body into the renderer's 24-float state view", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    const rb = RigidFlight.create();
    rb.init(20, "raw");
    for (let i = 0; i < 60; i++) engine.stepRigid(DT, rb, HOLD({ lift: 1 }));
    const snap = rb.snapshot();
    expect(engine.state[PY]).toBeCloseTo(snap.py, 3);
    expect(engine.state[VZ]).toBeCloseTo(snap.vz, 3);
    expect(engine.state[PZ]).toBeCloseTo(snap.pz, 3);
  });

  it("wraps the endless canyon and keeps the body in step with the view", async () => {
    const engine = await FlightEngine.create(1337, { forceTs: true });
    const rb = RigidFlight.create();
    rb.init(20, "amo");
    // Fly forward until the canyon wraps.
    let wrapped = false;
    for (let i = 0; i < 60 * 40 && !wrapped; i++) {
      wrapped = engine.stepRigid(DT, rb, HOLD({ lift: 1, fwd: 1 })).wrapped;
    }
    expect(wrapped).toBe(true);
    expect(engine.state[PZ]).toBeGreaterThan(-800);
    expect(rb.snapshot().pz).toBeGreaterThan(-800);
  });
});
