/**
 * scripts/preview-cards.ts
 * ---------------------------------------------------------------------------
 * Print the scoring breakdown for real Wikipedia articles.
 *
 * This is the balance-tuning tool. Rarity thresholds and the ATK/DEF curves
 * were chosen against live data, and Wikipedia's traffic moves every month, so
 * the only honest way to re-tune them is to look at the numbers.
 *
 *   npm run cards:preview                       # default sample
 *   npm run cards:preview -- "Taylor Swift"     # specific titles
 *   npm run cards:preview -- --json             # machine-readable
 */

import 'dotenv/config';
import { getEnvironmentCardProfiles as getCardProfiles } from '../src/lib/server/environment-card-profiles';
import type { CardProfile } from '../src/lib/wikipedia';
import { formatBytes, formatCompact, formatNumber } from '../src/lib/format';

/** A spread chosen to span every rarity band, low-traffic to chart-topping. */
const DEFAULT_TITLES = [
  // low traffic
  'Racket (programming language)',
  'Purple',
  'Sagrada Família',
  // mid
  'Ada Lovelace',
  'Antikythera mechanism',
  'Dune (novel)',
  'COVID-19 pandemic',
  // high
  'World War II',
  'Taylor Swift',
  'Donald Trump',
  'ChatGPT',
  'United States',
  'Barack Obama',
  'Pokémon',
];

interface Row {
  title: string;
  bytes: number;
  refs: number;
  cats: number;
  links: number;
  views: number;
  atk: number;
  def: number;
  power: number;
  rarity: string;
  quality: number;
  degraded: string;
}

function toRow(profile: CardProfile): Row {
  return {
    title: profile.wikiTitle,
    bytes: profile.metrics.sizeBytes,
    refs: profile.metrics.referenceCount,
    cats: profile.metrics.categoryCount,
    links: profile.metrics.internalLinkCount,
    views: profile.pageviews,
    atk: profile.atk,
    def: profile.def,
    power: profile.power,
    rarity: profile.rarity,
    quality: profile.stats.breakdown.def.quality,
    degraded: profile.degraded.join(','),
  };
}

function renderTable(rows: readonly Row[]): void {
  const headers = [
    'ARTICLE',
    'SIZE',
    'REFS',
    'CATS',
    'LINKS',
    '30D VIEWS',
    'ATK',
    'DEF',
    'PWR',
    'RARITY',
  ] as const;

  const body = rows.map((row) => [
    row.title.length > 34 ? `${row.title.slice(0, 33)}…` : row.title,
    formatBytes(row.bytes),
    formatNumber(row.refs),
    formatNumber(row.cats),
    formatNumber(row.links),
    formatCompact(row.views),
    formatNumber(row.atk),
    formatNumber(row.def),
    formatNumber(row.power),
    row.rarity,
  ]);

  // Right-align every column except the first, which reads better left-aligned.
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...body.map((cells) => (cells[column] ?? '').length)),
  );

  const renderRow = (cells: readonly string[]) =>
    cells
      .map((cell, column) =>
        column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
      )
      .join('  ');

  const divider = widths.map((width) => '─'.repeat(width)).join('  ');

  process.stdout.write(`${renderRow(headers)}\n${divider}\n`);
  for (const cells of body) process.stdout.write(`${renderRow(cells)}\n`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const titles = args.filter((arg) => !arg.startsWith('--'));
  const targets = titles.length > 0 ? titles : DEFAULT_TITLES;

  process.stdout.write(`Fetching live metrics for ${targets.length} articles…\n\n`);

  const profiles = await getCardProfiles(targets);
  const rows: Row[] = [];

  for (const profile of profiles) {
    if (!profile) {
      process.stderr.write(`  ! skipped (missing or ineligible): ${titles[rows.length] ?? '?'}\n`);
      continue;
    }
    rows.push(toRow(profile));
  }

  if (rows.length === 0) {
    process.stderr.write(
      'No cards could be generated. Check WIKIMEDIA_USER_AGENT and network access.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }

  renderTable(rows);

  const degraded = rows.filter((row) => row.degraded.length > 0);
  if (degraded.length > 0) {
    process.stdout.write(
      `\n⚠ ${degraded.length} card(s) had degraded data: ${degraded.map((r) => r.title).join(', ')}\n`,
    );
  }

  // Distribution summary — the quickest way to see if the tuning is off.
  const byRarity = new Map<string, number>();
  for (const row of rows) byRarity.set(row.rarity, (byRarity.get(row.rarity) ?? 0) + 1);
  process.stdout.write('\nRarity distribution: ');
  process.stdout.write(
    [...byRarity.entries()].map(([rarity, count]) => `${rarity}=${count}`).join('  ') + '\n',
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
