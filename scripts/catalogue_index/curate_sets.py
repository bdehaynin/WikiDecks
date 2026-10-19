"""Build the reviewed player-facing set manifest from a full source snapshot.

The allowlist is intentionally explicit. Raw Wikipedia categories are useful
evidence, but must never be exposed as collectible themes automatically.
"""
import argparse
import json
import re
import sqlite3
from pathlib import Path


CURATED = {
    "Food & drink": [
        "American cuisine", "Argentine cuisine", "Australian cuisine", "Austrian cuisine",
        "Bangladeshi cuisine", "Belgian cuisine", "Brazilian cuisine", "British cuisine",
        "Burmese cuisine", "Canadian cuisine", "Caribbean cuisine", "Chinese cuisine",
        "Colombian cuisine", "Egyptian cuisine", "Ethiopian cuisine", "Filipino cuisine",
        "French cuisine", "German cuisine", "Greek cuisine", "Indian cuisine",
        "Indonesian cuisine", "Iranian cuisine", "Italian cuisine", "Japanese cuisine", "Korean cuisine",
        "Lebanese cuisine", "Malaysian cuisine", "Mexican cuisine", "Moroccan cuisine",
        "Nepalese cuisine", "New Zealand cuisine", "Nigerian cuisine",
        "Pakistani cuisine", "Peruvian cuisine", "Polish cuisine", "Portuguese cuisine",
        "Russian cuisine", "Singaporean cuisine",
        "South African cuisine", "Spanish cuisine", "Swedish cuisine", "Thai cuisine",
        "Turkish cuisine", "Vietnamese cuisine",
        "Blue cheeses", "Cheese desserts", "Cheese dishes", "Cheese sandwiches",
        "Cow's-milk cheeses", "English cheeses", "French cheeses", "Goat's-milk cheeses",
        "Italian cheeses", "Sheep's-milk cheeses", "Smoked cheeses", "Swiss cheeses",
        "Chocolate bars", "Chocolate desserts", "National dishes", "Types of pasta",
    ],
    "World heritage": [
        "World Heritage Sites in Argentina", "World Heritage Sites in Belgium",
        "World Heritage Sites in Brazil", "World Heritage Sites in Canada",
        "World Heritage Sites in Chile", "World Heritage Sites in China",
        "World Heritage Sites in Croatia", "World Heritage Sites in England",
        "World Heritage Sites in Ethiopia", "World Heritage Sites in France",
        "World Heritage Sites in Germany", "World Heritage Sites in Greece",
        "World Heritage Sites in India", "World Heritage Sites in Indonesia",
        "World Heritage Sites in Iran", "World Heritage Sites in Israel",
        "World Heritage Sites in Italy", "World Heritage Sites in Japan",
        "World Heritage Sites in Mexico", "World Heritage Sites in Poland",
        "World Heritage Sites in Portugal", "World Heritage Sites in Russia",
        "World Heritage Sites in Slovakia", "World Heritage Sites in South Africa",
        "World Heritage Sites in South Korea", "World Heritage Sites in Spain",
        "World Heritage Sites in Sweden", "World Heritage Sites in Switzerland",
        "World Heritage Sites in Turkey", "World Heritage Sites in the United States",
    ],
    "Mythologies & pantheons": {
        f"{tradition} pantheon": [f"{tradition} gods", f"{tradition} goddesses"]
        for tradition in ("Aztec", "Chinese", "Celtic", "Egyptian", "Greek", "Hindu",
                          "Japanese", "Maya", "Mesopotamian", "Norse", "Roman")
    },
    "Wars & battles": [
        "Battles of World War I involving France",
        "Battles of World War I involving Germany",
        "Battles of World War I involving the Ottoman Empire",
        "Battles of World War I involving the United Kingdom",
        "Battles of World War II involving France",
        "Battles of World War II involving Germany",
        "Battles of World War II involving Japan", "Battles of World War II involving the United Kingdom",
        "Battles of World War II involving the United States",
        "Naval battles of World War I involving Germany",
        "Naval battles of World War I involving the United Kingdom",
        "Naval battles of World War II involving Germany",
        "Naval battles of World War II involving Japan",
        "Naval battles of World War II involving the United Kingdom",
        "Naval battles of World War II involving the United States",
        "Wars involving France", "Wars involving Germany", "Wars involving India",
        "Wars involving Japan",
        "Wars involving Poland", "Wars involving Portugal", "Wars involving Russia",
        "Wars involving Spain", "Wars involving the Ottoman Empire",
        "Wars involving the Roman Empire", "Wars involving the Roman Republic",
        "Wars involving the United Kingdom", "Wars involving the United States",
    ],
    "Olympic sports": [
        "Olympic medalists in alpine skiing", "Olympic medalists in archery",
        "Olympic medalists in badminton", "Olympic medalists in basketball",
        "Olympic medalists in boxing",
        "Olympic medalists in canoeing", "Olympic medalists in cycling",
        "Olympic medalists in diving", "Olympic medalists in equestrian",
        "Olympic medalists in fencing", "Olympic medalists in figure skating",
        "Olympic medalists in gymnastics", "Olympic medalists in judo",
        "Olympic medalists in rowing", "Olympic medalists in sailing",
        "Olympic medalists in shooting", "Olympic medalists in ski jumping",
        "Olympic medalists in snowboarding", "Olympic medalists in speed skating",
        "Olympic medalists in table tennis",
        "Olympic medalists in tennis", "Olympic medalists in wrestling",
    ],
    "Wildlife & nature": [
        "Birds", "Mammals", "Reptiles", "Butterflies", "Fish", "Mountains", "Rivers",
    ],
    "Art & culture": [
        "Art movements", "Contemporary art movements", "20th-century art movements",
        "French art movements",
        "Paintings by J. M. W. Turner", "Paintings by Vincent van Gogh",
        "Paintings by Rembrandt", "Paintings by El Greco", "Paintings by Caravaggio",
        "Paintings by Claude Monet", "Paintings by Pablo Picasso",
        "Early musical instruments", "Electronic musical instruments", "Musical instruments",
        "Music festivals",
    ],
    "History & movements": [
        "Independence movements", "19th-century revolutions", "Revolutions of 1917–1923",
        "Revolutions of 1848", "Revolutions of 1989", "Egyptian revolution of 2011",
        "Hungarian Revolution of 1956", "Anti-war protests", "Environmental protests",
        "Civil rights protests in the United States", "Protests against results of elections",
        "Protests in India",
    ],
    "Animal favorites": [
        "Cat breeds", "Horse breeds", "Dinosaur species", "Dinosaur genera",
        "Whales", "Dog breeds",
    ],
}
MIN_SET_SIZE = 20
# A broad, coherent theme must not be discarded merely because it is popular.
MAX_SET_SIZE = 100_000


def curated_definitions(counts):
    """Compose reviewed themes from all matching sources, including small ones.

    Patterns select category labels, not article titles or arbitrary descendants.
    Keep country cuisines/heritage as independent collecting interests.
    """
    definitions = {
        family: dict(categories) if isinstance(categories, dict) else {
            category: [category] for category in categories
        } for family, categories in CURATED.items()
    }
    foods = definitions["Food & drink"]
    for title in list(foods):
        if "cheese" in title.lower():
            del foods[title]
    foods["Cheeses"] = sorted(category for category in counts
                              if category.endswith(" cheeses")
                              and not category.startswith("Lists of "))

    def sources_matching(predicate):
        return sorted(category for category in counts if predicate(category))

    # Geographic and era categories describe slices of one collecting theme.
    # Union their direct members so players can complete one global collection.
    wildlife = definitions["Wildlife & nature"]
    wildlife.clear()
    for title, predicate in {
        "Birds": lambda category: category.startswith("Birds of "),
        "Mammals": lambda category: re.search(r"\bmammals of ", category, re.IGNORECASE) is not None,
        "Reptiles": lambda category: re.search(r"\breptiles of ", category, re.IGNORECASE) is not None,
        "Butterflies": lambda category: category.startswith("Butterflies of "),
        "Fish": lambda category: re.search(r"(?:^| )fish(?:es)? of ", category, re.IGNORECASE) is not None,
        "Mountains": lambda category: category.startswith(("Mountains of ", "International mountains of ")),
        "Rivers": lambda category: category.startswith(("Rivers of ", "International rivers of ")),
    }.items():
        wildlife[title] = sources_matching(
            lambda category, predicate=predicate: predicate(category)
            and not category.startswith(("Lists of ", "List of "))
        )

    # Breed-origin, rarity, and era labels are facets of the same animal theme.
    animals = definitions["Animal favorites"]
    for title, phrase in (("Dog breeds", "dog breeds"), ("Cat breeds", "cat breeds"),
                          ("Horse breeds", "horse breeds")):
        animals[title] = sources_matching(
            lambda category, phrase=phrase: phrase in category.casefold()
            and not category.casefold().startswith(("lists of ", "list of ", "films about ", "books about "))
        )
    animals["Whales"] = sources_matching(
        lambda category: category.casefold().endswith(" whales")
        and not any(term in category.casefold() for term in (
            "films about", "fiction", "sculptures", "songs about", "coats of arms", "chicago", "chinatrust",
        ))
    )

    wars = definitions["Wars & battles"]
    war_sources = sorted(category for category in counts if category.startswith("Wars involving "))
    wars.clear()
    wars["Wars"] = war_sources
    for numeral in ("I", "II"):
        # Include every country and land/naval/air/tank variant. Do not match
        # WWII when building WWI, or unrelated categories about wartime life.
        pattern = re.compile(
            rf"^(?:(?:Naval|Land|Tank|Aerial operations and|Naval aviation operations and|"
            rf"Naval bombing operations and|Air-to-air combat operations and) )?"
            rf"[Bb]attles of World War {numeral}(?:$| involving | between )"
        )
        wars[f"Battles of World War {numeral}"] = sorted(
            category for category in counts if pattern.search(category))

    animals = definitions["Animal favorites"]
    art = definitions["Art & culture"]
    for title in ("Art movements", "Contemporary art movements", "20th-century art movements",
                  "French art movements"):
        art.pop(title)
    art["Art movements"] = ["Art movements", "Contemporary art movements",
                            "20th-century art movements", "French art movements"]
    for title in ("Early musical instruments", "Electronic musical instruments", "Musical instruments"):
        art.pop(title)
    art["Musical instruments"] = ["Early musical instruments", "Electronic musical instruments",
                                  "Musical instruments"]
    for title in ("Music festivals in London", "Music festivals in France", "Music festivals in Germany",
                  "Music festivals"):
        art.pop(title, None)
    art["Music festivals"] = sources_matching(
        lambda category: "music festivals" in category.casefold()
        and not category.casefold().startswith(("books about ", "films about ", "documentary films about "))
    )
    return definitions


def direct_set_members(db, source_categories):
    """Union direct sources by article, including sources below the set minimum."""
    placeholders = ",".join("?" for _ in source_categories)
    return db.execute(
        "SELECT DISTINCT a.page_id, a.title FROM category_links l "
        "JOIN articles a ON a.page_id = l.page_id "
        f"WHERE l.category IN ({placeholders})", source_categories,
    ).fetchall()


def thematic_members(category, rows):
    """Keep articles at the theme's granularity, not lists of its members."""
    result = []
    for page_id, title in rows:
        label = title.replace("_", " ")
        if re.match(r"^(lists? of|index of|outline of|timeline of)\b", label, re.IGNORECASE):
            continue
        if category == "Cheeses" and re.search(r"\b(museum|festival|company|manufacturer)\b", label, re.IGNORECASE):
            continue
        if category == "Wars":
            if not re.search(r"\bwars?\b", label, re.IGNORECASE):
                continue
            if re.search(r"\b(battle|siege|campaign|raid|invasion|front|theatre|theater|operation|"
                         r"expedition|occupation|rebellion|revolt|uprising|crisis)\b", label, re.IGNORECASE):
                continue
        if category == "Sovereign Nations of Earth" and re.match(
            r"^(?:current )?member states of the United Nations$|^list of sovereign states$",
            label,
            re.IGNORECASE,
        ):
            continue
        result.append((page_id, title))
    return result


def legacy_main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--members-output", required=True, type=Path)
    parser.add_argument("--wiki-date", required=True)
    parser.add_argument("--curation-version", type=int, default=1)
    parser.add_argument("--registry-output", type=Path)
    args = parser.parse_args()
    if not 1 <= args.curation_version <= 999:
        parser.error("--curation-version must be between 1 and 999")

    db = sqlite3.connect(args.index)
    counts = dict(db.execute("SELECT category, member_count FROM category_counts"))
    articles = db.execute("SELECT COUNT(*) FROM articles").fetchone()[0]

    entries = []
    missing = []
    oversized = []
    member_rows = []
    for family, categories in curated_definitions(counts).items():
        for category, source_categories in categories.items():
            if any(source not in counts for source in source_categories):
                missing.append((category, "missing source category"))
                continue
            page_rows = thematic_members(category, direct_set_members(db, source_categories))
            if len(page_rows) < MIN_SET_SIZE:
                missing.append((category, len(page_rows)))
                continue
            if len(page_rows) > MAX_SET_SIZE:
                oversized.append((category, len(page_rows)))
                continue
            source_info = (
                {"sourceCategory": source_categories[0], "sourceCategoryCount": counts[source_categories[0]]}
                if len(source_categories) == 1 else
                {"sourceCategories": source_categories,
                 "sourceCategoryCounts": {source: counts[source] for source in source_categories}}
            )
            entry = {"title": category, "family": family, **source_info, "memberCount": len(page_rows)}
            entries.append(entry)
            member_rows.extend((page_id, title, category) for page_id, title in page_rows)

    if missing:
        raise SystemExit("Missing or undersized curated source categories: " + repr(missing))

    document = {
        "schemaVersion": 1,
        "curationVersion": args.curation_version,
        "source": {"wiki": "enwiki", "wikiDate": args.wiki_date,
                   "eligibleArticles": articles, "membership": "direct category only"},
        "minimumSetSize": MIN_SET_SIZE,
        "maximumSetSize": MAX_SET_SIZE,
        "setCount": len(entries),
        "membershipCount": len(member_rows),
        "excludedOversizedSets": [
            {"title": category, "memberCount": count, "reason": "above technical membership ceiling"}
            for category, count in oversized
        ],
        "sets": entries,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    args.members_output.parent.mkdir(parents=True, exist_ok=True)
    with args.members_output.open("w", encoding="utf-8", newline="\n") as stream:
        for page_id, title, set_title in sorted(member_rows, key=lambda row: (row[2].casefold(), row[1].casefold())):
            stream.write(json.dumps({"pageId": page_id, "title": title, "set": set_title}, ensure_ascii=False) + "\n")
    if args.registry_output:
        titles = ",\n".join("  " + json.dumps(entry["title"], ensure_ascii=False) for entry in entries)
        args.registry_output.write_text(
            "/* Generated from data/collection-sets.en.json; keep titles aligned with the published snapshot. */\n"
            "export const CURATED_COLLECTION_SET_TITLES = [\n" + titles + "\n] as const;\n\n"
            "export const CURATED_COLLECTION_SET_TITLE_KEYS = new Set(\n"
            "  CURATED_COLLECTION_SET_TITLES.map((title) => title.toLocaleLowerCase('en')),\n);\n",
            encoding="utf-8",
        )
    print(f"Wrote {len(entries)} curated sets from {articles:,} eligible articles to {args.output}")
    for family in CURATED:
        rows = [item for item in entries if item["family"] == family]
        print(f"{family}: {len(rows)} sets / {sum(row['memberCount'] for row in rows):,} memberships")
    print(f"Excluded {len(oversized)} categories over {MAX_SET_SIZE} members")
    db.close()


def main():
    """Delegate the legacy entry point to the current full-catalog curation."""
    import sys

    repository_root = str(Path(__file__).resolve().parents[2])
    if repository_root not in sys.path:
        sys.path.insert(0, repository_root)
    from scripts.catalogue_index.curate_generated_sets import main as generate

    generate()


if __name__ == "__main__":
    main()
