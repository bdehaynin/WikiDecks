/**
 * lib/packs3d/shaders.ts
 * ---------------------------------------------------------------------------
 * Hand-rolled GLSL for the foil pack: no PBR material, no environment map,
 * no normal-map texture. Everything that reads as "shiny foil" is faked
 * cheaply in the fragment shader (baked studio-light blobs, a Fresnel-driven
 * holographic color cycle, and a greyscale "crinkle" texture sampled four
 * times to fake a bump map via finite differences). The same uniform block
 * drives two meshes — the sealed pack body and the torn-off "strip" — which
 * is what lets both tear seamlessly out of one texture set.
 */

export const packVertexShader = /* glsl */ `
  uniform float uCut;     // 0..1 tear progress along the top edge
  uniform float uDir;     // tear direction, -1 or 1
  uniform float uLid;     // 0 for the pack body, 1 for the torn strip mesh
  uniform float uLift;    // how far the strip has peeled back
  uniform float uFlutter; // decaying jitter right after a tear step
  uniform float uTime;
  uniform float uHW;      // half-width (== shape.aspect)
  uniform mat4 uFling;    // post-tear toss transform for the strip

  attribute float side;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  varying float vSide;

  // Rodrigues' rotation: rotate v by angle a around unit axis k.
  vec3 rotateAround(vec3 v, vec3 k, float a) {
    float c = cos(a);
    float s = sin(a);
    return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
  }

  void main() {
    vec3 p = position;
    vec3 n = normal;

    if (uLid > 0.5) {
      // Work in the tear's own frame: x grows from the side the tear started.
      p.x *= uDir;
      n.x *= uDir;
      float hinge = -uHW + uCut * 2.0 * uHW * 1.04;
      float past = hinge - p.x;
      if (past > 0.0) {
        // The curled part rotates around an axis tilted back and up, so the
        // foil both lifts toward the viewer and twists as more of it tears.
        vec3 axis = normalize(vec3(0.16 + 0.1 * uLift, 0.7 - 0.25 * uLift, -0.55 - 0.45 * uLift));
        float k = mix(1.1, 1.8, uLift);
        float maxAngle = mix(1.1, 1.7, uLift);
        float angle = min(past * k, maxAngle);
        float overshoot = max(0.0, past - maxAngle / k);
        angle += sin(uTime * 13.0 + past * 9.0) * 0.07 * uFlutter * min(1.0, past * 3.0);

        vec3 t0 = vec3(-1.0, 0.0, 0.0);
        vec3 axial = axis * dot(axis, t0);
        vec3 radial = t0 - axial;
        vec3 curl = vec3(hinge, 0.0, 0.0)
          + axial * (angle / k)
          + radial * (sin(angle) / k)
          + cross(axis, radial) * ((1.0 - cos(angle)) / k);
        curl += rotateAround(t0, axis, angle) * overshoot;

        p = curl + rotateAround(vec3(0.0, p.y, p.z), axis, angle);
        n = rotateAround(n, axis, angle);
      }
      p.x *= uDir;
      n.x *= uDir;
      p = (uFling * vec4(p, 1.0)).xyz;
      n = mat3(uFling) * n;
    }

    vUv = uv;
    vSide = side;
    vec4 world = modelMatrix * vec4(p, 1.0);
    vPositionW = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const packFragmentShader = /* glsl */ `
  uniform sampler2D uFront, uBack, uCrinkle;
  uniform float uTime, uCut, uDir, uLid, uFade, uGuide;
  uniform float uCrimpTop, uCrimpBottom, uHolo, uCutV;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  varying float vSide;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // The tear line: fine jagged teeth with a slow wander, riding along the
  // seam where the top crimp meets the flat body — not a clean cut, and not
  // the vertical middle of the pack.
  float jaggedEdge(float u) {
    float cell = floor(u * 90.0);
    float frac = fract(u * 90.0);
    return uCutV + 0.0045 * mix(hash(vec2(cell, 0.0)), hash(vec2(cell + 1.0, 0.0)), frac) + 0.003 * sin(u * 17.0);
  }

  void main() {
    float u = vUv.x;
    float v = vUv.y;

    // Zigzag-cut crimp edges (the heat-sealed teeth at top/bottom).
    float zigzag = abs(fract(u * 30.0) - 0.5) * 2.0;
    if (v > 1.0 - 0.011 * zigzag || v < 0.011 * zigzag) discard;

    float edge = jaggedEdge(u);
    float along = uDir > 0.0 ? u : 1.0 - u;
    float torn = step(along, uCut * 1.04 - 0.02);
    if (uLid < 0.5 && v > edge && torn > 0.5) discard;
    if (uLid > 0.5 && v <= edge) discard;

    bool isFront = vSide > 0.0;
    float fade = uLid > 0.5 ? uFade : 1.0;
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPositionW);

    if (!gl_FrontFacing) {
      // Looking at the bare inside of the wrapper: plain brushed foil.
      N = -N;
      float spec = pow(max(dot(reflect(-V, N), normalize(vec3(-0.4, 0.7, 0.6))), 0.0), 18.0);
      vec3 inside = vec3(0.62, 0.62, 0.68) * (uLid > 0.5 ? 1.0 : 0.45) + spec * 0.6;
      gl_FragColor = vec4(inside * fade, fade);
      return;
    }

    bool crimp = v > 1.0 - uCrimpTop || v < uCrimpBottom;
    float fu = isFront ? u : 1.0 - u;
    vec3 base;
    if (crimp) {
      // Average a few samples across the crimp band so its ribs don't alias.
      float c0 = v > 0.5 ? 1.0 - uCrimpTop : 0.0;
      float c1 = v > 0.5 ? 1.0 : uCrimpBottom;
      base = vec3(0.0);
      for (int i = 1; i <= 5; i++) base += texture2D(uFront, vec2(fu, mix(c0, c1, float(i) / 6.0))).rgb;
      base /= 5.0;
    } else if (isFront) {
      base = texture2D(uFront, vec2(fu, v)).rgb;
    } else {
      base = texture2D(uBack, vec2(1.0 - u, (v - uCrimpBottom) / (1.0 - uCrimpTop - uCrimpBottom))).rgb;
    }

    // Fake bump: sample the crinkle heightmap four times and take the slope.
    vec2 cuv = vUv * vec2(1.2, 2.0);
    float e = 1.5 / 700.0;
    float hx = texture2D(uCrinkle, cuv + vec2(e, 0.0)).r - texture2D(uCrinkle, cuv - vec2(e, 0.0)).r;
    float hy = texture2D(uCrinkle, cuv + vec2(0.0, e)).r - texture2D(uCrinkle, cuv - vec2(0.0, e)).r;
    vec2 slope = vec2(hx, hy) * (crimp ? 0.3 : 1.2);
    N = normalize(N - (vec3(1.0, 0.0, 0.0) * slope.x + vec3(0.0, 1.0, 0.0) * slope.y) * vSide);

    vec3 L = normalize(vec3(-0.5, 0.75, 0.85));
    vec3 L2 = normalize(vec3(0.8, -0.1, 0.6));
    vec3 H = normalize(L + V);
    float ndv = max(dot(N, V), 0.0);
    vec3 R = reflect(-V, N);

    // A cheap "studio": a soft box upper-left, a strip light right, a dim floor.
    float env = 1.0 * exp(-pow((R.x + 0.5) * 2.4, 2.0) - pow((R.y - 0.55) * 1.8, 2.0))
              + 0.6 * exp(-pow((R.x - 0.75) * 5.0, 2.0) - pow(R.y * 1.2, 2.0))
              + 0.1 * smoothstep(-0.2, -0.9, R.y);

    // Holographic shift: strongest where the art reads bright (foil ink).
    float fres = pow(1.0 - ndv, 2.0);
    vec3 holo = 0.5 + 0.5 * cos(6.2832 * ((R.x * 0.9 + R.y * 0.6) + fres * 1.4 + (hx + hy) * 1.5 + u * 0.4 + vec3(0.0, 0.33, 0.67)));
    float lum = dot(base, vec3(0.299, 0.587, 0.114));
    float foilAmount = ((isFront ? 0.12 : 0.05) * uHolo + (crimp ? 0.35 : 0.0) + smoothstep(0.6, 1.0, lum) * 0.3 * uHolo);

    float diff = 0.92 + 0.22 * dot(N, L) + 0.08 * dot(N, L2);
    vec3 col = base * diff;
    col += holo * foilAmount * env * 0.45;
    col += base * env * (0.3 + (crimp ? 0.6 : 0.0));
    col += vec3(1.0, 0.96, 0.88) * pow(max(dot(N, H), 0.0), 90.0) * 0.35;
    col += vec3(0.8, 0.85, 1.0) * fres * 0.06;

    // White fibrous torn lip right along the cut.
    float lip = (uLid < 0.5 ? smoothstep(edge - 0.006, edge, v) : 1.0 - smoothstep(edge, edge + 0.004, v)) * torn;
    col = mix(col, vec3(0.95, 0.94, 1.0) * (0.85 + 0.3 * noise(vec2(u * 400.0, v * 50.0))), lip * 0.85);

    // A glow runs along the seal before tearing; once tearing, it sits ahead
    // of the cut so the gesture reads as "the pack is opening here".
    float line = exp(-pow((v - edge) * 420.0, 2.0));
    float runningGuide = uGuide * smoothstep(0.35, 0.0, abs(fract(uTime * 0.45) * 1.4 - 0.2 - u)) * (1.0 - torn);
    float ahead = uCut > 0.0 ? exp(-pow((along - uCut * 1.04) * 14.0, 2.0)) * (1.0 - torn) : 0.0;
    col += vec3(1.0, 0.92, 0.7) * line * (runningGuide * 0.9 + ahead * 1.4) * (uLid < 0.5 ? 1.0 : 0.6) * step(0.0, vSide);

    gl_FragColor = vec4(col * fade, fade);
  }
`;

export const sparkVertexShader = /* glsl */ `
  attribute vec4 spawn; // xyz = spawn position, w = spawn time
  attribute vec3 velocity;
  attribute float seed;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    float age = uTime - spawn.w;
    float life = 0.5 + seed * 0.7;
    vec3 p = spawn.xyz + velocity * age + vec3(0.0, -2.2, 0.0) * age * age;
    vAlpha = age < 0.0 ? 0.0 : clamp(1.0 - age / life, 0.0, 1.0);
    vSeed = seed;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uPixelRatio * (2.0 + 5.0 * seed) * vAlpha * (6.0 / -mv.z);
  }
`;

export const sparkFragmentShader = /* glsl */ `
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = dot(d, d);
    if (r > 0.25) discard;
    vec3 color = mix(vec3(1.0, 0.85, 0.5), vec3(0.85, 0.9, 1.0), step(0.6, vSeed));
    float k = vAlpha * (1.0 - r * 4.0);
    gl_FragColor = vec4(color * k * 1.3, k);
  }
`;
