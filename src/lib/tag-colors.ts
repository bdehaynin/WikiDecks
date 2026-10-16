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
export function tagColorStyle(tag: string, colors: Record<string, string> = {}) {
  const color = tagColor(tag, colors);
  return { color, backgroundColor: color + '20', borderColor: color + '70' };
}
