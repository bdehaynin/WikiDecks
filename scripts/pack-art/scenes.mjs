/**
 * scripts/pack-art/scenes.mjs
 * ---------------------------------------------------------------------------
 * The flat cut-paper scenes shown in each pack's round window. Everything is
 * drawn for WikiDecks from plain shapes, in one flat colour per sheet, around
 * 0,0 in a window of radius 226 (so the drawing area is -226 to 226).
 *
 * To add a theme: pick five tones of one colour (sky to hero), draw ONE hero
 * shape, and reuse the shared disc and hills. Keep it low on detail: it is
 * seen about 60 px wide in the shop.
 */

const SUN = '#f6d77f';

/** One sheet of paper: a flat shape with the soft shadow of the next layer. */
const sheet = (body) => `<g filter="url(#paper)">${body}</g>`;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const disc = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const box = (x, y, w, h, fill, r = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;

const FAR = 'M-240 92Q-150 32 -40 72T140 54T240 34V240H-240Z';
const MID = 'M-240 138Q-120 98 10 128T240 108V240H-240Z';
const NEAR = 'M-240 190Q-110 158 30 184T240 164V240H-240Z';

/** Disc, two hills, the hero, then the ground in front of its feet. */
function hills({ far, mid, near, sun = SUN, at = [96, -92, 74], behind = '' }, hero) {
  return `${sheet(disc(...at, sun))}${sheet(path(FAR, far))}${behind}${sheet(path(MID, mid))}${hero}${sheet(path(NEAR, near))}`;
}

/** Outline of the Tyrannosaurus in Charles R. Knight's 1928 mural (public domain). */
const T_REX =
  'M27 95C25 101 25 110 28 115C32 121 42 121 47 126C50 129 49 138 53 141C56 144 64 145 68 144C76 142 84 134 92 131C96 130 101 130 105 131C112 133 122 138 129 139C135 140 144 136 150 138C155 139 160 144 163 148C167 155 169 166 173 173C177 179 186 182 189 188C192 192 190 201 193 205C197 212 205 219 212 224C214 225 220 226 220 224C220 220 214 215 213 211C212 209 212 205 214 203C216 201 220 202 223 203C226 204 229 206 230 209C231 213 228 220 230 224C233 230 243 235 244 242C245 252 238 266 237 276C235 292 237 313 235 329C234 337 231 348 227 355C221 365 212 379 202 385C197 388 189 382 184 383C178 384 170 387 166 392C164 395 167 400 169 403C171 406 176 411 180 411C196 412 219 411 235 409C239 408 243 405 245 402C248 397 248 389 252 385C255 383 262 389 264 386C268 381 263 372 266 367C270 359 281 352 285 344C296 318 305 281 315 254C316 251 320 245 323 246C339 252 357 270 373 276C386 281 406 275 418 282C439 295 461 321 478 339C484 345 491 355 495 362C498 367 501 374 501 379C501 382 498 388 495 389C489 391 480 389 474 390C471 391 466 393 464 396C462 399 462 404 464 406C468 410 476 412 481 413C489 414 501 414 509 413C518 412 530 407 538 404C540 403 543 401 543 399C545 391 547 380 545 372C543 366 534 363 532 357C529 348 532 334 528 326C522 313 505 301 498 289C497 287 499 281 502 281C511 281 523 285 532 289C557 300 588 319 613 328C628 334 651 337 667 337C686 337 712 334 730 330C737 328 743 320 750 317C756 315 766 317 772 314C778 311 783 302 787 296C788 294 787 291 786 290C784 288 781 287 778 287C756 285 727 287 705 284C689 281 668 274 653 267C647 264 639 258 634 253C616 236 594 211 575 195C558 181 531 168 513 155C489 138 462 109 437 94C419 82 391 70 370 66C348 62 318 64 296 66C286 67 273 71 263 74C256 76 247 83 240 85C233 86 223 86 216 84C210 82 203 78 200 73C195 66 196 53 192 45C189 38 183 30 177 26C171 21 161 18 153 15C147 13 138 11 132 11C117 12 95 12 81 20C74 24 76 39 71 45C63 56 47 67 38 77C34 82 29 89 27 95Z';

const cloud = (x, y, k, fill) =>
  `<g transform="translate(${x} ${y}) scale(${k})">${sheet(
    path('M-70 30A32 32 0 0 1 -62 -32A46 46 0 0 1 24 -46A38 38 0 0 1 74 30Z', fill),
  )}</g>`;

const palm = (x, y, k, fill) =>
  `<g transform="translate(${x} ${y}) scale(${k})" fill="${fill}"><path d="M-6 90Q-2 30 4 0L14 2Q10 40 10 90Z"/>${[
    -160, -125, -60, -20, 20, 200,
  ]
    .map((a) => `<path d="M8 0Q40 -26 74 4Q40 -6 8 0Z" transform="rotate(${a} 8 0)"/>`)
    .join('')}</g>`;

const twinkle = (x, y, r, fill) => {
  const q = r * 0.2;
  return path(
    `M${x} ${y - r}L${x + q} ${y - q}L${x + r} ${y}L${x + q} ${y + q}L${x} ${y + r}L${x - q} ${y + q}L${x - r} ${y}L${x - q} ${y - q}Z`,
    fill,
  );
};

const star = (x, y, r, fill) => {
  const points = Array.from({ length: 10 }, (_, i) => {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const d = i % 2 ? r * 0.45 : r;
    return `${(x + d * Math.cos(a)).toFixed(1)} ${(y + d * Math.sin(a)).toFixed(1)}`;
  });
  return path(`M${points.join('L')}Z`, fill);
};

/** A round-topped opening, for arches, doors and windows. */
const arch = (x, y, w, h) =>
  `M${x} ${y + h}V${y + w / 2}A${w / 2} ${w / 2} 0 0 1 ${x + w} ${y + w / 2}V${y + h}Z`;

const skyline = (tops, y0, fill) => {
  const w = 480 / tops.length;
  return sheet(
    path(`M-240 240${tops.map((y, i) => `V${y0 - y}H${-240 + (i + 1) * w}`).join('')}V240Z`, fill),
  );
};

export const THEME_SCENES = {
  dinosaurs: {
    lines: ['Dinosaurs'],
    tones: ['#86c08a', '#4f9d6b', '#0f4d36'],
    sky: '#e3f1dc',
    draw: () =>
      hills(
        {
          far: '#bfe0b0',
          mid: '#86c08a',
          near: '#4f9d6b',
          at: [78, -100, 84],
          behind:
            palm(-176, 14, 0.8, '#6fb07a') +
            palm(178, -4, 0.9, '#6fb07a') +
            path(
              'M-60 -178Q-30 -196 -14 -172Q10 -200 44 -182Q14 -178 -2 -158L-16 -146L-22 -160Q-40 -176 -60 -178Z',
              '#0f4d36',
            ),
        },
        `<g transform="translate(-206 -106) scale(.6)">${sheet(path(T_REX, '#0f4d36'))}</g>${disc(-150, -76, 4.5, '#fff')}`,
      ),
  },
  space: {
    lines: ['Space'],
    tones: ['#949be0', '#5a60bd', '#262a6e'],
    sky: '#e7e8fa',
    draw: () => {
      const ring =
        'M-104 0a104 25 0 1 0 208 0a104 25 0 1 0 -208 0ZM-86 -3a86 15 0 1 1 172 0a86 15 0 1 1 -172 0Z';
      const planet = `<g transform="translate(92 -104) rotate(-18)">${sheet(disc(0, 0, 60, SUN))}${path(ring, '#7d83d6', 'fill-rule="evenodd"')}${path('M-60 0A60 60 0 0 1 60 0Z', SUN)}</g>`;
      const rocket = `<g transform="translate(-62 14) rotate(20) scale(.84)">${sheet(
        path('M-26 122Q0 250 26 122Z', SUN) +
          path('M-44 90L-98 170Q-100 104 -56 34ZM44 90L98 170Q100 104 56 34Z', '#5a60bd') +
          path('M0 -190C70 -120 78 20 44 132H-44C-78 20 -70 -120 0 -190Z', '#262a6e'),
      )}${disc(0, -40, 27, '#fff')}</g>`;
      const stars = [
        [-150, -60, 19],
        [-40, -190, 14],
        [10, -120, 11],
        [170, -20, 16],
        [-110, -140, 11],
        [60, 0, 13],
      ]
        .map(([x, y, r]) => twinkle(x, y, r, '#7d83d6'))
        .join('');
      return `${stars}${planet}${sheet(path(FAR, '#c9cdf2'))}${sheet(path(MID, '#949be0'))}${rocket}${sheet(path(NEAR, '#5a60bd'))}`;
    },
  },
  volcanoes: {
    lines: ['Volcanoes'],
    tones: ['#ef9a76', '#d1573b', '#7a1f17'],
    sky: '#fde8dd',
    draw: () =>
      hills(
        {
          far: '#f8cdb4',
          mid: '#ef9a76',
          near: '#d1573b',
          at: [104, -76, 76],
          behind: sheet(
            disc(-56, -140, 37, '#e9b9a6') +
              disc(-6, -160, 47, '#e9b9a6') +
              disc(41, -132, 32, '#e9b9a6') +
              disc(-6, -118, 32, '#e9b9a6'),
          ),
        },
        `${sheet(path('M-226 226Q-104 96 -56 -84H52Q100 96 222 226Z', '#7a1f17'))}${path('M-56 -84H52Q64 -42 78 -4Q56 26 42 -14Q28 -40 20 26Q8 88 -8 26Q-16 -36 -32 -4Q-52 26 -80 -14Q-66 -48 -56 -84Z', '#ef7a45')}${disc(-92, -96, 8, '#ef7a45')}${disc(82, -108, 9, '#ef7a45')}${disc(-120, -50, 6, '#ef7a45')}${palm(-168, 96, 0.75, '#5c1610')}${palm(172, 88, 0.75, '#5c1610')}`,
      ),
  },
  'ancient-egypt': {
    lines: ['Ancient', 'Egypt'],
    tones: ['#e9c67c', '#cf9a45', '#8a4b16'],
    sky: '#fcf2dc',
    draw: () =>
      hills(
        {
          far: '#f6e3b4',
          mid: '#e9c67c',
          near: '#dba64e',
          sun: '#f3c766',
          at: [92, -112, 70],
          behind: palm(178, 6, 0.8, '#b98a35'),
        },
        `${sheet(path('M-30 200L116 -34L262 200Z', '#cf9a45') + path('M116 -34L262 200H158Z', '#b57c2f'))}${sheet(path('M-250 220L-66 -100L118 220Z', '#8a4b16') + path('M-66 -100L118 220H-6Z', '#6a3710'))}`,
      ),
  },
  'ancient-rome': {
    lines: ['Ancient', 'Rome'],
    tones: ['#e5a27e', '#cf5a42', '#8c2a1c'],
    sky: '#fbe9dc',
    draw: () => {
      const row = (y, h, xs) => xs.map((x) => path(arch(x, y, 34, h), '#f3c4a4')).join('');
      return hills(
        { far: '#f3d0b5', mid: '#e5a27e', near: '#cf6d4c', at: [104, -108, 70] },
        `${sheet(path('M-180 200V-96H-10V-78H36V-40H78V6H186V200Z', '#8c2a1c'))}${row(-66, 62, [-160, -106, -52])}${row(28, 62, [-160, -106, -52, 2, 56, 110])}${row(114, 80, [-160, -106, -52, 2, 56, 110])}${box(-180, 8, 366, 8, '#b5472f')}${box(-180, 100, 366, 8, '#b5472f')}`,
      );
    },
  },
  'greek-mythology': {
    lines: ['Greek', 'Mythology'],
    tones: ['#9cc7ec', '#4a8dd0', '#17508f'],
    sky: '#e3f0fb',
    draw: () => {
      const columns = [-124, -66, -8, 50, 98].map((x) => box(x, -22, 28, 146, '#fff')).join('');
      return hills(
        { far: '#bcdaf3', mid: '#84b7e6', near: '#3d82c9', at: [104, -118, 62] },
        `${sheet(path('M-168 -46L0 -138L168 -46Z', '#17508f') + box(-150, -50, 300, 28, '#17508f'))}${sheet(box(-132, -24, 264, 150, '#2c68ab'))}${columns}${sheet(box(-150, 122, 300, 22, '#17508f') + box(-172, 142, 344, 60, '#17508f'))}`,
      );
    },
  },
  superheroes: {
    lines: ['Superheroes'],
    tones: ['#8fa8f0', '#4668d6', '#1f3a94'],
    sky: '#e4ebfd',
    draw: () =>
      `${sheet(disc(0, -62, 122, SUN))}${skyline([70, 130, 96, 160, 60, 40, 110, 170, 120, 84], 130, '#b9c9f6')}${skyline([90, 50, 120, 80, 40, 60, 40, 130, 70, 104], 176, '#7d99ea')}${sheet(path('M-30 -76Q-84 40 -118 128Q-60 108 0 130T118 124Q84 40 30 -76Z', '#d9443f'))}${sheet(path('M-44 -72Q0 -92 44 -72L34 40L38 176H8L0 78L-8 176H-38L-34 40Z', '#1f3a94') + disc(0, -112, 30, '#1f3a94'))}${path('M-46 -74Q0 -50 46 -74L62 -28Q0 4 -62 -28Z', '#d9443f')}${sheet(box(-240, 170, 480, 80, '#3f62cf'))}`,
  },
  'video-games': {
    lines: ['Video', 'Games'],
    tones: ['#b09bf0', '#7a58dc', '#45279f'],
    sky: '#ece6fc',
    draw: () =>
      `${sheet(box(56, -164, 96, 96, SUN))}${skyline([40, 40, 80, 80, 120, 80, 40, 40, 80, 120, 120, 80], 112, '#cdbff6')}${skyline([80, 40, 40, 0, 0, 40, 40, 0, 0, 40, 80, 80], 150, '#a48cec')}<g transform="translate(0 20) rotate(-8)">${sheet(path('M-96 -72H96C150 -72 176 12 176 66C176 112 128 116 104 78L84 48H-84L-104 78C-128 116 -176 112 -176 66C-176 12 -150 -72 -96 -72Z', '#45279f'))}${path('M-106 -46H-82V-24H-60V0H-82V22H-106V0H-128V-24H-106Z', '#fff')}${disc(70, -2, 14, SUN)}${disc(104, -34, 14, '#ee6fb4')}</g>${skyline([30, 30, 0, 0, 0, 0, 0, 0, 0, 30, 30, 60], 190, '#7a58dc')}`,
  },
  'big-cats': {
    lines: ['Big Cats'],
    tones: ['#f0bd66', '#dc8a2c', '#9a4a0c'],
    sky: '#fdf0d8',
    draw: () => {
      const mane = Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI) / 6;
        return disc(
          +(104 * Math.cos(a)).toFixed(1),
          +(104 * Math.sin(a)).toFixed(1),
          40,
          '#9a4a0c',
        );
      }).join('');
      return hills(
        { far: '#f8dca4', mid: '#eebb6a', near: '#d98a2f', at: [128, -124, 54] },
        `<g transform="translate(0 16)">${sheet(mane + disc(0, 0, 112, '#9a4a0c'))}${sheet(disc(-62, -66, 26, '#e8a040') + disc(62, -66, 26, '#e8a040') + path('M-84 -14C-84 -76 -44 -90 0 -90S84 -76 84 -14C84 50 44 88 0 88S-84 50 -84 -14Z', '#e8a040'))}${path('M-46 42C-46 10 -22 6 0 6S46 10 46 42S20 84 0 84S-46 74 -46 42Z', '#fdf0d8')}${path('M-22 10H22L0 36Z', '#5c2a05')}${path('M0 34V50M0 50Q-12 64 -26 56M0 50Q12 64 26 56', 'none', 'stroke="#5c2a05" stroke-width="6" stroke-linecap="round"')}${disc(-38, -22, 10, '#5c2a05')}${disc(38, -22, 10, '#5c2a05')}</g>`,
      );
    },
  },
  'robots-ai': {
    lines: ['Robots', '& AI'],
    tones: ['#84cec4', '#2f9a8e', '#0c5a54'],
    sky: '#def3f0',
    draw: () =>
      `${sheet(disc(108, -98, 66, SUN))}${sheet(path(FAR, '#b3e0da'))}${sheet(path(MID, '#74c2b8'))}${sheet(box(-5, -158, 10, 50, '#0c5a54') + disc(0, -162, 16, SUN) + box(-134, -58, 268, 66, '#2f9a8e', 20) + box(-108, -112, 216, 172, '#0c5a54', 44))}${box(-78, -76, 156, 76, '#def3f0', 38)}${disc(-36, -38, 19, '#0c5a54')}${disc(36, -38, 19, '#0c5a54')}${box(-34, 24, 68, 12, '#74c2b8', 6)}${sheet(box(-28, 58, 56, 40, '#2f9a8e') + path('M-140 240V152Q-140 88 -76 88H76Q140 88 140 152V240Z', '#0c5a54'))}${disc(0, 136, 18, SUN)}${sheet(path(NEAR, '#2f9a8e'))}`,
  },
  'olympic-games': {
    lines: ['Olympic', 'Games'],
    tones: ['#86c3ea', '#2f88c8', '#0c4d8b'],
    sky: '#e2f1fb',
    draw: () =>
      hills(
        { far: '#b7dcf4', mid: '#76b9e6', near: '#2f88c8', sun: '#f8e4a6', at: [0, -70, 126] },
        `${sheet(path('M0 -186C22 -138 74 -118 66 -62C60 -22 34 -8 0 -8S-62 -24 -66 -64C-70 -98 -44 -108 -38 -136C-18 -128 -14 -112 -12 -98C4 -122 8 -150 0 -186Z', '#ee6a3a'))}${path('M2 -96C14 -70 34 -62 30 -38C27 -20 14 -12 0 -12S-28 -20 -30 -40C-31 -60 -6 -66 2 -96Z', SUN)}${sheet(path('M-56 14H56L22 210H-22Z', '#0c4d8b') + box(-72, -14, 144, 32, '#0c4d8b', 14))}${box(-42, 44, 84, 9, SUN)}`,
      ),
  },
  'cold-war-spies': {
    lines: ['Cold War', '& Spies'],
    tones: ['#a5b1bf', '#5f7186', '#2b3746'],
    sky: '#e6ebf0',
    draw: () =>
      `${sheet(disc(0, -66, 132, SUN))}${skyline([60, 110, 80, 140, 100, 70, 90, 150, 110, 70], 120, '#c3ccd6')}${skyline([80, 40, 100, 60, 90, 60, 110, 70, 50, 90], 170, '#93a1b1')}${sheet(path('M-38 -40H38V50H-38Z', '#46566a') + path('M-54 -66H54V-20Q46 38 0 44Q-46 38 -54 -20Z', '#46566a'))}${sheet(path('M-172 240Q-168 96 -58 46L0 104L58 46Q168 96 172 240Z', '#2b3746') + path('M-66 0L-16 96L-62 130L-92 38ZM66 0L16 96L62 130L92 38Z', '#1f2935'))}${sheet(path('M-68 -76C-66 -140 -46 -168 -22 -160Q0 -148 22 -160C46 -168 66 -140 68 -76Z', '#2b3746') + path('M-128 -66Q0 -112 128 -66Q92 -36 0 -38T-128 -66Z', '#2b3746'))}${path('M-68 -84Q0 -108 68 -84L69 -68Q0 -92 -69 -68Z', '#d1483f')}`,
  },
  'horror-films': {
    lines: ['Horror', 'Films'],
    tones: ['#a98bda', '#6b43ab', '#3d1c6e'],
    sky: '#ebe3f7',
    draw: () => {
      const bat = (x, y, k) =>
        `<g transform="translate(${x} ${y}) scale(${k})">${path('M0 -10L8 -20L12 -6Q40 -34 74 -14Q56 -8 54 12Q38 0 28 14Q14 8 0 26Q-14 8 -28 14Q-38 0 -54 12Q-56 -8 -74 -14Q-40 -34 -12 -6L-8 -20Z', '#3d1c6e')}</g>`;
      return `${sheet(disc(62, -84, 104, SUN))}${sheet(path(FAR, '#cdb9ea'))}${sheet(path('M-240 150Q-60 40 40 66T240 150V240H-240Z', '#9a78cf'))}${sheet(path('M-86 96V-30H-104L-52 -122L-4 -40V-46L44 -92L98 -34H84V96Z', '#3d1c6e') + box(52, -104, 18, 44, '#3d1c6e'))}${path(arch(-68, -28, 34, 48), SUN)}${box(18, -22, 34, 36, SUN)}${path(arch(-18, 34, 40, 62), SUN)}${bat(-128, -96, 0.62)}${bat(140, -22, 0.5)}${sheet(path(NEAR, '#6b43ab'))}`;
    },
  },
};

const FLAKES = [
  [-140, -70, 9],
  [-70, -150, 8],
  [150, -20, 8],
  [-170, 10, 7],
  [20, -190, 7],
  [110, 30, 7],
];
const snow = FLAKES.map(([x, y, r]) => disc(x, y, r, '#fff')).join('');

/** One scene per month of the year; the year is in the caption, not on the art. */
export const MONTH_SCENES = [
  {
    lines: ['January'],
    tones: ['#9cc7ee', '#4b8fd4', '#1d4f94'],
    sky: '#d3e6f8',
    draw: () =>
      hills(
        { far: '#a9cdf0', mid: '#7fb1e4', near: '#fff', at: [112, -108, 58] },
        `${snow}${sheet(path('M-52 40L-128 -10M52 40L128 -10', 'none', 'stroke="#1d4f94" stroke-width="10" stroke-linecap="round"') + disc(0, 112, 92, '#fff'))}${sheet(disc(0, -26, 64, '#fff'))}${path('M-56 16Q0 52 56 16L60 38Q0 76 -60 38Z', '#d9504c')}${sheet(box(-66, -86, 132, 16, '#1d4f94', 8) + box(-42, -150, 84, 70, '#1d4f94', 6))}${disc(-22, -36, 8, '#1d4f94')}${disc(22, -36, 8, '#1d4f94')}${path('M-4 -24L46 -10L-4 -4Z', '#ee8a3a')}${disc(0, 84, 8, '#1d4f94')}${disc(0, 118, 8, '#1d4f94')}`,
      ),
  },
  {
    lines: ['February'],
    tones: ['#f4a3b9', '#d95a80', '#a3244f'],
    sky: '#fde6ec',
    draw: () =>
      hills(
        { far: '#f9c6d4', mid: '#f093ad', near: '#d95a80', at: [128, -120, 50] },
        `${cloud(-142, -96, 0.62, '#fff')}${cloud(146, 0, 0.5, '#fff')}${sheet(path('M-32 58L-20 96M32 58L20 96', 'none', 'stroke="#7a1a3a" stroke-width="6"') + path('M0 66C-52 22 -118 -26 -118 -90C-118 -140 -82 -166 -50 -166C-26 -166 -8 -152 0 -134C8 -152 26 -166 50 -166C82 -166 118 -140 118 -90C118 -26 52 22 0 66Z', '#a3244f'))}${path('M0 66C-20 22 -42 -30 -42 -92C-42 -130 -22 -148 0 -134C22 -148 42 -130 42 -92C42 -30 20 22 0 66Z', '#d95a80')}${sheet(box(-28, 94, 56, 42, '#7a1a3a', 8))}`,
      ),
  },
  {
    lines: ['March'],
    tones: ['#a4d38d', '#4fa35c', '#1c6b3f'],
    sky: '#e8f5da',
    draw: () =>
      hills(
        { far: '#cde8b0', mid: '#97cd86', near: '#7a5236', at: [104, -106, 66] },
        `${sheet(path('M0 200Q8 90 0 -10', 'none', 'stroke="#1c6b3f" stroke-width="18" stroke-linecap="round"') + path('M0 34C-10 -56 -90 -86 -164 -70C-150 6 -76 56 0 34Z', '#1c6b3f') + path('M0 -4C-6 -96 60 -142 134 -138C142 -56 82 6 0 -4Z', '#3f9c56'))}`,
      ),
  },
  {
    lines: ['April'],
    tones: ['#8ccddb', '#2f93ad', '#0f5a70'],
    sky: '#ddf0f5',
    draw: () => {
      const drops = [
        [-160, 0],
        [-176, 70],
        [158, 10],
        [176, 76],
        [-130, 100],
        [132, 104],
      ]
        .map(([x, y]) => path(`M${x} ${y - 22}q16 24 0 34q-16 -10 0 -34Z`, '#2f93ad'))
        .join('');
      return hills(
        { far: '#b5dfe9', mid: '#83c7d6', near: '#2f93ad', at: [118, -118, 56] },
        `${cloud(-96, -128, 0.9, '#fff')}${drops}${sheet(path('M0 0V142Q0 172 -28 172T-56 146', 'none', 'stroke="#0f5a70" stroke-width="13" stroke-linecap="round"') + path('M-150 40C-146 -50 -84 -104 0 -104S146 -50 150 40Q126 12 100 40Q76 12 50 40Q26 12 0 40Q-26 12 -50 40Q-76 12 -100 40Q-126 12 -150 40Z', '#0f5a70'))}${path('M-50 40C-48 -40 -26 -92 0 -104C26 -92 48 -40 50 40Q26 12 0 40Q-26 12 -50 40Z', '#ee93b8')}`,
      );
    },
  },
  {
    lines: ['May'],
    tones: ['#eaa0c8', '#c04e96', '#8a2466'],
    sky: '#fbe6f2',
    draw: () => {
      const petals = Array.from(
        { length: 8 },
        (_, i) =>
          `<ellipse cx="0" cy="-66" rx="30" ry="50" transform="rotate(${i * 45})" fill="${i % 2 ? '#b8428c' : '#8a2466'}"/>`,
      ).join('');
      return hills(
        { far: '#f4c5de', mid: '#a9d69a', near: '#5fab68', at: [130, -122, 48] },
        `${sheet(path('M0 210Q10 120 0 0', 'none', 'stroke="#2f7d46" stroke-width="16"') + path('M4 170C20 110 76 92 122 100C112 150 64 182 4 170ZM4 190C-16 136 -66 118 -112 124C-100 176 -52 204 4 190Z', '#2f7d46'))}<g transform="translate(0 -46)">${sheet(petals)}${disc(0, 0, 34, SUN)}</g>`,
      );
    },
  },
  {
    lines: ['June'],
    tones: ['#f8cf6a', '#ee9a2c', '#a65306'],
    sky: '#fdf1cf',
    draw: () => {
      const rays = Array.from(
        { length: 12 },
        (_, i) =>
          `<path d="M-17 -112L0 -164L17 -112Z" transform="rotate(${i * 30})" fill="#ee8a2c"/>`,
      ).join('');
      return `<g transform="translate(0 -14)">${sheet(rays)}${sheet(disc(0, 0, 98, '#f6b93b'))}</g>${sheet(path(FAR, '#cfe3a0'))}${sheet(path(MID, '#9cc56a'))}${sheet(path(NEAR, '#5f9a45'))}`;
    },
  },
  {
    lines: ['July'],
    tones: ['#84d2c7', '#26998c', '#0a5d57'],
    sky: '#fdeedd',
    draw: () => {
      const leaf = (turn, flip, fill) =>
        path(
          'M0 0C30 -46 92 -52 134 2C102 -14 82 -10 70 4C54 -10 30 -8 0 0Z',
          fill,
          `transform="rotate(${turn}) scale(${flip} 1)"`,
        );
      return `${sheet(disc(-84, -72, 82, '#f5a04c'))}${sheet(path('M-240 66Q-180 52 -120 66T0 66T120 66T240 66V240H-240Z', '#8ad6cc'))}${sheet(path('M20 160Q64 40 34 -84L56 -88Q100 40 74 160Z', '#8a5a34'))}<g transform="translate(46 -88)">${sheet(leaf(28, 1, '#0a5d57') + leaf(-28, -1, '#0a5d57') + leaf(-22, 1, '#178a7e') + leaf(22, -1, '#178a7e') + leaf(-68, 1, '#0a5d57'))}</g>${sheet(path('M-110 176Q40 88 200 176Z', '#f0cf8a'))}${sheet(path('M-240 158Q-180 142 -120 158T0 158T120 158T240 158V240H-240Z', '#35aea2'))}`;
    },
  },
  {
    lines: ['August'],
    tones: ['#86c8ea', '#2f86c9', '#0e4a8f'],
    sky: '#e0f1fb',
    draw: () => {
      const wave = (y, shift) =>
        `M${-300 + shift} ${y}q30 -34 60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0t60 0V260H-300Z`;
      return `${sheet(disc(104, -106, 68, SUN))}${sheet(path(wave(96, 0), '#a8dbea'))}${sheet(path('M-4 -168V84H-12V-168Z', '#7a4a26') + path('M4 -160Q104 -50 112 64H4Z', '#fff') + path('M-20 -126Q-92 -26 -104 64H-20Z', '#ee6a4a'))}${sheet(path('M-136 82H136Q112 150 72 156H-84Q-120 146 -136 82Z', '#0e4a8f'))}${sheet(path(wave(142, 24), '#4aa7da'))}${sheet(path(wave(188, 0), '#2277bb'))}`;
    },
  },
  {
    lines: ['September'],
    tones: ['#f0b070', '#d9692b', '#85390d'],
    sky: '#fdebd6',
    draw: () => {
      const leaves = [
        [-150, 40, 20],
        [140, 58, -30],
        [-120, 118, 70],
      ]
        .map(([x, y, a]) =>
          path(
            'M0 -18Q16 0 0 18Q-16 0 0 -18Z',
            '#d9692b',
            `transform="translate(${x} ${y}) rotate(${a})"`,
          ),
        )
        .join('');
      return hills(
        { far: '#f7cfa2', mid: '#eba964', near: '#a9713a', at: [124, -112, 54] },
        `${sheet(path('M-16 210Q-6 90 -12 0H12Q6 90 20 210Z', '#6b3a1c'))}${sheet(disc(-62, -14, 66, '#d9692b') + disc(64, -8, 62, '#d9692b') + disc(0, -78, 80, '#d9692b') + disc(0, 0, 60, '#d9692b'))}${disc(-34, -66, 40, '#ea8f42')}${disc(40, -28, 28, '#ea8f42')}${leaves}`,
      );
    },
  },
  {
    lines: ['October'],
    tones: ['#f2a45e', '#dd6a18', '#933a08'],
    sky: '#efe4f6',
    draw: () => {
      const rib = (x, rx, fill) => `<ellipse cx="${x}" cy="62" rx="${rx}" ry="86" fill="${fill}"/>`;
      return hills(
        { far: '#d3bde6', mid: '#a585c9', near: '#6d4a99', at: [84, -112, 72] },
        `${sheet(path('M-14 -10Q-14 -56 -44 -72L-20 -92Q18 -66 18 -10Z', '#4f7a35'))}${sheet(rib(-84, 62, '#c9560f') + rib(84, 62, '#c9560f'))}${rib(-44, 58, '#e06f1a')}${rib(44, 58, '#e06f1a')}${rib(0, 46, '#f28a33')}`,
      );
    },
  },
  {
    lines: ['November'],
    tones: ['#d9b088', '#a87446', '#57331d'],
    sky: '#f6ebdf',
    draw: () =>
      hills(
        { far: '#e6cfb4', mid: '#cda57c', near: '#9a6a45', at: [116, -110, 58] },
        `<g transform="translate(-6 4) rotate(12)">${sheet(path('M-8 -104Q-10 -142 14 -162L30 -148Q12 -132 12 -104Z', '#57331d') + path('M-88 -26H88C88 60 44 118 0 146C-44 118 -88 60 -88 -26Z', '#b5713a'))}${path('M-58 -20C-56 40 -34 82 -10 104C-26 66 -34 30 -34 -20Z', '#cf8f55')}${sheet(path('M-110 -20C-112 -84 -56 -112 0 -112S112 -84 110 -20Q110 -8 96 -8H-96Q-110 -8 -110 -20Z', '#57331d'))}</g>`,
      ),
  },
  {
    lines: ['December'],
    tones: ['#8cc4ab', '#2c8557', '#0e4d30'],
    sky: '#dcebe6',
    draw: () =>
      hills(
        { far: '#b4d6cb', mid: '#86bba9', near: '#fff', at: [120, -108, 54] },
        `${snow}${sheet(box(-16, 130, 32, 70, '#6b3a1c'))}${sheet(path('M0 -20L122 146H-122Z', '#0e4d30'))}${sheet(path('M0 -82L96 60H-96Z', '#17683f'))}${sheet(path('M0 -140L70 -24H-70Z', '#24804f'))}${sheet(star(0, -146, 32, SUN))}${disc(-30, 26, 10, '#d9504c')}${disc(34, 100, 10, '#d9504c')}${disc(-52, 114, 10, SUN)}${disc(24, -44, 9, '#d9504c')}`,
      ),
  },
];

/** PRO: the same hills in black, with the gold WikiDecks piece rising over them. */
export const proScene = (piece) =>
  `${piece}${sheet(path(FAR, '#34343c'))}${sheet(path(MID, '#26262c'))}${sheet(path(NEAR, '#18181c'))}`;

/** The backs: the hills and disc alone, since the hero belongs to the front. */
export const emptyScene = ({ tones: [light, mid, dark] }) =>
  hills({ far: light, mid, near: dark, at: [60, -60, 80] }, '');
