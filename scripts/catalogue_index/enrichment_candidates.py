"""Export a deterministic, diverse batch from the downloaded source index.

Allocations favor rare cards so initial catalog pages gain artwork first. Source
IDs and snapshot metrics come from the existing verified dump, not list=random.
"""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path
from catalogue_index.download import atomic_json

WEIGHTS = {'LEGENDARY': .18, 'ULTRA_RARE': .25, 'SUPER_RARE': .22,
           'RARE': .18, 'PC': .12, 'COMMON': .05}


def export_candidates(root, target):
    if not 1 <= target <= 100000:
        raise ValueError('Choose a launch batch between 1 and 100000 articles')
    artifact = json.loads((root/'export.json').read_text())
    verification=json.loads((root/'verification.json').read_text())
    if not verification.get('passed') or verification['sourcesIdentity']!=artifact['policy']['sourcesIdentity']:
        raise ValueError('Verified source data are required')
    thresholds = sorted(artifact['policy']['thresholds'],key=lambda row:row['minPageviews'])
    limits = {tier:min(artifact['counts'][tier],int(target*weight)) for tier,weight in WEIGHTS.items()}
    remaining=target-sum(limits.values())
    for tier in reversed(WEIGHTS):
        add=min(remaining,artifact['counts'][tier]-limits[tier]);limits[tier]+=add;remaining-=add
    if remaining:raise ValueError('Target exceeds source population')
    destination=root/f'enrichment-{target}.ndjson'
    temporary=destination.with_suffix('.part')
    db=sqlite3.connect(f'file:{root/"index.sqlite"}?mode=ro',uri=True)
    digest=hashlib.sha256();count=0
    try:
        with temporary.open('wb') as output:
            for tier in WEIGHTS:
                n=next(n for n,row in enumerate(thresholds) if row['rarity']==tier)
                floor=thresholds[n]['minPageviews'];ceiling=thresholds[n+1]['minPageviews'] if n+1<len(thresholds) else 2**63-1
                rows=db.execute('SELECT page_id,title,views,article_bytes FROM articles WHERE views>=? AND views<? ORDER BY views DESC,page_id LIMIT ?',(floor,ceiling,limits[tier]))
                for page_id,title,views,size in rows:
                    line=(json.dumps(dict(pageId=page_id,wikiTitle=title.replace('_',' '),rarity=tier,views=views,articleBytes=size),ensure_ascii=False,separators=(',',':'))+'\n').encode()
                    digest.update(line);output.write(line);count+=1
        if count!=target:raise ValueError('Incomplete candidate export')
        temporary.replace(destination)
        manifest=dict(version=1,snapshotId=artifact['snapshotId'],target=target,allocations=limits,sha256=digest.hexdigest(),file=destination.name)
        atomic_json(destination.with_suffix('.json'),manifest)
        return manifest
    finally:db.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('directory',type=Path);parser.add_argument('--target',type=int,default=25000)
    args=parser.parse_args();print(json.dumps(export_candidates(args.directory,args.target)),flush=True)
