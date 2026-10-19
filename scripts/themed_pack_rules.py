"""Auditable topic roots and graph traversal rules for themed boosters."""
import re
import json
import hashlib
from pathlib import Path
from collections import deque

DATA_DIRECTORY = Path(__file__).resolve().parent.parent / 'src' / 'data'
ROOTS_FILE = DATA_DIRECTORY / 'themed-pack-roots.en.json'
ROOT_BYTES = ROOTS_FILE.read_bytes()
RULE_BYTES = (DATA_DIRECTORY / 'themed-pack-category-rules.en.json').read_bytes()
ROOT_CONFIG = json.loads(ROOT_BYTES)
THEMES = {slug: (entry['name'], entry['roots']) for slug, entry in ROOT_CONFIG.items()}
THEME_ORDER = list(THEMES)
TOPIC_RULES = [
    (tuple(rule['themes']), re.compile('|'.join(f'(?:{pattern})' for pattern in rule['patterns']), re.I))
    for rule in json.loads(RULE_BYTES)
]
RULE_FINGERPRINT = {
    'rootsSha256': hashlib.sha256(ROOT_BYTES).hexdigest(),
    'categoryRulesSha256': hashlib.sha256(RULE_BYTES).hexdigest(),
    'assignmentRulesSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
}


def direct_topic_anchors(name):
    """Recognize category entity types before following looser subject links.

    Rule order keeps a work *about* a topic in its own medium: a film about a
    disease is an Arts card, not a medical card merely through that subject.
    These match category labels; article titles never determine membership.
    """
    if is_non_thematic_category(name):
        return ()
    for themes, pattern in TOPIC_RULES:
        if pattern.search(name):
            return themes
    return ()


def supported_themes(support):
    """Retain overlap when its category evidence is at least half the best."""
    best = max(support.values(), default=0)
    return [theme for theme in THEME_ORDER if support.get(theme, 0) > 0 and support[theme] * 2 >= best]

def is_non_thematic_category(name):
    """Ignore maintenance and metadata categories when assigning pack themes.

    These labels are attached for Wikipedia maintenance or cross-cutting
    metadata. Their paths can be just as short as the article's actual topic,
    so they otherwise create misleading memberships (for example, an animal
    tagged with its IUCN status can tie into Arts & Entertainment).
    """
    key = name.strip().replace('_', ' ').casefold()
    prefixes = (
        'all articles ',
        'all wikipedia ',
        'all stub articles',
        'articles ',
        'articles with ',
        'cs1 ',
        'commons category ',
        'coordinates on wikidata',
        'iucn red list ',
        'pages using ',
        'short description ',
        'taxonomy articles created by ',
        'wikipedia articles written in ',
        'wikipedia ',
        'automatic category toc ',
        'categories requiring ',
        'category main article ',
        'webarchive template ',
        'use dmy dates',
        'use mdy dates',
        'year of birth missing',
        'year of death missing',
        'taxa named by ',
        'year of birth uncertain',
        'year of death uncertain',
    )
    if key.startswith(prefixes):
        return True
    if key in {'living people', 'possibly living people', 'hidden categories', 'tracking categories'}:
        return True
    if re.fullmatch(r'\d{3,4} (births|deaths)', key):
        return True
    if re.search(r'\bdescribed in \d{3,4}$', key):
        return True
    return False


def build_theme_distances(category_ids, children, report=True):
    """Find nearest topic anchors without propagating metadata shortcuts."""
    id_to_category = {cid: name for name, cid in category_ids.items()}
    result = {}
    for theme, (display_name, roots) in THEMES.items():
        missing = [root for root in roots if root not in category_ids]
        distances = {category_ids[root]: 0 for root in roots if root in category_ids}
        queue = deque(distances)
        while queue:
            parent = queue.popleft()
            for child in children.get(parent, ()):
                if child in distances or is_non_thematic_category(id_to_category.get(child, '')):
                    continue
                distances[child] = distances[parent] + 1
                queue.append(child)
        result[theme] = distances
        if report:
            print(f'{display_name}: categories reachable={len(distances):,}; missing roots={missing}', flush=True)
    return result

