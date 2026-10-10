/**
 * lib/rarity-styles.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the holographic border accents: every SR+ tier carries a
 * real ring/shadow treatment, lower tiers map to empty (the eligibility
 * gate in `lib/cards/variants.ts` never applies them).
 */

import { describe, expect, it } from 'vitest';

import { HOLO_BORDER } from './rarity-styles';

describe('HOLO_BORDER', () => {
  it('accents every holo tier with ring and glow classes', () => {
    for (const tier of ['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY', 'LEGENDARY_PLUS'] as const) {
      expect(HOLO_BORDER[tier]).toContain('ring-2');
      expect(HOLO_BORDER[tier]).toContain('shadow-');
    }
  });

  it('leaves non-holo tiers bare', () => {
    expect(HOLO_BORDER.COMMON).toBe('');
    expect(HOLO_BORDER.PC).toBe('');
    expect(HOLO_BORDER.RARE).toBe('');
  });
});
