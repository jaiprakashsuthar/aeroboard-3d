import * as THREE from "three";
import type { Telemetry } from "../core/types";

export type CameraMode = "chase" | "deck" | "wide";

export const CAMERA_MODES: CameraMode[] = ["chase", "deck", "wide"];

export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: "CHASE",
  deck: "DECK",
  wide: "WIDE",
};

interface CameraPreset {
  /** Board-local offset: +X right, +Y up, +Z behind (the board flies toward -Z). */
  offset: [number, number, number];
  /** Board-local look target. */
  look: [number, number, number];
  fov: number;
  rollBlend: number;
  posK: number;
  lookK: number;
  fovK: number;
  shake: number;
  parallax: number;
}

const PRESETS: Record<CameraMode, CameraPreset> = {
  chase: {
    offset: [0.55, 2.55, 8.3],
    look: [-0.4, 1.15, -15.0],
    fov: 54,
    rollBlend: 0.32,
    posK: 3.2,
    lookK: 4.6,
    fovK: 2.0,
    shake: 1.0,
    parallax: 1.0,
  },
  deck: {
    offset: [0.35, 1.5, 5.3],
    look: [-0.2, 0.95, -11.5],
    fov: 50,
    rollBlend: 0.5,
    posK: 3.8,
    lookK: 5.2,
    fovK: 2.2,
    shake: 1.25,
    parallax: 0.65,
  },
  wide: {
    offset: [2.2, 5.4, 15.6],
    look: [-0.6, 0.8, -19],
    fov: 46,
    rollBlend: 0.16,
    posK: 2.3,
    lookK: 3.2,
    fovK: 1.6,
    shake: 0.55,
    parallax: 0.85,
  },
};

/**
 * Spring-damped chase rig. Every camera lives in the board's local frame and
 * is rotated by the board's yaw; the target mode only changes the desired
 * pose, so switching cameras glides instead of cutting. FOV opens with speed
 * and boost, and the horizon banks with the board's roll.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = "chase";
  private pos = new THREE.Vector3(-0.95, 10.7, 8.7);
  private look = new THREE.Vector3(2.2, 9.3, -15.5);
  private fov = 54;
  private pointerX = 0;
  private pointerY = 0;
  private aspect = 16 / 9;
  private readonly scratchOffset = new THREE.Vector3();
  private readonly scratchTarget = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.PerspectiveCamera(this.fov, this.aspect, 0.1, 1800);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }

  get activeMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  setAspect(aspect: number): void {
    this.aspect = Math.max(0.35, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  setPointer(x: number, y: number): void {
    this.pointerX = THREE.MathUtils.clamp(x, -1, 1);
    this.pointerY = THREE.MathUtils.clamp(y, -1, 1);
  }

  resetPointer(): void {
    this.pointerX = 0;
    this.pointerY = 0;
  }

  private narrow(): number {
    return THREE.MathUtils.clamp((0.95 - this.aspect) / 0.55, 0, 1);
  }

  private speedNorm(t: Telemetry): number {
    return THREE.MathUtils.clamp((t.speed - 24) / (51 - 24), 0, 1);
  }

  private toWorld(lx: number, ly: number, lz: number, yaw: number, out: THREE.Vector3): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    out.set(lx * c + lz * s, ly, -lx * s + lz * c);
  }

  private desiredPos(t: Telemetry, out: THREE.Vector3): void {
    const p = PRESETS[this.mode];
    const n = this.narrow();
    // On narrow (portrait) screens, pull the board up and closer to the middle
    // of the frame so the top HUD doesn't crowd it and the speed block below.
    const lx = p.offset[0] + this.pointerX * 0.55 * p.parallax;
    const ly = p.offset[1] - this.pointerY * 0.22 * p.parallax + p.offset[1] * 0.1 * n - 0.85 * n;
    const lz = p.offset[2] * (1 + 0.26 * n) - 0.3 * n;
    this.toWorld(lx, ly, lz, t.yaw, this.scratchOffset);
    out.set(t.lateral + this.scratchOffset.x, t.altitude + this.scratchOffset.y, this.scratchOffset.z);
  }

  private desiredLook(t: Telemetry, out: THREE.Vector3): void {
    const p = PRESETS[this.mode];
    const n = this.narrow();
    const lx = p.look[0] + t.lateralVel * 0.1;
    const ly = p.look[1] + 0.2 * n - 1.25 * n;
    const lz = p.look[2];
    this.toWorld(lx, ly, lz, t.yaw, this.scratchTarget);
    out.set(t.lateral + this.scratchTarget.x, t.altitude + this.scratchTarget.y, this.scratchTarget.z);
  }

  private targetFov(t: Telemetry): number {
    const p = PRESETS[this.mode];
    return p.fov + this.speedNorm(t) * 8 + t.boost * 4.5 + this.narrow() * 6;
  }

  /** Jump straight to the resting pose (used on start and after a reset). */
  snap(t: Telemetry): void {
    this.desiredPos(t, this.pos);
    this.desiredLook(t, this.look);
    this.fov = this.targetFov(t);
    this.update(0, t, t.time);
  }

  update(dt: number, t: Telemetry, time: number): void {
    const p = PRESETS[this.mode];
    const step = Math.min(Math.max(dt, 0), 0.05);

    this.desiredPos(t, this.scratchOffset);
    this.pos.lerp(this.scratchOffset, 1 - Math.exp(-p.posK * step));
    this.desiredLook(t, this.scratchTarget);
    this.look.lerp(this.scratchTarget, 1 - Math.exp(-p.lookK * step));
    this.fov += (this.targetFov(t) - this.fov) * (1 - Math.exp(-p.fovK * step));

    // Speed/boost micro-shake. Kept tiny so the horizon stays readable.
    const speedN = this.speedNorm(t);
    const amp = (0.0035 + 0.016 * speedN + 0.05 * t.boost) * p.shake;
    const sx = Math.sin(time * 47.3) * amp + Math.sin(time * 17.1 + 1.3) * amp * 0.5;
    const sy = Math.sin(time * 39.7 + 0.8) * amp * 0.8 + Math.sin(time * 13.3) * amp * 0.4;
    const sz = Math.sin(time * 53.1 + 2.1) * amp * 0.5;

    this.camera.position.set(this.pos.x + sx, this.pos.y + sy, this.pos.z + sz);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look.x, this.look.y + sy * 0.25, this.look.z);
    this.camera.rotateZ(t.roll * p.rollBlend + Math.sin(time * 29) * amp * 0.04);

    if (Math.abs(this.camera.fov - this.fov) > 0.002) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
