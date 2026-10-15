import base64
import hashlib
import json
import sqlite3
import tempfile
import unittest
import zlib
from pathlib import Path
from catalogue_index.browse import export_browse, title_key, attack, TIERS
from catalogue_index.enrichment_candidates import export_candidates

class BrowseTests(unittest.TestCase):
    def test_verified_complete_export_and_reproducibility(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db = sqlite3.connect(root/'index.sqlite')
            db.execute('CREATE TABLE articles(page_id INTEGER,title TEXT,views INTEGER,article_bytes INTEGER)')
            db.executemany('INSERT INTO articles VALUES (?,?,?,?)', [(n+1, f'Éclair_{n}', n*100, 12345) for n in range(6)])
            db.commit(); db.close()
            artifact = dict(snapshotId='a'*32,eligibleArticles=6,counts={tier:1 for tier in TIERS},policy=dict(sourcesIdentity='test',thresholds=[dict(rarity=tier,minPageviews=n*100) for n,tier in enumerate(TIERS)]))
            (root/'export.json').write_text(json.dumps(artifact))
            (root/'verification.json').write_text(json.dumps(dict(passed=True,sourcesIdentity='test')))
            first = export_browse(root)
            self.assertEqual(first['sha256'],hashlib.sha256((root/'browse.ndjson').read_bytes()).hexdigest())
            lines = [json.loads(line) for line in (root/'browse.ndjson').read_text().splitlines()]
            self.assertEqual(len(lines),12)
            for line in lines:
                rows=json.loads(zlib.decompress(base64.b64decode(line['payload'])))
                self.assertEqual(len(rows),line['cardCount'])
                self.assertEqual(len(rows[0]),4)
            self.assertEqual(first,export_browse(root))
            candidates=export_candidates(root,6)
            self.assertEqual(candidates['target'],6)
            self.assertEqual(sum(candidates['allocations'].values()),6)
            rows=[json.loads(line) for line in (root/candidates['file']).read_text().splitlines()]
            self.assertEqual(len({row['pageId'] for row in rows}),6)
            self.assertEqual({row['rarity'] for row in rows},set(TIERS))
            self.assertEqual(candidates,export_candidates(root,6))
            (root/'verification.json').write_text(json.dumps(dict(passed=False,sourcesIdentity='test')))
            with self.assertRaises(ValueError):export_browse(root)

    def test_shared_order_and_attack(self):
        self.assertEqual(title_key('Éclair_test'),title_key('eclair test'))
        self.assertEqual(attack(1000000,'LEGENDARY'),10000)
        self.assertEqual(attack(1000,'COMMON'),1500)

if __name__=='__main__':unittest.main()
