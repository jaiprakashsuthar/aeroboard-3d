import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { cloneTelemetry, type FlightCore, type Telemetry } from "../core/types";
import { createHoverboard, type Hoverboard } from "./board";
import { CAMERA_MODES, CameraRig, type CameraMode } from "./cameraRig";
import { makeUnderGlowTexture } from "./textures";
import { createWorld, type AeroWorld } from "./world";

export interface EngineCallbacks {
  onTelemetry(telemetry: Telemetry): void;
  onCameraMode(mode: CameraMode): void;
  onReady(): void;
  onError?(message: string): void;
}

const CONTROLLED_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "KeyA",
  "KeyD",
  "KeyW",
  "KeyS",
]);

const WASH_COOL = new THREE.Color(0x27c8ff).multiplyScalar(0.95);
const WASH_HOT = new THREE.Color(0xff7a3a).multiplyScalar(1.0);

const clampNum = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/**
 * Owns the Three.js renderer and the frame loop. The flight cell is stepped
 * once per frame and every moving object in the scene reads that snapshot:
 * the board pose, rotor meshes, camera rig, canopy scroll and floor grid all
 * share the same authoritative state.
 */
export class AeroEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly rig = new CameraRig();
  private readonly world: AeroWorld;
  private readonly board: Hoverboard;
  private readonly washMat: THREE.MeshBasicMaterial;
  private readonly wash: THREE.Mesh;
  private readonly keys = new Set<string>();

  private telemetry: Telemetry;
  private raf = 0;
  private running = false;
  private disposed = false;
  private readyFired = false;
  private elapsed = 0;
  private lastTime = 0;
  private lastEmit = -1;
  private touchSteer = 0;
  private touchBoost = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly core: FlightCore,
    private readonly callbacks: EngineCallbacks
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x04050b, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Lighting for the PBR board only; the world shaders are self-lit. The
    // "sun" and key lights sit ahead of the board so its nose, deck inlay and
    // rotor lips catch light instead of falling into silhouette.
    this.scene.add(new THREE.HemisphereLight(0xb4d4ff, 0x38182a, 1.2));
    const sun = new THREE.DirectionalLight(0xffb27a, 2.3);
    sun.position.set(-6, 9, -14);
    this.scene.add(sun);
    const key = new THREE.DirectionalLight(0xfff0e0, 1.15);
    key.position.set(3.5, 12, -7);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x45dcff, 1.9);
    fill.position.set(8, 2, 9);
    this.scene.add(fill);
    const bounce = new THREE.DirectionalLight(0x9a5cff, 1.1);
    bounce.position.set(2, -8, 5);
    this.scene.add(bounce);
    const rim = new THREE.DirectionalLight(0xff4d8a, 1.3);
    rim.position.set(9, 4, 12);
    this.scene.add(rim);

    this.world = createWorld();
    this.scene.add(this.world.group);

    this.board = createHoverboard();
    this.board.group.rotation.order = "YXZ";
    this.scene.add(this.board.group);

    // Soft pool of light thrown onto the grid under the board. The sim is the
    // only source of its position and colour.
    this.washMat = new THREE.MeshBasicMaterial({
      map: makeUnderGlowTexture(),
      color: WASH_COOL.clone(),
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: true,
    });
    this.wash = new THREE.Mesh(new THREE.PlaneGeometry(10, 22), this.washMat);
    this.wash.rotation.x = -Math.PI / 2;
    this.wash.position.y = 0.045;
    this.wash.renderOrder = 1;
    this.scene.add(this.wash);

    this.telemetry = this.core.read();
    this.rig.snap(this.telemetry);

    // Post-processing: MSAA HDR target → bloom → ACES tone map + sRGB output.
    const view = this.measure();
    const target = new THREE.WebGLRenderTarget(view.width, view.height, {
      type: THREE.HalfFloatType,
      samples: view.width < 900 ? 2 : 4,
      depthBuffer: true,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.rig.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(view.width, view.height), 0.46, 0.55, 0.8);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.handleResize();

    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("pointermove", this.onPointerMove, { passive: true });
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(this.canvas);
  }

  // ── Public controls ───────────────────────────────────────────────────────

  start(): void {
    if (this.running || this.disposed) return;
    this.syncBoard(0, this.telemetry);
    this.world.update(this.telemetry.distance, this.rig.camera, this.telemetry.time);
    this.running = true;
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  setCameraMode(mode: CameraMode): void {
    if (this.rig.activeMode === mode) return;
    this.rig.setMode(mode);
    this.callbacks.onCameraMode(mode);
  }

  cycleCamera(): void {
    const index = CAMERA_MODES.indexOf(this.rig.activeMode);
    const next = CAMERA_MODES[(index + 1) % CAMERA_MODES.length];
    this.setCameraMode(next);
  }

  setTouchSteer(value: number): void {
    this.touchSteer = clampNum(value, -1, 1);
  }

  setTouchBoost(active: boolean): void {
    this.touchBoost = active;
  }

  resetRide(): void {
    if (this.disposed) return;
    this.core.reset();
    this.telemetry = this.core.read();
    this.rig.snap(this.telemetry);
    this.syncBoard(0, this.telemetry);
    this.world.update(this.telemetry.distance, this.rig.camera, this.elapsed);
    this.lastEmit = -1;
    this.callbacks.onTelemetry(cloneTelemetry(this.telemetry));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("pointermove", this.onPointerMove);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.core.dispose();
    this.world.dispose();
    this.board.group.traverse((object) => {
      const mesh = object as unknown as {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const material of materials) material.dispose();
    });
    this.wash.geometry.dispose();
    this.washMat.map?.dispose();
    this.washMat.dispose();
    this.scene.remove(this.wash);

    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  // ── Input ─────────────────────────────────────────────────────────────────

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    const interactive = target?.closest("button, a, [role='button']");
    if (!interactive && CONTROLLED_KEYS.has(event.code)) event.preventDefault();

    this.keys.add(event.code);
    if (event.repeat) return;

    if (event.code === "Digit1") this.setCameraMode("chase");
    else if (event.code === "Digit2") this.setCameraMode("deck");
    else if (event.code === "Digit3") this.setCameraMode("wide");
    else if (event.code === "KeyC") this.cycleCamera();
    else if (event.code === "KeyR") this.resetRide();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onWindowBlur = (): void => {
    this.keys.clear();
    this.touchBoost = false;
    this.rig.resetPointer();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    const x = (event.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
    const y = (event.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
    this.rig.setPointer(x, y);
  };

  // ── Frame loop ────────────────────────────────────────────────────────────

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = clampNum((now - this.lastTime) / 1000, 0.001, 0.05);
    this.lastTime = now;
    this.tick(dt);
  };

  private tick(dt: number): void {
    const left = this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0;
    const right = this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0;
    const up = this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0;
    const down = this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0;
    const steer = clampNum(right - left + this.touchSteer, -1, 1);
    const throttle = up - down;
    const boost =
      this.touchBoost ||
      this.keys.has("ShiftLeft") ||
      this.keys.has("ShiftRight") ||
      this.keys.has("Space");

    this.core.step(dt, steer, throttle, boost);
    this.telemetry = this.core.read();
    this.elapsed += dt;

    const t = this.telemetry;
    this.syncBoard(dt, t);
    this.rig.update(dt, t, this.elapsed);
    this.world.update(t.distance, this.rig.camera, this.elapsed);

    try {
      this.composer.render();
    } catch (error) {
      this.running = false;
      this.callbacks.onError?.(error instanceof Error ? error.message : String(error));
      return;
    }

    if (!this.readyFired) {
      this.readyFired = true;
      this.callbacks.onReady();
    }
    if (this.lastEmit < 0 || this.elapsed - this.lastEmit >= 0.05) {
      this.lastEmit = this.elapsed;
      this.callbacks.onTelemetry(cloneTelemetry(t));
    }
  }

  private syncBoard(dt: number, t: Telemetry): void {
    this.board.group.position.set(t.lateral, t.altitude, 0);
    this.board.group.rotation.set(t.pitch, t.yaw, t.roll);
    this.board.update(dt, t);

    const boost = clampNum(t.boost, 0, 1);
    this.wash.position.set(t.lateral * 0.94, 0.045, -0.5);
    this.washMat.color.copy(WASH_COOL).lerp(WASH_HOT, boost);
    this.washMat.opacity = 0.07 + 0.05 * t.thruster + 0.06 * boost;
  }

  // ── Sizing ────────────────────────────────────────────────────────────────

  private measure(): { width: number; height: number } {
    return {
      width: Math.max(this.canvas.clientWidth || window.innerWidth, 2),
      height: Math.max(this.canvas.clientHeight || window.innerHeight, 2),
    };
  }

  private readonly handleResize = (): void => {
    if (this.disposed) return;
    const { width, height } = this.measure();
    const cap = width < 900 ? 1.5 : 1.75;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.rig.setAspect(width / height);
  };
}
