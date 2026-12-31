/**
 * Neon canyon world for AEROBOARD Phase 01.
 *
 * The board stays near z = 0 while the world streams past it: five 100 m
 * chunks wrap through a 500 m ring, so geometry never travels far from the
 * origin. The floor grid is a single shader plane whose pattern is offset by
 * the flight cell's odometer. Towers merge into one facade mesh per chunk
 * (procedural world-space windows in the fragment shader) plus one unlit
 * vertex-coloured mesh for neon trims, gantries and beacons.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeBillboardTexture, type BillboardCopy } from "./textures";

export interface AeroWorld {
  group: THREE.Group;
  update(distance: number, camera: THREE.Camera, time: number): void;
  dispose(): void;
}

const PERIOD = 500;
const FRONT = 40;
const CHUNKS = 5;
const CHUNK_LEN = 100;
const FOG_DENSITY = 0.0039;
const FOG_COLOR = new THREE.Color().setRGB(0.085, 0.03, 0.058);

const hdr = (hex: number, k: number) => new THREE.Color(hex).multiplyScalar(k);

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = `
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

  vec3 horizon = vec3(0.15, 0.048, 0.085);
  vec3 midSky = vec3(0.036, 0.022, 0.075);
  vec3 zenith = vec3(0.004, 0.006, 0.02);
  vec3 col = mix(midSky, zenith, smoothstep(0.04, 0.55, h));
  col = mix(horizon, col, smoothstep(-0.015, 0.17, h));

  float sd = clamp(dot(d, uSunDir), 0.0, 1.0);

  // Low sun: broad warm scattering + tight halo.
  col += vec3(1.0, 0.42, 0.22) * pow(sd, 6.0) * 0.16;
  col += vec3(1.0, 0.62, 0.34) * pow(sd, 260.0) * 0.85;
  col += vec3(0.95, 0.26, 0.42) * pow(sd, 14.0) * 0.08;

  // Thin wispy cloud bands near the horizon.
  float band = sin(d.x * 10.0 + sin(d.z * 4.0) * 1.7 + uTime * 0.03)
             * sin(d.x * 24.0 + d.z * 8.0 + 1.7);
  float cloud = smoothstep(0.25, 0.85, band)
              * smoothstep(0.01, 0.05, h)
              * (1.0 - smoothstep(0.09, 0.24, h));
  col += vec3(0.8, 0.28, 0.36) * cloud * (0.05 + 0.10 * pow(sd, 3.0));

  // HDR sun disc: sits at the end of the canyon, slightly left of centre.
  float disc = smoothstep(0.9986, 0.9994, sd);
  col += vec3(1.0, 0.84, 0.64) * disc * 7.0;

  // Sparse stars high above the haze.
  vec2 sp = vec2(atan(d.x, -d.z) * 120.0, asin(clamp(d.y, -1.0, 1.0)) * 200.0);
  vec2 sc = floor(sp);
  vec2 sf = fract(sp) - 0.5;
  float star = step(0.994, hash21(sc)) * smoothstep(0.34, 0.08, length(sf));
  col += vec3(0.72, 0.82, 1.0) * star * smoothstep(0.16, 0.42, h) * 0.7;

  // Below the horizon the dome falls to the floor's base tone.
  col = mix(vec3(0.012, 0.008, 0.024), col, smoothstep(-0.075, 0.0, h));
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
uniform float uScroll;
uniform float uTime;
uniform vec3 uMinor;
uniform vec3 uMajor;
uniform vec3 uRail;
uniform vec3 uFogColor;
uniform vec3 uBase;
varying vec3 vWorld;

// Screen-space anti-aliased grid line. Fades when cells shrink below a few
// pixels so distant flooring never shimmers into a solid sheet.
float gridLine(vec2 p, float cell, float width) {
  vec2 c = p / cell;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  float l = min(g.x, g.y);
  vec2 w = fwidth(c);
  float minify = 1.0 - smoothstep(0.22, 0.5, max(w.x, w.y));
  return (1.0 - smoothstep(0.0, width, l)) * minify;
}

void main() {
  float z = vWorld.z - uScroll;
  vec2 p = vec2(vWorld.x, z);

  float minor = gridLine(p, 2.0, 1.15);
  float major = gridLine(p, 10.0, 1.55);
  float corridor = 1.0 - smoothstep(13.0, 26.0, abs(vWorld.x));

  float d = length(vWorld - cameraPosition);
  float visibility = exp(-pow(d * 0.0039, 1.7));

  vec3 col = uBase;
  col += uMinor * minor * 0.54 * corridor * visibility;
  col += uMajor * major * 1.15 * corridor * visibility;

  // Rail lines on both canyon shoulders, with pulses chasing into the haze.
  float railDist = abs(abs(vWorld.x) - 11.6);
  float railLine = 1.0 - smoothstep(0.0, 0.055 + fwidth(vWorld.x) * 1.4, railDist);
  float pulse = 0.55 + 0.45 * sin(z * 0.42 + uTime * 3.2);
  col += uRail * railLine * (0.35 + pulse * 0.75) * visibility;

  // Faint cool wash along the centreline.
  float wash = exp(-pow(vWorld.x / 9.0, 2.0)) * exp(-pow(z / 70.0, 2.0));
  col += vec3(0.05, 0.22, 0.34) * wash * 0.05;

  col = mix(col, uFogColor, clamp(1.0 - visibility, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

const FACADE_VERT = `
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vNormal;
void main() {
  vLocal = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FACADE_FRAG = `
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 n = normalize(vNormal);
  float roof = step(0.55, abs(n.y));
  float along = abs(n.x) > 0.5 ? vLocal.z : vLocal.x;
  float vertical = vLocal.y;

  // Windows live in facade coordinates, so they stay glued to sliding towers.
  vec2 cell = vec2(along / 1.42, vertical / 2.25);
  vec2 id = floor(cell);
  vec2 f = fract(cell);
  float window = step(0.23, f.x) * step(f.x, 0.77)
               * step(0.3, f.y) * step(f.y, 0.74);

  vec2 baseCell = floor(vLocal.xz * 0.085);
  float seed = hash21(baseCell + 13.7);

  float lit = step(0.4, hash21(id + seed * 91.3));
  float warm = step(0.79, hash21(id * 1.31 + 4.7 + seed * 11.0));
  vec3 cool = mix(vec3(0.08, 0.5, 1.0), vec3(0.55, 0.34, 1.0), hash21(id + 8.1));
  vec3 warmc = mix(vec3(1.0, 0.42, 0.16), vec3(1.0, 0.78, 0.5), hash21(id + 2.9));
  vec3 winColor = mix(cool, warmc, warm);
  // Vertical falloff inside the window and per-cell brightness keep lit
  // windows from reading as flat squares.
  float bright = (0.34 + 0.62 * hash21(id + 37.0 + seed * 3.0))
               * (0.62 + 0.5 * smoothstep(0.3, 0.74, f.y));

  vec3 col = vec3(0.011, 0.014, 0.03);

  // Subtle panel seams in the dark cladding.
  vec2 seam = abs(fract(vec2(along / 11.5, vertical / 22.0)) - 0.5);
  col += vec3(0.007, 0.009, 0.02) * smoothstep(0.495, 0.5, max(seam.x, seam.y));

  col += winColor * window * lit * bright * (1.0 - roof) * 1.15;
  col = mix(col, vec3(0.016, 0.018, 0.04), roof);

  float d = length(vWorldPos - cameraPosition);
  float visibility = exp(-pow(d * uFogDensity, 1.7));
  col = mix(uFogColor, col, clamp(visibility, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

const ADS: BillboardCopy[] = [
  { title: "AERODYNE", subtitle: "SKYLINE CIRCUIT // 07", accent: "#ffb15e" },
  { title: "NOVA", subtitle: "HOVER SERIES · ROTOR BY ROTOR", accent: "#7cecff" },
  { title: "VANTA", subtitle: "TEN ROTORS. ZERO ROADS.", accent: "#ff5d97" },
  { title: "ORBIT", subtitle: "NIGHT RUN · PHASE 01", accent: "#9be8ff" },
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function translatedBox(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return geometry;
}

function tintedBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.Color
): THREE.BufferGeometry {
  const geometry = translatedBox(w, h, d, x, y, z);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function mergeToMesh(parts: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh | null {
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) return null;
  return new THREE.Mesh(merged, material);
}

export function createWorld(): AeroWorld {
  const group = new THREE.Group();
  group.name = "neon-canyon";

  // ── Sky dome ──────────────────────────────────────────────────────────────
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-0.03, 0.07, -1.0).normalize() },
      uTime: { value: 0 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.add(sky);

  // ── Grid floor ────────────────────────────────────────────────────────────
  const floorMat = new THREE.ShaderMaterial({
    uniforms: {
      uScroll: { value: 0 },
      uTime: { value: 0 },
      uMinor: { value: new THREE.Color(0x1fd8ff) },
      uMajor: { value: new THREE.Color(0xff3f8f) },
      uRail: { value: new THREE.Color(0x8ef3ff) },
      uFogColor: { value: FOG_COLOR },
      uBase: { value: new THREE.Color().setRGB(0.004, 0.006, 0.014) },
    },
    vertexShader: FLOOR_VERT,
    fragmentShader: FLOOR_FRAG,
  });
  const floorGeometry = new THREE.PlaneGeometry(280, 1100, 1, 1);
  floorGeometry.rotateX(-Math.PI / 2);
  floorGeometry.translate(0, 0, -400);
  const floor = new THREE.Mesh(floorGeometry, floorMat);
  group.add(floor);

  // ── Materials shared by all chunks ────────────────────────────────────────
  const facadeMat = new THREE.ShaderMaterial({
    uniforms: {
      uFogColor: { value: FOG_COLOR },
      uFogDensity: { value: FOG_DENSITY },
    },
    vertexShader: FACADE_VERT,
    fragmentShader: FACADE_FRAG,
  });
  const trimMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const darkMetal = new THREE.Color().setRGB(0.012, 0.016, 0.032);
  const beaconRed = hdr(0xff4256, 2.4);
  const trimColors = [hdr(0x52dcff, 1.5), hdr(0xffa24a, 1.45), hdr(0xff3d8a, 1.35), hdr(0x8d7dff, 1.4)];
  const gateColors = [hdr(0x62e9ff, 2.3), hdr(0xffa24a, 2.2), hdr(0xff3d8a, 2.0), hdr(0x8e84ff, 2.1)];

  const bannerChunks = new Set<number>([0, 1, 2, 4]);
  const bannerGeometry = new THREE.PlaneGeometry(20, 5);
  const bannerTextures: THREE.CanvasTexture[] = [];
  let bannerIndex = 0;

  const chunkGroups: THREE.Group[] = [];

  // ── Five sliding canyon chunks ────────────────────────────────────────────
  for (let chunk = 0; chunk < CHUNKS; chunk += 1) {
    const chunkGroup = new THREE.Group();
    chunkGroup.name = `canyon-chunk-${chunk}`;
    const towers: THREE.BufferGeometry[] = [];
    const trims: THREE.BufferGeometry[] = [];

    for (const side of [-1, 1]) {
      const rng = mulberry32(0x51f15e + chunk * 977 + (side < 0 ? 0 : 31337));
      let z = rng() * 4;
      while (z < 95) {
        const widthZ = 8 + rng() * 8;
        const depthX = 9 + rng() * 9;
        if (z + widthZ > 97) break;
        const height = 44 + Math.pow(rng(), 1.6) * 108;
        const gap = 2.4 + rng() * 4;
        const innerX = 15.8 + rng() * 2.8;
        const centerZ = z + widthZ / 2;
        const centerX = side * (innerX + depthX / 2);

        towers.push(translatedBox(depthX, height, widthZ, centerX, height / 2, centerZ));

        // Setback crown, top metrics remembered for the crown light trim.
        let topY = height;
        let topX = centerX;
        let topZ = centerZ;
        let topDepth = depthX;
        let topWidth = widthZ;
        if (rng() > 0.32) {
          const crownH = 4 + rng() * 15;
          const crownDepth = depthX * (0.48 + 0.32 * rng());
          const crownWidth = widthZ * (0.55 + 0.32 * rng());
          const cx = centerX + (rng() - 0.5) * 2.5;
          const cz = centerZ + (rng() - 0.5) * 2.0;
          towers.push(translatedBox(crownDepth, crownH, crownWidth, cx, height + crownH / 2, cz));
          topY = height + crownH;
          topX = cx;
          topZ = cz;
          topDepth = crownDepth;
          topWidth = crownWidth;
        }

        // Antenna mast and red beacon on some crowns.
        if (rng() > 0.58) {
          const mastHeight = 4 + rng() * 10;
          trims.push(tintedBox(0.14, mastHeight, 0.14, topX, topY + mastHeight / 2, topZ, darkMetal));
          trims.push(tintedBox(0.34, 0.34, 0.34, topX, topY + mastHeight + 0.2, topZ, beaconRed));
        }

        const trimColor = trimColors[Math.floor(rng() * trimColors.length)].clone();

        if (rng() > 0.34) {
          // Vertical guides on the canyon-facing corners + a horizontal crown.
          for (const zEdge of [centerZ - widthZ / 2 + 0.22, centerZ + widthZ / 2 - 0.22]) {
            trims.push(tintedBox(0.09, height * 0.9, 0.09, side * (innerX - 0.03), height * 0.5, zEdge, trimColor));
          }
          trims.push(
            tintedBox(0.08, 0.08, widthZ * 0.86, side * (innerX - 0.03), height + 0.04, centerZ, trimColor.clone().multiplyScalar(1.15))
          );
          trims.push(
            tintedBox(
              0.07,
              0.07,
              topWidth * 0.8,
              topX - side * (topDepth / 2 + 0.03),
              topY + 0.03,
              topZ,
              trimColor.clone().multiplyScalar(0.8)
            )
          );
        }

        // Occasional horizontal light bands across the facade.
        if (rng() > 0.58) {
          const bands = 1 + Math.floor(rng() * 2);
          for (let b = 0; b < bands; b += 1) {
            const bandY = height * (0.22 + rng() * 0.55);
            trims.push(tintedBox(0.06, 0.1, widthZ * 0.62, side * (innerX - 0.035), bandY, centerZ, trimColor.clone().multiplyScalar(0.78)));
          }
        }

        z += widthZ + gap;
      }
    }

    // Neon gate across the canyon, with a banner on most chunks.
    const gateRng = mulberry32(0x6a7e + chunk * 131);
    const gateZ = 20 + gateRng() * 52;
    const gateColor = gateColors[chunk % gateColors.length].clone();
    for (const sx of [-1, 1]) {
      trims.push(tintedBox(0.34, 27, 0.42, sx * 10.8, 13.5, gateZ, darkMetal));
      trims.push(tintedBox(0.07, 22.5, 0.06, sx * 10.55, 13.5, gateZ + 0.23, gateColor.clone().multiplyScalar(0.8)));
    }
    trims.push(tintedBox(22, 0.55, 0.5, 0, 26.6, gateZ, darkMetal));
    trims.push(tintedBox(21, 0.1, 0.07, 0, 26.2, gateZ + 0.28, gateColor));

    if (bannerChunks.has(chunk)) {
      const ad = ADS[bannerIndex % ADS.length];
      bannerIndex += 1;
      const texture = makeBillboardTexture(ad);
      bannerTextures.push(texture);
      const bannerMat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: true,
      });
      const banner = new THREE.Mesh(bannerGeometry, bannerMat);
      banner.position.set(0, 23.95, gateZ - 0.02);
      banner.renderOrder = 2;
      chunkGroup.add(banner);
    }

    const facade = mergeToMesh(towers, facadeMat);
    if (facade) chunkGroup.add(facade);
    const trimMesh = mergeToMesh(trims, trimMat);
    if (trimMesh) chunkGroup.add(trimMesh);

    group.add(chunkGroup);
    chunkGroups.push(chunkGroup);
  }

  // ── Distant skyline silhouette beyond the fogged corridor ─────────────────
  const backdropParts: THREE.BufferGeometry[] = [];
  const backdropRng = mulberry32(0x0c17a7);
  let bx = -340;
  while (bx < 340) {
    const bw = 12 + backdropRng() * 18;
    const bh = 12 + Math.pow(backdropRng(), 1.8) * 72;
    const bz = -566 - backdropRng() * 36;
    backdropParts.push(translatedBox(bw, bh, bw * 0.8, bx, bh / 2, bz));
    if (backdropRng() > 0.7) {
      backdropParts.push(translatedBox(0.8, 10 + backdropRng() * 18, 0.8, bx, bh + 7, bz));
    }
    bx += bw * (0.75 + backdropRng() * 0.6);
  }
  const backdrop = mergeToMesh(
    backdropParts,
    new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.04, 0.022, 0.065), fog: false })
  );
  if (backdrop) group.add(backdrop);

  // ── Streaming update + cleanup ────────────────────────────────────────────
  const update = (distance: number, camera: THREE.Camera, time: number): void => {
    const offset = ((distance % PERIOD) + PERIOD) % PERIOD;
    for (let i = 0; i < chunkGroups.length; i += 1) {
      let z = -i * CHUNK_LEN + offset;
      if (z >= FRONT) z -= PERIOD;
      chunkGroups[i].position.z = z;
    }
    sky.position.copy(camera.position);
    skyMat.uniforms.uTime.value = time;
    floorMat.uniforms.uScroll.value = distance;
    floorMat.uniforms.uTime.value = time;
  };

  const dispose = (): void => {
    group.removeFromParent();
    group.traverse((object) => {
      const mesh = object as unknown as {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const material of materials) material.dispose();
    });
    for (const texture of bannerTextures) texture.dispose();
  };

  return { group, update, dispose };
}
