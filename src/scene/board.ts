/**
 * Procedural ten-rotor hoverboard.
 *
 * Local frame: nose toward -Z, right toward +X, up +Y. The board is 5.3 m long
 * and 2.8 m wide across the rotor duct lips. Five ducted lift rotors sit on
 * each outrigger rail; indices 0..4 are the left rail and 5..9 the right rail,
 * ordered nose to tail. The renderer never creates a rotor without a matching
 * index in the flight cell, so every duct has live thrust and RPM.
 *
 * update() consumes the Blood/WASM snapshot: rotor RPM integrates the blade
 * angles, rotor thrust drives the additive plasma discs and their heat colour,
 * and boost shifts the shared neon trim from ion cyan to ember amber.
 */
import * as THREE from "three";
import { makeRotorDiscTexture, makeUnderGlowTexture } from "./textures";

export interface BoardViewModel {
  thruster: number;
  boost: number;
  rotors: number[];
  rpm: number[];
}

export interface Hoverboard {
  group: THREE.Group;
  update(dt: number, view: BoardViewModel): void;
}

const TAU = Math.PI * 2;
const CYAN = 0x62e9ff;
const AMBER = 0xffa24a;
const RAIL_X = 1.03;
const ROTOR_Z = [-2.0, -1.0, 0.0, 1.0, 2.0] as const;
const PAD_TOP = 0.105;

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const hdr = (hex: number, k: number) => new THREE.Color(hex).multiplyScalar(k);

/** Deck planform in shape space: X = half-width, shape Y = long axis (+Y is tail). */
function deckOutline(sx: number, sz: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(0, 2.62 * sz);
  shape.quadraticCurveTo(0.34 * sx, 2.62 * sz, 0.44 * sx, 2.38 * sz);
  shape.quadraticCurveTo(0.58 * sx, 2.0 * sz, 0.6 * sx, 1.3 * sz);
  shape.lineTo(0.66 * sx, 0.2 * sz);
  shape.quadraticCurveTo(0.68 * sx, -1.2 * sz, 0.56 * sx, -2.05 * sz);
  shape.quadraticCurveTo(0.46 * sx, -2.55 * sz, 0, -2.68 * sz);
  shape.quadraticCurveTo(-0.46 * sx, -2.55 * sz, -0.56 * sx, -2.05 * sz);
  shape.quadraticCurveTo(-0.68 * sx, -1.2 * sz, -0.66 * sx, 0.2 * sz);
  shape.lineTo(-0.6 * sx, 1.3 * sz);
  shape.quadraticCurveTo(-0.58 * sx, 2.0 * sz, -0.44 * sx, 2.38 * sz);
  shape.quadraticCurveTo(-0.34 * sx, 2.62 * sz, 0, 2.62 * sz);
  return shape;
}

/** Extrude a bevelled deck blank, lay it horizontal, and centre it on Y. */
function deckSlab(sx: number, sz: number, depth: number, bevel: number): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(deckOutline(sx, sz), {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 26,
    steps: 1,
  });
  // Shape Y becomes world Z (tail at +Z); extrusion depth becomes downward -Y.
  geometry.rotateX(Math.PI / 2);
  geometry.center();
  return geometry;
}

function box(
  parent: THREE.Object3D,
  material: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export function createHoverboard(): Hoverboard {
  const group = new THREE.Group();
  group.name = "hoverboard";

  // ── Materials ─────────────────────────────────────────────────────────────
  const carbon = new THREE.MeshPhysicalMaterial({
    color: 0x1a202b,
    metalness: 0.78,
    roughness: 0.27,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });
  const matte = new THREE.MeshStandardMaterial({ color: 0x0a0d14, metalness: 0.35, roughness: 0.76 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0x39455a, metalness: 0.95, roughness: 0.26 });
  const alloyLight = new THREE.MeshStandardMaterial({
    color: 0xa9b6c8,
    metalness: 0.85,
    roughness: 0.3,
    emissive: 0x0c1f2a,
    emissiveIntensity: 0.6,
  });
  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0xcdd9e6,
    metalness: 0.6,
    roughness: 0.3,
    emissive: 0x0d222c,
    emissiveIntensity: 0.4,
  });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x1e2735, metalness: 0.25, roughness: 0.62 });
  // Animated emissive material shared by the rotor lips, wingtips and spine.
  const neonMat = new THREE.MeshBasicMaterial({ color: hdr(CYAN, 2.4) });
  const amberSoft = new THREE.MeshBasicMaterial({ color: hdr(AMBER, 1.15) });
  const amberHot = new THREE.MeshBasicMaterial({ color: hdr(0xffc07a, 3.2) });

  // ── Deck ──────────────────────────────────────────────────────────────────
  const deck = new THREE.Mesh(deckSlab(1, 1, 0.15, 0.03), carbon);
  group.add(deck);

  // PAD_TOP is the finished deck surface; everything below sits on or in it.
  const inlay = new THREE.Mesh(deckSlab(0.8, 0.87, 0.02, 0.01), matte);
  inlay.position.y = 0.094;
  group.add(inlay);

  // Two grip channels flank the central spine.
  for (const side of [-1, 1]) {
    box(group, gripMat, 0.33, 0.014, 3.52, side * 0.265, 0.109, 0.02);
  }
  // Ion spine running nose to tail.
  box(group, neonMat, 0.03, 0.012, 4.08, 0, 0.109, -0.02);

  // Emissive strips tracing both deck edges, tied to the same neon trim as
  // the rotor lips and wingtips.
  for (const side of [-1, 1]) {
    box(group, neonMat, 0.024, 0.012, 2.4, side * 0.665, PAD_TOP - 0.004, 0.0);
  }

  // Stance markers (front / rear) as ember-coloured crossbars.
  for (const z of [-1.15, 1.12]) {
    box(group, amberSoft, 0.76, 0.008, 0.026, 0, PAD_TOP + 0.007, z);
    for (const side of [-1, 1]) {
      box(group, amberSoft, 0.024, 0.008, 0.17, side * 0.435, PAD_TOP + 0.007, z);
    }
  }
  // Nose accent dots.
  for (const x of [-0.14, 0, 0.14]) {
    box(group, amberHot, 0.036, 0.01, 0.036, x, 0.1, -2.12);
  }

  // ── Outrigger rails, struts, wingtips ─────────────────────────────────────
  const railGeo = new THREE.CapsuleGeometry(0.06, 4.36, 5, 16);
  const tipGeo = new THREE.ConeGeometry(0.052, 0.36, 14);
  tipGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, alloy);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(side * RAIL_X, -0.005, 0);
    group.add(rail);

    const tailTip = new THREE.Mesh(tipGeo, neonMat);
    tailTip.position.set(side * RAIL_X, -0.005, 2.33);
    group.add(tailTip);

    const noseTip = new THREE.Mesh(tipGeo, neonMat);
    noseTip.position.set(side * RAIL_X, -0.005, -2.33);
    noseTip.rotation.y = Math.PI;
    group.add(noseTip);

    for (const z of [-1.55, 0, 1.55]) {
      const strut = box(group, alloy, 0.36, 0.055, 0.17, side * 0.77, -0.015, z);
      strut.rotation.z = side * 0.07;
    }
  }

  // Twin canted tail fins on the deck, with a glowing trailing edge.
  for (const side of [-1, 1]) {
    const fin = box(group, alloy, 0.028, 0.3, 0.3, side * 0.34, 0.2, 2.12);
    fin.rotation.z = side * 0.35;
    const finGlow = box(group, amberHot, 0.022, 0.022, 0.3, side * 0.288, 0.345, 2.12);
    finGlow.rotation.z = side * 0.35;
  }

  // ── Ten ducted lift rotors ────────────────────────────────────────────────
  const rotorTex = makeRotorDiscTexture();

  const ductGeo = new THREE.TorusGeometry(0.325, 0.046, 10, 40);
  ductGeo.rotateX(Math.PI / 2);
  const shroudGeo = new THREE.CylinderGeometry(0.33, 0.295, 0.115, 40, 1, true);
  // Inner duct throat, inset just under both lips: catches light and reads as
  // a machined barrel instead of letting the dark floor close the duct off.
  const throatGeo = new THREE.CylinderGeometry(0.306, 0.33, 0.105, 40, 1, true);
  const lipGeo = new THREE.TorusGeometry(0.284, 0.008, 6, 48);
  lipGeo.rotateX(Math.PI / 2);
  const floorDiscGeo = new THREE.CircleGeometry(0.292, 36);
  floorDiscGeo.rotateX(-Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.06, 0.082, 0.1, 20);
  const spinnerCapGeo = new THREE.ConeGeometry(0.048, 0.04, 18);
  const bladeGeo = new THREE.BoxGeometry(0.205, 0.012, 0.062);
  const glowDiscGeo = new THREE.CircleGeometry(0.278, 36);
  glowDiscGeo.rotateX(-Math.PI / 2);

  const rotorCool = hdr(CYAN, 1.05);
  const rotorHot = hdr(0xffb45e, 1.3);
  const spinners: THREE.Group[] = [];
  const glowMats: THREE.MeshBasicMaterial[] = [];
  const spinAngles = new Array<number>(10).fill(0);

  for (let rail = 0; rail < 2; rail += 1) {
    const side = rail === 0 ? -1 : 1;
    for (let slot = 0; slot < 5; slot += 1) {
      const pod = new THREE.Group();
      pod.position.set(side * RAIL_X, 0.12, ROTOR_Z[slot]);
      group.add(pod);

      const ringTop = new THREE.Mesh(ductGeo, alloy);
      ringTop.position.y = 0.056;
      pod.add(ringTop);

      const ringBottom = new THREE.Mesh(ductGeo, alloy);
      ringBottom.position.y = -0.046;
      ringBottom.scale.setScalar(0.95);
      pod.add(ringBottom);

      const shroud = new THREE.Mesh(shroudGeo, alloy);
      shroud.position.y = 0.006;
      pod.add(shroud);

      const throat = new THREE.Mesh(throatGeo, alloy);
      throat.position.y = 0.006;
      pod.add(throat);

      const floor = new THREE.Mesh(floorDiscGeo, matte);
      floor.position.y = -0.04;
      pod.add(floor);

      const lip = new THREE.Mesh(lipGeo, neonMat);
      lip.position.y = 0.08;
      pod.add(lip);

      const spinner = new THREE.Group();
      spinner.position.y = 0.022;
      pod.add(spinner);

      const hub = new THREE.Mesh(hubGeo, alloyLight);
      spinner.add(hub);
      const cap = new THREE.Mesh(spinnerCapGeo, alloyLight);
      cap.position.y = 0.07;
      spinner.add(cap);

      for (let blade = 0; blade < 3; blade += 1) {
        const holder = new THREE.Group();
        holder.rotation.y = (blade / 3) * TAU + rail * 0.55 + slot * 0.19;
        const bladeMesh = new THREE.Mesh(bladeGeo, bladeMat);
        bladeMesh.position.set(0.166, 0, 0);
        bladeMesh.rotation.y = 0.42;
        holder.add(bladeMesh);
        spinner.add(holder);
      }

      const glowMat = new THREE.MeshBasicMaterial({
        map: rotorTex,
        color: rotorCool.clone(),
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const glow = new THREE.Mesh(glowDiscGeo, glowMat);
      glow.position.y = 0.058;
      glow.renderOrder = 4;
      pod.add(glow);

      spinners.push(spinner);
      glowMats.push(glowMat);
    }
  }

  // ── Afterburners ──────────────────────────────────────────────────────────
  const nozzleGeo = new THREE.CylinderGeometry(0.075, 0.098, 0.34, 18);
  nozzleGeo.rotateX(Math.PI / 2);
  const flareGeo = new THREE.CircleGeometry(0.062, 20);
  const flameGeo = new THREE.ConeGeometry(0.1, 0.9, 18, 1, true);
  // Put the cone base at local z = 0 and the apex at z = 0.9 after rotation.
  flameGeo.translate(0, 0.45, 0);
  flameGeo.rotateX(Math.PI / 2);

  const flameMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPower: { value: 0.8 },
      uColorA: { value: hdr(0xff6a22, 1.0) },
      uColorB: { value: hdr(0xffe0b0, 1.0) },
    },
    vertexShader: `
      varying float vT;
      void main() {
        vT = clamp(position.z / 0.9, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uPower;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying float vT;
      void main() {
        float fade = pow(1.0 - clamp(vT, 0.0, 1.0), 1.6);
        float core = pow(1.0 - clamp(vT, 0.0, 1.0), 4.0);
        vec3 col = mix(uColorA, uColorB, core) * (fade * uPower * 1.7 + core * uPower * 1.5);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const flareMat = new THREE.MeshBasicMaterial({ color: hdr(0xffc782, 3.0) });
  const flames: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const nozzle = new THREE.Mesh(nozzleGeo, alloy);
    nozzle.position.set(side * 0.27, 0.03, 2.3);
    group.add(nozzle);

    const flare = new THREE.Mesh(flareGeo, flareMat);
    flare.position.set(side * 0.27, 0.03, 2.472);
    group.add(flare);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(side * 0.27, 0.03, 2.47);
    flame.renderOrder = 3;
    flame.frustumCulled = false;
    group.add(flame);
    flames.push(flame);
  }

  // ── Hover wash under the deck ─────────────────────────────────────────────
  const underMat = new THREE.MeshBasicMaterial({
    map: makeUnderGlowTexture(),
    color: hdr(0x35d8ff, 0.7),
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const underWash = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 7.2), underMat);
  underWash.rotation.x = -Math.PI / 2;
  underWash.position.set(0, -0.28, 0.1);
  underWash.renderOrder = 1;
  group.add(underWash);

  // ── Per-frame visuals from the flight-cell snapshot ───────────────────────
  const underCool = hdr(0x35d8ff, 0.7);
  const underHot = hdr(0xff7a3a, 0.85);
  const neonCool = hdr(CYAN, 2.4);
  const neonHot = hdr(0xffc06a, 2.9);

  const update = (dt: number, view: BoardViewModel): void => {
    const boost = clamp(view.boost, 0, 1);

    for (let i = 0; i < 10; i += 1) {
      const rpm = clamp(view.rpm[i] ?? 82, 0, 420);
      // Counter-rotating rails; wrap so the phase never grows without bound.
      spinAngles[i] = (spinAngles[i] + rpm * dt * (i < 5 ? 1 : -1)) % TAU;
      if (spinAngles[i] < 0) spinAngles[i] += TAU;
      spinners[i].rotation.y = spinAngles[i];

      const thrust = view.rotors[i] ?? 0.86;
      const heat = clamp((thrust - 0.92) / 0.5, 0, 1);
      const glowMat = glowMats[i];
      glowMat.opacity = clamp(0.12 + 0.34 * heat + 0.16 * boost, 0, 0.78);
      glowMat.color.copy(rotorCool).lerp(rotorHot, clamp(heat * 0.65 + boost * 0.35, 0, 1));
    }

    neonMat.color.copy(neonCool).lerp(neonHot, boost);
    underMat.color.copy(underCool).lerp(underHot, boost);
    underMat.opacity = 0.2 + 0.16 * clamp(view.thruster, 0, 1) + 0.16 * boost;

    const power = 0.35 + clamp(view.thruster, 0, 1) * 1.05 + boost * 0.8;
    flameMat.uniforms.uPower.value = power;
    const flameLength = 0.75 + clamp(view.thruster, 0, 1) * 1.5 + boost * 1.5;
    const flameWidth = 0.9 + boost * 0.35;
    for (const flame of flames) {
      flame.scale.set(flameWidth, flameWidth, flameLength);
    }
  };

  return { group, update };
}
