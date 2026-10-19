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
import re
import sqlite3
import csv
import json
import os
import re
from collections import Counter, defaultdict, deque
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--snapshot-root', type=Path, required=True)
parser.add_argument('--dump-date', required=True, help='Dump date suffix, e.g. 20261001')
parser.add_argument('--output', type=Path, required=True, help='Output gzip TSV path')
parser.add_argument('--article-output', type=Path, help='Output gzip TSV of dense theme/source ranks')
args = parser.parse_args()

ROOT = args.snapshot_root
PAGE_FILE = ROOT / f'enwiki-{args.dump_date}-page.sql.gz'
LINK_FILE = ROOT / f'enwiki-{args.dump_date}-categorylinks.sql.gz'
INDEX_FILE = ROOT / 'index.sqlite'
EXPORT_FILE = ROOT / 'export.json'
ARTICLE_OUTPUT = args.article_output or args.output.with_name(
    args.output.stem.replace('-compact', '') + '-articles.tsv.gz'
)

THEMES = {
    'nature-environment': ('Nature & Environment', ['Animals', 'Plants', 'Fungi', 'Geology', 'Zoos', 'Zoology', 'Wildlife conservation']),
    'science-technology': ('Science & Technology', ['Astronomy', 'Space exploration', 'Science', 'Physics', 'Chemistry', 'Biology', 'Mathematics', 'Computer science', 'Technology', 'Engineering']),
    'history-society': ('History & Society', ['History', 'Archaeology', 'Ancient history', 'Wars', 'Empires', 'Politics', 'Law', 'Society', 'Religion', 'Economics']),
    'health-education-sport': ('Health, Education & Sport', ['Health', 'Education', 'Sports', 'Games', 'Sports competitions']),
    'places-travel': ('Places & Travel', ['Geography', 'Countries', 'Cities', 'Travel']),
    'built-world-transport': ('Built World & Transport', ['Architecture', 'Buildings and structures', 'Transport']),
    'arts-entertainment': ('Arts & Entertainment', ['Art', 'Music', 'Film', 'Television', 'Literature', 'Theatre', 'Video games', 'Popular culture']),
    'food-everyday-culture': ('Food & Everyday Culture', ['Food and drink', 'Cuisine', 'Culture', 'Fashion', 'Languages']),
}
THEME_ORDER = list(THEMES)
MYSQL_ESCAPES = {ord('0'): b'\0', ord('n'): b'\n', ord('r'): b'\r', ord('t'): b'\t', ord('b'): b'\b', ord('Z'): b'\x1a'}

def is_non_thematic_category(name):
    """Ignore maintenance and metadata categories when assigning pack themes.

    These labels are attached for Wikipedia maintenance or cross-cutting
    metadata. Their paths can be just as short as the article's actual topic,
    so they otherwise create misleading memberships (for example, an animal
    tagged with its IUCN status can tie into Arts & Entertainment).
    """
    key = name.strip().replace('_', ' ').casefold()
    prefixes = (
        'all stub articles',
        'articles with ',
        'cs1 ',
        'commons category link is on wikidata',
        'coordinates on wikidata',
        'iucn red list ',
        'pages using ',
        'short description ',
        'taxonomy articles created by ',
        'wikipedia articles written in ',
        'year of birth uncertain',
        'year of death uncertain',
    )
    if key.startswith(prefixes):
        return True
    if re.fullmatch(r'\d{3,4} (births|deaths)', key):
        return True
    return False

def mysql_text(value):
    return re.sub(rb'\\(.)', lambda m: MYSQL_ESCAPES.get(m[1][0], m[1]), value).decode('utf-8', 'replace')

page_row = re.compile(rb"^\((\d+),(\d+),'((?:[^'\\]|\\.)*)',([01]),")
link_row = re.compile(rb"^\((\d+),.*,'(page|subcat|file)',\d+,(\d+)\),?$")

print('Reading category page IDs', flush=True)
category_ids = {}
with gzip.open(PAGE_FILE, 'rb') as stream:
    for line in stream:
        m = page_row.match(line)
        if m and int(m[2]) == 14:
            category_ids[mysql_text(m[3]).replace('_', ' ')] = int(m[1])

print('Using page IDs for category pages', flush=True)
category_page_ids = {category_id: category_id for category_id in category_ids.values()}

index_db = sqlite3.connect(INDEX_FILE)
eligible = {r[0] for r in index_db.execute('SELECT page_id FROM articles')}
print('Reading category linktargets from the cached catalogue index', flush=True)
linktarget_to_category = {}
for target_id, title in index_db.execute(
    'SELECT target_id, title FROM link_targets WHERE namespace = 14'
):
    cid = category_ids.get(title.replace('_', ' '))
    if cid is not None:
        linktarget_to_category[target_id] = cid

print('Building category tree', flush=True)
children = defaultdict(list)
assignment_db_path = ARTICLE_OUTPUT.with_suffix(ARTICLE_OUTPUT.suffix + '.sqlite')
assignment_db = sqlite3.connect(assignment_db_path)
assignment_db.execute('DROP TABLE IF EXISTS card_categories')
assignment_db.execute('CREATE TABLE card_categories(page_id INTEGER NOT NULL, category_id INTEGER NOT NULL, PRIMARY KEY(page_id, category_id))')
category_link_batch = []
with gzip.open(LINK_FILE, 'rb') as stream:
    for line in stream:
        if not line.startswith(b'('):
            continue
        m = link_row.match(line.rstrip(b'\r\n'))
        if not m:
            continue
        page_id = int(m[1])
        category_id = linktarget_to_category.get(int(m[3]))
        if m[2] == b'subcat':
            child = category_page_ids.get(page_id)
            if child is not None and category_id is not None:
                children[category_id].append(child)
        elif m[2] == b'page' and page_id in eligible and category_id is not None:
            category_link_batch.append((page_id, category_id))
            if len(category_link_batch) >= 50_000:
                assignment_db.executemany(
                    'INSERT OR IGNORE INTO card_categories(page_id, category_id) VALUES (?, ?)',
                    category_link_batch,
                )
                assignment_db.commit()
                category_link_batch = []
if category_link_batch:
    assignment_db.executemany(
        'INSERT OR IGNORE INTO card_categories(page_id, category_id) VALUES (?, ?)',
        category_link_batch,
    )
    assignment_db.commit()

id_to_category = {category_id: name for name, category_id in category_ids.items()}
theme_distances = {}
for theme, roots in THEMES.items():
    display_name, roots = roots
    missing = [root for root in roots if root not in category_ids]
    distances = {category_ids[root]: 0 for root in roots if root in category_ids}
    queue = deque(distances)
    while queue:
        parent = queue.popleft()
        for child in children.get(parent, ()):
            if child in distances:
                continue
            # Do not let a maintenance or biographical metadata category pass
            # a thematic path to all of its descendants.
            if is_non_thematic_category(id_to_category.get(child, '')):
                continue
            distances[child] = distances[parent] + 1
            queue.append(child)
    theme_distances[theme] = distances
    print(f'{display_name}: categories reachable={len(distances):,}; missing roots={missing}', flush=True)

assignment_db.execute('CREATE TABLE IF NOT EXISTS assignments(page_id INTEGER NOT NULL, pack_slug TEXT NOT NULL, PRIMARY KEY(page_id, pack_slug))')
assignment_db.execute('DELETE FROM assignments')
assignment_batch = []
category_to_themes = defaultdict(list)
id_to_category = {category_id: name for name, category_id in category_ids.items()}
for theme, distances in theme_distances.items():
    for cid, distance in distances.items():
        if not is_non_thematic_category(id_to_category.get(cid, '')):
            category_to_themes[cid].append((theme, distance))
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
            assigned = [theme for theme, distance in candidates.items() if distance == nearest]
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
    'SELECT page_id, category_id FROM card_categories ORDER BY page_id, category_id'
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
    for category_id in sorted(used_category_ids):
        category_name = id_to_category.get(category_id)
        if category_name is None or is_non_thematic_category(category_name):
            continue
        category_key = category_name.strip().replace('_', ' ').casefold()
        nearest = [
            (pack_slug, theme_distances[pack_slug][category_id])
            for pack_slug in THEME_ORDER
            if category_id in theme_distances[pack_slug]
        ]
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
assignment_db.close()
index_db.close()
os.remove(assignment_db_path)
if article_rows != sum(counts.values()):
    raise ValueError(
        f'Per-article rank count {article_rows:,} does not match taxonomy memberships {sum(counts.values()):,}'
    )
print(f'Wrote {article_rows:,} per-theme source rank rows', flush=True)
