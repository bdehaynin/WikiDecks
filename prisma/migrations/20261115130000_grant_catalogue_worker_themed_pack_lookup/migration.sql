-- The cards_assign_themed_pack_memberships trigger (themed pack taxonomy migration) runs as the
-- writing role and reads the active taxonomy version and the category lookup on every card
-- insert or update. The restricted hosted catalogue worker writes cards but had no access to
-- these two tables, so every import batch failed with "permission denied for table
-- themed_pack_taxonomy_state". Read-only access to this taxonomy data is all it needs; it still
-- cannot read users or ownership, change the taxonomy, or create or delete cards.
GRANT SELECT ON themed_pack_taxonomy_state, themed_pack_category_lookup TO wikidecks_catalogue_worker;
