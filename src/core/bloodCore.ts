import wasmUrl from "./aeroboard_core.wasm?url";
import { BridgeCore } from "./bridgeCore";
import { ROTOR_COUNT, type FlightCore, type Telemetry } from "./types";

/**
 * ABI exported by blood-core/src/core.blood. Handles are WASM i64 values, so
 * they arrive in JS as bigint; every other scalar is f32/u32 and arrives as a
 * plain number. The module has no imports.
 */
interface Abi {
  ab_new(): bigint;
  ab_drop(handle: bigint): void;
  ab_step(handle: bigint, dt: number, steer: number, throttle: number, boost: number): number;
  ab_distance(handle: bigint): number;
  ab_lateral(handle: bigint): number;
  ab_lateral_vel(handle: bigint): number;
  ab_altitude(handle: bigint): number;
  ab_vertical_vel(handle: bigint): number;
  ab_speed(handle: bigint): number;
  ab_yaw(handle: bigint): number;
  ab_roll(handle: bigint): number;
  ab_pitch(handle: bigint): number;
  ab_energy(handle: bigint): number;
  ab_boost(handle: bigint): number;
  ab_thruster(handle: bigint): number;
  ab_gload(handle: bigint): number;
  ab_time(handle: bigint): number;
  ab_rotor(handle: bigint, index: number): number;
  ab_rpm(handle: bigint, index: number): number;
}

class WasmCore implements FlightCore {
  readonly backend = "blood-wasm" as const;
  private handle: bigint;
  private disposed = false;

  constructor(private readonly abi: Abi) {
    this.handle = abi.ab_new();
  }

  step(dt: number, steer: number, throttle: number, boost: boolean): void {
    if (this.disposed) return;
    this.abi.ab_step(this.handle, dt, steer, throttle, boost ? 1 : 0);
  }

  read(): Telemetry {
    const h = this.handle;
    const a = this.abi;
    const rotors: number[] = [];
    const rpm: number[] = [];
    for (let i = 0; i < ROTOR_COUNT; i += 1) {
      rotors.push(a.ab_rotor(h, i));
      rpm.push(a.ab_rpm(h, i));
    }
    return {
      distance: a.ab_distance(h),
      lateral: a.ab_lateral(h),
      lateralVel: a.ab_lateral_vel(h),
      altitude: a.ab_altitude(h),
      verticalVel: a.ab_vertical_vel(h),
      speed: a.ab_speed(h),
      yaw: a.ab_yaw(h),
      roll: a.ab_roll(h),
      pitch: a.ab_pitch(h),
      energy: a.ab_energy(h),
      boost: a.ab_boost(h),
      thruster: a.ab_thruster(h),
      gLoad: a.ab_gload(h),
      time: a.ab_time(h),
      rotors,
      rpm,
    };
  }

  reset(): void {
    if (this.disposed) return;
    this.abi.ab_drop(this.handle);
    this.handle = this.abi.ab_new();
  }

  dispose(): void {
    if (this.disposed) return;
    this.abi.ab_drop(this.handle);
    this.disposed = true;
  }
}

/** Vite inlines the WASM as a data URL in single-file builds; avoid fetch there. */
async function loadModuleBytes(url: string): Promise<ArrayBuffer> {
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    const payload = url.slice(comma + 1);
    const meta = url.slice(0, comma);
    if (meta.includes(";base64")) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    }
    return new TextEncoder().encode(decodeURIComponent(payload)).buffer as ArrayBuffer;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`WASM request failed: ${response.status}`);
  return response.arrayBuffer();
}

async function openBloodCore(): Promise<FlightCore> {
  if (typeof WebAssembly === "undefined") throw new Error("WebAssembly is not available in this browser");
  const bytes = await loadModuleBytes(wasmUrl);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const abi = instance.exports as unknown as Partial<Abi> & Record<string, unknown>;
  const required = ["ab_new", "ab_drop", "ab_step", "ab_speed", "ab_rotor", "ab_rpm"];
  for (const name of required) {
    if (typeof abi[name] !== "function") throw new Error(`WASM export missing: ${name}`);
  }
  return new WasmCore(abi as Abi);
}

/** Load Blood/WASM first; fall back to the equivalent TS bridge only on failure. */
export async function createCore(): Promise<{ core: FlightCore; warning?: string }> {
  try {
    return { core: await openBloodCore() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[aeroboard] Blood/WASM core unavailable; using JS bridge:", message);
    return { core: new BridgeCore(), warning: message };
  }
}
