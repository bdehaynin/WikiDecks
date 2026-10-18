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
    "Mythologies & pantheons": [
        "Aztec gods", "Aztec goddesses", "Chinese gods", "Chinese goddesses",
        "Celtic gods", "Celtic goddesses", "Egyptian gods", "Egyptian goddesses",
        "Greek gods", "Greek goddesses", "Hindu gods", "Hindu goddesses",
        "Japanese gods", "Japanese goddesses", "Maya gods", "Mesopotamian gods",
        "Mesopotamian goddesses", "Norse gods", "Roman gods", "Roman goddesses",
    ],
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
        "Butterflies of Australia", "Butterflies of Europe", "Butterflies of North America",
        "Birds of Australia", "Birds of North America",
        "Mammals of Africa", "Mammals of Asia",
        "Mammals of North America", "Reptiles of Europe", "Reptiles of Mexico",
        "Reptiles of the United States", "Fish of the Atlantic Ocean", "Fish of the Pacific Ocean",
        "Mountains of Argentina", "Mountains of Italy", "Mountains of Switzerland",
        "Rivers of France", "Rivers of Japan", "Rivers of Germany",
    ],
    "Art & culture": [
        "Art movements", "Contemporary art movements", "20th-century art movements",
        "French art movements",
        "Paintings by J. M. W. Turner", "Paintings by Vincent van Gogh",
        "Paintings by Rembrandt", "Paintings by El Greco", "Paintings by Caravaggio",
        "Paintings by Claude Monet", "Paintings by Pablo Picasso",
        "Early musical instruments", "Electronic musical instruments", "Musical instruments",
        "Music festivals in London", "Music festivals in France", "Music festivals in Germany",
    ],
    "History & movements": [
        "Independence movements", "19th-century revolutions", "Revolutions of 1917–1923",
        "Revolutions of 1848", "Revolutions of 1989", "Egyptian revolution of 2011",
        "Hungarian Revolution of 1956", "Anti-war protests", "Environmental protests",
        "Civil rights protests in the United States", "Protests against results of elections",
        "Protests in India",
    ],
    "Animal favorites": [
        "Cat breeds", "Horse breeds", "Dinosaur genera", "Dinosaur species",
        "Baleen whales", "Prehistoric toothed whales", "Sperm whales",
        "Dog breeds originating in England",
    ],
}
MIN_SET_SIZE = 20
MAX_SET_SIZE = 500


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--members-output", required=True, type=Path)
    parser.add_argument("--wiki-date", required=True)
    args = parser.parse_args()

    db = sqlite3.connect(args.index)
    counts = dict(db.execute("SELECT category, member_count FROM category_counts"))
    articles = db.execute("SELECT COUNT(*) FROM articles").fetchone()[0]

    entries = []
    missing = []
    oversized = []
    member_rows = []
    for family, categories in CURATED.items():
        for category in categories:
            count = counts.get(category)
            if count is None or count < MIN_SET_SIZE:
                missing.append((category, count))
                continue
            page_rows = db.execute(
                "SELECT a.page_id, a.title FROM category_links l "
                "JOIN articles a ON a.page_id = l.page_id WHERE l.category = ?",
                (category,),
            ).fetchall()
            if category.startswith("Wars involving "):
                # These sets contain war-named articles only. Battles and other
                # events sometimes inherit the same Wikipedia category.
                is_war_title = re.compile(r"\bwar(s)?\b", re.IGNORECASE)
                is_battle_or_event = re.compile(
                    r"\b(battle|siege|campaign|raid|invasion|front|theatre|theater|operation|"
                    r"expedition|occupation|rebellion|revolt|uprising|crisis)\b", re.IGNORECASE
                )
                page_rows = [(page_id, title) for page_id, title in page_rows
                             if is_war_title.search(title.replace("_", " "))
                             and not is_battle_or_event.search(title.replace("_", " "))]
            if len(page_rows) < MIN_SET_SIZE:
                missing.append((category, len(page_rows)))
                continue
            if len(page_rows) > MAX_SET_SIZE:
                oversized.append((category, len(page_rows)))
                continue
            entry = {"title": category, "family": family, "sourceCategory": category,
                     "sourceCategoryCount": count, "memberCount": len(page_rows)}
            entries.append(entry)
            member_rows.extend((page_id, title, category) for page_id, title in page_rows)

    if missing:
        raise SystemExit("Missing or undersized curated source categories: " + repr(missing))

    document = {
        "schemaVersion": 1,
        "source": {"wiki": "enwiki", "wikiDate": args.wiki_date,
                   "eligibleArticles": articles, "membership": "direct category only"},
        "minimumSetSize": MIN_SET_SIZE,
        "maximumSetSize": MAX_SET_SIZE,
        "setCount": len(entries),
        "membershipCount": len(member_rows),
        "excludedOversizedSets": [
            {"title": category, "memberCount": count, "reason": "above curated 500-member target"}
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
    print(f"Wrote {len(entries)} curated sets from {articles:,} eligible articles to {args.output}")
    for family in CURATED:
        rows = [item for item in entries if item["family"] == family]
        print(f"{family}: {len(rows)} sets / {sum(row['memberCount'] for row in rows):,} memberships")
    print(f"Excluded {len(oversized)} categories over {MAX_SET_SIZE} members")
    db.close()


if __name__ == "__main__":
    main()
