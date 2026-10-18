import sqlite3
import unittest
import json
from collections import Counter
from pathlib import Path

from .curate_sets import CURATED, curated_definitions, direct_set_members, thematic_members


class CuratedSetTests(unittest.TestCase):
    def test_generated_set_concepts_have_unique_names_and_valid_schema(self):
        concepts = json.loads(
            (Path(__file__).parents[2] / "data" / "collection-set-concepts.en.json").read_text(
                encoding="utf-8"
            )
        )
        self.assertEqual(len(concepts), 158)
        self.assertEqual(len({concept["setName"] for concept in concepts}), len(concepts))
        self.assertEqual(
            Counter(concept["tier"] for concept in concepts),
            {"Medium": 80, "Large": 56, "Apex": 22},
        )
        for concept in concepts:
            self.assertEqual(
                set(concept), {"setName", "category", "cardCount", "tier", "description"}
            )
            self.assertIn(concept["category"], {"History", "Geography", "Food", "Nature", "Science", "Culture"})
            self.assertGreaterEqual(concept["cardCount"], 20)
            self.assertIn(concept["tier"], {"Medium", "Large", "Apex"})
            bounds = {"Medium": (20, 50), "Large": (51, 200), "Apex": (201, None)}
            minimum, maximum = bounds[concept["tier"]]
            self.assertGreaterEqual(concept["cardCount"], minimum)
            if maximum is not None:
                self.assertLessEqual(concept["cardCount"], maximum)
            self.assertTrue(concept["description"].strip())

    def test_manual_article_picks_are_unique_nontrivial_and_match_known_concepts(self):
        root = Path(__file__).parents[2]
        concepts = json.loads(
            (root / "data" / "collection-set-concepts.en.json").read_text(encoding="utf-8")
        )
        picks = json.loads(
            (root / "data" / "collection-set-article-picks.en.json").read_text(encoding="utf-8")
        )
        names = {concept["setName"] for concept in concepts}
        self.assertTrue(set(picks).issubset(names))
        for title, article_titles in picks.items():
            self.assertEqual(len(article_titles), len(set(article_titles)), title)
            minimum = 1 if title == "Sovereign Nations of Earth" else 20
            self.assertGreaterEqual(len(article_titles), minimum, title)

    def test_generated_snapshot_replaces_old_placeholder_roster(self):
        root = Path(__file__).parents[2]
        manifest = json.loads(
            (root / "data" / "collection-sets.en.json").read_text(encoding="utf-8")
        )
        concepts = json.loads(
            (root / "data" / "collection-set-concepts.en.json").read_text(encoding="utf-8")
        )
        sets = manifest["sets"]
        self.assertEqual(manifest["setCount"], 158)
        self.assertEqual(len(sets), 158)
        self.assertEqual({item["title"] for item in sets}, {item["setName"] for item in concepts})
        self.assertEqual(manifest["membershipCount"], sum(item["memberCount"] for item in sets))
        self.assertFalse(manifest["excludedUndersizedSets"])
        self.assertFalse(manifest["excludedOversizedSets"])
        for item in sets:
            self.assertGreaterEqual(item["memberCount"], 20, item["title"])
            self.assertLessEqual(item["memberCount"], item["targetCount"], item["title"])
            self.assertLessEqual(item["memberCount"], 1_000, item["title"])

    def test_granularity_excludes_lists_museums_and_battles_from_wars(self):
        self.assertEqual(thematic_members("Cheeses", [
            (1, "Cheddar_cheese"), (2, "List_of_French_cheeses"), (3, "Nantwich_Museum"),
        ]), [(1, "Cheddar_cheese")])
        self.assertEqual(thematic_members("Wars", [
            (1, "World_War_II"), (2, "List_of_wars_involving_France"),
            (3, "Battle_of_France"), (4, "Siege_of_Warsaw"),
        ]), [(1, "World_War_II")])

    def test_sovereign_nations_excludes_reference_pages(self):
        self.assertEqual(thematic_members("Sovereign Nations of Earth", [
            (1, "Member_states_of_the_United_Nations"),
            (2, "Palestine"),
        ]), [(2, "Palestine")])

    def test_battles_merge_every_country_and_battle_type_without_crossing_wars(self):
        sources = {
            "Battles of World War I involving France": 160,
            "Naval battles of World War II involving Canada": 86,
            "Battles of World War II involving Germany": 357,
            "Tank battles of World War II": 59,
            "Aerial operations and battles of World War II": 25,
            "World War II films": 100,
        }
        wars = curated_definitions(sources)["Wars & battles"]
        self.assertEqual(set(wars["Battles of World War II"]), set(sources) - {
            "Battles of World War I involving France", "World War II films"})
        self.assertEqual(wars["Battles of World War I"], ["Battles of World War I involving France"])
        self.assertFalse(any("involving" in title for title in wars))

    def test_cheeses_include_small_sources_but_not_dishes_or_lists(self):
        foods = curated_definitions({
            "French cheeses": 75, "Armenian cheeses": 2,
            "Lists of cheeses": 26, "Cheese dishes": 200,
        })["Food & drink"]
        self.assertEqual(foods["Cheeses"], ["Armenian cheeses", "French cheeses"])
        self.assertFalse(any("cheese" in title.lower() for title in foods if title != "Cheeses"))

    def test_dinosaur_species_and_genera_are_separate_sets(self):
        animals = curated_definitions({})["Animal favorites"]
        self.assertEqual(animals["Dinosaur species"], ["Dinosaur species"])
        self.assertEqual(animals["Dinosaur genera"], ["Dinosaur genera"])

    def test_animal_breeds_and_whales_merge_location_and_era_facets(self):
        definitions = curated_definitions({
            "Dog breeds": 5,
            "Dog breeds originating in England": 63,
            "Dog breeds originating in Japan": 12,
            "Rare dog breeds": 199,
            "Cat breeds": 94,
            "Cat breeds originating in France": 11,
            "Horse breeds": 460,
            "Horse breeds originating in France": 42,
            "Baleen whales": 35,
            "Prehistoric toothed whales": 59,
            "Sperm whales": 24,
            "Blue whales": 5,
            "Films about whales": 17,
            "Fictional whales": 15,
        })["Animal favorites"]
        self.assertEqual(set(definitions["Dog breeds"]), {
            "Dog breeds", "Dog breeds originating in England", "Dog breeds originating in Japan",
            "Rare dog breeds",
        })
        self.assertEqual(definitions["Cat breeds"], ["Cat breeds", "Cat breeds originating in France"])
        self.assertEqual(definitions["Horse breeds"], ["Horse breeds", "Horse breeds originating in France"])
        self.assertEqual(set(definitions["Whales"]), {
            "Baleen whales", "Prehistoric toothed whales", "Sperm whales", "Blue whales",
        })

    def test_regional_nature_and_festival_sets_merge_by_subject(self):
        definitions = curated_definitions({
            "Birds of Australia": 20,
            "Birds of North America": 30,
            "Miocene mammals of Europe": 25,
            "Mammals of Asia": 50,
            "Reptiles of Mexico": 80,
            "Butterflies of Africa": 90,
            "Fish of the Pacific Ocean": 100,
            "Catfish of Asia": 40,
            "Mountains of Argentina": 30,
            "International mountains of Europe": 25,
            "Rivers of Japan": 35,
            "International rivers of Asia": 45,
            "Music festivals in London": 21,
            "Music festivals in France": 22,
            "Music festivals in Germany": 23,
            "Films about music festivals": 24,
        })
        wildlife = definitions["Wildlife & nature"]
        self.assertEqual(wildlife["Birds"], ["Birds of Australia", "Birds of North America"])
        self.assertEqual(wildlife["Mammals"], ["Mammals of Asia", "Miocene mammals of Europe"])
        self.assertEqual(wildlife["Fish"], ["Fish of the Pacific Ocean"])
        self.assertEqual(wildlife["Mountains"], ["International mountains of Europe", "Mountains of Argentina"])
        self.assertEqual(wildlife["Rivers"], ["International rivers of Asia", "Rivers of Japan"])
        art = definitions["Art & culture"]
        self.assertEqual(set(art["Music festivals"]), {
            "Music festivals in London", "Music festivals in France", "Music festivals in Germany",
        })
        self.assertEqual(len(wildlife), 7)

    def test_pantheon_combines_all_direct_sources_without_duplicate_articles(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript("""
                CREATE TABLE articles (page_id INTEGER PRIMARY KEY, title TEXT);
                CREATE TABLE category_links (page_id INTEGER, category TEXT);
                INSERT INTO articles VALUES (1,'Shared_deity'), (2,'God'), (3,'Goddess'), (4,'Other');
                INSERT INTO category_links VALUES
                    (1,'Celtic gods'), (1,'Celtic goddesses'),
                    (2,'Celtic gods'), (3,'Celtic goddesses'), (4,'Greek gods');
            """)
            sources = CURATED["Mythologies & pantheons"]["Celtic pantheon"]
            self.assertEqual(set(direct_set_members(db, sources)), {
                (1, "Shared_deity"), (2, "God"), (3, "Goddess"),
            })

    def test_each_pantheon_includes_gods_and_goddesses_even_for_small_sources(self):
        pantheons = CURATED["Mythologies & pantheons"]
        self.assertEqual(len(pantheons), 11)
        for title, sources in pantheons.items():
            tradition = title.removesuffix(" pantheon")
            self.assertEqual(sources, [f"{tradition} gods", f"{tradition} goddesses"])


if __name__ == "__main__":
    unittest.main()
