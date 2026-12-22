/**
 * scripts/pack-art/corners.mjs
 * ---------------------------------------------------------------------------
 * What grows out of a pack's two top corners: the part that makes each theme
 * its own. Flat paper shapes in the pack's three tones (light, mid, dark) with
 * a touch of gold. Drawn for the left corner and mirrored, unless the theme
 * wants two different sides.
 *
 * Stay in x 0-116 and y 96-330: the wordmark starts at 132, and
 * render-covers.mjs cuts the rest off.
 */

const GOLD = 'url(#gold)';
const sheet = (body) => `<g filter="url(#paper)">${body}</g>`;
const at = (x, y, turn, k, body) =>
  `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${k})">${body}</g>`;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const line = (d, stroke, width) =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const disc = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const mirrored = (body) => `${body}<g transform="translate(600 0) scale(-1 1)">${body}</g>`;

function spikes(points, outer, inner) {
  const all = Array.from({ length: points * 2 }, (_, i) => {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    return `${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;
  });
  return `M${all.join('L')}Z`;
}
const spark = (x, y, r, fill = GOLD) => at(x, y, 0, 1, path(spikes(4, r, r * 0.3), fill));
const dots = (list, fill = GOLD) => list.map(([x, y, r]) => disc(x, y, r, fill)).join('');

const LEAF = 'M-44 44C-54 -14 -10 -50 46 -48C50 10 14 52 -44 44Z';
const leaf = (x, y, turn, k, fill) =>
  at(
    x,
    y,
    turn,
    k,
    sheet(path(LEAF, fill)) +
      `<g opacity=".4">${line('M-40 40L26 -28M-22 22V-14M-22 22H14M4 -5V-30M4 -5H30', '#fff', 5)}</g>`,
  );

/** A stem with leaves on both sides, growing up from the origin. */
function branch(count, step, [rx, ry], turn, fill, stem) {
  const leaves = Array.from({ length: count }, (_, i) => {
    const y = -step * (i + 0.6);
    const k = 1 - (i / count) * 0.35;
    return [-1, 1]
      .map(
        (side) =>
          `<ellipse cx="${side * rx * 0.86 * k}" cy="0" rx="${rx * k}" ry="${ry * k}" transform="translate(0 ${y}) rotate(${-side * turn})"/>`,
      )
      .join('');
  }).join('');
  return `${line(`M0 0V${-step * count}`, stem, 6)}${sheet(`<g fill="${fill}">${leaves}<ellipse cx="0" cy="${-step * count - rx * 0.4}" rx="${ry * 0.7}" ry="${rx * 0.7}"/></g>`)}`;
}

const puff = (list, fill) => sheet(list.map(([x, y, r]) => disc(x, y, r, fill)).join(''));

const HEART =
  'M0 44C-34 16 -50 -2 -50 -22C-50 -40 -36 -48 -24 -48C-12 -48 -4 -42 0 -32C4 -42 12 -48 24 -48C36 -48 50 -40 50 -22C50 -2 34 16 0 44Z';
const BAT =
  'M0 -10L8 -20L12 -6Q40 -34 74 -14Q56 -8 54 12Q38 0 28 14Q14 8 0 26Q-14 8 -28 14Q-38 0 -54 12Q-56 -8 -74 -14Q-40 -34 -12 -6L-8 -20Z';
const BOLT = 'M10 -50L-30 8H-4L-14 50L30 -12H4Z';

const flower = (x, y, k, petals, fill, heart) =>
  at(
    x,
    y,
    0,
    k,
    sheet(
      Array.from(
        { length: petals },
        (_, i) =>
          `<ellipse cx="0" cy="-34" rx="19" ry="30" transform="rotate(${(i * 360) / petals})" fill="${fill}"/>`,
      ).join(''),
    ) + disc(0, 0, 16, heart),
  );

const snowflake = (x, y, k, stroke) =>
  at(
    x,
    y,
    0,
    k,
    [0, 60, 120]
      .map(
        (a) =>
          `<g transform="rotate(${a})">${line('M0 -50V50M-14 -42L0 -28L14 -42M-14 42L0 28L14 42', stroke, 9)}</g>`,
      )
      .join(''),
  );

export const CORNERS = {
  dinosaurs: ([light, mid, dark]) =>
    mirrored(
      leaf(34, 300, 64, 1.3, light) + leaf(44, 226, 40, 1.4, mid) + leaf(34, 146, 6, 1.36, dark),
    ),
  space: ([light, mid, dark]) =>
    `${sheet(disc(6, 196, 92, mid))}<g fill="${dark}" opacity=".5">${disc(50, 168, 15, dark)}${disc(26, 236, 11, dark)}${disc(18, 136, 9, dark)}</g>
    ${at(6, 196, -20, 1, line('M-132 0A132 30 0 0 0 118 13', GOLD, 11))}${spark(84, 318, 15, light)}${spark(34, 330, 9, mid)}
    ${at(552, 232, 0, 1.25, sheet(path('M18 -44A46 46 0 1 0 44 22A38 38 0 1 1 18 -44Z', light)))}${spark(568, 226, 17)}${spark(538, 134, 17, mid)}${spark(576, 326, 11, mid)}${spark(496, 262, 9, light)}`,
  volcanoes: ([light, mid, dark]) =>
    mirrored(
      `${puff(
        [
          [0, 300, 46],
          [50, 262, 34],
          [14, 250, 40],
        ],
        light,
      )}${puff(
        [
          [0, 236, 54],
          [58, 206, 38],
        ],
        mid,
      )}${puff(
        [
          [0, 130, 70],
          [62, 120, 46],
          [30, 176, 46],
        ],
        dark,
      )}${dots([
        [112, 236, 8],
        [92, 302, 6],
        [66, 326, 5],
      ])}`,
    ),
  'ancient-egypt': ([light, mid, dark]) => {
    const papyrus = (x, y, turn, k, fill) =>
      at(
        x,
        y,
        turn,
        k,
        `${line('M0 60V0', dark, 7)}${sheet(path('M0 6L-50 -52Q0 -84 50 -52Z', fill))}${line('M0 0L-24 -58M0 0V-64M0 0L24 -58', '#fff', 3.5)}${line('M-50 -52Q0 -84 50 -52', GOLD, 7)}`,
      );
    return mirrored(
      papyrus(14, 312, 62, 0.95, light) +
        papyrus(10, 238, 52, 1.12, mid) +
        papyrus(14, 180, 28, 1.12, dark),
    );
  },
  'ancient-rome': ([, mid, dark]) =>
    mirrored(
      `${sheet(path('M46 60H104V262L75 236L46 262Z', mid))}${line('M52 60V244M98 60V244', GOLD, 4)}${sheet(path('M-10 60H64V326L27 292L-10 326Z', dark))}${line('M56 60V306L27 280L-4 306', GOLD, 5)}
      ${at(27, 190, 0, 1, path(spikes(5, 24, 10), GOLD))}${line('M10 226H44M16 240H38', GOLD, 5)}`,
    ),
  'greek-mythology': ([light, mid, dark]) =>
    mirrored(
      `${at(66, 292, 14, 0.9, sheet(path(BOLT, GOLD)))}${puff(
        [
          [0, 262, 42],
          [44, 244, 32],
        ],
        light,
      )}${puff(
        [
          [0, 206, 48],
          [56, 196, 38],
        ],
        mid,
      )}${puff(
        [
          [0, 124, 60],
          [58, 120, 44],
          [24, 156, 40],
        ],
        dark,
      )}`,
    ),
  superheroes: ([light, mid, dark]) =>
    mirrored(
      `${at(0, 150, 8, 1, sheet(path(spikes(14, 172, 122), light)))}${at(0, 150, 0, 1, sheet(path(spikes(14, 134, 96), mid)))}${at(0, 150, 10, 1, sheet(path(spikes(14, 96, 66), dark)))}${at(30, 150, 0, 1, path(spikes(5, 30, 13), GOLD))}`,
    ),
  'video-games': ([light, mid, dark]) => {
    const px = (cells, fill) =>
      sheet(
        `<g fill="${fill}">${cells.map(([c, r, w, h]) => `<rect x="${c * 30}" y="${90 + r * 30}" width="${w * 30 + 0.5}" height="${h * 30 + 0.5}"/>`).join('')}</g>`,
      );
    return mirrored(
      `${px(
        [
          [0, 5, 2, 2],
          [2, 3, 1, 2],
          [0, 7, 1, 1],
        ],
        light,
      )}${px(
        [
          [0, 3, 2, 2],
          [2, 1, 1, 2],
        ],
        mid,
      )}${px(
        [
          [0, -1, 3, 2],
          [0, 1, 2, 2],
        ],
        dark,
      )}
      <g fill="${GOLD}"><rect x="96" y="236" width="18" height="18"/><rect x="66" y="288" width="12" height="12"/><rect x="15" y="135" width="30" height="30"/></g>`,
    );
  },
  'big-cats': ([light, mid, dark]) => {
    const stripe = (y, w, h, fill) =>
      sheet(
        path(
          `M-10 ${y - h}Q${w * 0.55} ${y - h * 0.7} ${w} ${y + h * 0.9}Q${w * 0.45} ${y + h * 0.5} -10 ${y + h}Z`,
          fill,
        ),
      );
    return mirrored(
      `${stripe(120, 112, 24, dark)}${stripe(176, 104, 20, mid)}${stripe(226, 92, 18, dark)}${stripe(272, 74, 15, light)}${stripe(312, 52, 12, mid)}${line('M4 148Q58 150 92 178', GOLD, 5)}${line('M4 250Q46 252 72 274', GOLD, 5)}`,
    );
  },
  'robots-ai': ([light, mid, dark]) => {
    const gear = (x, y, r, teeth, fill, hole) =>
      at(
        x,
        y,
        6,
        1,
        `${sheet(
          `<g fill="${fill}">${Array.from({ length: teeth }, (_, i) => `<rect x="${-r * 0.17}" y="${-r * 1.24}" width="${r * 0.34}" height="${r * 0.5}" rx="3" transform="rotate(${(i * 360) / teeth})"/>`).join('')}${disc(0, 0, r, fill)}</g>`,
        )}${disc(0, 0, r * 0.46, '#fff')}<circle r="${r * 0.46}" fill="none" stroke="${hole}" stroke-width="6"/>`,
      );
    return mirrored(
      gear(22, 304, 30, 8, light, GOLD) +
        gear(72, 238, 28, 8, mid, GOLD) +
        gear(20, 152, 66, 10, dark, GOLD),
    );
  },
  'olympic-games': ([light, mid, dark]) =>
    mirrored(
      `${at(66, 330, -8, 1, branch(6, 30, [23, 10], 38, light, mid))}${at(24, 326, 0, 1, branch(6, 36, [28, 12], 38, dark, dark))}${dots(
        [
          [102, 306, 6],
          [84, 118, 6],
          [4, 330, 6],
        ],
      )}`,
    ),
  'cold-war-spies': ([light, mid, dark]) => {
    const file = (x, y, turn, fill, ink) =>
      at(
        x,
        y,
        turn,
        1,
        `${sheet(`<rect x="-62" y="-78" width="124" height="156" rx="5" fill="${fill}"/>`)}<g fill="${ink}"><rect x="-44" y="-52" width="88" height="13"/><rect x="-44" y="-28" width="58" height="13"/><rect x="-44" y="-4" width="88" height="13"/><rect x="-44" y="20" width="70" height="13"/></g>`,
      );
    return mirrored(
      `${file(26, 250, 14, light, '#fff')}${file(24, 158, -10, dark, mid)}${at(44, 204, -14, 1, `<rect x="-38" y="-13" width="76" height="26" fill="none" stroke="#d9504c" stroke-width="5"/><rect x="-26" y="-4" width="52" height="8" fill="#d9504c"/>`)}${line('M84 318L108 294', GOLD, 5)}`,
    );
  },
  'horror-films': ([light, mid, dark]) => {
    const rays = [0, 22, 45, 68, 90].map((a) => {
      const rad = (a * Math.PI) / 180;
      return [Math.cos(rad), Math.sin(rad)];
    });
    const ring = (r) =>
      rays
        .slice(1)
        .map(([c, s], i) => {
          const [pc, ps] = rays[i];
          const m = [(c + pc) * r * 0.42, (s + ps) * r * 0.42];
          return `${i ? '' : `M${pc * r} ${ps * r}`}Q${m[0].toFixed(1)} ${m[1].toFixed(1)} ${(c * r).toFixed(1)} ${(s * r).toFixed(1)}`;
        })
        .join('');
    const web = `${at(0, 88, 0, 1, `${sheet(path(`M0 0H122${ring(122).slice(ring(122).indexOf('Q'))}Z`, dark))}${line(`${rays.map(([c, s]) => `M0 0L${(c * 122).toFixed(1)} ${(s * 122).toFixed(1)}`).join('')}${ring(48)}${ring(86)}`, light, 3)}${line(ring(122), GOLD, 5)}`)}`;
    const spider = `${line('M34 200V262', mid, 3)}${line('M34 276L10 262M34 276L6 280M34 276L12 298M34 276L58 262M34 276L62 280M34 276L56 298', dark, 5)}${disc(34, 278, 15, dark)}`;
    return `${web}${spider}<g transform="translate(600 0) scale(-1 1)">${web}</g>${at(556, 246, -12, 0.62, path(BAT, dark))}${at(510, 296, 10, 0.36, path(BAT, mid))}`;
  },
  january: ([light, mid, dark]) => {
    const ice = (x, w, h, fill) => path(`M${x} 60H${x + w}L${x + w / 2} ${h}Z`, fill);
    return mirrored(
      `${sheet(ice(-14, 50, 262, light) + ice(30, 40, 216, light) + ice(68, 44, 178, light))}${sheet(ice(-26, 42, 200, mid) + ice(10, 38, 186, mid) + ice(46, 34, 152, mid) + ice(80, 36, 128, mid))}${snowflake(38, 296, 0.62, dark)}${snowflake(92, 236, 0.36, GOLD)}`,
    );
  },
  february: ([light, mid, dark]) =>
    mirrored(
      `${at(28, 300, 16, 0.86, sheet(path(HEART, light)))}${at(48, 224, -14, 1.14, sheet(path(HEART, mid)))}${at(18, 142, 12, 1.5, sheet(path(HEART, dark)))}${at(102, 288, 10, 0.24, path(HEART, GOLD))}${at(98, 158, -10, 0.24, path(HEART, GOLD))}`,
    ),
  march: ([light, mid, dark]) => {
    const clover = (x, y, turn, k, fill) =>
      at(
        x,
        y,
        turn,
        k,
        `${line('M0 0Q4 40 22 62', fill, 9)}${sheet([0, 120, 240].map((a) => `<path d="${HEART}" fill="${fill}" transform="rotate(${a}) translate(0 -42) scale(.86)"/>`).join(''))}`,
      );
    return mirrored(
      `${clover(26, 300, 20, 0.58, light)}${clover(56, 222, -16, 0.72, mid)}${clover(16, 148, 14, 0.96, dark)}${dots(
        [
          [96, 298, 6],
          [104, 146, 6],
        ],
      )}`,
    );
  },
  april: ([light, mid, dark]) => {
    const drop = (x, y, k, fill) => at(x, y, 0, k, path('M0 -24Q22 8 0 18Q-22 8 0 -24Z', fill));
    return mirrored(
      `${puff(
        [
          [0, 200, 48],
          [54, 196, 36],
        ],
        light,
      )}${puff(
        [
          [0, 132, 64],
          [62, 130, 46],
          [28, 164, 40],
        ],
        dark,
      )}${drop(20, 276, 1.2, mid)}${drop(58, 262, 1, GOLD)}${drop(92, 248, 0.9, mid)}${drop(42, 324, 0.9, light)}`,
    );
  },
  may: ([light, mid, dark]) =>
    mirrored(
      `${leaf(66, 288, 90, 0.6, '#5fab68')}${leaf(92, 176, 30, 0.5, '#5fab68')}${flower(24, 296, 0.8, 6, light, GOLD)}${flower(54, 224, 0.95, 6, mid, GOLD)}${flower(20, 142, 1.3, 6, dark, GOLD)}`,
    ),
  june: ([light, mid, dark]) => {
    const slice = (x, y, r, rim, flesh) =>
      at(
        x,
        y,
        12,
        r / 60,
        `${sheet(disc(0, 0, 60, rim))}${disc(0, 0, 51, '#fff')}${Array.from({ length: 8 }, (_, i) => `<path d="M0 -7L-15 -41Q0 -52 15 -41Z" fill="${flesh}" stroke="${flesh}" stroke-width="4" stroke-linejoin="round" transform="rotate(${i * 45})"/>`).join('')}`,
      );
    return mirrored(
      `${slice(28, 302, 34, mid, light)}${slice(58, 230, 42, dark, mid)}${slice(12, 146, 74, mid, light)}${leaf(92, 172, 20, 0.42, '#5f9a45')}`,
    );
  },
  july: ([light, mid, dark]) => {
    const frond = (x, y, turn, k, fill) =>
      at(
        x,
        y,
        turn,
        k,
        sheet(
          `${path('M0 0C40 -34 104 -36 150 14L128 6L124 22L104 4L98 24L78 6L70 26L52 8L42 24L28 6Z', fill)}`,
        ),
      );
    return mirrored(
      `${frond(-20, 288, 6, 0.86, light)}${frond(-20, 232, 0, 0.92, mid)}${frond(-20, 192, -14, 0.98, dark)}${frond(-24, 128, 20, 0.98, mid)}${frond(-20, 116, -4, 0.98, dark)}${disc(8, 246, 13, '#8a5a34')}${disc(28, 262, 13, '#8a5a34')}`,
    );
  },
  august: ([light, mid, dark]) => {
    const parasol = (x, y, r, a, b) =>
      at(
        x,
        y,
        10,
        1,
        `${sheet(disc(0, 0, r, a))}${[0, 90, 180, 270].map((t) => `<path d="M0 0L${r} 0A${r} ${r} 0 0 1 ${(r * 0.707).toFixed(1)} ${(r * 0.707).toFixed(1)}Z" fill="${b}" transform="rotate(${t})"/>`).join('')}${disc(0, 0, r * 0.12, GOLD)}`,
      );
    return mirrored(
      `${parasol(4, 156, 86, dark, '#fff')}${at(72, 262, 14, 0.76, sheet(path(spikes(5, 50, 24), GOLD, `stroke="${GOLD}" stroke-width="14" stroke-linejoin="round"`)))}${parasol(14, 304, 34, mid, light)}`,
    );
  },
  september: ([light, mid, dark]) =>
    mirrored(
      `${leaf(36, 304, 80, 0.94, light)}${leaf(60, 232, 24, 1.1, mid)}${leaf(20, 150, 64, 1.5, dark)}${leaf(92, 152, -20, 0.5, light)}${dots(
        [
          [98, 300, 6],
          [6, 246, 6],
        ],
      )}`,
    ),
  october: ([light, mid, dark]) => {
    const violet = '#4c2f73';
    return mirrored(
      `${puff(
        [
          [0, 150, 66],
          [58, 128, 48],
          [40, 176, 34],
        ],
        violet,
      )}${at(48, 234, -14, 0.72, sheet(path(BAT, dark)))}${at(84, 294, 12, 0.4, path(BAT, mid))}${at(24, 316, -8, 0.3, path(BAT, light))}${spark(34, 146, 17)}${spark(78, 116, 9)}`,
    );
  },
  november: ([light, mid, dark]) =>
    mirrored(
      `${at(74, 326, 12, 1, branch(7, 24, [19, 8], 58, light, light))}${at(40, 330, 0, 1, branch(8, 27, [22, 10], 58, mid, mid))}${at(8, 330, -4, 1, branch(8, 29, [24, 11], 58, dark, dark))}${dots([[104, 326, 6]])}`,
    ),
  december: ([light, mid, dark]) => {
    const fir = (x, y, turn, k, fill) =>
      at(
        x,
        y,
        turn,
        k,
        sheet(path('M-26 60L-14 28H-30L-14 -2H-26L0 -56L26 -2H14L30 28H14L26 60Z', fill)),
      );
    const bauble = (x, y, r, fill) =>
      `${line(`M${x} 150V${y - r}`, GOLD, 3)}${sheet(disc(x, y, r, fill))}<rect x="${x - 6}" y="${y - r - 6}" width="12" height="10" rx="2" fill="${GOLD}"/>`;
    return mirrored(
      `${bauble(30, 290, 27, '#d9504c')}${bauble(84, 238, 18, GOLD)}${fir(12, 196, 150, 1.1, light)}${fir(60, 168, 128, 1.1, mid)}${fir(24, 134, 110, 1.4, dark)}${fir(92, 120, 104, 0.6, dark)}`,
    );
  },
  pro: ([light, mid], piece) =>
    [
      [34, 272, 78, -14, light],
      [20, 166, 88, 12, mid],
      [566, 272, 78, 20, light],
      [584, 162, 88, -10, mid],
    ]
      .map(([x, y, s, turn, fill]) =>
        at(x, y, turn, 1, sheet(path(piece(s), fill, `stroke="${GOLD}" stroke-width="4"`))),
      )
      .join(''),
};
