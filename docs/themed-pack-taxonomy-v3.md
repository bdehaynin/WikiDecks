# Themed pack taxonomy v3

This version keeps the eight overlapping packs and the same 2026-10-01 English Wikipedia snapshot used by v2. It fixes category paths that passed through maintenance and biography metadata.

The v2 Nature pool included John Blount, 3rd Baron Mountjoy because the Wikipedia category “Year of birth uncertain” reached a Nature root through the category graph. Filtering metadata categories only from the final lookup did not prevent descendants from inheriting that path. The v3 builder now stops traversal at metadata categories, so they cannot pass a theme to their descendants.

## Measured pools

| Pack | Articles |
| --- | ---: |
| Nature & Environment | 668,936 |
| Science & Technology | 641,640 |
| History & Society | 1,800,171 |
| Health, Education & Sport | 1,546,135 |
| Places & Travel | 1,939,322 |
| Built World & Transport | 713,613 |
| Arts & Entertainment | 1,481,273 |
| Food & Everyday Culture | 560,350 |

The eight pack memberships total 9,351,440 because overlap is intentional. Their union covers 6,799,606 of 6,801,873 eligible articles. Another 2,239 articles have category links but no usable themed path; 28 articles have no category links. Those remain available in the standard booster.

Existing cards refresh their memberships when they are next read or updated. The source draws use the active taxonomy version directly, so new themed and standard pack cards are drawn from the v3 pools even when they were not previously stored in `cards`.
