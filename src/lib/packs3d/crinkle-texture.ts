/**
 * lib/packs3d/crinkle-texture.ts
 * ---------------------------------------------------------------------------
 * A default "crinkle" heightmap so `<PackOpener3D>` renders a convincing
 * wrinkled-foil bump without requiring an asset from the caller. It's a
 * tileable grey noise field: overlapping soft blobs at a few scales, drawn
 * to an offscreen canvas and read by the fragment shader as a heightmap
 * (see `packFragmentShader` — it takes the slope via finite differences).
 * Pass a real photographed/painted crinkle texture via the `crinkleSrc`
 * prop for a sharper result; this is a no-asset fallback, not the final word.
 */

import * as THREE from 'three';

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let drawn: HTMLCanvasElement | null = null;

/** The heightmap's picture, the same for every pack: thousands of soft blobs, so it is drawn once. */
export function crinkleCanvas(): HTMLCanvasElement {
  drawn ??= drawCrinkle();
  return drawn;
}

function drawCrinkle(size = 512, seed = 1337): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  const rand = mulberry32(seed);
  const scales: [count: number, radius: number, strength: number][] = [
    [40, size * 0.22, 14],
    [120, size * 0.08, 10],
    [360, size * 0.025, 8],
  ];
  // Draw each blob nine times (3x3 tiling offsets) so the field wraps cleanly.
  for (const [count, radius, strength] of scales) {
    for (let i = 0; i < count; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const r = radius * (0.6 + rand() * 0.8);
      const delta = (rand() - 0.5) * 2 * strength;
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          const gradient = ctx.createRadialGradient(
            x + ox * size,
            y + oy * size,
            0,
            x + ox * size,
            y + oy * size,
            r,
          );
          const color = 128 + delta;
          gradient.addColorStop(0, `rgba(${color},${color},${color},0.5)`);
          gradient.addColorStop(1, 'rgba(128,128,128,0)');
          ctx.fillStyle = gradient;
          ctx.beginPath();
          ctx.arc(x + ox * size, y + oy * size, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  return canvas;
}

export function createDefaultCrinkleTexture(): THREE.Texture {
  const texture = new THREE.CanvasTexture(crinkleCanvas());
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
