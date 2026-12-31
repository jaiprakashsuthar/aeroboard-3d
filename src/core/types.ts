export type BackendKind = "blood-wasm" | "js-bridge";

/** One render-ready snapshot of the flight cell. Angles are radians. */
export interface Telemetry {
  distance: number;
  lateral: number;
  lateralVel: number;
  altitude: number;
  verticalVel: number;
  /** Forward speed in m/s. The HUD converts to km/h. */
  speed: number;
  yaw: number;
  roll: number;
  pitch: number;
  energy: number;
  boost: number;
  thruster: number;
  gLoad: number;
  time: number;
  rotors: number[];
  rpm: number[];
}

/** The flight-cell contract shared by the Blood/WASM core and the JS bridge. */
export interface FlightCore {
  readonly backend: BackendKind;
  step(dt: number, steer: number, throttle: number, boost: boolean): void;
  read(): Telemetry;
  reset(): void;
  dispose(): void;
}

export const ROTOR_COUNT = 10;

/** Initial values are mirrored in blood-core/src/core.blood (initial_state). */
export const INITIAL_TELEMETRY: Telemetry = {
  distance: 0,
  lateral: 1.471,
  lateralVel: 0,
  altitude: 8.072,
  verticalVel: 0,
  speed: 35.6,
  yaw: 0,
  roll: 0,
  pitch: -0.018,
  energy: 1,
  boost: 0,
  thruster: 0.42,
  gLoad: 1,
  time: 0,
  rotors: Array.from({ length: ROTOR_COUNT }, () => 0.86),
  rpm: Array.from({ length: ROTOR_COUNT }, () => 82),
};

export function cloneTelemetry(t: Telemetry): Telemetry {
  return { ...t, rotors: t.rotors.slice(), rpm: t.rpm.slice() };
}
