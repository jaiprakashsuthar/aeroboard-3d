import * as THREE from "three";

/** Soft radial white sprite; tint through the material colour. */
export function makeRadialTexture(stops: Array<[number, string]>, size = 256): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function makeUnderGlowTexture(): THREE.CanvasTexture {
  return makeRadialTexture([
    [0, "rgba(255,255,255,0.9)"],
    [0.32, "rgba(255,255,255,0.5)"],
    [0.68, "rgba(255,255,255,0.14)"],
    [1, "rgba(255,255,255,0)"],
  ]);
}

export function makeRotorDiscTexture(): THREE.CanvasTexture {
  return makeRadialTexture([
    [0, "rgba(255,255,255,0.34)"],
    [0.52, "rgba(255,255,255,0.16)"],
    [0.8, "rgba(255,255,255,0.55)"],
    [0.95, "rgba(255,255,255,0.08)"],
    [1, "rgba(255,255,255,0)"],
  ]);
}

export interface BillboardCopy {
  title: string;
  subtitle: string;
  accent: string;
}

/**
 * Dark holographic gate banner. Drawn after document.fonts.ready so the local
 * Space Grotesk / JetBrains Mono faces are baked into the texture.
 */
export function makeBillboardTexture({ title, subtitle, accent }: BillboardCopy): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");

  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, "rgba(4,7,14,0.96)");
  bg.addColorStop(0.62, "rgba(5,8,18,0.9)");
  bg.addColorStop(1, "rgba(8,6,18,0.94)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Accent edge + hairlines.
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 9, h);
  ctx.globalAlpha = 0.35;
  ctx.fillRect(0, 0, w, 2);
  ctx.fillRect(0, h - 2, w, 2);
  ctx.globalAlpha = 1;

  // Diagonal speed stripes on the right.
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 9;
  for (let x = 872; x < 1120; x += 34) {
    ctx.beginPath();
    ctx.moveTo(x, -10);
    ctx.lineTo(x - 74, h + 10);
    ctx.stroke();
  }
  ctx.restore();

  // Ten-dot rotor motif, two rows of five.
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = accent;
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      ctx.beginPath();
      ctx.arc(646 + col * 26, 70 + row * 26, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f6f3ff";
  ctx.shadowColor = accent;
  ctx.shadowBlur = 26;
  const size = title.length > 8 ? 116 : 142;
  ctx.font = `700 ${size}px "Space Grotesk Variable", "Arial Black", sans-serif`;
  ctx.fillText(title, 54, 114);
  ctx.shadowBlur = 0;

  ctx.font = '500 27px "JetBrains Mono Variable", ui-monospace, monospace';
  ctx.fillStyle = accent;
  ctx.fillText(subtitle, 58, 207);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
