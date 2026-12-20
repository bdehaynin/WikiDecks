/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the premium 3D pack art (front and back of every weekly theme, and
 * of the PRO pack) to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs
 *
 * One shared template: gold crimped seals, gold frame, embossed WikiDecks
 * wordmark, the theme's name and a guarantee badge. Only the illustration
 * and the colours change per theme. Featured themes get a second front with
 * the gold "SUPER RARE+ GUARANTEED" badge. Re-run after editing a theme's
 * art in illustrations.mjs, and commit the images.
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { ILLUSTRATIONS } from './illustrations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/img/packs/themed');
const W = 600;
const H = 1026;

/** name, top colour, bottom colour, glow colour behind the medallion. */
const THEMES = {
  'ancient-rome': ['Ancient Rome', '#8f1d1d', '#1f0606', '#f59e0b'],
  dinosaurs: ['Dinosaurs', '#166534', '#04190c', '#a3e635'],
  superheroes: ['Superheroes', '#1e40af', '#060b24', '#ef4444'],
  volcanoes: ['Volcanoes', '#9a3412', '#170703', '#f97316'],
  'video-games': ['Video Games', '#5b21b6', '#10052a', '#22d3ee'],
  'ancient-egypt': ['Ancient Egypt', '#0f4c75', '#051726', '#fbbf24'],
  'big-cats': ['Big Cats', '#a16207', '#231003', '#fbbf24'],
  'robots-ai': ['Robots & AI', '#0f5e59', '#031a19', '#2dd4bf'],
  'greek-mythology': ['Greek Mythology', '#1d4ed8', '#070f33', '#e0f2fe'],
  'olympic-games': ['Olympic Games', '#0369a1', '#031a2e', '#fbbf24'],
  space: ['Space', '#312e81', '#04030d', '#a78bfa'],
  'cold-war-spies': ['Cold War & Spies', '#334155', '#05070a', '#ef4444'],
  'horror-films': ['Horror Films', '#4c1d95', '#07010f', '#a3e635'],
};

const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function nameLines(name) {
  if (name.length <= 12) return [name];
  const words = name.split(' ');
  let best = [name];
  let bestGap = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const gap = Math.abs(a.length - b.length);
    if (gap < bestGap) {
      bestGap = gap;
      best = [a, b];
    }
  }
  return best;
}

const GOLD_DEFS = `
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff3c4"/><stop offset=".25" stop-color="#e9b949"/>
    <stop offset=".5" stop-color="#fff0b3"/><stop offset=".75" stop-color="#b8860b"/>
    <stop offset="1" stop-color="#ffe58a"/>
  </linearGradient>
  <linearGradient id="goldV" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff6d0"/><stop offset=".45" stop-color="#e2ac35"/>
    <stop offset=".55" stop-color="#b7791f"/><stop offset="1" stop-color="#ffe28a"/>
  </linearGradient>
  <linearGradient id="silver" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cbd5e1"/><stop offset="1" stop-color="#f8fafc"/>
  </linearGradient>
  <radialGradient id="planetShade" cx=".35" cy=".3" r=".8">
    <stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".6" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#000" stop-opacity=".45"/>
  </radialGradient>
  <pattern id="crimp" width="10" height="34" patternUnits="userSpaceOnUse">
    <rect width="10" height="34" fill="#c9962b"/><rect width="4" height="34" fill="#fff0b8"/><rect x="5" width="2" height="34" fill="#8a6216"/>
  </pattern>
  <pattern id="diamonds" width="28" height="28" patternUnits="userSpaceOnUse">
    <path d="M14 2 L26 14 L14 26 L2 14Z" fill="none" stroke="#ffe8a3" stroke-width="1" opacity=".18"/>
  </pattern>
`;

/** Shared body: background, sheen, crimped gold seals and the gold frame. */
function body(top, bottom, glow, { pro = false } = {}) {
  return `
  <defs>
    ${GOLD_DEFS}
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/>
    </linearGradient>
    <radialGradient id="halo" cx=".5" cy=".42" r=".45">
      <stop offset="0" stop-color="${glow}" stop-opacity=".55"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
      <stop offset=".2" stop-color="#fff" stop-opacity="0"/><stop offset=".38" stop-color="#fff" stop-opacity=".16"/>
      <stop offset=".46" stop-color="#fff" stop-opacity="0"/><stop offset=".62" stop-color="#fff" stop-opacity=".08"/>
      <stop offset=".7" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="medallion"><circle cx="300" cy="430" r="178"/></clipPath>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#diamonds)"/>
  <rect width="${W}" height="${H}" fill="url(#halo)"/>
  ${pro ? '<rect width="600" height="1026" fill="url(#diamonds)" opacity=".6"/>' : ''}
  <rect width="${W}" height="${H}" fill="url(#sheen)"/>
  <rect x="0" y="0" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="0" y="${H - 34}" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="0" y="34" width="${W}" height="3" fill="#7a5410"/><rect x="0" y="${H - 37}" width="${W}" height="3" fill="#7a5410"/>
  <rect x="24" y="56" width="552" height="914" rx="26" fill="none" stroke="url(#gold)" stroke-width="7"/>
  <rect x="36" y="68" width="528" height="890" rx="18" fill="none" stroke="url(#gold)" stroke-width="1.6" opacity=".8"/>
  ${[
    [36, 68],
    [564, 68],
    [36, 958],
    [564, 958],
  ]
    .map(
      ([x, y]) =>
        `<path d="M${x} ${y - 11} L${x + 11} ${y} L${x} ${y + 11} L${x - 11} ${y}Z" fill="url(#gold)"/>`,
    )
    .join('')}
  `;
}

function wordmark(y, size = 46) {
  return `
  <text x="300" y="${y + 2}" text-anchor="middle" font-family="Liberation Serif" font-weight="700" font-size="${size}" fill="#3b2405" opacity=".6">WikiDecks</text>
  <text x="300" y="${y}" text-anchor="middle" font-family="Liberation Serif" font-weight="700" font-size="${size}" fill="url(#goldV)">WikiDecks</text>`;
}

function badge(y, featured) {
  const text = featured ? 'SUPER RARE+ GUARANTEED' : 'RARE+ GUARANTEED';
  const width = featured ? 430 : 280;
  const fill = featured ? 'url(#gold)' : 'url(#silver)';
  const ink = featured ? '#3b2405' : '#1e293b';
  const starPath = (cx) =>
    `<path d="M${cx} ${y - 9} l2.9 6 6.6 .9 -4.8 4.6 1.2 6.5 -5.9 -3.1 -5.9 3.1 1.2 -6.5 -4.8 -4.6 6.6 -.9z" fill="${ink}"/>`;
  return `
  <rect x="${300 - width / 2}" y="${y - 24}" width="${width}" height="48" rx="24" fill="#000" opacity=".35" transform="translate(0 3)"/>
  <rect x="${300 - width / 2}" y="${y - 24}" width="${width}" height="48" rx="24" fill="${fill}"/>
  <rect x="${300 - width / 2 + 4}" y="${y - 20}" width="${width - 8}" height="40" rx="20" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-width="1.5"/>
  ${featured ? starPath(300 - width / 2 + 28) + starPath(300 + width / 2 - 28) : ''}
  <text x="300" y="${y + 7}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="18" letter-spacing="2.2" fill="${ink}">${text}</text>`;
}

function medallion(art, glow) {
  return `
  <circle cx="300" cy="430" r="200" fill="#000" opacity=".28"/>
  <circle cx="300" cy="430" r="194" fill="url(#gold)"/>
  <circle cx="300" cy="430" r="184" fill="#1b1206"/>
  <circle cx="300" cy="430" r="180" fill="${glow}" opacity=".16"/>
  <g clip-path="url(#medallion)"><g transform="translate(100 230)">${art}</g></g>
  <circle cx="300" cy="430" r="180" fill="none" stroke="#fff6d0" stroke-opacity=".35" stroke-width="2"/>
  <path d="M170 330 A178 178 0 0 1 380 270" stroke="#fff" stroke-opacity=".22" stroke-width="10" fill="none" stroke-linecap="round"/>`;
}

function themeFront(slug, featured) {
  const [name, top, bottom, glow] = THEMES[slug];
  const lines = nameLines(name);
  const nameSize = lines.length === 1 ? (name.length > 10 ? 58 : 66) : 52;
  const nameY = lines.length === 1 ? 724 : 708;
  const nameText = lines
    .map(
      (line, i) => `
    <text x="300" y="${nameY + i * 58 + 3}" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#000" opacity=".45">${esc(line)}</text>
    <text x="300" y="${nameY + i * 58}" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#fff">${esc(line)}</text>`,
    )
    .join('');
  const metaY = nameY + (lines.length - 1) * 58 + 52;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow)}
  ${wordmark(132)}
  <text x="300" y="168" text-anchor="middle" font-family="Inter" font-weight="700" font-size="15" letter-spacing="6" fill="#ffe8a3" opacity=".85">THEMED BOOSTER</text>
  <path d="M190 186 H410" stroke="url(#gold)" stroke-width="1.5" opacity=".7"/>
  ${medallion(ILLUSTRATIONS[slug], glow)}
  ${nameText}
  <text x="300" y="${metaY}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="5" fill="#ffe8a3">5 CARDS</text>
  ${badge(900, featured)}
</svg>`;
}

function themeBack(slug) {
  const [name, top, bottom, glow] = THEMES[slug];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow)}
  <g opacity=".22" clip-path="url(#medallion)" transform="translate(0 0)"><g transform="translate(100 230)">${ILLUSTRATIONS[slug]}</g></g>
  <circle cx="300" cy="430" r="190" fill="none" stroke="url(#gold)" stroke-width="3" opacity=".6"/>
  ${wordmark(530, 72)}
  <text x="300" y="590" text-anchor="middle" font-family="Inter" font-weight="700" font-size="18" letter-spacing="6" fill="#ffe8a3">${esc(name.toUpperCase())}</text>
  <text x="300" y="800" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">Cards from Wikipedia, chosen for this theme.</text>
  <text x="300" y="830" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">On sale for three weeks, then it rotates out.</text>
  <text x="300" y="920" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="5" fill="#ffe8a3" opacity=".8">WIKI-DECKS.COM</text>
</svg>`;
}

const CROWN = `
  <circle cx="200" cy="200" r="160" fill="#fbbf24" opacity=".14"/>
  ${Array.from({ length: 16 }, (_, i) => {
    const a = (i * 22.5 * Math.PI) / 180;
    return `<line x1="${200 + Math.cos(a) * 120}" y1="${210 + Math.sin(a) * 120}" x2="${200 + Math.cos(a) * 170}" y2="${210 + Math.sin(a) * 170}" stroke="#fde68a" stroke-width="3" opacity=".35"/>`;
  }).join('')}
  <path d="M90 270 L70 140 L140 200 L200 110 L260 200 L330 140 L310 270Z" fill="url(#gold)" stroke="#7a5410" stroke-width="3" stroke-linejoin="round"/>
  <rect x="86" y="266" width="228" height="40" rx="8" fill="url(#gold)" stroke="#7a5410" stroke-width="3"/>
  <circle cx="200" cy="286" r="12" fill="#7c3aed"/><circle cx="148" cy="286" r="9" fill="#f43f5e"/><circle cx="252" cy="286" r="9" fill="#22d3ee"/>
  <circle cx="70" cy="140" r="12" fill="#fde68a"/><circle cx="200" cy="108" r="14" fill="#fde68a"/><circle cx="330" cy="140" r="12" fill="#fde68a"/>
  <path d="M200 190 L218 226 L200 254 L182 226Z" fill="#a78bfa" stroke="#fff" stroke-width="2"/>
  <path d="M120 120 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z M290 90 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" fill="#fff"/>
`;

function proFront() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body('#6d28d9', '#12052b', '#fbbf24', { pro: true })}
  ${wordmark(132)}
  <text x="300" y="168" text-anchor="middle" font-family="Inter" font-weight="700" font-size="15" letter-spacing="6" fill="#ffe8a3" opacity=".9">PREMIUM EDITION</text>
  <path d="M190 186 H410" stroke="url(#gold)" stroke-width="1.5" opacity=".7"/>
  ${medallion(CROWN, '#fbbf24')}
  <text x="300" y="733" text-anchor="middle" font-family="Inter" font-weight="900" font-size="104" letter-spacing="8" fill="#000" opacity=".45">PRO</text>
  <text x="300" y="730" text-anchor="middle" font-family="Inter" font-weight="900" font-size="104" letter-spacing="8" fill="url(#goldV)">PRO</text>
  <text x="300" y="782" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="5" fill="#ffe8a3">15 CARDS · DAILY PACK</text>
  ${badge(900, true).replace('SUPER RARE+ GUARANTEED', 'FOR PRO MEMBERS')}
</svg>`;
}

function proBack() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body('#6d28d9', '#12052b', '#fbbf24', { pro: true })}
  <g opacity=".22" clip-path="url(#medallion)"><g transform="translate(100 230)">${CROWN}</g></g>
  <circle cx="300" cy="430" r="190" fill="none" stroke="url(#gold)" stroke-width="3" opacity=".6"/>
  ${wordmark(530, 72)}
  <text x="300" y="590" text-anchor="middle" font-family="Inter" font-weight="700" font-size="18" letter-spacing="6" fill="#ffe8a3">PRO DAILY PACK</text>
  <text x="300" y="920" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="5" fill="#ffe8a3" opacity=".8">WIKI-DECKS.COM</text>
</svg>`;
}

async function render(svg, file) {
  await sharp(Buffer.from(svg), { density: 72 })
    .webp({ quality: 88, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];
for (const slug of Object.keys(THEMES)) {
  if (only && only !== slug) continue;
  await render(themeFront(slug, false), `${slug}-front.webp`);
  await render(themeFront(slug, true), `${slug}-front-featured.webp`);
  await render(themeBack(slug), `${slug}-back.webp`);
}
if (!only || only === 'pro') {
  await render(proFront(), 'pro-front.webp');
  await render(proBack(), 'pro-back.webp');
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
