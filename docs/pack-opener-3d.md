# 3D pack opener

`<PackOpener3D>` (`src/components/pack-opener-3d.tsx`, backed by `src/lib/packs3d/`)
is an interactive three.js foil booster pack: drag to rotate, swipe along the top
edge to tear it open, with a curling torn strip and a particle spark burst. It is a
from-scratch reimplementation of the technique used by Kosmora
(kosmora.io/packs/open), built after reverse-engineering their shipped client code
(a signed-in HAR capture and the relevant Turbopack chunk, both supplied directly by
the project owner for this purpose) — not their art or their source, their method.
No texture file or shader string here is copied from them.

## What the original does, and what this reimplements

The Kosmora pack is not an imported 3D model; there is no `.glb`/`.gltf` anywhere in
its bundle. The pack shape is generated at runtime from a handful of numbers (aspect
ratio, crimp depth top/bottom, bulge) via a sampled profile curve, revolved across
the card width, with denser sampling near the crimped seals so the heat-sealed zigzag
edge reads cleanly. `src/lib/packs3d/geometry.ts` reimplements this: `buildPackGeometry`
builds a cached `BufferGeometry` with hand-computed normals (cross product of
neighbouring verts — there's no analytic derivative for the profile).

Two meshes share that geometry and one GLSL uniform block: the opaque pack body, and
a transparent "strip" mesh representing the torn-off top piece. Setting `uLid > 0.5`
switches the vertex shader into "strip mode", where vertices past the current tear
position (`uCut`) get bent backward around a 3D curl axis (Rodrigues' rotation
formula) instead of sitting flat — that's what makes the torn foil peel and twist
believably instead of just sliding off. `src/lib/packs3d/shaders.ts` carries this
vertex shader plus a fragment shader that fakes everything a real PBR/environment-map
material would normally provide:

- A greyscale "crinkle" heightmap is sampled four times with small UV offsets and
  the finite-difference slope is used as a fake normal map (no real normal-map
  texture). `src/lib/packs3d/crinkle-texture.ts` generates a default one procedurally
  (layered radial-gradient blobs on an offscreen canvas) so the component needs no
  asset to look right out of the box; pass `crinkleSrc` for a sharper, hand-painted one.
- "Studio lighting" is three radial Gaussian blobs evaluated against the reflection
  vector — there is no real scene light or environment map.
- The holographic shimmer is a Fresnel-driven cosine color cycle, strongest where the
  base art reads bright (a cheap stand-in for "foil ink detection").
- The zigzag crimp edges, the jagged hand-torn lip, and the glowing "tear here" guide
  line that runs along the seal before you start tearing are all procedural —
  `jaggedEdge()`, the `crimp` branch, and the `lip`/`line` terms in the fragment
  shader.

A `THREE.Points` spark system (`sparkVertexShader`/`sparkFragmentShader`) bursts
particles from the tear point as it progresses, and again when the strip is flung
free; particle motion is a simple ballistic `position = spawn + velocity * age +
gravity * age²`, computed per-vertex rather than simulated on the CPU.

`src/lib/packs3d/spin.ts` is a small drag-with-momentum/settle-back-to-front physics
helper, plus a gentle idle sway so the sealed pack never looks static.
`src/lib/packs3d/engine.ts` (`PackEngine`) is the imperative driver that owns the
renderer, scene, both meshes, the spark system, pointer-driven rotation, the tear
state machine, and the post-tear "fling" (small projectile/tumble toss for the torn
strip, with its own fade-out). It also downgrades pixel ratio automatically if frames
run consistently slow — the same adaptive-quality trick the original uses.

## Using the component

```tsx
import { PackOpener3D, type PackOpener3DHandle } from '@/components/pack-opener-3d';

<PackOpener3D
  frontSrc="/img/packs/standard-front.webp"
  backSrc="/img/packs/standard-back.webp"
  cardCount={10} // only affects how puffy the pack looks
  holo // omit or pass false for a plain-foil variant
  gesture="drag" // or "tap": no rotation, a click/tap or a swipe across the top tears it
  interactive // false for a purely decorative thumbnail — no pointer handling, no button semantics
  onTearStart={() => playPackOpen()}
  onOpened={() => showReveal()}
  onFail={() => /* WebGL unavailable or context lost: fall back to the pack's picture */}
/>;
```

Re-skinning is just swapping `frontSrc`/`backSrc` (and optionally `crinkleSrc`,
`aspect`, `cardCount`, `holo`) — changing any of them rebuilds the underlying engine
with the new art rather than trying to hot-swap textures mid-animation. A
`forwardRef` handle (`PackOpener3DHandle`) exposes `tearOpen()` and `faceFront()` for
a "skip the gesture" button, keyboard access, or tests — useful since a raw swipe
gesture is awkward to drive from anything other than a real pointer.

`onFail` matters: this renders nothing visible on its own (a transparent, deliberately
oversized `<canvas>` — see `packCanvasStyle`, cropped so bloom/sparks can render past
the card edges), so a caller should keep a flat fallback (`PicturePack`, its still picture tearing,
in `pack-opening-experience.tsx` is one) ready to swap in if WebGL fails to
initialize or the context is lost mid-session.

## Playground

`src/app/dev/pack-3d/` is a standalone, nav-unlinked page at `/dev/pack-3d` for
iterating on the component without the rest of the pack-purchase flow. It uses
placeholder art at `public/img/pack-demo-front.svg` / `-back.svg` (original artwork
made for this component, not Kosmora's) and a "Tear it open" button wired to the ref
handle for a deterministic test of the tear/fling/spark sequence without needing a
precise swipe gesture.

## Production integration: the Standard Booster

`pack-opening-experience.tsx` wires this in for exactly one pack:
`STANDARD_BOOSTER_DEFINITION.id` (`'free-booster'`, displayed as "Standard
Booster") — every other `PackDefinition` still gets the flat CSS `AutoCutPack`.
When the opening's pack matches, the `sealed`/`tearing` stage renders
`Pack3DStage` instead: a `gesture="tap"` `<PackOpener3D>` (no drag-to-rotate —
a click/tap plays the full tear, a swipe across the top tears it by hand) using the validated art at
`public/img/packs/standard-blue-front.png` / `-back.png` (designed with
Claude Design, not placeholder art). The component's own auto-cut timer chain
is skipped for this pack — it waits for the tap or swipe instead — and `onTearStart`
plays the existing pack-open SFX while `onOpened` hands off to the normal
`peeking` → `browser` phases on the same cadence the CSS pack uses. `onFail`
(WebGL unavailable, or `prefers-reduced-motion`) falls back to `AutoCutPack`
and its auto-timer chain automatically, so this never hard-blocks opening a
pack. To put another pack on the 3D opener too, extend the `is3DEligible`
check in `PackOpeningExperience` and give `Pack3DStage` that pack's own art.

The pack-selection carousel (`pack-carousel.tsx`'s `PackPicture`) shows pictures of
the 3D pack, not live scenes: they never move there, and three WebGL scenes took
seconds to appear on a phone. `node scripts/pack-art/stills.mjs` draws them with the
real engine, in the pose a 3D pack starts in, so the 3D pack takes the picture's place
unnoticed when it is opened. Run it again after changing a pack front, a shader or the
mesh: a test fails until then. Once the page is idle, `preparePackOpening` fetches
three.js and the centered pack's art, so the opening starts at the tap.

## Card artwork loading

All pack types start preloading artwork as soon as the decided opening reaches
the client, while the wrapper is still on screen. The first card loads at high
priority; subsequent artwork loads sequentially in reveal order at low priority.
Preloading uses the same Next.js responsive image URLs and sizes as `WikiCard`,
and also warms rarity textures. The first face can appear as soon as its own
artwork is decoded, without waiting for later pulls. Navigation retains the
current face until the requested card is ready, and dot jumps prioritize the
requested card after the in-flight request. Each image has an eight-second bound;
failures yield to the next image. Replacing or leaving an opening cancels queued
loads and ignores stale completions. No separate loading message is shown.

## Known gaps versus a production integration

- Gesture tuning (`src/lib/packs3d/tear-gesture.ts`) was picked to
  feel reasonable, not derived from real device testing — adjust against an actual
  touchscreen before shipping.
- No gyroscope tilt or hover-parallax (the original has both on mobile); left out
  as a first cut, straightforward to add to `PackEngine` following the same pattern
  as `grab`/`move`/`release`.
- No audio hooks here — `onTearStart`/`onOpened` are where a caller wires in
  `src/lib/audio.ts`, same as `PackOpeningExperience` already does for the CSS pack.
- Variant-specific flourishes from the original (ember particles, RGB-glitch offset,
  a gold "sweep" band) were intentionally left out of this first pass — they're easy
  to add as extra uniforms following the same pattern once art for those variants
  exists.
