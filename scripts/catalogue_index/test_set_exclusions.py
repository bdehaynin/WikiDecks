import json
import tempfile
import unittest
from pathlib import Path

from .apply_set_exclusions import run
from .curate_generated_sets import (
    MIN_SET_SIZE,
    apply_article_exclusions,
    is_fiction_source,
    load_article_exclusions,
    source_allowed,
)

DATA = Path(__file__).parents[2] / "data"


class FictionSourceTests(unittest.TestCase):
    def test_fiction_categories_are_recognised(self):
        self.assertTrue(is_fiction_source("Fictional physicists"))
        self.assertTrue(is_fiction_source("Marvel Comics characters"))
        self.assertTrue(is_fiction_source("Fictional nuclear physicists"))
        self.assertFalse(is_fiction_source("Theoretical physicists"))
        self.assertFalse(is_fiction_source("Experimental physicists"))

    def test_fiction_sources_only_feed_character_themed_sets(self):
        self.assertFalse(source_allowed("Founders of Modern Physics", "Fictional physicists"))
        self.assertTrue(source_allowed("Founders of Modern Physics", "Theoretical physicists"))
        self.assertTrue(source_allowed("Guardians of Olympus", "Fictional deities"))
        self.assertTrue(source_allowed("Puppets Take the Stage", "Fictional puppets"))


class ArticleExclusionTests(unittest.TestCase):
    def write(self, folder, payload):
        path = Path(folder) / "exclusions.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return path

    def test_titles_are_normalised_and_unknown_sets_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path = self.write(folder, {"Physics": ["Lex Luthor"]})
            self.assertEqual(load_article_exclusions(path, {"Physics"}), {"Physics": {"Lex_Luthor"}})
            with self.assertRaises(ValueError):
                load_article_exclusions(path, {"Chemistry"})
            duplicated = self.write(folder, {"Physics": ["A", "A"]})
            with self.assertRaises(ValueError):
                load_article_exclusions(duplicated, {"Physics"})

    def test_missing_file_means_no_exclusions(self):
        self.assertEqual(load_article_exclusions(None, {"Physics"}), {})
        self.assertEqual(load_article_exclusions("/nonexistent.json", {"Physics"}), {})

    def test_apply_recounts_and_refuses_to_shrink_a_set_below_the_minimum(self):
        rows = [{"set": "Physics", "title": f"T{i}"} for i in range(MIN_SET_SIZE + 1)]
        manifest = {"sets": [{"title": "Physics", "memberCount": len(rows)}], "membershipCount": len(rows)}
        manifest, kept = apply_article_exclusions(manifest, rows, {"Physics": {"T0"}}, 9)
        self.assertEqual((len(kept), manifest["membershipCount"], manifest["curationVersion"]), (MIN_SET_SIZE, MIN_SET_SIZE, 9))
        self.assertEqual(manifest["sets"][0]["memberCount"], MIN_SET_SIZE)
        with self.assertRaises(ValueError):
            apply_article_exclusions(manifest, kept, {"Physics": {"T1"}}, 10)

    def test_apply_command_rejects_stale_titles_and_old_versions(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            manifest_path = folder / "sets.json"
            members_path = folder / "members.jsonl"
            rows = [{"pageId": i, "title": f"T{i}", "set": "Physics"} for i in range(MIN_SET_SIZE + 2)]
            manifest_path.write_text(json.dumps({
                "curationVersion": 3, "membershipCount": len(rows),
                "sets": [{"title": "Physics", "memberCount": len(rows)}],
            }), encoding="utf-8")
            members_path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
            stale = self.write(folder, {"Physics": ["Nobody"]})
            with self.assertRaises(ValueError):
                run(manifest_path, members_path, stale, 4)
            good = self.write(folder, {"Physics": ["T0"]})
            with self.assertRaises(ValueError):
                run(manifest_path, members_path, good, 3)
            self.assertEqual(run(manifest_path, members_path, good, 4), 1)
            self.assertEqual(json.loads(manifest_path.read_text())["curationVersion"], 4)
            self.assertEqual(len(members_path.read_text().splitlines()), MIN_SET_SIZE + 1)
            both = self.write(folder, {"Physics": ["T0", "T1"]})
            self.assertEqual(run(manifest_path, members_path, both, 5, allow_applied=True), 1)


class CommittedSnapshotTests(unittest.TestCase):
    def test_founders_of_modern_physics_has_no_fictional_or_off_topic_members(self):
        manifest = json.loads((DATA / "collection-sets.en.json").read_text(encoding="utf-8"))
        exclusions = load_article_exclusions(
            DATA / "collection-set-article-exclusions.en.json",
            {entry["title"] for entry in manifest["sets"]},
        )
        with (DATA / "collection-set-members.en.jsonl").open(encoding="utf-8") as source:
            rows = [json.loads(line) for line in source if line.strip()]
        founders = {row["title"] for row in rows if row["set"] == "Founders of Modern Physics"}
        for title in ("Lex_Luthor", "Doctor_Doom", "Doctor_Octopus", "MacGyver", "Thomas_Hobbes"):
            self.assertNotIn(title, founders)
        for title in ("Albert_Einstein", "Niels_Bohr"):
            self.assertIn(title, founders)
        for set_title, titles in exclusions.items():
            members = {row["title"] for row in rows if row["set"] == set_title}
            self.assertFalse(members & titles, set_title)
        self.assertNotIn("Oasis_(band)", {row["title"] for row in rows})
        self.assertGreaterEqual(manifest["curationVersion"], 8)


if __name__ == "__main__":
    unittest.main()
