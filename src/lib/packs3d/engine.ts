/**
 * lib/packs3d/engine.ts
 * ---------------------------------------------------------------------------
 * Imperative three.js driver for one pack canvas. Kept outside React so a
 * single `requestAnimationFrame` loop owns the renderer, independent of
 * render cycles. `<PackOpener3D>` (the React wrapper) creates one of these
 * per mount and forwards pointer gestures into it.
 */

import * as THREE from 'three';

import { buildPackGeometry, bulgeForCardCount, crimpSeamV, type PackShape } from './geometry';
import {
  packFragmentShader,
  packVertexShader,
  sparkFragmentShader,
  sparkVertexShader,
} from './shaders';
import { CANVAS_PAD_BOTTOM, CANVAS_PAD_TOP, CANVAS_PAD_X } from './canvas-style';
import { createDefaultCrinkleTexture, crinkleCanvas } from './crinkle-texture';
import * as spin from './spin';

export interface PackEngineOptions {
  frontSrc: string;
  backSrc: string;
  crinkleSrc?: string;
  aspect?: number;
  crimpTop?: number;
  crimpBottom?: number;
  cardCount?: number;
  /** `false` disables the shimmer; a number is its intensity (0..1, default 1). */
  holo?: boolean | number;
  /**
   * Build only the front panel and skip loading `backSrc` entirely (reusing
   * the front texture for `uBack`) — only when the pack can never rotate to
   * show its back. Halves vertex count and drops a texture fetch/decode.
   */
  frontOnly?: boolean;
  onReady?: () => void;
  onFail?: (error: unknown) => void;
  /** Fired once the strip has fully torn free and is flung away. */
  onTornComplete?: () => void;
}

/** `false` -> 0, `true`/omitted -> 1 (full shimmer), a number passes through clamped. */
function holoIntensity(holo: boolean | number | undefined): number {
  if (holo === false) return 0;
  if (holo === true || holo === undefined) return 1;
  return Math.min(1, Math.max(0, holo));
}

const DEFAULT_ASPECT = 0.585;
const DEFAULT_CRIMP_TOP = 0.086;
const DEFAULT_CRIMP_BOTTOM = 0.062;
const MESH_SEGMENTS = 64;

/** Works out what every opening of a pack this full needs, ahead of the first one. */
export function preparePack(cardCount: number): void {
  crinkleCanvas();
  buildPackGeometry(
    {
      aspect: DEFAULT_ASPECT,
      crimpTop: DEFAULT_CRIMP_TOP,
      crimpBottom: DEFAULT_CRIMP_BOTTOM,
      bulge: bulgeForCardCount(cardCount),
    },
    MESH_SEGMENTS,
    true,
  ).dispose();
}

const SPARK_COUNT = 240;

// The torn strip flies off for this long before the cards come up, in seconds.
// It is gone just before the end, so the pack never vanishes under a visible strip.
const FLING_S = 0.55;
const FLING_FADE_FROM_S = 0.2;
const FLING_FADE_S = 0.3;

export class PackEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly opts: PackEngineOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  private readonly pack = new THREE.Group();
  private readonly shape: PackShape;
  private readonly shared: Record<string, THREE.IUniform>;
  private readonly strip: THREE.Mesh;
  private readonly sparks: THREE.Points;
  private readonly spawnAttr: Float32Array;
  private readonly velAttr: Float32Array;
  private sparkHead = 0;

  private readonly spinState = spin.newSpin();
  private pointer = { x: 0, y: 0, t: 0 };
  private tear = { cut: 0, dir: 1 as 1 | -1, lift: 0, torn: false, speed: 0, lastCut: 0, lastT: 0 };
  private flutter = 0;
  private fling: {
    t0: number;
    vx: number;
    vy: number;
    vz: number;
    spin: number;
    tumble: number;
  } | null = null;

  private raf = 0;
  private readonly t0 = performance.now();
  private last = this.t0;
  /** Seconds the pack has swayed: 0 on its first drawing, the pose its still picture shows. */
  private swayed = -1;
  private disposed = false;
  private ready = false;
  private host = { w: 250, h: 427 };
  private pixelRatio: number;
  private slowFrames = 0;

  constructor(canvas: HTMLCanvasElement, opts: PackEngineOptions) {
    this.canvas = canvas;
    this.opts = opts;
    this.shape = {
      aspect: opts.aspect ?? DEFAULT_ASPECT,
      crimpTop: opts.crimpTop ?? DEFAULT_CRIMP_TOP,
      crimpBottom: opts.crimpBottom ?? DEFAULT_CRIMP_BOTTOM,
      bulge: bulgeForCardCount(opts.cardCount ?? 10),
    };

    // High-DPR screens already supersample plenty of edge smoothness into a
    // capped render resolution, so MSAA there is wasted GPU time (the main
    // mobile-fps cost this tunes away); lower-DPR screens still get it.
    const rawPixelRatio = window.devicePixelRatio || 1;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: rawPixelRatio < 2,
      alpha: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    this.pixelRatio = Math.min(rawPixelRatio, 1.5);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setClearColor(0, 0);
    canvas.addEventListener('webglcontextlost', this.handleContextLost);

    const loader = new THREE.TextureLoader();
    const pending: Promise<void>[] = [];
    const textures: THREE.Texture[] = [];
    const load = (src: string): THREE.Texture => {
      const texture = new THREE.Texture();
      pending.push(
        new Promise((resolve) => {
          loader.load(
            src,
            (loaded) => {
              texture.image = loaded.image;
              texture.needsUpdate = true;
              resolve();
            },
            undefined,
            () => resolve(),
          );
        }),
      );
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      textures.push(texture);
      return texture;
    };

    const crinkle = opts.crinkleSrc ? load(opts.crinkleSrc) : createDefaultCrinkleTexture();
    crinkle.wrapS = crinkle.wrapT = THREE.RepeatWrapping;

    // Front-only packs can never rotate to show a back face, so `uBack`
    // reuses the front texture instead of fetching/decoding a second PNG.
    const frontTexture = load(opts.frontSrc);
    const backTexture = opts.frontOnly ? frontTexture : load(opts.backSrc);

    this.shared = {
      uFront: { value: frontTexture },
      uBack: { value: backTexture },
      uCrinkle: { value: crinkle },
      uTime: { value: 0 },
      uCut: { value: 0 },
      uDir: { value: 1 },
      uLift: { value: 0 },
      uFlutter: { value: 0 },
      uFling: { value: new THREE.Matrix4() },
      uFade: { value: 1 },
      uHW: { value: this.shape.aspect },
      uCrimpTop: { value: this.shape.crimpTop },
      uCrimpBottom: { value: this.shape.crimpBottom },
      uCutV: { value: crimpSeamV(this.shape) },
      uHolo: { value: holoIntensity(opts.holo) },
    };

    const geometry = buildPackGeometry(this.shape, MESH_SEGMENTS, opts.frontOnly ?? false);
    const makeMaterial = (lid: boolean) =>
      new THREE.ShaderMaterial({
        vertexShader: packVertexShader,
        fragmentShader: packFragmentShader,
        side: THREE.DoubleSide,
        transparent: lid,
        premultipliedAlpha: lid,
        uniforms: { ...this.shared, uLid: { value: lid ? 1 : 0 } },
      });

    const body = new THREE.Mesh(geometry, makeMaterial(false));
    this.strip = new THREE.Mesh(geometry, makeMaterial(true));
    this.strip.renderOrder = 1;
    body.frustumCulled = this.strip.frustumCulled = false;
    this.pack.add(body, this.strip);
    this.scene.add(this.pack);

    this.spawnAttr = new Float32Array(SPARK_COUNT * 4).fill(-1e4);
    this.velAttr = new Float32Array(SPARK_COUNT * 3);
    const seeds = new Float32Array(SPARK_COUNT);
    for (let i = 0; i < SPARK_COUNT; i += 1) seeds[i] = (0.6180339887 * i) % 1;
    const sparkGeometry = new THREE.BufferGeometry();
    sparkGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(SPARK_COUNT * 3), 3),
    );
    sparkGeometry.setAttribute(
      'spawn',
      new THREE.BufferAttribute(this.spawnAttr, 4).setUsage(THREE.DynamicDrawUsage),
    );
    sparkGeometry.setAttribute(
      'velocity',
      new THREE.BufferAttribute(this.velAttr, 3).setUsage(THREE.DynamicDrawUsage),
    );
    sparkGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    this.sparks = new THREE.Points(
      sparkGeometry,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: this.shared.uTime!, uPixelRatio: { value: this.pixelRatio } },
        vertexShader: sparkVertexShader,
        fragmentShader: sparkFragmentShader,
      }),
    );
    this.sparks.frustumCulled = false;
    this.pack.add(this.sparks);

    Promise.all(pending)
      .then(() => {
        if (this.disposed) return;
        for (const texture of textures) if (texture.image) this.renderer.initTexture(texture);
        this.ready = true;
        this.frame(performance.now());
        opts.onReady?.();
      })
      .catch((error) => opts.onFail?.(error));
  }

  private handleContextLost = (event: Event) => {
    event.preventDefault();
    this.stop();
    this.opts.onFail?.(new Error('WebGL context lost'));
  };

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.host = { w: width, h: height };
    const canvasW = width * (1 + 2 * CANVAS_PAD_X);
    const canvasH = height * (1 + CANVAS_PAD_TOP + CANVAS_PAD_BOTTOM);
    this.renderer.setSize(canvasW, canvasH, false);
    const halfTop = height * (CANVAS_PAD_TOP + 0.5);
    const viewH = 2 * Math.max(halfTop, height * (CANVAS_PAD_BOTTOM + 0.5));
    this.camera.aspect = canvasW / viewH;
    this.camera.fov = (2 * Math.atan(viewH / height / 7) * 180) / Math.PI;
    this.camera.position.set(0, 0, 7);
    this.camera.setViewOffset(canvasW, viewH, 0, viewH / 2 - halfTop, canvasW, canvasH);
    this.camera.updateProjectionMatrix();
    this.kick();
  }

  grab(x: number, y: number): void {
    spin.grab(this.spinState);
    this.pointer = { x, y, t: performance.now() };
    this.kick();
  }

  move(x: number, y: number): void {
    const now = performance.now();
    const dt = (now - this.pointer.t) / 1000;
    spin.drag(this.spinState, x - this.pointer.x, y - this.pointer.y, dt || 1 / 60);
    this.pointer = { x, y, t: now };
    this.kick();
  }

  release(): void {
    spin.release(this.spinState, 0);
    this.kick();
  }

  faceFront(): void {
    spin.faceFront(this.spinState);
    this.kick();
  }

  /** Drives the tear: `cut` 0..1 along the top edge, `dir` which side it started from. */
  setTear(cut: number, dir: 1 | -1, lift: number, torn: boolean): void {
    const t = this.tear;
    const now = performance.now();
    if (cut !== t.lastCut) {
      const dt = Math.max(0.008, (now - t.lastT) / 1000);
      t.speed = 0.6 * (Math.max(0, cut - t.lastCut) / dt) + 0.4 * t.speed;
      if (cut > t.lastCut && cut < 1)
        this.emitAtTear(cut, dir, Math.min(6, 2 + Math.round((cut - t.lastCut) * 100)));
      this.flutter = Math.max(0, Math.min(1, this.flutter + (cut - t.lastCut) * 30));
      t.lastCut = cut;
      t.lastT = now;
    }
    t.cut = cut;
    t.dir = dir;
    t.lift = Math.max(t.torn ? t.lift : 0, lift);
    if (torn && !t.torn) this.startFling();
    if (!torn && t.torn) {
      this.fling = null;
      this.strip.visible = true;
      (this.shared.uFling!.value as THREE.Matrix4).identity();
      this.shared.uFade!.value = 1;
    }
    if (!torn && cut === 0) t.lift = 0;
    t.torn = torn;
    this.kick();
  }

  private emitAtTear(cut: number, dir: 1 | -1, count: number): void {
    const x = dir * (-this.shape.aspect + 2 * cut * this.shape.aspect * 1.04);
    this.emit(x, (crimpSeamV(this.shape) - 0.5) * 2, 0.06, count, 0.8, -(0.3 * dir), 0.9);
  }

  private emit(
    x: number,
    y: number,
    z: number,
    count: number,
    radial: number,
    vx: number,
    vy: number,
  ): void {
    const time = this.time();
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.2 + 0.8 * Math.random()) * radial;
      this.spawnAttr.set([x, y, z, time], 4 * this.sparkHead);
      this.velAttr.set(
        [
          vx + Math.cos(angle) * speed * 0.8,
          vy + 0.9 * Math.random() * radial,
          0.3 + Math.sin(angle) * speed * 0.6,
        ],
        3 * this.sparkHead,
      );
      this.sparkHead = (this.sparkHead + 1) % SPARK_COUNT;
    }
    const geometry = this.sparks.geometry;
    (geometry.attributes.spawn as THREE.BufferAttribute).needsUpdate = true;
    (geometry.attributes.velocity as THREE.BufferAttribute).needsUpdate = true;
  }

  private startFling(): void {
    const t = this.tear;
    const magnitude = Math.min(9, 2 * t.speed * this.shape.aspect);
    const vx = t.dir * Math.max(2, 0.8 * magnitude);
    const vy = 1.6 + 2 * t.lift + 0.2 * magnitude;
    this.fling = {
      t0: this.time(),
      vx,
      vy,
      vz: 1.2,
      spin: Math.max(-9, Math.min(9, 1.4 * vx)),
      tumble: 2.5 + Math.random(),
    };
    t.lift = Math.max(t.lift, 0.6);
    const seamY = (crimpSeamV(this.shape) - 0.5) * 2 + 0.08;
    this.emit(t.dir * this.shape.aspect, seamY, 0.05, 40, 1.4, 0.8 * t.dir, 1);
    this.emit(0, seamY, 0.05, 40, 1.8, 0, 1.2);
  }

  private stepFling(time: number): void {
    const f = this.fling;
    if (!f) return;
    const dt = time - f.t0;
    const seamY = (crimpSeamV(this.shape) - 0.5) * 2 + 0.09;
    const pivot = new THREE.Vector3(0, seamY, 0);
    const position = new THREE.Vector3(f.vx * dt, f.vy * dt - 4.5 * dt * dt, f.vz * dt).add(pivot);
    const rotation = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(f.tumble * dt * 0.6, 0, -f.spin * dt * 0.5),
    );
    (this.shared.uFling!.value as THREE.Matrix4)
      .compose(position, rotation, new THREE.Vector3(1, 1, 1))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    this.shared.uFade!.value = Math.max(
      0,
      Math.min(1, 1 - (dt - FLING_FADE_FROM_S) / FLING_FADE_S),
    );
    if (dt > FLING_FADE_FROM_S + FLING_FADE_S) this.strip.visible = false;
    if (dt > FLING_S) {
      this.fling = null;
      this.opts.onTornComplete?.();
    }
  }

  private time(): number {
    return (performance.now() - this.t0) / 1000;
  }

  private kick(): void {
    if (!this.raf && !this.disposed && this.ready)
      this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  start(): void {
    this.kick();
  }

  stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private frame(now: number): void {
    this.raf = 0;
    if (this.disposed) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const time = (now - this.t0) / 1000;
    this.shared.uTime!.value = time;

    const settling = spin.step(this.spinState, dt);
    const idle = !this.spinState.dragging && !settling;
    this.swayed = this.swayed < 0 ? 0 : this.swayed + dt;
    const idleSway = spin.sway(this.swayed);
    const swayWeight = idle ? 1 : 0;

    this.pack.rotation.set(
      (-this.spinState.rx - idleSway.rx * swayWeight) * (Math.PI / 180),
      (this.spinState.ry + idleSway.ry * swayWeight) * (Math.PI / 180),
      0,
      'XYZ',
    );
    this.pack.position.y = -idleSway.y * swayWeight;
    this.pack.updateMatrixWorld();

    this.flutter *= Math.exp(-5 * dt);
    const t = this.tear;
    this.shared.uCut!.value = t.cut;
    this.shared.uDir!.value = t.dir;
    this.shared.uLift!.value = t.lift;
    this.shared.uFlutter!.value = this.flutter;

    this.stepFling(time);
    this.renderer.render(this.scene, this.camera);

    // If frames are consistently slow (low-power device, software fallback),
    // drop to a lower pixel ratio rather than let the tear animation stutter.
    // The constructor already caps the starting ratio at 1.5, so there is
    // only one step left to take here: down to 1.
    if (t.cut === 0 && !this.fling) {
      this.slowFrames = dt > 0.024 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
      if (this.slowFrames > 45 && this.pixelRatio > 1) {
        this.pixelRatio = 1;
        this.renderer.setPixelRatio(this.pixelRatio);
        this.resize(this.host.w, this.host.h);
        this.slowFrames = 0;
      }
    }

    const active = this.spinState.dragging || settling || !!this.fling || this.flutter > 0.01;
    if (active) this.raf = requestAnimationFrame((f) => this.frame(f));
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    for (const key of Object.keys(this.shared)) {
      const value = this.shared[key]?.value;
      if (value instanceof THREE.Texture) value.dispose();
    }
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material?.dispose();
    });
    this.renderer.dispose();
    // Phones allow only a few live contexts: give this one back now rather
    // than when the browser next cleans up. The canvas can't be drawn on again.
    this.renderer.forceContextLoss();
  }
}
