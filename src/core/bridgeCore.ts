import type { FlightCore, Telemetry } from "./types";

/**
 * Clean JS bridge fallback. It is a direct port of the same flight-cell model
 * in blood-core/src/core.blood and is only used if the WASM module cannot be
 * instantiated (for example, in a browser with WebAssembly disabled).
 */

const TAU = Math.PI * 2;
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const routeX = (d: number) => 4.6 * Math.sin(d * 0.0165) + 1.55 * Math.sin(d * 0.0405 + 1.25);
const routeAlt = (d: number) => 7.4 + 0.95 * Math.sin(d * 0.0115 + 0.4) + 0.35 * Math.sin(d * 0.031 + 2.1);

const ROTOR_COUNT = 10;
const LANE_LIMIT = 8.4;
const ALT_LIMIT_LO = 4.6;
const ALT_LIMIT_HI = 10.8;
const CRUISE_SPEED = 35.6;
const MIN_SPEED = 9.0;
const MAX_SPEED = 51.0;
const BOOST_DRAIN = 0.1;
const BOOST_REGEN = 0.034;

interface BridgeState {
  distance: number;
  lateral: number;
  lateralVel: number;
  altitude: number;
  verticalVel: number;
  speed: number;
  yaw: number;
  roll: number;
  pitch: number;
  energy: number;
  boostMix: number;
  thruster: number;
  gLoad: number;
  time: number;
  rotors: number[];
  rpm: number[];
}

function freshState(): BridgeState {
  return {
    distance: 0,
    lateral: routeX(0),
    lateralVel: 0,
    altitude: routeAlt(0),
    verticalVel: 0,
    speed: CRUISE_SPEED,
    yaw: 0,
    roll: 0,
    pitch: -0.018,
    energy: 1,
    boostMix: 0,
    thruster: 0.42,
    gLoad: 1,
    time: 0,
    rotors: Array.from({ length: ROTOR_COUNT }, () => 0.86),
    rpm: Array.from({ length: ROTOR_COUNT }, () => 82),
  };
}

export class BridgeCore implements FlightCore {
  readonly backend = "js-bridge" as const;
  private s: BridgeState = freshState();

  step(dtRaw: number, steerRaw: number, throttleRaw: number, boost: boolean): void {
    const s = this.s;
    const dt = clamp(dtRaw, 0.0005, 0.05);
    const steer = clamp(steerRaw, -1, 1);
    const throttle = clamp(throttleRaw, -1, 1);
    const wantsBoost = boost && s.energy > 0.02;

    s.boostMix += ((wantsBoost ? 1 : 0) - s.boostMix) * (1 - Math.exp(-5 * dt));
    s.energy = clamp(s.energy + (wantsBoost ? -BOOST_DRAIN : BOOST_REGEN) * dt, 0, 1);

    const pace = CRUISE_SPEED + 1.8 * Math.sin(s.distance * 0.011 + 0.6);
    const speedTarget = clamp(pace + throttle * 13 + s.boostMix * 11.5, MIN_SPEED, MAX_SPEED);
    const accelLong = clamp((speedTarget - s.speed) * 0.9, -9, 7.5);
    s.speed = clamp(s.speed + accelLong * dt, MIN_SPEED, MAX_SPEED);
    s.distance += s.speed * dt;

    const targetX = clamp(routeX(s.distance) + steer * 5.6, -LANE_LIMIT, LANE_LIMIT);
    const errX = targetX - s.lateral;
    const desiredVx = clamp(errX * 1.9, -8.5, 8.5);
    const accelLat = clamp((desiredVx - s.lateralVel) * 3.6, -12, 12);
    s.lateralVel += accelLat * dt;
    s.lateral += s.lateralVel * dt;
    if (s.lateral > LANE_LIMIT) {
      s.lateral = LANE_LIMIT;
      s.lateralVel = clamp(s.lateralVel, -8.5, 0);
    }
    if (s.lateral < -LANE_LIMIT) {
      s.lateral = -LANE_LIMIT;
      s.lateralVel = clamp(s.lateralVel, 0, 8.5);
    }

    const altTarget = routeAlt(s.distance);
    const heave = clamp((altTarget - s.altitude) * 2.4 - s.verticalVel * 2.6, -7, 7);
    s.verticalVel += heave * dt;
    s.altitude += s.verticalVel * dt;
    if (s.altitude > ALT_LIMIT_HI) {
      s.altitude = ALT_LIMIT_HI;
      s.verticalVel = clamp(s.verticalVel, -7, 0);
    }
    if (s.altitude < ALT_LIMIT_LO) {
      s.altitude = ALT_LIMIT_LO;
      s.verticalVel = clamp(s.verticalVel, 0, 7);
    }

    const yawTarget = Math.atan2(-s.lateralVel, clamp(s.speed, 8, MAX_SPEED)) * 0.95 - steer * 0.1;
    s.yaw += (yawTarget - s.yaw) * (1 - Math.exp(-6 * dt));
    const rollTarget = clamp(-accelLat * 0.05 - s.lateralVel * 0.01 - steer * 0.2, -0.48, 0.48);
    s.roll += (rollTarget - s.roll) * (1 - Math.exp(-7 * dt));
    const pitchTarget = clamp(-0.016 + throttle * 0.035 + s.boostMix * 0.085 + accelLong * 0.004, -0.07, 0.16);
    s.pitch += (pitchTarget - s.pitch) * (1 - Math.exp(-5 * dt));

    const lift = clamp(1 + (altTarget - s.altitude) * 0.2 + s.verticalVel * 0.12, 0.6, 1.4);
    const diff = clamp(-s.roll * 0.38 - accelLat * 0.008, -0.26, 0.26);
    const spool = 1 - Math.exp(-6.5 * dt);
    const rpmLag = 1 - Math.exp(-4.2 * dt);
    for (let i = 0; i < ROTOR_COUNT; i += 1) {
      const foreAft = i / 2 - 1;
      const ripple = 0.015 * Math.sin(s.time * (2.1 + i * 0.31) + i * 1.7);
      const trim = i % 2 === 0 ? 0.018 : -0.018;
      const lean = i < 5 ? diff : -diff;
      const targetRotor = clamp(lift + foreAft * s.pitch * 0.3 + ripple + trim + lean + s.boostMix * 0.1, 0.25, 1.48);
      s.rotors[i] += (targetRotor - s.rotors[i]) * spool;
      const rpmTarget = 60 + s.rotors[i] * 36 + s.boostMix * 26;
      s.rpm[i] += (rpmTarget - s.rpm[i]) * rpmLag;
    }

    s.thruster = clamp(0.32 + (0.22 * (s.speed - CRUISE_SPEED)) / 10 + 0.38 * s.boostMix + 0.1 * throttle, 0, 1);
    s.gLoad = clamp(1 + Math.abs(accelLat) / 9.81 + Math.abs(heave) * 0.025, 0.3, 3.5);
    s.time += dt;
  }

  read(): Telemetry {
    const s = this.s;
    return {
      distance: s.distance,
      lateral: s.lateral,
      lateralVel: s.lateralVel,
      altitude: s.altitude,
      verticalVel: s.verticalVel,
      speed: s.speed,
      yaw: s.yaw,
      roll: s.roll,
      pitch: s.pitch,
      energy: s.energy,
      boost: s.boostMix,
      thruster: s.thruster,
      gLoad: s.gLoad,
      time: s.time,
      rotors: s.rotors.slice(),
      rpm: s.rpm.slice(),
    };
  }

  reset(): void {
    this.s = freshState();
  }

  dispose(): void {
    // Nothing to release.
  }
}

export { TAU };
