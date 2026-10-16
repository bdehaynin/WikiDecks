/**
 * lib/packs3d/geometry.ts
 * ---------------------------------------------------------------------------
 * Procedural geometry for a sealed foil booster pack: a "pillow" shape with
 * crimped (heat-sealed) top and bottom edges, built from a sampled profile
 * curve rather than an imported 3D model. No .glb/.gltf involved — the whole
 * silhouette, bulge and crimp wave are generated at runtime from a handful
 * of numeric parameters, so re-skinning the pack is just swapping textures.
 *
 * The same vertex layout is shared by two meshes (see `PackEngine`): the
 * sealed pack body, and the "strip" — the torn-off top piece, whose vertex
 * shader bends the far vertices around a curl axis. Both read `side` (+1
 * front face, -1 back face) to pick the right texture in the shader.
 */

import * as THREE from 'three';

export interface PackShape {
  /** Width-to-height ratio of the flattened card silhouette. */
  aspect: number;
  /** Fraction of height taken by the crimped top seal. */
  crimpTop: number;
  /** Fraction of height taken by the crimped bottom seal. */
  crimpBottom: number;
  /** How puffy the pack is — scales with how many cards are sealed inside. */
  bulge: number;
}

interface BuiltGeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  sides: Float32Array;
  indices: Uint32Array;
}

const cache = new Map<string, BuiltGeometryData>();

/** Bulge scales with pack size: thin 6-card packs read flatter than 20-card ones. */
export function bulgeForCardCount(count: number): number {
  if (count >= 20) return 0.12;
  if (count >= 10) return 0.07;
  return 0.045;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Cross-section bulge profile along the height (0 at seals, fattest mid-pack). */
function crossSectionBulge(shape: PackShape, v: number): number {
  const { crimpTop, crimpBottom } = shape;
  const rise = smoothstep(crimpBottom, crimpBottom + 0.11, v);
  const fall = smoothstep(1 - crimpTop, 1 - crimpTop - 0.11, v);
  return (
    rise *
    fall *
    (0.9 + 0.1 * Math.sin((Math.PI * (v - crimpBottom)) / (1 - crimpTop - crimpBottom)))
  );
}

/** v-coordinate of the seam where the crimp meets the flat body. */
export function crimpSeamV(shape: PackShape): number {
  return 1 - shape.crimpTop - 0.02;
}

/** Sample more rows near the seals (where the crimp wave needs resolution). */
function sampleRows(shape: PackShape): number[] {
  const { crimpTop, crimpBottom } = shape;
  const rows: number[] = [];
  const push = (from: number, to: number, count: number) => {
    for (let i = 0; i < count; i += 1) rows.push(from + ((to - from) * i) / count);
  };
  push(0, crimpBottom, 54);
  push(crimpBottom, 0.25, 26);
  push(0.25, 0.75, 24);
  push(0.75, 1 - crimpTop, 30);
  push(1 - crimpTop, 1, 60);
  rows.push(1);
  return rows;
}

/** Column positions across the width, denser toward the edges (where the fold is). */
function sampleColumns(segments: number): number[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const x = -1 + (2 * i) / segments;
    return Math.sign(x) * (1 - (1 - Math.abs(x)) ** 1.6);
  });
}

function build(shape: PackShape, segments = 64, frontOnly = false): BuiltGeometryData {
  const rows = sampleRows(shape);
  const cols = sampleColumns(segments);
  const rowCount = rows.length;
  const colCount = cols.length;
  const perSide = rowCount * colCount;
  const sidesToBuild = frontOnly ? ([1] as const) : ([1, -1] as const);
  const vertCount = sidesToBuild.length * perSide;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const sides = new Float32Array(vertCount);
  const indices = new Uint32Array((rowCount - 1) * segments * 2 * 3 * sidesToBuild.length);

  let indexCursor = 0;
  let base = 0;

  const heightAt = (x: number, v: number): number => {
    const { crimpTop, crimpBottom } = shape;
    if (v > 1 - crimpTop || v < crimpBottom) {
      // Crimp zone: a tight accordion wave, pinched flat at the very seal edge.
      const t =
        v > 1 - crimpTop ? (v - (1 - crimpTop)) / crimpTop : (crimpBottom - v) / crimpBottom;
      return (
        0.006 * Math.sin(t * Math.PI * 18) * smoothstep(0, 0.12, t) * smoothstep(1, 0.85, t) +
        0.0015
      );
    }
    const bulgeV = crossSectionBulge(shape, v);
    const bulgeX = shape.bulge * bulgeV * Math.max(0, 1 - Math.abs(x) ** 2.4) ** 0.55;
    return bulgeX + 0.0015;
  };

  for (const side of sidesToBuild) {
    const sideBase = base;
    for (let ci = 0; ci < colCount; ci += 1) {
      for (let ri = 0; ri < rowCount; ri += 1) {
        const x = cols[ci]!;
        const v = rows[ri]!;
        const h = heightAt(x, v) * side;
        const idx = sideBase + ci * rowCount + ri;
        positions[idx * 3] = x * shape.aspect * (1 - 0.045 * crossSectionBulge(shape, v));
        positions[idx * 3 + 1] = (v - 0.5) * 2;
        positions[idx * 3 + 2] = h;
        uvs[idx * 2] = (x + 1) / 2;
        uvs[idx * 2 + 1] = v;
        sides[idx] = side;
      }
    }

    // Normals from neighbouring-vertex cross products (no analytic derivative
    // for the profile, so we just estimate the surface locally).
    const at = (ci: number, ri: number, axis: number) =>
      positions[(sideBase + ci * rowCount + ri) * 3 + axis]!;
    for (let ci = 0; ci < colCount; ci += 1) {
      const c0 = Math.max(0, ci - 1);
      const c1 = Math.min(colCount - 1, ci + 1);
      for (let ri = 0; ri < rowCount; ri += 1) {
        const r0 = Math.max(0, ri - 1);
        const r1 = Math.min(rowCount - 1, ri + 1);
        const du = [
          at(ci, r1, 0) - at(ci, r0, 0),
          at(ci, r1, 1) - at(ci, r0, 1),
          at(ci, r1, 2) - at(ci, r0, 2),
        ];
        const dv = [
          at(c1, ri, 0) - at(c0, ri, 0),
          at(c1, ri, 1) - at(c0, ri, 1),
          at(c1, ri, 2) - at(c0, ri, 2),
        ];
        let nx = du[1]! * dv[2]! - du[2]! * dv[1]!;
        let ny = du[2]! * dv[0]! - du[0]! * dv[2]!;
        let nz = du[0]! * dv[1]! - du[1]! * dv[0]!;
        // du x dv happens to point outward already for the -z (back) panel;
        // the +z (front) panel needs the flip.
        if (side > 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        const idx = sideBase + ci * rowCount + ri;
        if (len > 1e-12) {
          normals[idx * 3] = nx / len;
          normals[idx * 3 + 1] = ny / len;
          normals[idx * 3 + 2] = nz / len;
        } else {
          normals[idx * 3 + 2] = side;
        }
      }
    }

    base += perSide;
    for (let ci = 0; ci < colCount - 1; ci += 1) {
      for (let ri = 0; ri < rowCount - 1; ri += 1) {
        const a = sideBase + ci * rowCount + ri;
        const b = a + 1;
        const c = a + rowCount;
        const d = c + 1;
        if (side > 0) indices.set([a, d, b, a, c, d], indexCursor);
        else indices.set([a, b, d, a, d, c], indexCursor);
        indexCursor += 6;
      }
    }
  }

  return { positions, normals, uvs, sides, indices };
}

function shapeKey(shape: PackShape, segments: number, frontOnly: boolean): string {
  return `${shape.aspect}|${shape.crimpTop}|${shape.crimpBottom}|${shape.bulge}|${segments}|${frontOnly}`;
}

/**
 * Builds (or reuses a cached) BufferGeometry for the given pack shape.
 *
 * `frontOnly` halves the vertex/index count by building just the front
 * panel (the `side = -1` back panel is never created) — only valid when
 * the pack can never be rotated to show its back (see `PackOpener3D`'s
 * `gesture="tap"` / `interactive={false}` modes, which drive this).
 */
export function buildPackGeometry(
  shape: PackShape,
  segments = 64,
  frontOnly = false,
): THREE.BufferGeometry {
  const key = shapeKey(shape, segments, frontOnly);
  let data = cache.get(key);
  if (!data) {
    data = build(shape, segments, frontOnly);
    cache.set(key, data);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geometry.setAttribute('side', new THREE.BufferAttribute(data.sides, 1));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  return geometry;
}
