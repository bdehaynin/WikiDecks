/**
 * lib/categories/navbox.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for navbox-based set resolution.
 *
 * Discovery rules, metatemplate detection, set-name normalisation and
 * candidate ranking are pinned here. Live MediaWiki calls (seed-time only)
 * go through the shared cached fetcher and are reviewed, not unit-tested -
 * same policy as `wikipedia.ts` itself.
 */

import { describe, expect, it } from 'vitest';

import {
  extractNavboxCandidates,
  isStructuralTemplate,
  navboxSetName,
  pickPrimaryNavbox,
  usesNavboxMetatemplate,
} from './navbox';

describe('isStructuralTemplate', () => {
  it('rejects authority, maintenance and banner templates', () => {
    expect(isStructuralTemplate('Template:Authority control')).toBe(true);
    expect(isStructuralTemplate('Template:Taxonbar')).toBe(true);
    expect(isStructuralTemplate('Template:Short description')).toBe(true);
    expect(isStructuralTemplate('template:authority control')).toBe(true);
  });

  it('keeps real navbox titles', () => {
    expect(isStructuralTemplate('Template:Nobel laureates in Physics')).toBe(false);
    expect(isStructuralTemplate('Template:Marie Curie')).toBe(false);
  });
});

describe('usesNavboxMetatemplate', () => {
  it('detects direct, spaced and Lua invocations case-insensitively', () => {
    expect(usesNavboxMetatemplate('{{Navbox\n| name = Foo }}')).toBe(true);
    expect(usesNavboxMetatemplate('{{ Navbox | name = Foo }}')).toBe(true);
    expect(usesNavboxMetatemplate('{{NAVBOX|name=Foo}}')).toBe(true);
    // Most modern navboxes go through the Lua module instead.
    expect(usesNavboxMetatemplate('{{#invoke:navbox|navbox\n| name = Foo }}')).toBe(true);
  });

  it('rejects sidebars, infoboxes and plain text', () => {
    expect(usesNavboxMetatemplate('{{Sidebar\n| name = Foo }}')).toBe(false);
    expect(usesNavboxMetatemplate('{{Infobox scientist}}')).toBe(false);
    expect(usesNavboxMetatemplate('Just an article lede.')).toBe(false);
    // "Navbox" in prose is not an invocation.
    expect(usesNavboxMetatemplate('See the Navbox documentation.')).toBe(false);
  });
});

describe('navboxSetName', () => {
  it('strips the namespace and unescapes underscores', () => {
    expect(navboxSetName('Template:Nobel_laureates_in_Physics')).toBe('Nobel laureates in Physics');
    expect(navboxSetName('Template:Marie Curie')).toBe('Marie Curie');
  });
});

describe('extractNavboxCandidates', () => {
  it('keeps template-namespace titles, dedupes and drops structural ones', () => {
    expect(
      extractNavboxCandidates([
        'Template:Nobel laureates in Physics',
        'Template:Authority control',
        'Category:Physicists',
        'Template:Nobel laureates in Physics',
        '  ',
      ]),
    ).toEqual(['Template:Nobel laureates in Physics']);
  });
});

describe('pickPrimaryNavbox', () => {
  const views = new Map([
    ['Marie Curie', 80_000],
    ['Albert Einstein', 120_000],
    ['Ada Lovelace', 50_000],
  ]);

  it('ranks by batch member pageviews', () => {
    const winner = pickPrimaryNavbox(
      [
        { template: 'Template:Small circle', members: ['Ada Lovelace'] },
        { template: 'Template:Big circle', members: ['Marie Curie', 'Albert Einstein'] },
      ],
      views,
    );
    expect(winner?.template).toBe('Template:Big circle');
  });

  it('ignores members outside the batch and breaks ties alphabetically', () => {
    const winner = pickPrimaryNavbox(
      [
        { template: 'Template:Zulu', members: ['Unknown Person', 'Marie Curie'] },
        { template: 'Template:Alpha', members: ['Marie Curie'] },
      ],
      views,
    );
    expect(winner?.template).toBe('Template:Alpha');
  });

  it('returns null with no candidates', () => {
    expect(pickPrimaryNavbox([], views)).toBeNull();
  });
});
