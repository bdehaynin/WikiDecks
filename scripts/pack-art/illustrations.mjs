/**
 * Theme illustrations for the themed booster covers, drawn in a 400x400 box
 * centred on (200, 200). Each one sits inside the cover's round medallion
 * (radius about 178), so keep the important shapes inside that circle.
 *
 * Flat, graphic shapes in one style, with no real logos or characters.
 */

const stars = (count, seed, color = '#fff', max = 2.4) => {
  let s = seed;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const x = 30 + rnd() * 340;
    const y = 30 + rnd() * 340;
    const r = 0.6 + rnd() * max;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${color}" opacity="${(0.35 + rnd() * 0.65).toFixed(2)}"/>`;
  }
  return out;
};

/** Half a laurel wreath: leaves along an arc, each turned along the arc. */
const laurel = (cx, cy, r, color, flip = 1, from = -100, to = 40) => {
  let leaves = '';
  const count = 11;
  for (let i = 0; i < count; i += 1) {
    const deg = from + ((to - from) * i) / (count - 1);
    const a = (deg * Math.PI) / 180;
    const x = cx + flip * Math.cos(a) * r;
    const y = cy - Math.sin(a) * r;
    const rot = -flip * deg + flip * 12;
    leaves += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="9" ry="21" transform="rotate(${rot.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${color}"/>`;
  }
  const start = (from * Math.PI) / 180;
  const end = (to * Math.PI) / 180;
  const stem = `<path d="M${(cx + flip * Math.cos(start) * r).toFixed(1)} ${(cy - Math.sin(start) * r).toFixed(1)} A${r} ${r} 0 0 ${flip > 0 ? 0 : 1} ${(cx + flip * Math.cos(end) * r).toFixed(1)} ${(cy - Math.sin(end) * r).toFixed(1)}" stroke="${color}" stroke-width="4" fill="none"/>`;
  return stem + leaves;
};

export const ILLUSTRATIONS = {
  'ancient-rome': `
    <circle cx="200" cy="170" r="120" fill="#fbbf24" opacity=".18"/>
    <g fill="#f5e6c8">
      <ellipse cx="200" cy="300" rx="150" ry="34" fill="#a16207" opacity=".55"/>
      <path d="M70 290 V170 Q200 120 330 170 V290 Q200 320 70 290Z" fill="#e7d3a8"/>
      <path d="M70 170 Q200 120 330 170 V186 Q200 138 70 186Z" fill="#fff7e0"/>
    </g>
    <g fill="#7c2d12">
      ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M${88 + i * 34} 252 v-26 a11 11 0 0 1 22 0 v26z"/>`).join('')}
      ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M${88 + i * 34} 210 v-18 a11 11 0 0 1 22 0 v18z" opacity=".85"/>`).join('')}
      ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${90 + i * 34}" y="270" width="18" height="16" rx="3" opacity=".7"/>`).join('')}
    </g>
    <path d="M70 260 Q200 230 330 260" stroke="#c2a56a" stroke-width="3" fill="none"/>
    <path d="M70 215 Q200 182 330 215" stroke="#c2a56a" stroke-width="3" fill="none"/>
    <path d="M200 52 l7 14 15 2 -11 10 3 15 -14 -7 -14 7 3 -15 -11 -10 15 -2z" fill="#fde68a"/>
  `,
  dinosaurs: `
    <circle cx="280" cy="120" r="46" fill="#fde68a" opacity=".85"/>
    <path d="M20 330 L120 210 L170 260 L230 190 L380 330Z" fill="#14532d" opacity=".9"/>
    <path d="M230 190 l-12 -22 10 4 4 -14 8 14z" fill="#f97316"/>
    <path d="M60 330 C70 300 90 290 120 288 C150 286 165 260 175 225 C182 196 190 150 205 112 C214 90 234 82 250 92 C262 99 262 112 252 118 C240 124 232 118 228 130 C220 160 222 200 232 232 C240 258 262 272 290 280 C320 288 345 300 360 330 Z" fill="#a3e635"/>
    <path d="M150 330 v-32 h18 v32z M250 330 v-36 h18 v36z" fill="#65a30d"/>
    <circle cx="244" cy="100" r="4" fill="#052e16"/>
    <g fill="#4d7c0f">
      <ellipse cx="200" cy="270" rx="16" ry="7"/><ellipse cx="236" cy="262" rx="14" ry="6"/><ellipse cx="270" cy="280" rx="12" ry="5"/>
    </g>
    <g fill="#166534">
      <path d="M40 330 q8 -60 14 -90 q-30 -6 -40 10 q24 -24 44 -14 q-4 -26 -34 -30 q34 -4 40 22 q16 -24 44 -18 q-30 4 -40 28 q30 -2 40 22 q-28 -18 -44 -12 q-6 36 -6 82z"/>
    </g>
  `,
  superheroes: `
    <g opacity=".5">${Array.from({ length: 18 }, (_, i) => `<path d="M200 200 L${200 + Math.cos((i * 20 * Math.PI) / 180) * 260} ${200 + Math.sin((i * 20 * Math.PI) / 180) * 260} L${200 + Math.cos(((i * 20 + 9) * Math.PI) / 180) * 260} ${200 + Math.sin(((i * 20 + 9) * Math.PI) / 180) * 260}Z" fill="#60a5fa"/>`).join('')}</g>
    <path d="M120 120 Q200 90 280 120 L320 330 Q200 300 80 330Z" fill="#dc2626"/>
    <path d="M120 120 Q200 90 280 120 L292 180 Q200 160 108 180Z" fill="#ef4444"/>
    <path d="M200 78 L300 112 Q300 230 200 300 Q100 230 100 112Z" fill="#fbbf24" stroke="#fff7d6" stroke-width="6"/>
    <path d="M200 96 L284 124 Q282 222 200 282 Q118 222 116 124Z" fill="#1d4ed8"/>
    <path d="M212 120 L160 200 H198 L182 264 L242 172 H204 Z" fill="#fde047" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
    <g fill="#fff">
      <path d="M70 90 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z"/>
      <path d="M330 270 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z"/>
    </g>
  `,
  volcanoes: `
    <circle cx="200" cy="150" r="130" fill="#f97316" opacity=".2"/>
    <g fill="#57534e" opacity=".85">
      <circle cx="190" cy="92" r="34"/><circle cx="224" cy="70" r="28"/><circle cx="160" cy="64" r="24"/><circle cx="250" cy="100" r="24"/><circle cx="200" cy="44" r="20"/>
    </g>
    <path d="M40 340 L160 150 H240 L360 340Z" fill="#292524"/>
    <path d="M160 150 H240 L262 186 Q200 172 138 186Z" fill="#44403c"/>
    <path d="M170 150 Q190 200 176 240 Q168 270 186 300 Q196 320 190 340 H214 Q222 312 206 280 Q196 250 214 210 Q226 180 230 150Z" fill="#f97316"/>
    <path d="M186 150 Q200 196 192 236 Q188 262 200 290 Q206 306 204 340 H210 Q214 304 204 278 Q198 250 208 214 Q216 184 214 150Z" fill="#fde047"/>
    <path d="M150 156 Q140 190 122 214 Q130 186 138 160Z" fill="#ea580c"/>
    <g fill="#fb923c">
      <circle cx="180" cy="126" r="8"/><circle cx="214" cy="112" r="6"/><circle cx="236" cy="132" r="5"/><circle cx="162" cy="108" r="5"/><circle cx="200" cy="96" r="4"/>
    </g>
    <path d="M200 150 Q170 118 186 130 Q200 100 210 128 Q236 114 214 150Z" fill="#fde047"/>
  `,
  'video-games': `
    <g fill="#22d3ee" opacity=".2">${stars(0, 1)}</g>
    <g>
      ${[
        [70, 70],
        [300, 84],
        [90, 300],
        [312, 300],
      ]
        .map(
          ([x, y], i) =>
            `<g transform="translate(${x} ${y})" fill="${['#f472b6', '#facc15', '#a3e635', '#38bdf8'][i]}"><rect x="8" y="0" width="8" height="8"/><rect x="0" y="8" width="24" height="8"/><rect x="8" y="16" width="8" height="8"/></g>`,
        )
        .join('')}
    </g>
    <path d="M110 160 Q200 140 290 160 Q336 170 344 230 Q350 290 316 296 Q290 300 270 262 Q260 244 240 244 H160 Q140 244 130 262 Q110 300 84 296 Q50 290 56 230 Q64 170 110 160Z" fill="#e0e7ff"/>
    <path d="M110 160 Q200 140 290 160 Q330 168 340 214 Q200 186 60 214 Q70 168 110 160Z" fill="#fff"/>
    <rect x="108" y="196" width="16" height="48" rx="3" fill="#312e81"/>
    <rect x="92" y="212" width="48" height="16" rx="3" fill="#312e81"/>
    <circle cx="278" cy="204" r="11" fill="#f43f5e"/><circle cx="302" cy="226" r="11" fill="#22d3ee"/>
    <circle cx="254" cy="226" r="11" fill="#facc15"/><circle cx="278" cy="248" r="11" fill="#a3e635"/>
    <rect x="178" y="206" width="18" height="8" rx="4" fill="#6366f1"/><rect x="206" y="206" width="18" height="8" rx="4" fill="#6366f1"/>
    <g fill="#f472b6">
      <path d="M170 100 h8 v-8 h8 v8 h8 v-8 h8 v8 h8 v8 h-8 v8 h-8 v8 h-8 v-8 h-8 v-8 h-8z" transform="translate(-6 0)"/>
    </g>
  `,
  'ancient-egypt': `
    <circle cx="200" cy="120" r="54" fill="#fbbf24"/>
    <g stroke="#fbbf24" stroke-width="4" opacity=".7">${Array.from({ length: 12 }, (_, i) => {
      const a = (i * 30 * Math.PI) / 180;
      return `<line x1="${200 + Math.cos(a) * 66}" y1="${120 + Math.sin(a) * 66}" x2="${200 + Math.cos(a) * 92}" y2="${120 + Math.sin(a) * 92}"/>`;
    }).join('')}</g>
    <path d="M20 340 L140 190 L260 340Z" fill="#d97706"/>
    <path d="M140 190 L260 340 H200Z" fill="#92400e"/>
    <path d="M180 340 L290 214 L400 340Z" fill="#f59e0b"/>
    <path d="M290 214 L400 340 H346Z" fill="#b45309"/>
    <rect x="0" y="330" width="400" height="20" fill="#fcd34d"/>
    <g transform="translate(200 120)">
      <path d="M-34 0 Q0 -26 34 0 Q0 26 -34 0Z" fill="#fff7e0"/>
      <circle r="12" fill="#1e3a8a"/><circle r="5" fill="#0b1023"/>
      <path d="M-34 0 Q0 -30 40 -4" stroke="#0b1023" stroke-width="5" fill="none"/>
      <path d="M-6 12 Q-8 30 -20 36 M10 14 Q18 30 30 28" stroke="#0b1023" stroke-width="5" fill="none" stroke-linecap="round"/>
    </g>
  `,
  'big-cats': `
    <circle cx="200" cy="200" r="150" fill="#f59e0b" opacity=".18"/>
    <g fill="#b45309">${Array.from({ length: 22 }, (_, i) => {
      const a = (i * (360 / 22) * Math.PI) / 180;
      const b = ((i + 0.5) * (360 / 22) * Math.PI) / 180;
      return `<path d="M200 205 L${200 + Math.cos(a) * 112} ${205 + Math.sin(a) * 120} L${200 + Math.cos(b) * 150} ${205 + Math.sin(b) * 158} Z"/>`;
    }).join('')}</g>
    <g fill="#d97706">${Array.from({ length: 22 }, (_, i) => {
      const a = (i * (360 / 22) * Math.PI) / 180;
      const b = ((i + 0.5) * (360 / 22) * Math.PI) / 180;
      return `<path d="M200 205 L${200 + Math.cos(a) * 96} ${205 + Math.sin(a) * 102} L${200 + Math.cos(b) * 124} ${205 + Math.sin(b) * 130} Z"/>`;
    }).join('')}</g>
    <circle cx="140" cy="128" r="22" fill="#f59e0b"/><circle cx="260" cy="128" r="22" fill="#f59e0b"/>
    <circle cx="140" cy="128" r="11" fill="#92400e"/><circle cx="260" cy="128" r="11" fill="#92400e"/>
    <path d="M200 112 C252 112 280 150 276 200 C272 250 240 290 200 296 C160 290 128 250 124 200 C120 150 148 112 200 112Z" fill="#fbbf24"/>
    <path d="M200 206 C226 206 244 228 244 252 C244 278 222 292 200 292 C178 292 156 278 156 252 C156 228 174 206 200 206Z" fill="#fde68a"/>
    <path d="M160 180 Q176 168 192 182 Q176 192 160 180Z" fill="#14532d"/>
    <path d="M240 180 Q224 168 208 182 Q224 192 240 180Z" fill="#14532d"/>
    <circle cx="177" cy="180" r="4" fill="#000"/><circle cx="223" cy="180" r="4" fill="#000"/>
    <path d="M184 222 H216 L200 240Z" fill="#7c2d12"/>
    <path d="M200 240 V256 M200 256 Q186 266 176 258 M200 256 Q214 266 224 258" stroke="#7c2d12" stroke-width="4" fill="none" stroke-linecap="round"/>
    <path d="M200 120 V160" stroke="#d97706" stroke-width="3" opacity=".6"/>
  `,
  'robots-ai': `
    <g stroke="#2dd4bf" stroke-width="3" fill="none" opacity=".45">
      <path d="M30 120 H90 V80 H130"/><path d="M370 130 H310 V90 H280"/><path d="M30 290 H80 V330"/><path d="M370 280 H320 V330"/>
      <circle cx="130" cy="80" r="5" fill="#2dd4bf"/><circle cx="280" cy="90" r="5" fill="#2dd4bf"/>
    </g>
    <line x1="200" y1="90" x2="200" y2="58" stroke="#cbd5e1" stroke-width="6"/>
    <circle cx="200" cy="52" r="12" fill="#f43f5e"/>
    <rect x="112" y="90" width="176" height="150" rx="34" fill="#e2e8f0"/>
    <rect x="112" y="90" width="176" height="40" rx="20" fill="#fff" opacity=".6"/>
    <rect x="96" y="140" width="18" height="50" rx="8" fill="#94a3b8"/><rect x="286" y="140" width="18" height="50" rx="8" fill="#94a3b8"/>
    <rect x="134" y="126" width="132" height="70" rx="20" fill="#0f172a"/>
    <circle cx="172" cy="160" r="16" fill="#22d3ee"/><circle cx="228" cy="160" r="16" fill="#22d3ee"/>
    <circle cx="176" cy="156" r="5" fill="#fff"/><circle cx="232" cy="156" r="5" fill="#fff"/>
    <rect x="166" y="212" width="68" height="10" rx="5" fill="#64748b"/>
    <path d="M140 250 H260 L280 340 H120Z" fill="#cbd5e1"/>
    <rect x="176" y="268" width="48" height="36" rx="8" fill="#0f172a"/>
    <path d="M186 286 h8 l6 -10 6 20 6 -10 h6" stroke="#2dd4bf" stroke-width="3" fill="none"/>
  `,
  'greek-mythology': `
    <g fill="#e2e8f0" opacity=".9">
      <ellipse cx="110" cy="96" rx="60" ry="22"/><ellipse cx="150" cy="84" rx="40" ry="22"/><ellipse cx="290" cy="90" rx="56" ry="20"/><ellipse cx="256" cy="80" rx="34" ry="20"/>
    </g>
    <path d="M232 60 L190 140 H218 L188 220 L262 120 H230 L256 60Z" fill="#facc15" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
    <path d="M70 200 L200 144 L330 200Z" fill="#f8fafc"/>
    <path d="M100 196 L200 154 L300 196Z" fill="#cbd5e1"/>
    <rect x="70" y="200" width="260" height="16" fill="#e2e8f0"/>
    <g fill="#f8fafc">${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${86 + i * 44}" y="222" width="24" height="92" rx="2"/>`).join('')}</g>
    <g fill="#cbd5e1">${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${92 + i * 44}" y="226" width="4" height="84"/><rect x="${102 + i * 44}" y="226" width="4" height="84"/>`).join('')}</g>
    <rect x="60" y="314" width="280" height="12" fill="#e2e8f0"/><rect x="48" y="326" width="304" height="14" fill="#cbd5e1"/>
  `,
  'olympic-games': `
    <circle cx="200" cy="150" r="120" fill="#fbbf24" opacity=".15"/>
    <g>${laurel(200, 210, 130, '#facc15', 1)}${laurel(200, 210, 130, '#facc15', -1)}</g>
    <path d="M168 196 H232 L214 340 H186Z" fill="#e5e7eb"/>
    <path d="M168 196 H232 L228 214 H172Z" fill="#fbbf24"/>
    <path d="M160 180 H240 L234 198 H166Z" fill="#facc15"/>
    <path d="M200 52 C230 90 252 120 238 156 C230 176 214 184 200 184 C184 184 168 176 162 158 C152 130 172 116 178 92 C186 112 196 116 200 110 C204 92 196 74 200 52Z" fill="#f97316"/>
    <path d="M200 92 C216 116 226 136 218 156 C212 170 206 174 200 174 C192 174 184 168 182 156 C178 140 190 128 194 116 C198 126 202 124 204 118 C206 108 200 100 200 92Z" fill="#fde047"/>
    <circle cx="200" cy="280" r="0" />
  `,
  space: `
    ${stars(60, 7, '#fff', 2)}
    <circle cx="200" cy="210" r="82" fill="#8b5cf6"/>
    <path d="M128 176 Q200 160 272 182" stroke="#c4b5fd" stroke-width="10" fill="none" opacity=".6"/>
    <path d="M122 220 Q200 206 280 226" stroke="#6d28d9" stroke-width="12" fill="none" opacity=".6"/>
    <circle cx="200" cy="210" r="82" fill="url(#planetShade)"/>
    <ellipse cx="200" cy="214" rx="150" ry="34" fill="none" stroke="#fcd34d" stroke-width="10" transform="rotate(-14 200 214)"/>
    <path d="M58 248 A150 34 -14 0 0 342 180" fill="none" stroke="#fcd34d" stroke-width="10" transform="rotate(0)" opacity="0"/>
    <path d="M118 236 Q200 290 282 196" fill="none" stroke="#8b5cf6" stroke-width="0"/>
    <g transform="translate(300 96) rotate(40)">
      <path d="M0 -40 C14 -26 16 0 12 22 H-12 C-16 0 -14 -26 0 -40Z" fill="#f8fafc"/>
      <circle cy="-8" r="7" fill="#38bdf8"/>
      <path d="M-12 10 L-24 30 L-12 26Z M12 10 L24 30 L12 26Z" fill="#f43f5e"/>
      <path d="M-8 24 Q0 50 8 24Z" fill="#fb923c"/>
    </g>
    <circle cx="90" cy="100" r="14" fill="#e2e8f0"/><circle cx="85" cy="96" r="3" fill="#94a3b8"/><circle cx="96" cy="106" r="2" fill="#94a3b8"/>
  `,
  'cold-war-spies': `
    <path d="M200 40 L60 360 H340Z" fill="#fef3c7" opacity=".12"/>
    <path d="M110 176 Q200 150 290 176 Q306 182 300 192 Q200 176 100 192 Q94 182 110 176Z" fill="#111827"/>
    <path d="M130 178 Q132 110 160 100 Q200 116 240 100 Q268 110 270 178Z" fill="#1f2937"/>
    <path d="M132 160 Q200 172 268 160 V178 Q200 188 132 178Z" fill="#b91c1c"/>
    <path d="M148 196 Q200 208 252 196 Q262 270 200 300 Q138 270 148 196Z" fill="#fcd9b6"/>
    <rect x="146" y="206" width="48" height="26" rx="8" fill="#0b0f17"/><rect x="206" y="206" width="48" height="26" rx="8" fill="#0b0f17"/>
    <rect x="190" y="214" width="20" height="5" fill="#0b0f17"/>
    <path d="M154 212 l12 -4" stroke="#fff" stroke-width="3" opacity=".6"/><path d="M214 212 l12 -4" stroke="#fff" stroke-width="3" opacity=".6"/>
    <path d="M110 360 Q118 290 172 276 L200 310 L228 276 Q282 290 290 360Z" fill="#78716c"/>
    <path d="M172 276 L200 330 L228 276 L214 272 L200 298 L186 272Z" fill="#57534e"/>
    <path d="M186 254 Q200 262 214 254" stroke="#7c2d12" stroke-width="4" fill="none" stroke-linecap="round"/>
  `,
  'horror-films': `
    <circle cx="270" cy="110" r="58" fill="#fef9c3"/>
    <circle cx="252" cy="98" r="9" fill="#e7e5a8"/><circle cx="286" cy="126" r="6" fill="#e7e5a8"/>
    <path d="M0 340 Q120 250 220 280 Q320 300 400 270 V360 H0Z" fill="#0f0518"/>
    <g fill="#1a0b2e">
      <path d="M110 276 V180 L150 140 L190 180 V276Z"/>
      <path d="M150 140 L140 96 H160Z"/>
      <path d="M180 276 V200 L216 170 L252 200 V276Z"/>
    </g>
    <g fill="#a3e635">
      <rect x="130" y="196" width="14" height="18" rx="2"/><rect x="158" y="196" width="14" height="18" rx="2" opacity=".5"/>
      <rect x="196" y="214" width="12" height="16" rx="2"/><rect x="226" y="214" width="12" height="16" rx="2" opacity=".6"/>
      <rect x="140" y="236" width="20" height="40" rx="10" fill="#365314"/>
    </g>
    ${[
      [90, 120, 1],
      [130, 80, 0.8],
      [330, 190, 0.9],
      [210, 60, 0.7],
    ]
      .map(
        ([x, y, s]) =>
          `<path transform="translate(${x} ${y}) scale(${s})" d="M0 0 Q-10 -12 -26 -8 Q-18 -4 -20 4 Q-12 0 -6 8 Q-2 2 0 6 Q2 2 6 8 Q12 0 20 4 Q18 -4 26 -8 Q10 -12 0 0Z" fill="#0f0518"/>`,
      )
      .join('')}
    <path d="M30 330 Q40 300 30 280 M50 340 Q54 310 70 296" stroke="#1a0b2e" stroke-width="6" fill="none" stroke-linecap="round"/>
  `,
};
