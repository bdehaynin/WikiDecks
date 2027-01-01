# Article artwork fallback — 14 October 2026

## Implemented behavior

Artwork selection runs during article/profile resolution, not card rendering:

1. REST summary lead artwork.
2. MediaWiki PageImages-selected artwork, requesting a 1000px thumbnail and filename.
3. The article's file list, with its own revision source used to exclude files
   introduced solely by transcluded stub, maintenance or navigation templates.

All three paths share `src/lib/article-images.ts`. It rejects known UI/maintenance
graphics and non-image extensions, while allowing SVG diagrams, maps and flags.
The third path prefers photos/illustrations over maps and flags, then the picture
the article shows first (Wikipedia lists the files alphabetically, which until
2027-01-02 decided: Minecraft got a YouTuber, Mona Lisa another Raphael portrait).
It requests image information for at most 12 candidates in one batch.
`scripts/repick-card-pictures.ts` repairs cards imported before that date. Missing/failed lookups return no artwork rather than failing the card.
Candidate thumbnails request width 1000; Wikimedia may round to a supported
thumbnail bucket. The pipeline does not fabricate thumbnail URLs.

The third path requires a filename reference in the article's own wikitext
(ignoring comments, case, underscore/space differences and `&amp;` encoding).
This is a conservative relevance heuristic, not semantic image recognition or
a full wikitext parser. Template-generated artwork without a literal filename
can be missed; leaving a card without art is preferable to using unrelated
template decorations. No Commons search or Wikidata image lookup was added.

The composed profile's `pageImageFileName` now identifies the selected artwork,
including fallback files. Existing seed/persistence calls to
`getImageFileCategories` and `isSensitiveArticle` therefore screen the image
actually shown. The existing failure policy for unavailable file categories
was not changed.

## Findings from the supplied backfill report

The report states 1,493 illustrated cards and 753 without artwork. Those are
reported backfill counts, not a fresh complete audit by this change.
In particular, the report establishes 648 zero-file articles; that alone does
not establish that every one of the remaining 753 articles has zero files.

A read-only sample of recently updated Preview cards exposed another issue:
`Paul Ramsden` was assigned `Delphi Platon statue 1.jpg`. That photograph is
introduced by an educational-theorist stub template; it is not an illustration
of Ramsden. The initial filename-only fallback also selected it, proving that
a filename denylist alone cannot prevent all maintenance-art substitutions.
The article-source requirement rejects it.

`1964 Djurgårdens IF season` similarly had a Sweden flag introduced indirectly
by templates. The conservative new fallback does not select it. This is not
proof that all country flags are wrong: directly referenced article maps/flags
remain supported. `A Masque of Poets` retains its actual book-cover lead image.

No existing database artwork was changed during this implementation, including
the backfilled Ramsden row. Review existing third-source assignments for
template-only images before considering every recovered image subject-relevant.
Do not delete cards or alter their gameplay stats as part of an artwork audit.

## Verification

- 77 focused tests passed across artwork rules, Wikipedia client, card
  persistence and sensitivity screening. Includes UI-art exclusions, image
  preference, bounded candidates, invalid MIME/tiny files, redirect-to-chrome,
  failed lookups, template-only images, and selected-filename screening.
- Live read-only Wikimedia checks confirmed no art for Practice Statement and
  Curetes (tribe), valid existing lead images for Plate reader, Latin cross,
  National Christian Forensics and Communications Association and A Masque of
  Poets, and rejection of the template-only Ramsden/football-season selections.
- A live third-source check with only the first two sources disabled recovered
  `Microplate reader.jpg` for Plate reader from actual article-source/file
  metadata, confirming the fallback accepts genuine directly referenced art.
- Targeted ESLint and formatting checks run separately.
- The full workspace typecheck initially passed, then reported two unrelated
  strict-index-access errors in the concurrently added `wiki-battle-match.tsx`.
  A subsequent run reported a new mock typing error in
  `src/lib/server/wiki-battles.test.ts:52` instead. The battle work is changing
  concurrently; no artwork-file type errors were reported. Recheck current
  global status before committing or deploying.

Sources: [PageImages](https://www.mediawiki.org/wiki/Extension:PageImages),
[Imageinfo](https://www.mediawiki.org/wiki/API:Imageinfo), and the public
[Paul Ramsden article](https://en.wikipedia.org/wiki/Paul_Ramsden).
