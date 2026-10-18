import sqlite3
import unittest

from .curate_sets import CURATED, direct_set_members


class CuratedSetTests(unittest.TestCase):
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
