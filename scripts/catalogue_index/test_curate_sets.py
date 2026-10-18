import sqlite3
import unittest

from .curate_sets import CURATED, curated_definitions, direct_set_members, thematic_members


class CuratedSetTests(unittest.TestCase):
    def test_granularity_excludes_lists_museums_and_battles_from_wars(self):
        self.assertEqual(thematic_members("Cheeses", [
            (1, "Cheddar_cheese"), (2, "List_of_French_cheeses"), (3, "Nantwich_Museum"),
        ]), [(1, "Cheddar_cheese")])
        self.assertEqual(thematic_members("Wars", [
            (1, "World_War_II"), (2, "List_of_wars_involving_France"),
            (3, "Battle_of_France"), (4, "Siege_of_Warsaw"),
        ]), [(1, "World_War_II")])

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

    def test_dinosaurs_include_genera_instead_of_only_species_pages(self):
        animals = curated_definitions({})["Animal favorites"]
        self.assertEqual(animals["Dinosaurs"], ["Dinosaur genera", "Dinosaur species"])
        self.assertNotIn("Dinosaur species", animals)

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
