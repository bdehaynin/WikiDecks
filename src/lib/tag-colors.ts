import { normalizeTag } from './tags';
/** Preset swatches offered when picking a tag color - the same set the hash fallback draws from. */
export const PALETTE = [
  '#f472b6',
  '#a78bfa',
  '#60a5fa',
  '#34d399',
  '#fbbf24',
  '#fb923c',
  '#22d3ee',
  '#f87171',
];
export function tagColorKey(tag: string): string {
  return (normalizeTag(tag) ?? '').toLowerCase();
}
export function validTagColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
}
export function tagColor(tag: string, colors: Record<string, string> = {}): string {
  const key = tagColorKey(tag);
  const saved = colors[key];
  if (validTagColor(saved)) return saved;
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length]!;
}
/**
 * A tag's look. Its text leans towards `ink`, the text color around it: players pick any color,
 * and yellow on white or navy on slate cannot be read. A browser without `color-mix` keeps the
 * surrounding text color.
 */
export function tagTint(color: string, ink = 'var(--ink)') {
  return {
    color: `color-mix(in srgb, ${color} 45%, ${ink})`,
    backgroundColor: color + '20',
    borderColor: color + '70',
  };
}
export function tagColorStyle(tag: string, colors: Record<string, string> = {}, ink?: string) {
  return tagTint(tagColor(tag, colors), ink);
}
