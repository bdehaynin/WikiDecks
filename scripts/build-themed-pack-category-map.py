"""Build a versioned category-to-theme distance map from an enwiki dump.

The generated TSV is gzip-compressed and contains one row per direct article
category, with its minimum distance and all packs tied at that distance.
Runtime card assignment takes the minimum distance across direct categories,
then includes every pack tied at that minimum. This compact representation
preserves the article-level nearest-root rule.

Example:
  python scripts/build-themed-pack-category-map.py \
    --snapshot-root .cache/catalogue-index/2026-09-20261001 \
    --dump-date 20261001 \
    --output .cache/themed-pack-taxonomy-v1.tsv.gz \
    --article-output .cache/themed-pack-taxonomy-v1-articles.tsv.gz
"""
import argparse
import gzip
import sqlite3
import csv
import json
import os
import hashlib
from themed_pack_snapshot import load_snapshot
from collections import Counter, defaultdict
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--snapshot-root', type=Path, required=True)
parser.add_argument('--dump-date', required=True, help='Dump date suffix, e.g. 20261001')
parser.add_argument('--output', type=Path, required=True, help='Output gzip TSV path')
parser.add_argument('--article-output', type=Path, help='Output gzip TSV of dense theme/source ranks')
parser.add_argument('--graph-cache', type=Path, help='Reusable source graph cache, independent of taxonomy rules')
parser.add_argument('--audit-output', type=Path, help='Write coverage, control articles, and deterministic per-theme review samples')
args = parser.parse_args()

ROOT = args.snapshot_root
INDEX_FILE = ROOT / 'index.sqlite'
EXPORT_FILE = ROOT / 'export.json'
ARTICLE_OUTPUT = args.article_output or args.output.with_name(
    args.output.stem.replace('-compact', '') + '-articles.tsv.gz'
)

from themed_pack_rules import THEMES, RULE_FINGERPRINT, is_non_thematic_category, build_theme_distances, direct_topic_anchors, supported_themes

BUILDER_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()

graph_cache = args.graph_cache or ROOT / f'themed-category-graph-{args.dump_date}.sqlite'
graph_db, category_ids, children = load_snapshot(ROOT, args.dump_date, graph_cache)
graph_db.close()
index_db = sqlite3.connect(INDEX_FILE)
eligible = {r[0] for r in index_db.execute('SELECT page_id FROM articles')}
assignment_db_path = ARTICLE_OUTPUT.with_suffix(ARTICLE_OUTPUT.suffix + '.sqlite')
assignment_db = sqlite3.connect(assignment_db_path)
assignment_db.execute('ATTACH DATABASE ? AS graph', (str(graph_cache),))

id_to_category = {category_id: name for name, category_id in category_ids.items()}
theme_distances = build_theme_distances(category_ids, children)

assignment_db.execute('CREATE TABLE IF NOT EXISTS assignments(page_id INTEGER NOT NULL, pack_slug TEXT NOT NULL, PRIMARY KEY(page_id, pack_slug))')
assignment_db.execute('DELETE FROM assignments')
assignment_batch = []
category_to_themes = defaultdict(list)
id_to_category = {category_id: name for name, category_id in category_ids.items()}
for theme, distances in theme_distances.items():
    for cid, distance in distances.items():
        if is_non_thematic_category(id_to_category.get(cid, '')):
            continue
        previous = category_to_themes.get(cid)
        if not previous or distance < previous[0][1]:
            category_to_themes[cid] = [(theme, distance)]
        elif distance == previous[0][1]:
            previous.append((theme, distance))
del theme_distances
for cid, name in id_to_category.items():
    anchors = direct_topic_anchors(name)
    if anchors:
        category_to_themes[cid] = [(theme, 0) for theme in anchors]
category_keys = {cid: name.strip().replace('_', ' ').lower() for cid, name in id_to_category.items()}
# The database normalizes category keys too. Merge aliases before counting
# evidence, so differently cased categories cannot count as two votes.
normalized_candidates = {}
for cid, candidates in category_to_themes.items():
    key = category_keys[cid]
    previous = normalized_candidates.get(key)
    if not previous or candidates[0][1] < previous[0][1]:
        normalized_candidates[key] = candidates
    elif candidates[0][1] == previous[0][1]:
        normalized_candidates[key] = sorted(set(previous + candidates))
for cid, key in category_keys.items():
    if key in normalized_candidates:
        category_to_themes[cid] = normalized_candidates[key]
del normalized_candidates
counts = dict.fromkeys(THEMES, 0)
covered = set()
overlap_count = 0
no_path_count = 0
no_path_page_ids = []
no_path_categories = Counter()
used_category_ids = set()
current = None
page_distances = {}
page_category_ids = set()
def finish(page_id, candidates, direct_categories):
    global overlap_count, no_path_count, assignment_batch
    if page_id in eligible:
        if candidates:
            nearest = min(candidates.values())
            evidence = {category_keys[cid]: category_to_themes[cid]
                        for cid in direct_categories if cid in category_to_themes}
            support = Counter(theme for candidates in evidence.values()
                              for theme, distance in candidates if distance == nearest)
            assigned = supported_themes(support)
            if len(assigned) > 1:
                overlap_count += 1
            covered.add(page_id)
            for theme in assigned:
                counts[theme] += 1
                assignment_batch.append((page_id, theme))
            if len(assignment_batch) >= 50000:
                assignment_db.executemany('INSERT INTO assignments(page_id, pack_slug) VALUES (?, ?)', assignment_batch)
                assignment_db.commit()
                assignment_batch = []
        else:
            # No usable category path: leave this article to the standard pack.
            no_path_count += 1
            no_path_page_ids.append(page_id)
            no_path_categories.update(direct_categories)

print('Counting eligible articles by pack and unique coverage', flush=True)
for page_id, category_id in assignment_db.execute(
    'SELECT page_id, category_id FROM graph.card_categories ORDER BY page_id, category_id'
):
    if page_id != current:
        finish(current, page_distances, page_category_ids)
        current = page_id
        page_distances = {}
        page_category_ids = set()
    page_category_ids.add(category_id)
    used_category_ids.add(category_id)
    for theme, distance in category_to_themes.get(category_id, ()):
        if distance < page_distances.get(theme, 10**9):
            page_distances[theme] = distance
finish(current, page_distances, page_category_ids)
if assignment_batch:
    assignment_db.executemany('INSERT INTO assignments(page_id, pack_slug) VALUES (?, ?)', assignment_batch)
    assignment_db.commit()

for theme, count in counts.items():
    print(f'{THEMES[theme][0]}\t{count:,}', flush=True)
print(f'union\t{len(covered):,} / {len(eligible):,} ({len(covered)/len(eligible):.1%})', flush=True)
print(f'no usable themed path\t{no_path_count:,}', flush=True)
print(f'not encountered in categorylinks\t{len(eligible) - len(covered) - no_path_count:,}', flush=True)
print(f'cards assigned to multiple equally-near packs\t{overlap_count:,}', flush=True)
id_to_category = {category_id: name for name, category_id in category_ids.items()}
print('top direct categories on no-path cards:', flush=True)
for category_id, count in no_path_categories.most_common(40):
    print(f'  {count:>4}\t{id_to_category.get(category_id, category_id)}', flush=True)
article_titles = dict(sqlite3.connect(INDEX_FILE).execute(
    f'SELECT page_id, title FROM articles WHERE page_id IN ({",".join("?" for _ in no_path_page_ids)})',
    no_path_page_ids,
)) if no_path_page_ids else {}
print('sample no-path articles:', flush=True)
for page_id in no_path_page_ids[:40]:
    print(f'  {page_id}\t{article_titles.get(page_id, "?")}', flush=True)

print(f'Writing category distance map: {args.output}', flush=True)
id_to_category = {category_id: name for name, category_id in category_ids.items()}
args.output.parent.mkdir(parents=True, exist_ok=True)
with gzip.open(args.output, 'wt', encoding='utf-8', newline='') as output:
    writer = csv.writer(output, delimiter='\t', lineterminator='\n')
    writer.writerow(['category_key', 'distance', 'pack_slugs'])
    rows = 0
    written_keys = set()
    for category_id in sorted(used_category_ids):
        category_name = id_to_category.get(category_id)
        if category_name is None or is_non_thematic_category(category_name):
            continue
        category_key = category_keys[category_id]
        if category_key in written_keys:
            continue
        written_keys.add(category_key)
        nearest = category_to_themes.get(category_id, [])
        if not nearest:
            continue
        best_distance = min(distance for _, distance in nearest)
        nearest_packs = sorted(
            pack_slug for pack_slug, distance in nearest if distance == best_distance
        )
        writer.writerow([category_key, best_distance, '|'.join(nearest_packs)])
        rows += 1
print(f'Wrote {rows:,} category distance rows', flush=True)

print(f'Writing per-article source ranks: {ARTICLE_OUTPUT}', flush=True)
export = json.loads(EXPORT_FILE.read_text(encoding='utf-8'))
if export['eligibleArticles'] != len(eligible):
    raise ValueError('Taxonomy input and rarity export have different eligible-article counts')
thresholds = sorted(export['policy']['thresholds'], key=lambda row: row['minPageviews'])
ARTICLE_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
assignment_db.execute('ATTACH DATABASE ? AS source', (str(INDEX_FILE),))
with gzip.open(ARTICLE_OUTPUT, 'wt', encoding='utf-8', newline='') as output:
    writer = csv.writer(output, delimiter='\t', lineterminator='\n')
    writer.writerow(['snapshot_id', export['snapshotId']])
    writer.writerow(['pack_slug', 'rarity', 'theme_rank', 'source_rank'])
    article_rows = 0
    for position, threshold in enumerate(thresholds):
        tier = threshold['rarity']
        floor = threshold['minPageviews']
        ceiling = thresholds[position + 1]['minPageviews'] if position + 1 < len(thresholds) else 2**63 - 1
        query = '''
          WITH source_ranks AS (
            SELECT page_id, ROW_NUMBER() OVER (ORDER BY page_id) - 1 AS source_rank
            FROM source.articles WHERE views >= ? AND views < ?
          ), ranked_memberships AS (
            SELECT a.pack_slug, r.source_rank,
              ROW_NUMBER() OVER (PARTITION BY a.pack_slug ORDER BY r.source_rank) - 1 AS theme_rank
            FROM assignments a JOIN source_ranks r USING (page_id)
          )
          SELECT pack_slug, theme_rank, source_rank
          FROM ranked_memberships ORDER BY pack_slug, source_rank
        '''
        batch = []
        for pack_slug, theme_rank, source_rank in assignment_db.execute(query, (floor, ceiling)):
            batch.append((pack_slug, tier, theme_rank, source_rank))
            if len(batch) >= 50000:
                writer.writerows(batch)
                article_rows += len(batch)
                batch = []
        if batch:
            writer.writerows(batch)
            article_rows += len(batch)
        print(f'  {tier}: exported {article_rows:,} theme ranks so far', flush=True)
if args.audit_output:
    def article_evidence(page_id, title):
        direct_ids = [cid for (cid,) in assignment_db.execute(
            'SELECT category_id FROM graph.card_categories WHERE page_id = ?', (page_id,)
        ) if cid in id_to_category and not is_non_thematic_category(id_to_category[cid])]
        direct = [id_to_category[cid] for cid in direct_ids]
        evidence = {category_keys[cid]: category_to_themes[cid]
                    for cid in direct_ids if cid in category_to_themes}
        nearest = min((distance for candidates in evidence.values() for _, distance in candidates), default=None)
        support = Counter(theme for candidates in evidence.values() for theme, distance in candidates if distance == nearest)
        memberships = [slug for (slug,) in assignment_db.execute(
            'SELECT pack_slug FROM assignments WHERE page_id = ? ORDER BY pack_slug', (page_id,)
        )]
        return {'pageId': page_id, 'title': title.replace('_', ' '), 'themes': memberships,
                'nearestDistance': nearest, 'themeSupport': dict(support), 'categories': direct}

    samples = {}
    for slug in THEMES:
        samples[slug] = [article_evidence(page_id, title) for page_id, title in assignment_db.execute('''
          SELECT a.page_id, s.title FROM assignments a JOIN source.articles s USING (page_id)
          WHERE a.pack_slug = ? ORDER BY (a.page_id * 1103515245 + 12345) % 2147483648 LIMIT 40
        ''', (slug,)).fetchall()]
    controls = ['Respiratory failure', 'John Blount, 3rd Baron Mountjoy', 'Torii', 'Photosynthesis',
                'Human anatomy', 'Toyota', 'Mount Everest', 'Pneumonia', 'World War II',
                'Pablo Picasso', 'Ramen', 'Python (programming language)', 'Basketball',
                '1983 Lisbon Open', 'Nephroptosis', 'Crackpot, North Yorkshire',
                'Pedro de Peralta', 'Ronnie Schell', 'Shatnez', 'The Debate (The West Wing)',
                'Masada Guitars', 'Richard Baker (cricketer)', 'Bathsheba (Gentileschi)',
                'List of Playboy Playmates of 1983', 'Mark Hammond (admiral)', 'Breggia (river)',
                'Hogwarts', 'Miskatonic University', 'W.R. Surles Memorial Library', 'CARS Tour', 'Yalobusha River']
    controls += ['Conscription in Switzerland', 'Glutaraldehyde', 'Stefano Marzano',
                 'Jeremy Vargas Sagastegui']
    names = sorted({name for title in controls for name in (title, title.replace(' ', '_'))})
    control_rows = assignment_db.execute(
        f'SELECT page_id, title FROM source.articles WHERE title IN ({",".join("?" for _ in names)})', names
    ).fetchall()
    report = {'snapshotId': export['snapshotId'],
              **RULE_FINGERPRINT, 'builderSha256': BUILDER_SHA256,
              'counts': counts, 'covered': len(covered), 'eligible': len(eligible),
              'memberships': article_rows, 'assignedToMultiple': overlap_count,
              'noPath': no_path_count, 'categoryless': len(eligible) - len(covered) - no_path_count,
              'controls': [article_evidence(pid, title) for pid, title in control_rows], 'samples': samples}
    args.audit_output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Wrote taxonomy audit: {args.audit_output}', flush=True)
assignment_db.close()
index_db.close()
os.remove(assignment_db_path)
if article_rows != sum(counts.values()):
    raise ValueError(
        f'Per-article rank count {article_rows:,} does not match taxonomy memberships {sum(counts.values()):,}'
    )
print(f'Wrote {article_rows:,} per-theme source rank rows', flush=True)
