"""Deterministic browse pages derived from the already verified source snapshot.

Only titles, byte lengths and traffic live here. No fabricated summaries or DEF.
SQLite performs the large sorts on disk; publication is independently resumable.
"""
import argparse
import base64
import hashlib
import json
import math
import sqlite3
import unicodedata
import zlib
from pathlib import Path
from catalogue_index.download import atomic_json, file_lock, log

TIERS = ('COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY')
MULTIPLIERS = dict(zip(TIERS, (.25, .4, .6, .75, .9, 1)))
CAPS = dict(zip(TIERS[1:], (4000, 6000, 7500, 9000, 10000)))
CHUNK_SIZE = 1024


def title_key(title):
    text = ''.join(c for c in unicodedata.normalize('NFKD', title.replace('_', ' '))
                   if not unicodedata.category(c).startswith('M')).lower()
    return text.encode('utf-8').hex()


def attack(size, tier):
    # JS Math.round for positive values (Python round uses bankers' rounding).
    raw = math.floor(2000 * MULTIPLIERS[tier] * math.log10(max(1, size)) + .5)
    return min(raw, CAPS.get(tier, raw))


def export_browse(root):
    artifact = json.loads((root / 'export.json').read_text())
    verification = json.loads((root / 'verification.json').read_text())
    if not verification.get('passed') or verification['sourcesIdentity'] != artifact['policy']['sourcesIdentity']:
        raise ValueError('Source verification is required before building browse pages')
    thresholds = sorted(artifact['policy']['thresholds'], key=lambda t: t['minPageviews'])
    with file_lock(root / 'browse.lock'):
        db = sqlite3.connect(f'file:{root / "index.sqlite"}?mode=ro', uri=True)
        db.create_function('title_key', 1, title_key, deterministic=True)
        db.create_function('attack', 2, attack, deterministic=True)
        destination = root / 'browse.ndjson'
        temporary = destination.with_suffix('.part')
        digest = hashlib.sha256()
        compressed = 0
        counts = {}
        try:
            with temporary.open('wb') as output:
                for sort in ('name', 'atk'):
                    for n, floor in enumerate(thresholds):
                        tier = floor['rarity']
                        ceiling = thresholds[n + 1]['minPageviews'] if n + 1 < len(thresholds) else 2**63 - 1
                        order = 'k,page_id' if sort == 'name' else 'a,k,page_id'
                        cursor = db.execute(f'''SELECT page_id,replace(title,'_',' '),views,article_bytes,
                            title_key(title) AS k,attack(article_bytes,?) AS a FROM articles
                            WHERE views>=? AND views<? ORDER BY {order}''', (tier, floor['minPageviews'], ceiling))
                        count = 0
                        chunk_index = 0
                        while rows := cursor.fetchmany(CHUNK_SIZE):
                            entries = []
                            for page_id, title, views, size, key, atk in rows:
                                key = f'{key}!{page_id:012d}' if sort == 'name' else f'{atk:06d}:{key}!{page_id:012d}'
                                entries.append([key, page_id, title, views, size])
                            # Sort keys are derivable; do not duplicate a title as both text and hex.
                            raw = json.dumps([entry[1:] for entry in entries], separators=(',', ':'), ensure_ascii=False).encode()
                            payload = zlib.compress(raw, 9)
                            record = dict(snapshotId=artifact['snapshotId'], sort=sort, rarity=tier,
                                          chunkIndex=chunk_index, cardCount=len(entries), rawBytes=len(raw),
                                          firstKey=entries[0][0], lastKey=entries[-1][0],
                                          sha256=hashlib.sha256(payload).hexdigest(),
                                          payload=base64.b64encode(payload).decode())
                            line = (json.dumps(record, separators=(',', ':')) + '\n').encode()
                            output.write(line)
                            digest.update(line)
                            compressed += len(payload)
                            count += len(entries)
                            chunk_index += 1
                        if count != artifact['counts'][tier]:
                            raise ValueError(f'Incomplete browse coverage for {tier}')
                        counts[f'{sort}:{tier}'] = dict(articles=count, chunks=chunk_index)
                        log(stage='browse', sort=sort, rarity=tier, articles=count, chunks=chunk_index)
            temporary.replace(destination)
            report = dict(version=1, snapshotId=artifact['snapshotId'], eligibleArticles=artifact['eligibleArticles'],
                          sha256=digest.hexdigest(), compressedBytes=compressed, counts=counts)
            atomic_json(root / 'browse.json', report)
            return report
        finally:
            db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    print(json.dumps(export_browse(args.directory)), flush=True)
