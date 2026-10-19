"""Regression fixtures for topic anchors, metadata shortcuts, and valid overlap."""
import unittest
from collections import defaultdict
from themed_pack_rules import build_theme_distances, is_non_thematic_category, direct_topic_anchors, supported_themes


def distances(edges):
    names = sorted({name for edge in edges for name in edge})
    ids = {name: index for index, name in enumerate(names)}
    children = defaultdict(list)
    for parent, child in edges:
        children[ids[parent]].append(ids[child])
    return ids, build_theme_distances(ids, children, report=False)


class ThemeRulesTests(unittest.TestCase):
    def test_direct_entity_categories_win_over_subject_links(self):
        self.assertEqual(direct_topic_anchors('American male film actors'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Films about diseases'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Kidney diseases'), ('health-education-sport',))
        self.assertEqual(direct_topic_anchors('Villages in North Yorkshire'), ('places-travel',))
        self.assertEqual(direct_topic_anchors('Rivers of Mississippi'), ('nature-environment', 'places-travel'))
        self.assertEqual(direct_topic_anchors('Lists of Playboy Playmates'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Fictional schools'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Shinto shrines'), ('built-world-transport', 'history-society'))
        self.assertEqual(direct_topic_anchors('Public libraries in North Carolina'), ('built-world-transport', 'health-education-sport'))
        self.assertEqual(direct_topic_anchors('Conscription in Switzerland'), ('history-society',))
        self.assertEqual(direct_topic_anchors('Italian architects'), ('built-world-transport', 'arts-entertainment'))
        self.assertEqual(direct_topic_anchors('Aldehydes'), ('science-technology',))
        self.assertEqual(direct_topic_anchors('Anatomical preservation'), ('health-education-sport',))
        self.assertEqual(direct_topic_anchors('People executed by Washington (state) by lethal injection'), ('history-society',))

    def test_category_name_ambiguity_and_games(self):
        self.assertEqual(direct_topic_anchors('Rivers State Peoples Democratic Party politicians'), ('history-society',))
        self.assertEqual(direct_topic_anchors('Fantasy role-playing games'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Countries in the Eurovision Song Contest 2004'), ('arts-entertainment',))
        self.assertEqual(direct_topic_anchors('Pyramidellidae'), ('nature-environment',))
        self.assertEqual(direct_topic_anchors('Quebec Maritimes Junior Hockey League trophies and awards'), ('health-education-sport',))

    def test_one_weak_biographical_category_does_not_dilute_clear_profession_evidence(self):
        self.assertEqual(supported_themes({'arts-entertainment': 8, 'history-society': 1}), ['arts-entertainment'])
        self.assertEqual(supported_themes({'arts-entertainment': 2, 'history-society': 2}),
                         ['history-society', 'arts-entertainment'])
    def test_direct_medical_topic_beats_an_indirect_anatomy_path(self):
        ids, themes = distances([
            ('Zoology', 'Animal anatomy'),
            ('Animal anatomy', 'Organs (anatomy)'),
            ('Organs (anatomy)', 'Organ failure'),
            ('Human diseases and disorders', 'Medical emergencies'),
        ])
        self.assertLess(themes['health-education-sport'][ids['Medical emergencies']],
                        themes['nature-environment'][ids['Organ failure']])

    def test_biography_metadata_cannot_propagate_a_nature_path(self):
        ids, themes = distances([
            ('Animals', 'Living people'), ('Living people', 'Mayors'),
            ('Politics', 'Politicians'), ('Politicians', 'Mayors'),
        ])
        self.assertNotIn(ids['Mayors'], themes['nature-environment'])
        self.assertIn(ids['Mayors'], themes['history-society'])
        for name in ('All articles with unsourced statements', 'Commons category link from Wikidata',
                     'Year of birth missing (living people)', 'Automatic category TOC generates no TOC'):
            self.assertTrue(is_non_thematic_category(name), name)

    def test_real_topic_overlap_remains_possible(self):
        ids, themes = distances([
            ('Geology', 'Volcanic islands'), ('Geography', 'Volcanic islands'),
        ])
        self.assertEqual(themes['nature-environment'][ids['Volcanic islands']], 1)
        self.assertEqual(themes['places-travel'][ids['Volcanic islands']], 1)


if __name__ == '__main__':
    unittest.main()
