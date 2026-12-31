// ============================================================================
// AEROBOARD-3D · PHASE 3 — High-craft Three.js Renderer.
// Custom anti-aliased neon grid shader, twilight sky dome, towering glowing
// skyscrapers, sculpted 10-rotor hoverboard with volumetric plasma flames,
// neon gold-green active checkpoint rings + light pillars + 3D reticle,
// 5 damped camera presets with full drag-to-orbit & wheel-to-zoom, and bloom.
// ============================================================================

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import {
  PX, PY, PZ, YAW, PITCH, ROLL, THRUST, ROT0, SPEED,
  canyonHalfWidth, type FlightParams, type Ring,
} from "../sim/physics";
import { THEMES, type SceneTheme } from "../sim/themes";
import type { StepEvents } from "../sim/bridge";

export interface TargetReticle {
  visible: boolean;
  x: number; // normalized 0..1 viewport
  y: number;
  dist: number;
  index: number;
  clamped: boolean;
}

interface RotorUnit {
  blades: THREE.Group;
  blur: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  cone: THREE.Mesh<THREE.ConeGeometry, THREE.ShaderMaterial>;
  side: number;
}

const TRAIL_LEN = 56;
const BURST_N = 260;
const AMBIENT_N = 720;

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform vec3 uSunDir;
uniform float uTime;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;

  vec3 col = mix(uMid, uZenith, smoothstep(0.06, 0.58, h));
  col = mix(uHorizon, col, smoothstep(-0.015, 0.22, h));

  float sd = clamp(dot(d, uSunDir), 0.0, 1.0);
  col += uSunCol * pow(sd, 5.0) * 0.28;
  col += vec3(1.0, 0.72, 0.42) * pow(sd, 96.0) * 0.85;
  col += uSunCol * pow(sd, 14.0) * 0.16;

  // Subtle wispy twilight clouds near the horizon
  float band = sin(d.x * 9.0 + sin(d.z * 3.5) * 1.6 + uTime * 0.04)
             * sin(d.x * 21.0 + d.z * 7.0 + 1.4);
  float cloud = smoothstep(0.24, 0.88, band)
              * smoothstep(0.01, 0.06, h)
              * (1.0 - smoothstep(0.10, 0.28, h));
  col += uSunCol * cloud * (0.06 + 0.12 * pow(sd, 3.0));

  // Crisp glowing sun disc
  float disc = smoothstep(0.9982, 0.9992, sd);
  col += vec3(1.0, 0.88, 0.74) * disc * 5.5;

  // High-altitude stars
  vec2 sp = vec2(atan(d.x, -d.z) * 115.0, asin(clamp(d.y, -1.0, 1.0)) * 190.0);
  vec2 sc = floor(sp);
  vec2 sf = fract(sp) - 0.5;
  float star = step(0.993, hash21(sc)) * smoothstep(0.32, 0.06, length(sf));
  col += vec3(0.75, 0.86, 1.0) * star * smoothstep(0.14, 0.42, h) * 0.9;

  col = mix(uHorizon * 0.22, col, smoothstep(-0.08, 0.0, h));
  gl_FragColor = vec4(col, 1.0);
}
`;

const FLOOR_VERT = `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FLOOR_FRAG = `
uniform float uTime;
uniform float uGridStrength;
uniform float uFogDensity;
uniform vec3 uGridA;
uniform vec3 uGridB;
uniform vec3 uAccent2;
uniform vec3 uFogColor;
uniform vec3 uBase;
uniform vec3 uBoardPos;
uniform float uBoost;
varying vec3 vWorld;

float gridLine(vec2 p, float cell, float width) {
  vec2 c = p / cell;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  float l = min(g.x, g.y);
  vec2 w = fwidth(c);
  float minify = 1.0 - smoothstep(0.22, 0.52, max(w.x, w.y));
  return (1.0 - smoothstep(0.0, width, l)) * minify;
}

void main() {
  vec2 p = vWorld.xz;
  float minor = gridLine(p, 2.5, 1.25);
  float major = gridLine(p, 12.5, 1.65);

  float corridor = 1.0 - smoothstep(16.0, 56.0, abs(vWorld.x));
  float dist = length(vWorld - cameraPosition);
  float vis = exp(-pow(dist * uFogDensity * 1.12, 1.65));

  vec3 col = uBase;
  float gridAmt = uGridStrength * corridor * vis;
  col += uGridA * minor * 0.55 * gridAmt;
  col += uGridB * major * 1.25 * gridAmt;

  // Chasing pulse rails along canyon shoulders
  float railDist = abs(abs(vWorld.x) - 16.5);
  float rail = 1.0 - smoothstep(0.0, 0.08 + fwidth(vWorld.x) * 1.5, railDist);
  float chase = 0.45 + 0.55 * sin(vWorld.z * 0.35 - uTime * 4.5);
  col += uGridA * rail * (0.45 + chase * 0.95) * vis;

  // Centerline runway energy strip
  float centerDist = abs(vWorld.x);
  float center = 1.0 - smoothstep(0.0, 0.28 + fwidth(vWorld.x) * 1.4, centerDist);
  float centerPulse = 0.6 + 0.4 * sin(vWorld.z * 0.25 + uTime * 3.8);
  col += mix(uGridA, uAccent2, uBoost * 0.6) * center * centerPulse * 0.9 * vis;

  // Dynamic hover light pool directly beneath the board
  vec2 bd = vWorld.xz - uBoardPos.xz;
  float altScale = clamp(1.0 + uBoardPos.y * 0.08, 1.0, 3.2);
  float pool = exp(-dot(bd, bd) / (24.0 * altScale * altScale));
  float hFade = clamp(1.2 - uBoardPos.y * 0.032, 0.12, 1.0);
  vec3 poolCol = mix(uGridA, uAccent2, uBoost * 0.75);
  col += poolCol * pool * hFade * (0.48 + 0.35 * uBoost);

  col = mix(uFogColor, col, clamp(vis, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

const FLAME_VERT = `
varying float vT;
void main() {
  vT = clamp(position.z / 1.25, 0.0, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLAME_FRAG = `
uniform float uPower;
uniform vec3 uOuter;
uniform vec3 uCore;
varying float vT;
void main() {
  float fade = pow(1.0 - clamp(vT, 0.0, 1.0), 1.55);
  float core = pow(1.0 - clamp(vT, 0.0, 1.0), 4.2);
  vec3 col = mix(uOuter, uCore, core) * (fade * uPower * 1.8 + core * uPower * 1.6);
  gl_FragColor = vec4(col, 1.0);
}
`;

const WASH_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const WASH_FRAG = `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float fade = smoothstep(0.0, 0.85, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
  gl_FragColor = vec4(uColor, fade * uOpacity);
}
`;

const PILLAR_FRAG = `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float fade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
  gl_FragColor = vec4(uColor, fade * uOpacity);
}
`;

function sph(theta: number, phi: number, r: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(
    r * Math.cos(phi) * Math.sin(theta),
    r * Math.sin(phi),
    r * Math.cos(phi) * Math.cos(theta)
  );
}

/** Aerodynamic sculpted hoverboard planform (shape Y = long axis, +Y = tail). */
function makeDeckShape(sx: number, sz: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, 2.55 * sz);
  s.quadraticCurveTo(0.36 * sx, 2.55 * sz, 0.48 * sx, 2.28 * sz);
  s.quadraticCurveTo(0.64 * sx, 1.85 * sz, 0.66 * sx, 1.15 * sz);
  s.lineTo(0.72 * sx, 0.15 * sz);
  s.quadraticCurveTo(0.74 * sx, -1.15 * sz, 0.6 * sx, -2.02 * sz);
  s.quadraticCurveTo(0.48 * sx, -2.52 * sz, 0, -2.68 * sz);
  s.quadraticCurveTo(-0.48 * sx, -2.52 * sz, -0.6 * sx, -2.02 * sz);
  s.quadraticCurveTo(-0.74 * sx, -1.15 * sz, -0.72 * sx, 0.15 * sz);
  s.lineTo(-0.66 * sx, 1.15 * sz);
  s.quadraticCurveTo(-0.64 * sx, 1.85 * sz, -0.48 * sx, 2.28 * sz);
  s.quadraticCurveTo(-0.36 * sx, 2.55 * sz, 0, 2.55 * sz);
  return s;
}

function makeDeckGeo(sx: number, sz: number, depth: number, bevel: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(makeDeckShape(sx, sz), {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 24,
    steps: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  return geo;
}

export class BoardScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private params: FlightParams;
  private theme: SceneTheme;
  private disposed = false;

  // board
  private board = new THREE.Group();
  private rotors: RotorUnit[] = [];
  private flameMat!: THREE.ShaderMaterial;
  private flames: THREE.Mesh[] = [];
  private underSprite!: THREE.Sprite;
  private bladeMat!: THREE.MeshStandardMaterial;

  // world shaders & materials
  private sky!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private floorMat!: THREE.ShaderMaterial;
  private wallMats: THREE.MeshStandardMaterial[] = [];
  private wallWireMats: THREE.MeshBasicMaterial[] = [];
  private edgeMats: THREE.MeshBasicMaterial[] = [];
  private ridgeLines: THREE.LineBasicMaterial[] = [];
  private terraceMats: THREE.LineBasicMaterial[] = [];
  private cityMat!: THREE.MeshStandardMaterial;
  private cityCrownMat!: THREE.MeshBasicMaterial;
  private citySpireMat!: THREE.MeshBasicMaterial;
  private beaconMat!: THREE.PointsMaterial;
  private sunGlowMat!: THREE.SpriteMaterial;
  private ambient!: THREE.Points;
  private ambientMat!: THREE.PointsMaterial;
  private billboards: THREE.MeshBasicMaterial[] = [];
  private windowCanvas!: HTMLCanvasElement;
  private windowTex!: THREE.CanvasTexture;

  // board materials
  private bodyMat!: THREE.MeshPhysicalMaterial;
  private topMat!: THREE.MeshStandardMaterial;
  private alloyMat!: THREE.MeshStandardMaterial;
  private padMat!: THREE.MeshStandardMaterial;
  private glowMat!: THREE.MeshStandardMaterial;
  private stanceMat!: THREE.MeshBasicMaterial;
  private rotorRingMat!: THREE.MeshStandardMaterial;
  private rotorDiscMat!: THREE.MeshBasicMaterial;
  private rotorConeMat!: THREE.ShaderMaterial;

  // dual wingtip trails
  private trailMat!: THREE.LineBasicMaterial;
  private trailL!: THREE.Line;
  private trailR!: THREE.Line;
  private trailHistL: THREE.Vector3[] = [];
  private trailHistR: THREE.Vector3[] = [];
  private trailReady = false;

  // rings + active neon gold/green highlight + beacon pillars
  private ringGroups: THREE.Group[] = [];
  private ringHighlights: THREE.Group[] = [];
  private ringPillars: THREE.Mesh[] = [];
  private ringOuterMat!: THREE.MeshStandardMaterial;
  private ringInnerMat!: THREE.MeshBasicMaterial;
  private ringTickMat!: THREE.MeshStandardMaterial;
  private ringGlowMat!: THREE.SpriteMaterial;
  private ringHiMat!: THREE.MeshBasicMaterial;
  private ringHiRingMat!: THREE.MeshStandardMaterial;
  private ringHiGlowMat!: THREE.SpriteMaterial;
  private ringPillarMat!: THREE.ShaderMaterial;
  private ringFlash: number[] = new Array(8).fill(0);
  private activeRing = -1;

  // bursts
  private burstPos!: Float32Array;
  private burstVel!: Float32Array;
  private burstLife!: Float32Array;
  private burstBase!: Float32Array;
  private burstCol!: Float32Array;
  private burstGeo!: THREE.BufferGeometry;

  // lights
  private hemi!: THREE.HemisphereLight;
  private key!: THREE.DirectionalLight;
  private rim!: THREE.DirectionalLight;
  private fill!: THREE.PointLight;
  private under!: THREE.PointLight;

  // camera rig (damped orbit + pan + zoom across all 5 presets)
  private cam = {
    yaw: 0.08, pitch: 0.24, dist: 12.5,
    tYaw: 0.08, tPitch: 0.24, tDist: 12.5,
    panX: 0, panY: 0, tPanX: 0, tPanY: 0,
    pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false,
  };
  private pointers = new Map<number, { x: number; y: number; button: number }>();
  private pinchDist = 0;

  private glowTex!: THREE.CanvasTexture;
  private rotorTex!: THREE.CanvasTexture;
  private time = 0;
  private fpsEma = 60;
  private ro: ResizeObserver;
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpM = new THREE.Matrix4();
  private tmpC = new THREE.Color();
  private tmpProj = new THREE.Vector3();

  /** Live projected 3D screen position of the active checkpoint ring. */
  readonly targetReticle: TargetReticle = {
    visible: false, x: 0.5, y: 0.5, dist: 0, index: 0, clamped: false,
  };

  constructor(container: HTMLElement, params: FlightParams) {
    this.container = container;
    this.params = { ...params };
    this.theme = THEMES[params.theme];

    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.canvas.style.touchAction = "none";
    container.appendChild(this.canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = Math.max(container.clientWidth || 1280, 2);
    const h = Math.max(container.clientHeight || 720, 2);
    this.camera = new THREE.PerspectiveCamera(params.fov, w / h, 0.1, 2400);

    this.scene.background = new THREE.Color(this.theme.bg);
    this.scene.fog = new THREE.FogExp2(this.theme.fog, params.fog);

    this.makeTextures();
    this.buildLights();
    this.buildWorld();
    this.buildBoard();
    this.buildRings();
    this.buildBursts();
    this.buildTrails();

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), params.bloom, 0.45, 0.8);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.applyQuality();
    this.applyTheme(this.theme);
    this.resize();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    window.addEventListener("resize", this.onResize);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  private makeTextures(): void {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d")!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.32, "rgba(255,255,255,0.48)");
    g.addColorStop(0.7, "rgba(255,255,255,0.12)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this.glowTex = new THREE.CanvasTexture(c);
    this.glowTex.colorSpace = THREE.SRGBColorSpace;

    const rc = document.createElement("canvas");
    rc.width = rc.height = 128;
    const rctx = rc.getContext("2d")!;
    const rg = rctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, "rgba(255,255,255,0.22)");
    rg.addColorStop(0.55, "rgba(255,255,255,0.14)");
    rg.addColorStop(0.82, "rgba(255,255,255,0.65)");
    rg.addColorStop(0.95, "rgba(255,255,255,0.08)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    rctx.fillStyle = rg;
    rctx.fillRect(0, 0, 128, 128);
    this.rotorTex = new THREE.CanvasTexture(rc);
    this.rotorTex.colorSpace = THREE.SRGBColorSpace;
  }

  private buildLights(): void {
    this.hemi = new THREE.HemisphereLight(0xb2d8ff, 0x26122c, 1.15);
    this.scene.add(this.hemi);

    this.key = new THREE.DirectionalLight(0xffcf9e, 2.4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    const sc = this.key.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 5; sc.far = 280;
    this.key.shadow.bias = -0.0004;
    this.scene.add(this.key);
    this.scene.add(this.key.target);

    this.rim = new THREE.DirectionalLight(0xff2ea6, 1.45);
    this.scene.add(this.rim);

    this.fill = new THREE.PointLight(0x00f0ff, 48, 85, 1.7);
    this.scene.add(this.fill);

    this.under = new THREE.PointLight(0x00f0ff, 18, 28, 1.8);
    this.scene.add(this.under);
  }

  private buildWorld(): void {
    const T = this.theme;

    // Sky dome with twilight gradient, sun halo, cloud bands, and stars
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(T.skyZenith) },
        uMid: { value: new THREE.Color(T.skyMid) },
        uHorizon: { value: new THREE.Color(T.skyHorizon) },
        uSunCol: { value: new THREE.Color(T.accent2) },
        uSunDir: { value: new THREE.Vector3(-0.08, 0.11, -1.0).normalize() },
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 40, 24), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    // Anti-aliased glowing shader canyon grid floor with dynamic hover light pool
    this.floorMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uGridStrength: { value: this.params.grid ? 1.0 : 0.0 },
        uFogDensity: { value: this.params.fog },
        uGridA: { value: new THREE.Color(T.gridA) },
        uGridB: { value: new THREE.Color(T.gridB) },
        uAccent2: { value: new THREE.Color(T.accent2) },
        uFogColor: { value: new THREE.Color(T.fog) },
        uBase: { value: new THREE.Color(T.bg) },
        uBoardPos: { value: new THREE.Vector3(0, 8, 0) },
        uBoost: { value: 0 },
      },
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
    });
    const floorGeo = new THREE.PlaneGeometry(340, 1120, 1, 1);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(0, 0, -370);
    this.scene.add(new THREE.Mesh(floorGeo, this.floorMat));

    // Terraced obsidian canyon walls
    for (const side of [-1, 1]) {
      const zs: number[] = [];
      for (let z = 170; z >= -920; z -= 10) zs.push(z);
      const pos: number[] = [];
      const idx: number[] = [];
      const ridge: number[] = [];
      const edgePos: number[] = [];
      const edgeIdx: number[] = [];
      const terracePts: number[][] = [[], [], []];
      zs.forEach((z, i) => {
        const hw = canyonHalfWidth(z);
        const jag = 2.4 * Math.sin(z * 0.09 + side * 3) + 1.4 * Math.sin(z * 0.21);
        const topY = 10 + 4.8 * Math.sin(z * 0.05 + side * 2.1) + 3.2 * Math.sin(z * 0.013 * side + 2);
        const x = side * hw;
        const topX = side * (hw * 1.08 + jag);
        pos.push(x, 0, z, topX, topY, z);
        ridge.push(topX, topY, z);
        edgePos.push(x, 0.06, z, x + side * 0.55, 0.06, z);
        [0.3, 0.58, 0.84].forEach((t, ti) => {
          terracePts[ti].push(x + (topX - x) * t, topY * t, z);
        });
        if (i < zs.length - 1) {
          const a = i * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          edgeIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      });
      for (const pts of terracePts) {
        const tGeo = new THREE.BufferGeometry();
        tGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
        const tMat = new THREE.LineBasicMaterial({ color: T.wallEdge, transparent: true, opacity: 0.28 });
        this.scene.add(new THREE.Line(tGeo, tMat));
        this.terraceMats.push(tMat);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const wallMat = new THREE.MeshStandardMaterial({
        color: T.wall, metalness: 0.55, roughness: 0.48, flatShading: true, side: THREE.DoubleSide,
      });
      this.scene.add(new THREE.Mesh(geo, wallMat));
      this.wallMats.push(wallMat);

      const wireMat = new THREE.MeshBasicMaterial({
        color: T.wallEdge, wireframe: true, transparent: true, opacity: 0.08,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      this.scene.add(new THREE.Mesh(geo, wireMat));
      this.wallWireMats.push(wireMat);

      const ridgeGeo = new THREE.BufferGeometry();
      ridgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(ridge, 3));
      const ridgeMat = new THREE.LineBasicMaterial({ color: T.wallEdge, transparent: true, opacity: 0.9 });
      this.scene.add(new THREE.Line(ridgeGeo, ridgeMat));
      this.ridgeLines.push(ridgeMat);

      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
      edgeGeo.setIndex(edgeIdx);
      const edgeMat = new THREE.MeshBasicMaterial({
        color: T.wallEdge, transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      this.scene.add(new THREE.Mesh(edgeGeo, edgeMat));
      this.edgeMats.push(edgeMat);
    }

    // Towering glowing skyline — 220 instanced skyscrapers + emissive crowns + neon vertical spires
    this.windowCanvas = document.createElement("canvas");
    this.windowCanvas.width = 128;
    this.windowCanvas.height = 256;
    this.windowTex = new THREE.CanvasTexture(this.windowCanvas);
    this.windowTex.colorSpace = THREE.SRGBColorSpace;
    this.cityMat = new THREE.MeshStandardMaterial({
      color: T.cityBody, roughness: 0.68, metalness: 0.42,
      emissive: 0xffffff, emissiveMap: this.windowTex, emissiveIntensity: 0.95,
    });
    const cityGeo = new THREE.BoxGeometry(1, 1, 1);
    const CITY_N = 220;
    const city = new THREE.InstancedMesh(cityGeo, this.cityMat, CITY_N);

    this.cityCrownMat = new THREE.MeshBasicMaterial({
      color: T.accent, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const crowns = new THREE.InstancedMesh(cityGeo, this.cityCrownMat, CITY_N);

    this.citySpireMat = new THREE.MeshBasicMaterial({
      color: T.accent2, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const spires = new THREE.InstancedMesh(cityGeo, this.citySpireMat, 64);

    const beaconPts: number[] = [];
    let seed = 137;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    let spireIdx = 0;

    for (let i = 0; i < CITY_N; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      // Concentrate dramatic tall towers along the whole 8-ring canyon run (-20..-820)
      const z = 140 - rnd() * 1020;
      const hw = canyonHalfWidth(z);
      const nearCanyon = i < 75;
      const x = side * (hw + (nearCanyon ? 14 + rnd() * 24 : 26 + rnd() * 88));
      const w = 6.5 + rnd() * 13;
      const d = 6.5 + rnd() * 13;
      const mega = i % 5 === 0;
      const hgt = mega ? 135 + rnd() * 215 : 32 + rnd() * 115;

      this.tmpM.makeRotationY(0);
      this.tmpM.scale(this.tmpV.set(w, hgt, d));
      this.tmpM.setPosition(x, hgt / 2, z);
      city.setMatrixAt(i, this.tmpM);

      // Glowing roof crown slab
      const ch = mega ? 2.4 : 1.1;
      this.tmpM.makeRotationY(0);
      this.tmpM.scale(this.tmpV.set(w * 1.07, ch, d * 1.07));
      this.tmpM.setPosition(x, hgt + ch / 2, z);
      crowns.setMatrixAt(i, this.tmpM);

      // Vertical glowing edge light strip on canyon-facing face of mega towers
      if (mega && spireIdx < 64) {
        const innerFaceX = x - side * (w / 2 + 0.12);
        this.tmpM.makeRotationY(0);
        this.tmpM.scale(this.tmpV.set(0.32, hgt * 0.94, 0.32));
        this.tmpM.setPosition(innerFaceX, hgt * 0.47, z);
        spires.setMatrixAt(spireIdx, this.tmpM);
        spireIdx += 1;
      }

      if (i % 2 === 0) beaconPts.push(x, hgt + ch + 2.2, z);
      if (mega) beaconPts.push(x, hgt * 0.62, z);
    }
    city.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    spires.count = spireIdx;
    spires.instanceMatrix.needsUpdate = true;
    this.scene.add(city);
    this.scene.add(crowns);
    this.scene.add(spires);

    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute("position", new THREE.Float32BufferAttribute(beaconPts, 3));
    this.beaconMat = new THREE.PointsMaterial({
      color: T.accent2, size: 4.5, sizeAttenuation: false, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false, map: this.glowTex,
    });
    this.scene.add(new THREE.Points(bGeo, this.beaconMat));

    // Holographic canyon billboards
    const bc = document.createElement("canvas");
    bc.width = 512; bc.height = 128;
    const bctx = bc.getContext("2d")!;
    bctx.font = "700 48px 'Orbitron', monospace";
    bctx.textAlign = "center";
    bctx.textBaseline = "middle";
    bctx.shadowColor = "rgba(255,255,255,0.95)";
    bctx.shadowBlur = 16;
    bctx.fillStyle = "rgba(255,255,255,0.95)";
    const labels = [
      "AEROBOARD // SECTOR 07",
      "CHECKPOINT CIRCUIT · 8 RINGS",
      "10-ROTOR BLOOD WASM CORE",
      "APEX SKYLINE RUN",
    ];
    labels.forEach((label, i) => {
      bctx.clearRect(0, 0, 512, 128);
      bctx.fillText(label, 256, 64);
      const tex = new THREE.CanvasTexture(bc);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, opacity: 0.85, color: T.accent,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const z = -95 - i * 175;
      const side = i % 2 === 0 ? -1 : 1;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(28, 7), mat);
      mesh.position.set(side * (canyonHalfWidth(z) - 0.3), 12.5 + (i % 2) * 2.5, z);
      mesh.rotation.y = side * -Math.PI / 2;
      this.scene.add(mesh);
      this.billboards.push(mat);
    });

    // Sun glow halo sprite aligned with sky shader sun
    this.sunGlowMat = new THREE.SpriteMaterial({
      map: this.glowTex, color: T.accent2, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const sunGlow = new THREE.Sprite(this.sunGlowMat);
    sunGlow.scale.set(220, 220, 1);
    sunGlow.position.set(-76, 108, -960);
    this.scene.add(sunGlow);

    // Ambient drifting energy motes
    const ap: number[] = [];
    for (let i = 0; i < AMBIENT_N; i++) {
      ap.push((Math.random() * 2 - 1) * 65, 1 + Math.random() * 58, 140 - Math.random() * 980);
    }
    const aGeo = new THREE.BufferGeometry();
    aGeo.setAttribute("position", new THREE.Float32BufferAttribute(ap, 3));
    this.ambientMat = new THREE.PointsMaterial({
      color: T.accent, size: 0.65, transparent: true, opacity: 0.55, map: this.glowTex,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.ambient = new THREE.Points(aGeo, this.ambientMat);
    this.ambient.visible = this.params.particles;
    this.scene.add(this.ambient);
  }

  /** Sculpted procedural 10-rotor hoverboard with twin volumetric plasma flames. */
  private buildBoard(): void {
    const T = this.theme;
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: T.boardBody, metalness: 0.8, roughness: 0.25, clearcoat: 0.9, clearcoatRoughness: 0.14,
    });
    this.topMat = new THREE.MeshStandardMaterial({ color: 0x101726, metalness: 0.65, roughness: 0.42 });
    this.alloyMat = new THREE.MeshStandardMaterial({ color: 0x455572, metalness: 0.92, roughness: 0.24 });
    this.padMat = new THREE.MeshStandardMaterial({ color: 0x1a2334, metalness: 0.25, roughness: 0.78 });
    this.glowMat = new THREE.MeshStandardMaterial({
      color: 0x05070c, emissive: T.boardGlow, emissiveIntensity: 2.0, metalness: 0.3, roughness: 0.3,
    });
    this.stanceMat = new THREE.MeshBasicMaterial({ color: T.warn });
    this.bladeMat = new THREE.MeshStandardMaterial({
      color: 0xd0ddeb, metalness: 0.65, roughness: 0.28, emissive: 0x0e2838, emissiveIntensity: 0.6,
    });
    this.rotorRingMat = new THREE.MeshStandardMaterial({
      color: 0x121928, emissive: T.rotor, emissiveIntensity: 2.2, metalness: 0.6, roughness: 0.3,
    });
    this.rotorDiscMat = new THREE.MeshBasicMaterial({
      map: this.rotorTex, color: T.rotor, transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.rotorConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(T.rotor) },
        uOpacity: { value: 0.12 },
      },
      vertexShader: WASH_VERT,
      fragmentShader: WASH_FRAG,
    });

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      this.board.add(m);
      return m;
    };

    // Beveled aerodynamic carbon deck + matte grip inlay + luminous central spine
    add(makeDeckGeo(1.0, 1.0, 0.16, 0.032), this.bodyMat, 0, 0.02, 0);
    add(makeDeckGeo(0.78, 0.86, 0.02, 0.01), this.topMat, 0, 0.115, 0);
    add(new THREE.BoxGeometry(0.045, 0.016, 3.9), this.glowMat, 0, 0.132, -0.02, false);
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.32, 0.014, 3.2), this.padMat, side * 0.26, 0.13, 0.04);
      add(new THREE.BoxGeometry(0.032, 0.016, 2.5), this.glowMat, side * 0.68, 0.115, -0.05, false);
    }
    // Ember stance crossbars + nose LEDs
    for (const z of [-1.15, 1.08]) {
      add(new THREE.BoxGeometry(0.74, 0.01, 0.03), this.stanceMat, 0, 0.138, z, false);
    }
    for (const x of [-0.15, 0, 0.15]) {
      add(new THREE.BoxGeometry(0.042, 0.014, 0.042), this.stanceMat, x, 0.125, -2.18, false);
    }

    // Tubular outrigger rails + angled aero struts + plasma wingtips + twin tail fins
    const railGeo = new THREE.CapsuleGeometry(0.055, 4.25, 5, 14);
    const tipGeo = new THREE.ConeGeometry(0.05, 0.36, 12);
    tipGeo.rotateX(Math.PI / 2);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, this.alloyMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(side * 1.12, 0.0, 0);
      rail.castShadow = true;
      this.board.add(rail);

      const noseTip = new THREE.Mesh(tipGeo, this.glowMat);
      noseTip.position.set(side * 1.12, 0.0, -2.3);
      noseTip.rotation.y = Math.PI;
      this.board.add(noseTip);

      const tailTip = new THREE.Mesh(tipGeo, this.glowMat);
      tailTip.position.set(side * 1.12, 0.0, 2.3);
      this.board.add(tailTip);

      for (const z of [-1.52, 0, 1.52]) {
        const strut = add(new THREE.BoxGeometry(0.52, 0.06, 0.18), this.alloyMat, side * 0.86, -0.01, z);
        strut.rotation.z = side * 0.08;
      }

      // Twin canted vertical stabilizer tail fins
      const fin = add(new THREE.BoxGeometry(0.03, 0.34, 0.42), this.alloyMat, side * 0.42, 0.24, 2.02);
      fin.rotation.z = side * 0.36;
      const finEdge = add(new THREE.BoxGeometry(0.024, 0.026, 0.42), this.stanceMat, side * 0.35, 0.41, 2.02, false);
      finEdge.rotation.z = side * 0.36;
    }

    // 10 machined ducted lift turbines (5 port, 5 starboard)
    const ductGeo = new THREE.TorusGeometry(0.37, 0.052, 10, 36);
    ductGeo.rotateX(Math.PI / 2);
    const shroudGeo = new THREE.CylinderGeometry(0.375, 0.335, 0.13, 32, 1, true);
    const lipGeo = new THREE.TorusGeometry(0.325, 0.012, 6, 40);
    lipGeo.rotateX(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.065, 0.088, 0.12, 16);
    const bladeGeo = new THREE.BoxGeometry(0.24, 0.014, 0.068);
    const discGeo = new THREE.CircleGeometry(0.32, 28);
    discGeo.rotateX(-Math.PI / 2);
    const coneGeo = new THREE.ConeGeometry(0.36, 1.35, 14, 1, true);

    for (let i = 0; i < 10; i++) {
      const side = i < 5 ? -1 : 1;
      const slot = i % 5;
      const z = -1.88 + slot * 0.94;
      const x = side * 1.12;
      const pod = new THREE.Group();
      pod.position.set(x, 0.09, z);

      const topCowl = new THREE.Mesh(ductGeo, this.alloyMat);
      topCowl.position.y = 0.058;
      topCowl.castShadow = true;
      pod.add(topCowl);

      const botCowl = new THREE.Mesh(ductGeo, this.alloyMat);
      botCowl.position.y = -0.052;
      botCowl.scale.setScalar(0.94);
      pod.add(botCowl);

      const shroud = new THREE.Mesh(shroudGeo, this.topMat);
      shroud.position.y = 0.004;
      pod.add(shroud);

      const ring = new THREE.Mesh(lipGeo, this.rotorRingMat);
      ring.position.y = 0.092;
      pod.add(ring);

      const blades = new THREE.Group();
      blades.position.y = 0.025;
      blades.add(new THREE.Mesh(hubGeo, this.bladeMat));
      for (let b = 0; b < 3; b++) {
        const holder = new THREE.Group();
        holder.rotation.y = (b * Math.PI * 2) / 3 + slot * 0.3;
        const blade = new THREE.Mesh(bladeGeo, this.bladeMat);
        blade.position.x = 0.185;
        blade.rotation.y = 0.4;
        holder.add(blade);
        blades.add(holder);
      }
      pod.add(blades);

      const blur = new THREE.Mesh(discGeo, this.rotorDiscMat.clone());
      blur.position.y = 0.068;
      pod.add(blur);

      const cone = new THREE.Mesh(coneGeo, this.rotorConeMat.clone());
      cone.position.y = -0.72;
      pod.add(cone);

      this.board.add(pod);
      this.rotors.push({ blades, blur, ring, cone, side });
    }

    // Twin sculpted rear afterburners with volumetric GLSL flame cones
    const nozzleGeo = new THREE.CylinderGeometry(0.085, 0.12, 0.38, 16);
    nozzleGeo.rotateX(Math.PI / 2);
    const flameGeo = new THREE.ConeGeometry(0.115, 1.25, 16, 1, true);
    flameGeo.translate(0, 0.625, 0);
    flameGeo.rotateX(Math.PI / 2);

    this.flameMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPower: { value: 0.9 },
        uOuter: { value: new THREE.Color(T.accent2) },
        uCore: { value: new THREE.Color(0xfff1d6) },
      },
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
    });

    for (const side of [-1, 1]) {
      const nozzle = add(nozzleGeo, this.alloyMat, side * 0.31, 0.04, 2.28);
      nozzle.castShadow = false;
      const flame = new THREE.Mesh(flameGeo, this.flameMat);
      flame.position.set(side * 0.31, 0.04, 2.46);
      flame.frustumCulled = false;
      this.board.add(flame);
      this.flames.push(flame);
    }

    this.underSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: T.rotor, transparent: true, opacity: 0.24,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.underSprite.scale.set(5.4, 5.4, 1);
    this.underSprite.position.y = -0.65;
    this.board.add(this.underSprite);

    this.scene.add(this.board);
  }

  private buildRings(): void {
    const T = this.theme;
    this.ringOuterMat = new THREE.MeshStandardMaterial({
      color: 0x0c0f16, emissive: T.ring, emissiveIntensity: 1.75, metalness: 0.55, roughness: 0.32,
    });
    this.ringInnerMat = new THREE.MeshBasicMaterial({
      color: T.ring, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.ringTickMat = new THREE.MeshStandardMaterial({
      color: 0x0c0f16, emissive: T.ring, emissiveIntensity: 2.1, metalness: 0.45, roughness: 0.35,
    });
    this.ringGlowMat = new THREE.SpriteMaterial({
      map: this.glowTex, color: T.ring, transparent: true, opacity: 0.14,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });

    // Active target ring: radiant neon gold-green outer energy rings + beacon light pillar
    this.ringHiMat = new THREE.MeshBasicMaterial({
      color: T.ringActive, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.ringHiRingMat = new THREE.MeshStandardMaterial({
      color: 0x102008, emissive: T.ringActive, emissiveIntensity: 3.2, metalness: 0.3, roughness: 0.25,
    });
    this.ringHiGlowMat = new THREE.SpriteMaterial({
      map: this.glowTex, color: T.ringActiveGlow, transparent: true, opacity: 0.24,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.ringPillarMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(T.ringActiveGlow) },
        uOpacity: { value: 0.22 },
      },
      vertexShader: WASH_VERT,
      fragmentShader: PILLAR_FRAG,
    });

    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      const outer = new THREE.Mesh(new THREE.TorusGeometry(6.5, 0.22, 12, 60), this.ringOuterMat);
      outer.castShadow = true;
      g.add(outer);
      g.add(new THREE.Mesh(new THREE.TorusGeometry(6.5, 0.055, 6, 60), this.ringInnerMat));
      for (let t = 0; t < 8; t++) {
        const a = (t * Math.PI) / 4;
        const tick = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.95, 0.36), this.ringTickMat);
        tick.position.set(Math.cos(a) * 6.5, Math.sin(a) * 6.5, 0);
        tick.rotation.z = a;
        g.add(tick);
      }
      const glow = new THREE.Sprite(this.ringGlowMat);
      glow.scale.set(17, 17, 1);
      g.add(glow);

      // Active-ring neon gold/green energy shroud + counter-rotating ticks
      const hi = new THREE.Group();
      hi.add(new THREE.Mesh(new THREE.TorusGeometry(6.98, 0.14, 10, 64), this.ringHiRingMat));
      hi.add(new THREE.Mesh(new THREE.TorusGeometry(6.05, 0.075, 8, 64), this.ringHiMat));
      for (let t = 0; t < 4; t++) {
        const a = (t * Math.PI) / 2;
        const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), this.ringHiMat);
        beacon.position.set(Math.cos(a) * 7.65, Math.sin(a) * 7.65, 0);
        hi.add(beacon);
      }
      const hiGlow = new THREE.Sprite(this.ringHiGlowMat);
      hiGlow.scale.set(17, 17, 1);
      hi.add(hiGlow);
      hi.visible = false;
      g.add(hi);

      // Soft vertical light pillar from canyon floor through the active ring
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.2, 95, 16, 1, true), this.ringPillarMat);
      pillar.position.y = 26;
      pillar.visible = false;
      g.add(pillar);

      this.ringHighlights.push(hi);
      this.ringPillars.push(pillar);
      this.ringGroups.push(g);
      this.scene.add(g);
    }
  }

  private buildBursts(): void {
    this.burstPos = new Float32Array(BURST_N * 3);
    this.burstVel = new Float32Array(BURST_N * 3);
    this.burstLife = new Float32Array(BURST_N);
    this.burstBase = new Float32Array(BURST_N * 3);
    this.burstCol = new Float32Array(BURST_N * 3);
    for (let i = 0; i < BURST_N; i++) this.burstPos[i * 3 + 1] = -999;
    this.burstGeo = new THREE.BufferGeometry();
    this.burstGeo.setAttribute("position", new THREE.BufferAttribute(this.burstPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.burstGeo.setAttribute("color", new THREE.BufferAttribute(this.burstCol, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      size: 0.72, vertexColors: true, transparent: true, map: this.glowTex,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pts = new THREE.Points(this.burstGeo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
  }

  private buildTrails(): void {
    this.trailMat = new THREE.LineBasicMaterial({
      color: this.theme.trail, transparent: true, opacity: 0.78,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const makeLine = () => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL_LEN * 3), 3).setUsage(THREE.DynamicDrawUsage));
      const line = new THREE.Line(geo, this.trailMat);
      line.frustumCulled = false;
      line.visible = this.params.trail;
      this.scene.add(line);
      return line;
    };
    this.trailL = makeLine();
    this.trailR = makeLine();
    for (let i = 0; i < TRAIL_LEN; i++) {
      this.trailHistL.push(new THREE.Vector3());
      this.trailHistR.push(new THREE.Vector3());
    }
  }

  private paintWindows(): void {
    const ctx = this.windowCanvas.getContext("2d")!;
    ctx.fillStyle = "#03050c";
    ctx.fillRect(0, 0, 128, 256);
    let seed = 17;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let r = 0; r < 28; r++) {
      const bandLit = rnd() < 0.72;
      for (let c = 0; c < 10; c++) {
        if (bandLit && rnd() < 0.56) {
          ctx.fillStyle = rnd() > 0.82 ? this.theme.accent2 : this.theme.cityWindow;
          ctx.globalAlpha = 0.25 + rnd() * 0.75;
          ctx.fillRect(5 + c * 12, 5 + r * 9, 8, 5);
        }
      }
    }
    ctx.globalAlpha = 1;
    this.windowTex.needsUpdate = true;
  }

  private applyTheme(T: SceneTheme): void {
    this.theme = T;
    (this.scene.background as THREE.Color).set(T.bg);
    (this.scene.fog as THREE.FogExp2).color.set(T.fog);
    this.skyMat.uniforms.uZenith.value.set(T.skyZenith);
    this.skyMat.uniforms.uMid.value.set(T.skyMid);
    this.skyMat.uniforms.uHorizon.value.set(T.skyHorizon);
    this.skyMat.uniforms.uSunCol.value.set(T.accent2);
    this.floorMat.uniforms.uGridA.value.set(T.gridA);
    this.floorMat.uniforms.uGridB.value.set(T.gridB);
    this.floorMat.uniforms.uAccent2.value.set(T.accent2);
    this.floorMat.uniforms.uFogColor.value.set(T.fog);
    this.floorMat.uniforms.uBase.value.set(T.bg);

    for (const m of this.wallMats) m.color.set(T.wall);
    for (const m of this.wallWireMats) m.color.set(T.wallEdge);
    for (const m of this.edgeMats) m.color.set(T.wallEdge);
    for (const m of this.ridgeLines) m.color.set(T.wallEdge);
    for (const m of this.terraceMats) m.color.set(T.wallEdge);
    this.cityMat.color.set(T.cityBody);
    this.cityCrownMat.color.set(T.accent);
    this.citySpireMat.color.set(T.accent2);
    this.paintWindows();
    this.beaconMat.color.set(T.accent2);
    for (const m of this.billboards) m.color.set(T.accent);
    this.sunGlowMat.color.set(T.accent2);
    this.ambientMat.color.set(T.accent);

    this.hemi.color.set(T.key);
    this.key.color.set(T.key);
    this.rim.color.set(T.rim);
    this.fill.color.set(T.accent);
    this.under.color.set(T.rotor);

    this.bodyMat.color.set(T.boardBody);
    this.glowMat.emissive.set(T.boardGlow);
    this.stanceMat.color.set(T.warn);
    this.rotorRingMat.emissive.set(T.rotor);
    for (const r of this.rotors) {
      r.blur.material.color.set(T.rotor);
      r.cone.material.uniforms.uColor.value.set(T.rotor);
    }
    this.flameMat.uniforms.uOuter.value.set(T.accent2);
    (this.underSprite.material as THREE.SpriteMaterial).color.set(T.rotor);
    this.trailMat.color.set(T.trail);

    this.ringOuterMat.emissive.set(T.ring);
    this.ringInnerMat.color.set(T.ring);
    this.ringTickMat.emissive.set(T.ring);
    this.ringGlowMat.color.set(T.ring);
    this.ringHiMat.color.set(T.ringActive);
    this.ringHiRingMat.emissive.set(T.ringActive);
    this.ringHiGlowMat.color.set(T.ringActiveGlow);
    this.ringPillarMat.uniforms.uColor.value.set(T.ringActiveGlow);
  }

  setParams(p: FlightParams): void {
    const prev = this.params;
    this.params = { ...p };
    if (p.theme !== prev.theme) this.applyTheme(THEMES[p.theme]);
    if (p.quality !== prev.quality) this.applyQuality();
    if (p.cameraMode !== prev.cameraMode) {
      const presets: Record<FlightParams["cameraMode"], { yaw: number; pitch: number; dist: number }> = {
        orbit: { yaw: 0.42, pitch: 0.34, dist: p.camDist },
        chase: { yaw: 0.04, pitch: 0.24, dist: p.camDist },
        deck: { yaw: 0.0, pitch: 0.14, dist: 4.4 },
        cinematic: { yaw: 0.85, pitch: 0.3, dist: p.camDist * 1.45 },
        top: { yaw: 0.0, pitch: 1.38, dist: p.camDist * 1.65 },
      };
      const d = presets[p.cameraMode];
      this.cam.tYaw = d.yaw;
      this.cam.tPitch = d.pitch;
      this.cam.tDist = d.dist;
      this.cam.tPanX = 0;
      this.cam.tPanY = 0;
    } else if (Math.abs(p.camDist - prev.camDist) > 0.01) {
      this.cam.tDist = p.camDist;
    }
    if (p.wireframe !== prev.wireframe) {
      this.bodyMat.wireframe = p.wireframe;
      this.topMat.wireframe = p.wireframe;
      this.alloyMat.wireframe = p.wireframe;
      this.padMat.wireframe = p.wireframe;
      this.bladeMat.wireframe = p.wireframe;
      this.rotorRingMat.wireframe = p.wireframe;
      this.cityMat.wireframe = p.wireframe;
      for (const m of this.wallMats) m.wireframe = p.wireframe;
    }
    this.floorMat.uniforms.uGridStrength.value = p.grid ? 1.0 : 0.0;
    this.floorMat.uniforms.uFogDensity.value = p.fog;
    this.ambient.visible = p.particles;
    this.trailL.visible = p.trail;
    this.trailR.visible = p.trail;
    this.bloom.strength = p.bloom;
    (this.scene.fog as THREE.FogExp2).density = p.fog;
    this.applyFov();
  }

  private applyFov(): void {
    const aspect = this.camera.aspect;
    const fov =
      aspect < 1
        ? THREE.MathUtils.clamp(this.params.fov * Math.min(1.6, 0.74 / aspect), 42, 110)
        : this.params.fov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private applyQuality(): void {
    const q = this.params.quality;
    const dpr = window.devicePixelRatio || 1;
    const ratio = q === "low" ? Math.min(dpr, 0.75) : q === "medium" ? Math.min(dpr, 1) : Math.min(dpr, 1.75);
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
    this.renderer.shadowMap.enabled = q !== "low";
    this.key.castShadow = q !== "low";
    const size = q === "high" ? 1024 : 512;
    if (this.key.shadow.mapSize.x !== size) {
      this.key.shadow.mapSize.set(size, size);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
    this.resize();
  }

  // ------------------------------------------------------------------ input
  private onResize = () => this.resize();
  private onContextMenu = (e: MouseEvent) => e.preventDefault();

  private resize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 2);
    const h = Math.max(this.container.clientHeight, 2);
    this.camera.aspect = w / h;
    this.applyFov();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;

    if (this.pointers.size === 1) {
      if (prev.button === 2 || e.shiftKey) {
        // Right-drag or Shift-drag pans the camera target smoothly
        this.cam.tPanX = THREE.MathUtils.clamp(this.cam.tPanX - dx * 0.03, -12, 12);
        this.cam.tPanY = THREE.MathUtils.clamp(this.cam.tPanY + dy * 0.03, -6, 12);
      } else {
        // Left-drag orbits freely across every preset
        this.cam.tYaw -= dx * 0.0068;
        this.cam.tPitch = THREE.MathUtils.clamp(this.cam.tPitch + dy * 0.0052, -0.25, 1.48);
      }
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist > 0) {
        this.cam.tDist = THREE.MathUtils.clamp(this.cam.tDist * (this.pinchDist / Math.max(d, 1)), 4.5, 58);
      }
      this.pinchDist = d;
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = 1 + Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0014;
    this.cam.tDist = THREE.MathUtils.clamp(this.cam.tDist * factor, 4.5, 58);
  };

  resetView(): void {
    this.cam.tYaw = this.params.cameraMode === "orbit" ? 0.42 : 0.04;
    this.cam.tPitch = this.params.cameraMode === "orbit" ? 0.34 : 0.24;
    this.cam.tDist = this.params.camDist;
    this.cam.tPanX = 0;
    this.cam.tPanY = 0;
    this.ringFlash.fill(0);
    this.trailReady = false;
  }

  private spawnBurst(x: number, y: number, z: number, hex: string, count: number, speed: number): void {
    this.tmpC.set(hex);
    let spawned = 0;
    for (let i = 0; i < BURST_N && spawned < count; i++) {
      if (this.burstLife[i] > 0) continue;
      this.burstLife[i] = 0.72 + Math.random() * 0.6;
      this.burstPos[i * 3] = x;
      this.burstPos[i * 3 + 1] = y;
      this.burstPos[i * 3 + 2] = z;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      const s = speed * (0.4 + Math.random() * 0.85);
      this.burstVel[i * 3] = s * Math.sin(ph) * Math.cos(th);
      this.burstVel[i * 3 + 1] = s * Math.cos(ph);
      this.burstVel[i * 3 + 2] = s * Math.sin(ph) * Math.sin(th);
      this.burstBase[i * 3] = this.tmpC.r;
      this.burstBase[i * 3 + 1] = this.tmpC.g;
      this.burstBase[i * 3 + 2] = this.tmpC.b;
      spawned++;
    }
  }

  private updateBursts(dt: number): void {
    let any = false;
    for (let i = 0; i < BURST_N; i++) {
      if (this.burstLife[i] <= 0) continue;
      any = true;
      this.burstLife[i] -= dt;
      const damp = Math.pow(0.91, dt * 60);
      this.burstVel[i * 3] *= damp;
      this.burstVel[i * 3 + 1] = this.burstVel[i * 3 + 1] * damp - 3.6 * dt;
      this.burstVel[i * 3 + 2] *= damp;
      this.burstPos[i * 3] += this.burstVel[i * 3] * dt;
      this.burstPos[i * 3 + 1] += this.burstVel[i * 3 + 1] * dt;
      this.burstPos[i * 3 + 2] += this.burstVel[i * 3 + 2] * dt;
      const l = Math.max(0, Math.min(1, this.burstLife[i]));
      this.burstCol[i * 3] = this.burstBase[i * 3] * l;
      this.burstCol[i * 3 + 1] = this.burstBase[i * 3 + 1] * l;
      this.burstCol[i * 3 + 2] = this.burstBase[i * 3 + 2] * l;
      if (this.burstLife[i] <= 0) this.burstPos[i * 3 + 1] = -999;
    }
    if (any) {
      (this.burstGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.burstGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private updateTrails(state: Float32Array): void {
    const yaw = -state[YAW];
    const rx = Math.cos(yaw) * 1.12;
    const rz = -Math.sin(yaw) * 1.12;
    const pL = this.tmpV.set(state[PX] - rx, state[PY] - 0.05, state[PZ] - rz + 1.8);
    const pR = this.tmpV2.set(state[PX] + rx, state[PY] - 0.05, state[PZ] + rz + 1.8);
    if (!this.trailReady || this.trailHistL[0].distanceToSquared(pL) > 3600) {
      for (const h of this.trailHistL) h.copy(pL);
      for (const h of this.trailHistR) h.copy(pR);
      this.trailReady = true;
    } else {
      for (let i = TRAIL_LEN - 1; i > 0; i--) {
        this.trailHistL[i].copy(this.trailHistL[i - 1]);
        this.trailHistR[i].copy(this.trailHistR[i - 1]);
      }
      this.trailHistL[0].copy(pL);
      this.trailHistR[0].copy(pR);
    }
    const aL = this.trailL.geometry.attributes.position as THREE.BufferAttribute;
    const aR = this.trailR.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < TRAIL_LEN; i++) {
      aL.setXYZ(i, this.trailHistL[i].x, this.trailHistL[i].y, this.trailHistL[i].z);
      aR.setXYZ(i, this.trailHistR[i].x, this.trailHistR[i].y, this.trailHistR[i].z);
    }
    aL.needsUpdate = true;
    aR.needsUpdate = true;
  }

  private updateReticle(state: Float32Array, rings: Ring[]): void {
    const idx = this.activeRing;
    const r = idx >= 0 ? rings[idx] : undefined;
    if (!r) {
      this.targetReticle.visible = false;
      return;
    }
    const dx = r.x - state[PX];
    const dy = r.y - state[PY];
    const dz = r.z - state[PZ];
    const dist = Math.hypot(dx, dy, dz);
    this.tmpProj.set(r.x, r.y, r.z).project(this.camera);
    const behind = this.tmpProj.z > 1;
    let nx = this.tmpProj.x * 0.5 + 0.5;
    let ny = -this.tmpProj.y * 0.5 + 0.5;
    if (behind) {
      nx = 1 - nx;
      ny = 0.92;
    }
    const clamped = behind || nx < 0.08 || nx > 0.92 || ny < 0.1 || ny > 0.88;
    this.targetReticle.visible = dist > 4 && dist < 480;
    this.targetReticle.x = THREE.MathUtils.clamp(nx, 0.08, 0.92);
    this.targetReticle.y = THREE.MathUtils.clamp(ny, 0.1, 0.88);
    this.targetReticle.dist = dist;
    this.targetReticle.index = idx;
    this.targetReticle.clamped = clamped;
  }

  get fps(): number {
    return this.fpsEma;
  }

  render(
    state: Float32Array,
    rings: Ring[],
    dt: number,
    ev: StepEvents,
    boostMix = 0,
    idleShowcase = false
  ): void {
    if (this.disposed) return;
    this.time += dt;
    const t = this.time;
    const T = this.theme;
    const thrust = state[THRUST];
    const bMix = THREE.MathUtils.clamp(boostMix, 0, 1);

    // ---- board transform ----
    this.board.position.set(state[PX], state[PY] + Math.sin(t * 2.4) * 0.09, state[PZ]);
    this.board.rotation.order = "YXZ";
    this.board.rotation.y = -state[YAW];
    this.board.rotation.x = state[PITCH];
    this.board.rotation.z = state[ROLL] + Math.sin(t * 1.9) * 0.016;

    const rotorCool = this.tmpC.set(T.rotor);
    const rotorHot = new THREE.Color(T.ringActive);

    for (let i = 0; i < 10; i++) {
      const r = this.rotors[i];
      const rs = state[ROT0 + i];
      r.blades.rotation.y += rs * dt * 56 * (i < 5 ? 1 : -1);
      r.blur.material.opacity = Math.min(0.75, 0.14 + rs * 0.24 + bMix * 0.18);
      r.blur.material.color.copy(rotorCool).lerp(rotorHot, bMix * 0.55);
      r.ring.material.emissiveIntensity = this.params.rotorGlow * (0.45 + rs * 0.72 + bMix * 0.6);
      r.cone.material.uniforms.uOpacity.value = Math.min(0.28, 0.05 + thrust * 0.09 + bMix * 0.09);
      r.cone.scale.set(1, 0.72 + thrust * 0.65 + bMix * 0.45, 1);
    }

    // Volumetric twin plasma flames
    const flamePower = 0.55 + thrust * 1.15 + bMix * 1.45 + Math.sin(t * 42) * 0.08;
    this.flameMat.uniforms.uPower.value = flamePower;
    const fLen = 0.65 + thrust * 1.35 + bMix * 1.55;
    const fW = 0.92 + bMix * 0.32;
    for (const f of this.flames) f.scale.set(fW, fW, fLen);

    (this.underSprite.material as THREE.SpriteMaterial).opacity = 0.14 + thrust * 0.2 + bMix * 0.18;
    this.under.intensity = 8 + thrust * 22 + bMix * 18;
    this.under.position.set(state[PX], state[PY] - 1.5, state[PZ]);
    this.fill.position.set(state[PX], state[PY] + 9, state[PZ] + 5);

    // Update floor & sky shader uniforms
    this.floorMat.uniforms.uTime.value = t;
    this.floorMat.uniforms.uBoardPos.value.set(state[PX], state[PY], state[PZ]);
    this.floorMat.uniforms.uBoost.value = bMix;

    // Lights follow board
    this.key.position.set(state[PX] + 38, state[PY] + 75, state[PZ] + 30);
    this.key.target.position.set(state[PX], state[PY], state[PZ]);
    this.key.target.updateMatrixWorld();
    this.rim.position.set(state[PX] - 50, state[PY] + 28, state[PZ] - 70);

    // Trails, bursts, ambient motes
    if (this.params.trail) this.updateTrails(state);
    this.updateBursts(dt);
    if (this.params.particles) {
      const attr = this.ambient.geometry.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < AMBIENT_N; i++) {
        arr[i * 3 + 1] += dt * (0.8 + (i % 5) * 0.28);
        if (arr[i * 3 + 1] > 62) arr[i * 3 + 1] = 1;
      }
      attr.needsUpdate = true;
    }
    this.beaconMat.opacity = 0.62 + 0.35 * Math.sin(t * 2.8);

    // ---- checkpoint rings ----
    this.activeRing = ev.activeRing ?? -1;
    const hiPulse = 0.5 + 0.5 * Math.sin(t * 5.6);
    for (let i = 0; i < this.ringGroups.length; i++) {
      const g = this.ringGroups[i];
      const r = rings[i];
      if (!r) continue;
      g.position.set(r.x, r.y, r.z);
      const scaleR = r.radius / 6.5;
      g.rotation.z = t * 0.28 * (i % 2 === 0 ? 1 : -1);
      this.ringFlash[i] = Math.max(0, this.ringFlash[i] - dt * 1.8);
      const dx = state[PX] - r.x, dy = state[PY] - r.y, dz = state[PZ] - r.z;
      const near = dx * dx + dy * dy + dz * dz < 1200;
      const s = scaleR * (1 + (near ? 0.045 * Math.sin(t * 6 + i) : 0) + this.ringFlash[i] * 0.85);
      g.scale.setScalar(s);
      g.visible = r.z < state[PZ] + 42;

      const hi = this.ringHighlights[i];
      const pillar = this.ringPillars[i];
      const isActive = i === this.activeRing;
      if (hi) {
        hi.visible = isActive && g.visible;
        if (isActive) {
          hi.scale.setScalar(1 + 0.065 * hiPulse);
          hi.rotation.z = -g.rotation.z * 1.8;
          this.ringHiMat.opacity = 0.72 + 0.26 * hiPulse;
          this.ringHiGlowMat.opacity = 0.16 + 0.16 * hiPulse;
        }
      }
      if (pillar) {
        pillar.visible = isActive && g.visible && this.params.lightPillars;
        if (pillar.visible) {
          // Counter-rotate against ring spin so the vertical sky-beam stays strictly upright.
          pillar.rotation.z = -g.rotation.z;
          this.ringPillarMat.uniforms.uOpacity.value = 0.14 + 0.1 * hiPulse;
        }
      }
    }
    for (const idx of ev.collected) {
      this.ringFlash[idx] = 1;
      const r = rings[idx];
      if (r) this.spawnBurst(r.x, r.y, r.z, T.ringActive, 68, 20);
    }
    if (ev.flags & 1) this.spawnBurst(state[PX] + Math.sign(state[PX]) * 2.2, state[PY], state[PZ], T.warn, 18, 10);
    if (ev.flags & 2) this.spawnBurst(state[PX], state[PY] - 0.8, state[PZ], T.danger, 14, 8);

    // ---- camera rig ----
    this.updateCamera(state, dt, bMix, idleShowcase);
    this.sky.position.copy(this.camera.position);
    this.skyMat.uniforms.uTime.value = t;
    this.updateReticle(state, rings);

    this.composer.render();
    const fps = Math.min(240, 1 / Math.max(dt, 1e-4));
    this.fpsEma += (fps - this.fpsEma) * 0.06;
  }

  private updateCamera(state: Float32Array, dt: number, boostMix: number, idleShowcase: boolean): void {
    const c = this.cam;
    const damp = 1 - Math.exp(-dt * 8.5);
    c.yaw += (c.tYaw - c.yaw) * damp;
    c.pitch += (c.tPitch - c.pitch) * damp;
    c.dist += (c.tDist - c.dist) * damp;
    c.panX += (c.tPanX - c.panX) * damp;
    c.panY += (c.tPanY - c.panY) * damp;

    const bx = state[PX], by = state[PY], bz = state[PZ];
    const mode = this.params.cameraMode;
    const speedN = THREE.MathUtils.clamp(state[SPEED] / 34, 0, 1);

    let theta: number;
    let phi: number;
    let dist: number;
    const target = this.tmpV2.set(bx + c.panX, by + 1.0 + c.panY, bz);

    if (mode === "chase") {
      // Gentle idle drift on the landing showcase; responsive chase during live flight
      const drift = idleShowcase ? Math.sin(this.time * 0.42) * 0.16 : 0;
      theta = -state[YAW] + c.yaw + drift;
      phi = THREE.MathUtils.clamp(c.pitch, -0.15, 1.38);
      dist = c.dist + boostMix * 2.2 + speedN * 1.1;
      const lookAhead = 10;
      target.set(
        bx + Math.sin(state[YAW]) * lookAhead + c.panX,
        by + 1.2 + c.panY,
        bz - Math.cos(state[YAW]) * lookAhead
      );
    } else if (mode === "deck") {
      theta = -state[YAW] + c.yaw;
      phi = THREE.MathUtils.clamp(c.pitch, -0.12, 0.72);
      dist = Math.max(3.6, Math.min(6.4, c.dist * 0.42));
      target.set(
        bx + Math.sin(state[YAW]) * 14 + c.panX,
        by + 0.8 + c.panY,
        bz - Math.cos(state[YAW]) * 14
      );
    } else if (mode === "cinematic") {
      const sweep = Math.sin(this.time * 0.35) * 0.28;
      theta = -state[YAW] + c.yaw + sweep;
      phi = THREE.MathUtils.clamp(c.pitch, 0.05, 1.1);
      dist = c.dist * 1.25 + speedN * 2.5;
      target.set(bx + c.panX, by + 1.4 + c.panY, bz - 8);
    } else if (mode === "top") {
      theta = c.yaw;
      phi = THREE.MathUtils.clamp(c.pitch, 1.15, 1.52);
      dist = c.dist * 1.65;
      target.set(bx + c.panX, by + c.panY, bz);
    } else {
      // Free 360° orbit
      theta = c.yaw;
      phi = THREE.MathUtils.clamp(c.pitch, -0.18, 1.48);
      dist = c.dist;
    }

    const desired = sph(theta, phi, dist, new THREE.Vector3()).add(
      mode === "top" ? this.tmpV.set(bx, by, bz) : this.tmpV.set(bx, by + 1.1, bz)
    );
    // Keep camera above floor
    desired.y = Math.max(1.2, desired.y);

    if (!c.init) {
      c.pos.copy(desired);
      c.look.copy(target);
      c.init = true;
    } else {
      const k = 1 - Math.exp(-dt * 10.5);
      c.pos.lerp(desired, k);
      c.look.lerp(target, k);
    }
    this.camera.position.copy(c.pos);
    this.camera.lookAt(c.look);

    // Subtle speed/boost FOV kick
    const baseFov = this.camera.aspect < 1
      ? THREE.MathUtils.clamp(this.params.fov * Math.min(1.6, 0.74 / this.camera.aspect), 42, 110)
      : this.params.fov;
    const dynFov = baseFov + speedN * 5.5 + boostMix * 7.5;
    if (Math.abs(this.camera.fov - dynFov) > 0.05) {
      this.camera.fov = dynFov;
      this.camera.updateProjectionMatrix();
    }
  }

  exportPNG(): string {
    this.composer.render();
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ro.disconnect();
    window.removeEventListener("resize", this.onResize);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.glowTex.dispose();
    this.rotorTex.dispose();
    this.windowTex.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
