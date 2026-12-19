"""Build real full-catalog memberships for the player-facing set concepts."""
import argparse
import json
import re
import sqlite3
from collections import Counter
from pathlib import Path

from .pipeline import parse_category_link, sql_records
from .curate_sets import MAX_SET_SIZE, MIN_SET_SIZE, thematic_members

SOURCE_EXCLUDES = (
    "articles ", "wikipedians", "wikipedias", "wikiproject", "userbox",
    "lists of ", "list of ", "works by ", "works about ", "films about ",
    "books about ", "songs about ", "albums by ", "template-class ",
    "stub-class ", "start-class ", "unassessed ", "unknown-importance ",
    "top-importance ", "featured articles", "good articles",
    "former member states of the united nations",
)


# Fiction matched by a real-world term ("Fictional physicists" for physicists,
# "Characters in Puppets Who Kill" for puppets) put comic-book villains in
# science sets. These sets are about characters, so keep their sources.
CHARACTER_THEMED_SETS = frozenset({
    "The Golden Age of Animation",
    "Guardians of Olympus",
    "Puppets Take the Stage",
    "Scripts Before the Alphabet",
})
_FICTION_SOURCE = re.compile(r"\bfictional\b|\bcharacters?\b")


def is_fiction_source(category):
    """True for a category about fictional people, places or characters."""
    return _FICTION_SOURCE.search(category.casefold()) is not None


def source_allowed(set_title, category):
    return set_title in CHARACTER_THEMED_SETS or not is_fiction_source(category)


def load_article_exclusions(path, concept_names):
    """Editorial removals: real articles a category match got wrong for a set."""
    if path is None or not Path(path).exists():
        return {}
    exclusions = json.loads(Path(path).read_text(encoding="utf-8"))
    unknown = set(exclusions) - set(concept_names)
    if unknown:
        raise ValueError(f"Article exclusions reference unknown sets: {sorted(unknown)!r}")
    normalized = {}
    for set_title, titles in exclusions.items():
        if len(titles) != len(set(titles)):
            raise ValueError(f"Article exclusions for {set_title} contain duplicates")
        normalized[set_title] = {title.replace(" ", "_") for title in titles}
    return normalized


def apply_article_exclusions(manifest, member_rows, exclusions, version):
    """Drop excluded members from an existing snapshot and recount it.

    Lets a reviewed removal ship without re-reading the full category dump; a
    later full regeneration applies the same exclusions on its own.
    """
    kept = [
        row for row in member_rows
        if row["title"] not in exclusions.get(row["set"], ())
    ]
    counts = Counter(row["set"] for row in kept)
    for entry in manifest["sets"]:
        entry["memberCount"] = counts.get(entry["title"], 0)
        if entry["memberCount"] < MIN_SET_SIZE:
            raise ValueError(f"{entry['title']} would drop below {MIN_SET_SIZE} members")
    manifest["membershipCount"] = len(kept)
    manifest["curationVersion"] = version
    return manifest, kept


def normalize_phrase(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.casefold()))


def phrase_matches(category, phrase):
    normalized_category = normalize_phrase(category)
    normalized_phrase = normalize_phrase(phrase)
    if not normalized_phrase:
        return False
    return f" {normalized_phrase} " in f" {normalized_category} "


def source_category_score(category, phrases):
    """Prefer a precise source phrase over a broad lexical match."""
    normalized_category = normalize_phrase(category)
    category_words = normalized_category.split()
    best = 0
    for phrase in phrases:
        normalized_phrase = normalize_phrase(phrase)
        if not normalized_phrase or not phrase_matches(category, phrase):
            continue
        phrase_words = normalized_phrase.split()
        score = len(phrase_words) * 10_000
        if normalized_category == normalized_phrase:
            score += 5_000
        score -= max(0, len(category_words) - len(phrase_words))
        best = max(best, score)
    return best


def discover_sources(db, concepts, terms_by_set):
    if set(terms_by_set) != {item["setName"] for item in concepts}:
        raise ValueError("Source terms must cover every set concept exactly once")
    phrase_owners = {}
    for set_title, phrases in terms_by_set.items():
        for phrase in phrases:
            tokens = tuple(normalize_phrase(phrase).split())
            if tokens:
                phrase_owners.setdefault(tokens, set()).add(set_title)
    phrases_by_first_token = {}
    for tokens, owners in phrase_owners.items():
        phrases_by_first_token.setdefault(tokens[0], []).append((tokens, owners))
    sources = {item["setName"]: set() for item in concepts}
    for _, category in db.execute(
        "SELECT target_id,title FROM link_targets WHERE namespace=14"
    ):
        if category.casefold().startswith(SOURCE_EXCLUDES):
            continue
        tokens = normalize_phrase(category).split()
        for start, token in enumerate(tokens):
            for phrase, owners in phrases_by_first_token.get(token, ()):
                if tuple(tokens[start : start + len(phrase)]) == phrase:
                    for set_title in owners:
                        if source_allowed(set_title, category):
                            sources[set_title].add(category)
    sources = {title: sorted(categories, key=str.casefold) for title, categories in sources.items()}
    return sources


def import_selected_links(db, dump_path, source_categories):
    category_to_sets = {}
    for set_title, categories in source_categories.items():
        for category in categories:
            category_to_sets.setdefault(category, set()).add(set_title)
    target_to_category = {
        target_id: category
        for target_id, category in db.execute(
            "SELECT target_id,title FROM link_targets WHERE namespace=14"
        )
        if category in category_to_sets
    }
    if not target_to_category:
        raise ValueError("No source categories matched the link-target index")

    pending = []
    processed = 0
    inserted = 0
    cursor = 0

    def flush():
        nonlocal inserted
        if pending:
            db.executemany(
                "INSERT OR IGNORE INTO category_links(page_id,category) VALUES (?,?)",
                pending,
            )
            inserted += len(pending)
            pending.clear()
            db.commit()

    for line_number, line in sql_records(dump_path, "categorylinks", cursor):
        page_id, target_id = parse_category_link(line)
        category = target_to_category.get(target_id)
        if category is not None:
            pending.append((page_id, category))
            if len(pending) >= 25_000:
                flush()
        processed += 1
        if processed % 5_000_000 == 0:
            flush()
            print(
                json.dumps(
                    {
                        "stage": "selected-category-links",
                        "sqlLine": line_number,
                        "selectedTargets": len(target_to_category),
                        "insertedRows": inserted,
                    }
                ),
                flush=True,
            )
    flush()
    return len(target_to_category), inserted


def build_snapshot(index_path, concepts_path, terms_path, dump_path, wiki_date, version,
                   manifest_path, members_path, registry_path, picks_path,
                   skip_link_import=False, exclusions_path=None):
    concepts = json.loads(concepts_path.read_text(encoding="utf-8"))
    terms_by_set = json.loads(terms_path.read_text(encoding="utf-8"))
    picks_by_set = json.loads(picks_path.read_text(encoding="utf-8"))
    if len(concepts) != len({item["setName"] for item in concepts}):
        raise ValueError("Set concepts must have unique names")
    concept_names = {item["setName"] for item in concepts}
    concepts_by_name = {item["setName"]: item for item in concepts}
    exclusions = load_article_exclusions(exclusions_path, concept_names)
    if set(picks_by_set) - concept_names:
        raise ValueError("Manual article picks reference an unknown set")
    for title, picks in picks_by_set.items():
        if len(picks) != len(set(picks)):
            raise ValueError(f"Manual article picks for {title} contain duplicates")
        if len(picks) > concepts_by_name[title]["cardCount"]:
            raise ValueError(f"Manual article picks for {title} exceed its target card count")

    db = sqlite3.connect(index_path)
    try:
        source_categories = discover_sources(db, concepts, terms_by_set)
        selected_categories = sorted({category for categories in source_categories.values()
                                      for category in categories})
        if skip_link_import:
            target_count = len(selected_categories)
        else:
            import_selected_links(db, dump_path, source_categories)
            target_count = len(selected_categories)
        imported = 0
        for offset in range(0, len(selected_categories), 100):
            batch = selected_categories[offset : offset + 100]
            placeholders = ",".join("?" for _ in batch)
            imported += db.execute(
                f"SELECT COUNT(*) FROM category_links WHERE category IN ({placeholders})",
                batch,
            ).fetchone()[0]
        manual_titles = sorted({title for titles in picks_by_set.values() for title in titles})
        manual_articles = {}
        for offset in range(0, len(manual_titles), 500):
            batch = manual_titles[offset : offset + 500]
            placeholders = ",".join("?" for _ in batch)
            manual_articles.update(db.execute(
                f"SELECT title,page_id FROM articles WHERE title IN ({placeholders})",
                batch,
            ).fetchall())
        missing_picks = sorted(set(manual_titles) - set(manual_articles))
        if missing_picks:
            raise ValueError("Manual article titles are not eligible catalog articles: "
                             + repr(missing_picks))
        articles = db.execute("SELECT COUNT(*) FROM articles").fetchone()[0]

        entries = []
        missing = []
        oversized = []
        member_rows = []
        for concept in concepts:
            title = concept["setName"]
            categories = source_categories[title]
            article_picks = picks_by_set.get(title, ())
            if not categories and not article_picks:
                missing.append((title, "no source categories matched"))
                continue
            category_scores = {
                category: source_category_score(category, terms_by_set[title])
                for category in categories
            }
            rows_by_page = {}
            for offset in range(0, len(categories), 100):
                batch = categories[offset : offset + 100]
                placeholders = ",".join("?" for _ in batch)
                rows = db.execute(
                    "SELECT a.page_id,a.title,a.views,l.category FROM category_links l "
                    "JOIN articles a ON a.page_id=l.page_id "
                    f"WHERE l.category IN ({placeholders})",
                    batch,
                ).fetchall()
                for page_id, page_title, views, category in rows:
                    score = category_scores[category]
                    previous = rows_by_page.get(page_id)
                    if previous is None or score > previous[2]:
                        rows_by_page[page_id] = (page_title, views, score, False)
            for article_title in picks_by_set.get(title, ()):
                page_id = manual_articles[article_title]
                previous = rows_by_page.get(page_id)
                rows_by_page[page_id] = (
                    article_title,
                    previous[1] if previous else 0,
                    previous[2] if previous else 0,
                    True,
                )
            candidates = [
                (page_id, value[0])
                for page_id, value in rows_by_page.items()
            ]
            eligible = set(page_id for page_id, _ in thematic_members(title, candidates))
            excluded = exclusions.get(title, ())
            rows = [
                (page_id, value[0], value[1], value[2], value[3])
                for page_id, value in rows_by_page.items()
                if page_id in eligible and value[0] not in excluded
            ]
            candidate_count = len(rows)
            if len(rows) < MIN_SET_SIZE:
                missing.append((title, len(rows)))
                continue
            # The target count is the authored binder size. If a broad set of
            # source categories finds more candidates, keep the most specific
            # matches first, then the most-read eligible articles. Explicit
            # editorial picks always stay in the final roster.
            rows.sort(key=lambda row: (not row[4], -row[3], -row[2], row[1].casefold()))
            rows = rows[: concept["cardCount"]]
            if len(rows) > MAX_SET_SIZE:
                oversized.append((title, len(rows)))
                continue
            entries.append(
                {
                    "title": title,
                    "family": concept["category"],
                    "memberCount": len(rows),
                    "candidateCount": candidate_count,
                    "description": concept["description"],
                    "targetCount": concept["cardCount"],
                    "difficultyTier": concept["tier"],
                    "sourceCategories": categories,
                    "sourceArticleTitles": picks_by_set.get(title, []),
                }
            )
            member_rows.extend((page_id, page_title, title) for page_id, page_title, *_ in rows)

        member_rows.sort(key=lambda row: (row[0], row[2]))
        membership_count = len(member_rows)
        manifest = {
            "schemaVersion": 1,
            "curationVersion": version,
            "source": {
                "wiki": "enwiki",
                "wikiDate": wiki_date,
                "eligibleArticles": articles,
                "membership": "direct curated article categories and exact article-title picks",
                "selection": "target-sized binders selected by source specificity and article readership; exact-title picks are retained",
            },
            "minimumSetSize": MIN_SET_SIZE,
            "maximumSetSize": MAX_SET_SIZE,
            "setCount": len(entries),
            "membershipCount": membership_count,
            "excludedUndersizedSets": [
                {"title": title, "memberCount": count} for title, count in missing
            ],
            "excludedOversizedSets": [
                {"title": title, "memberCount": count} for title, count in oversized
            ],
            "sourceCategoryTargets": target_count,
            "importedCategoryLinks": imported,
            "sets": entries,
        }
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        with members_path.open("w", encoding="utf-8", newline="\n") as output:
            for page_id, title, set_title in member_rows:
                output.write(
                    json.dumps(
                        {"pageId": page_id, "title": title, "set": set_title},
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )
                    + "\n"
                )
        registry_path.write_text(
            "/* Generated by scripts/catalogue_index/curate_generated_sets.py. */\n"
            "export const CURATED_COLLECTION_SET_TITLES = [\n"
            + "".join(f"  {json.dumps(item['title'])},\n" for item in entries)
            + "] as const;\n\n"
            + "export const CURATED_COLLECTION_SET_TITLE_KEYS: ReadonlySet<string> = new Set(\n"
            + "  CURATED_COLLECTION_SET_TITLES.map((title) => title.toLocaleLowerCase('en')),\n"
            + ");\n",
            encoding="utf-8",
        )
        print(
            json.dumps(
                {
                    "setCount": len(entries),
                    "membershipCount": membership_count,
                    "missing": missing,
                    "missingSources": {
                        title: categories[:30]
                        for title, categories in source_categories.items()
                        if any(missing_title == title for missing_title, _ in missing)
                    },
                    "oversized": oversized,
                },
                ensure_ascii=False,
            )
        )
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, type=Path)
    parser.add_argument("--concepts", type=Path, default=Path("data/collection-set-concepts.en.json"))
    parser.add_argument("--source-terms", type=Path, default=Path("data/collection-set-source-terms.en.json"))
    parser.add_argument("--article-picks", type=Path, default=Path("data/collection-set-article-picks.en.json"))
    parser.add_argument("--categorylinks", required=True, type=Path)
    parser.add_argument("--wiki-date", required=True)
    parser.add_argument("--curation-version", type=int, default=7)
    parser.add_argument("--output", type=Path, default=Path("data/collection-sets.en.json"))
    parser.add_argument("--members-output", type=Path, default=Path("data/collection-set-members.en.jsonl"))
    parser.add_argument("--registry-output", type=Path, default=Path("src/lib/categories/curated-sets.ts"))
    parser.add_argument("--article-exclusions", type=Path, default=Path("data/collection-set-article-exclusions.en.json"))
    parser.add_argument("--skip-link-import", action="store_true")
    args = parser.parse_args()
    build_snapshot(
        args.index, args.concepts, args.source_terms, args.categorylinks,
        args.wiki_date, args.curation_version, args.output, args.members_output,
        args.registry_output, args.article_picks, args.skip_link_import,
        args.article_exclusions,
    )


if __name__ == "__main__":
    main()
