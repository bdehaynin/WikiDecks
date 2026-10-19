"""Cache the category graph and article links from one verified local snapshot.

The cache contains source data only; changing taxonomy rules never requires
decompressing the multi-gigabyte Wikimedia dumps again. Incomplete builds use
a separate file and cannot be mistaken for a complete snapshot.
"""
import gzip
import json
import os
import re
import sqlite3
from collections import defaultdict
from pathlib import Path

PAGE_ROW = re.compile(rb"^\((\d+),(\d+),'((?:[^'\\]|\\.)*)',([01]),")
LINK_ROW = re.compile(rb"^\((\d+),.*,'(page|subcat|file)',\d+,(\d+)\),?$")
MYSQL_ESCAPES = {ord('0'): b'\0', ord('n'): b'\n', ord('r'): b'\r', ord('t'): b'\t', ord('b'): b'\b', ord('Z'): b'\x1a'}


def mysql_text(value):
    return re.sub(rb'\\(.)', lambda m: MYSQL_ESCAPES.get(m[1][0], m[1]), value).decode('utf-8', 'replace')


def load_snapshot(root, dump_date, cache_path):
    root, cache_path = Path(root), Path(cache_path)
    page_file = root / f'enwiki-{dump_date}-page.sql.gz'
    link_file = root / f'enwiki-{dump_date}-categorylinks.sql.gz'
    export = json.loads((root / 'export.json').read_text(encoding='utf-8'))
    fingerprint = json.dumps({
        'format': 1, 'snapshot': export['snapshotId'],
        'files': [(f.name, f.stat().st_size, f.stat().st_mtime_ns) for f in (page_file, link_file)],
    }, sort_keys=True)
    if cache_path.exists():
        db = sqlite3.connect(cache_path)
        row = db.execute('SELECT fingerprint FROM snapshot_metadata').fetchone()
        if row and row[0] == fingerprint:
            print(f'Reusing complete snapshot graph: {cache_path}', flush=True)
            return read_graph(db)
        db.close()
        raise ValueError('Snapshot cache differs from its source; choose a new cache path.')

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    building = cache_path.with_suffix(cache_path.suffix + '.building')
    # A previous interrupted build has no published metadata and is disposable.
    db = sqlite3.connect(building)
    db.executescript('''
      DROP TABLE IF EXISTS category_nodes;
      DROP TABLE IF EXISTS category_edges;
      DROP TABLE IF EXISTS card_categories;
      DROP TABLE IF EXISTS snapshot_metadata;
      CREATE TABLE category_nodes(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE category_edges(parent_id INTEGER NOT NULL, child_id INTEGER NOT NULL);
      CREATE TABLE card_categories(page_id INTEGER NOT NULL, category_id INTEGER NOT NULL,
        PRIMARY KEY(page_id, category_id)) WITHOUT ROWID;
      CREATE TABLE snapshot_metadata(fingerprint TEXT NOT NULL);
    ''')
    print('Reading category page IDs', flush=True)
    categories = {}
    with gzip.open(page_file, 'rb') as stream:
        for line in stream:
            match = PAGE_ROW.match(line)
            if match and int(match[2]) == 14:
                categories[mysql_text(match[3]).replace('_', ' ')] = int(match[1])
    db.executemany('INSERT INTO category_nodes VALUES (?, ?)', ((cid, name) for name, cid in categories.items()))
    db.commit()
    source = sqlite3.connect(f'file:{(root / "index.sqlite").as_posix()}?mode=ro', uri=True)
    eligible = {row[0] for row in source.execute('SELECT page_id FROM articles')}
    targets = {target: categories[title.replace('_', ' ')]
               for target, title in source.execute('SELECT target_id, title FROM link_targets WHERE namespace = 14')
               if title.replace('_', ' ') in categories}
    category_pages = set(categories.values())
    print(f'Caching category tree and article links ({len(categories):,} categories)', flush=True)
    edges, articles = [], []
    matched = 0
    with gzip.open(link_file, 'rb') as stream:
        for line in stream:
            match = LINK_ROW.match(line.rstrip(b'\r\n')) if line.startswith(b'(') else None
            if not match:
                continue
            page_id, category_id = int(match[1]), targets.get(int(match[3]))
            if category_id is None:
                continue
            if match[2] == b'subcat' and page_id in category_pages:
                edges.append((category_id, page_id))
            elif match[2] == b'page' and page_id in eligible:
                articles.append((page_id, category_id))
            if len(edges) + len(articles) >= 50_000:
                db.executemany('INSERT INTO category_edges VALUES (?, ?)', edges)
                db.executemany('INSERT OR IGNORE INTO card_categories VALUES (?, ?)', articles)
                matched += len(edges) + len(articles)
                db.commit()
                edges, articles = [], []
                if matched % 5_000_000 < 50_000:
                    print(f'  cached {matched:,} graph/article links', flush=True)
    db.executemany('INSERT INTO category_edges VALUES (?, ?)', edges)
    db.executemany('INSERT OR IGNORE INTO card_categories VALUES (?, ?)', articles)
    db.execute('INSERT INTO snapshot_metadata VALUES (?)', (fingerprint,))
    db.commit()
    db.close()
    source.close()
    os.replace(building, cache_path)
    return read_graph(sqlite3.connect(cache_path))


def read_graph(db):
    category_ids = {name: cid for cid, name in db.execute('SELECT id, name FROM category_nodes')}
    children = defaultdict(list)
    for parent, child in db.execute('SELECT parent_id, child_id FROM category_edges'):
        children[parent].append(child)
    return db, category_ids, children


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot-root', required=True)
    parser.add_argument('--dump-date', required=True)
    parser.add_argument('--cache', required=True)
    args = parser.parse_args()
    db, categories, children = load_snapshot(args.snapshot_root, args.dump_date, args.cache)
    print(f'Ready: {len(categories):,} categories, {sum(map(len, children.values())):,} category edges', flush=True)
    db.close()
