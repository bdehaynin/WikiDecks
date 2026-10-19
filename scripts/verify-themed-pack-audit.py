"""Check the full-snapshot audit against the exact source rules before import."""
import argparse
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('audit', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
report = json.loads(args.audit.read_text(encoding='utf-8'))
files = {
    'rootsSha256': root / 'src/data/themed-pack-roots.en.json',
    'categoryRulesSha256': root / 'src/data/themed-pack-category-rules.en.json',
    'assignmentRulesSha256': root / 'scripts/themed_pack_rules.py',
    'builderSha256': root / 'scripts/build-themed-pack-category-map.py',
}
for field, path in files.items():
    # Git stores LF; a local Windows builder can execute CRLF source. Accept
    # only this newline-equivalent representation, never different rule text.
    source = path.read_bytes().replace(b'\r\n', b'\n')
    hashes = {hashlib.sha256(value).hexdigest() for value in
              (source, source.replace(b'\n', b'\r\n'))}
    if report.get(field) not in hashes:
        raise ValueError(f'Audit does not match current {path.name}; regenerate before import.')
counts = report['counts']
assert len(counts) == 8 and min(counts.values()) >= 100_000
assert report['covered'] / report['eligible'] >= 0.999
assert report['covered'] + report['noPath'] + report['categoryless'] == report['eligible']
assert sum(counts.values()) == report['memberships']
controls = {row['title']: set(row['themes']) for row in report['controls']}
expectations = {
    'Respiratory failure': ({'health-education-sport'}, {'nature-environment', 'history-society'}),
    'Nephroptosis': ({'health-education-sport'}, {'nature-environment'}),
    'Ronnie Schell': ({'arts-entertainment'}, {'history-society', 'science-technology'}),
    '1983 Lisbon Open': ({'health-education-sport'}, {'nature-environment', 'built-world-transport'}),
    'Bathsheba (Gentileschi)': ({'arts-entertainment'}, {'food-everyday-culture', 'science-technology'}),
    'List of Playboy Playmates of 1983': ({'arts-entertainment'}, {'history-society'}),
    'Masada Guitars': ({'arts-entertainment'}, {'food-everyday-culture'}),
    'Richard Baker (cricketer)': ({'health-education-sport'}, {'places-travel'}),
    'John Blount, 3rd Baron Mountjoy': ({'history-society'}, {'nature-environment', 'food-everyday-culture'}),
    'Breggia (river)': ({'nature-environment', 'places-travel'}, {'built-world-transport'}),
    'Torii': ({'built-world-transport', 'history-society'}, set()),
    'Hogwarts': ({'arts-entertainment'}, {'health-education-sport', 'built-world-transport', 'places-travel'}),
    'W.R. Surles Memorial Library': ({'built-world-transport'}, {'science-technology'}),
    'CARS Tour': ({'health-education-sport'}, {'food-everyday-culture'}),
    'Yalobusha River': ({'nature-environment', 'places-travel'}, {'food-everyday-culture'}),
    'Pablo Picasso': ({'arts-entertainment'}, {'food-everyday-culture', 'health-education-sport'}),
    'Python (programming language)': ({'science-technology'}, {'food-everyday-culture'}),
    'Ramen': ({'food-everyday-culture'}, set()),
    'World War II': ({'history-society'}, set()),
    'Conscription in Switzerland': ({'history-society'}, {'places-travel'}),
    'Glutaraldehyde': ({'health-education-sport', 'science-technology'}, {'nature-environment'}),
    'Jeremy Vargas Sagastegui': ({'history-society'}, {'places-travel'}),
}
for title, (required, forbidden) in expectations.items():
    actual = controls.get(title)
    if actual is None or not required <= actual or actual & forbidden:
        raise ValueError(f'Control failed for {title}: {sorted(actual) if actual is not None else "missing"}')
for theme, rows in report['samples'].items():
    assert len(rows) == 40 and len({row['pageId'] for row in rows}) == 40
    assert all(theme in row['themes'] and set(row['themes']) <= counts.keys() for row in rows)
print(f'Verified {len(expectations)} control articles, 320 review samples, and {report["covered"]:,} / {report["eligible"]:,} coverage.')
