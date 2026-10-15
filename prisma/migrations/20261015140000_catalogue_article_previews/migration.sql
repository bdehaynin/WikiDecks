CREATE TABLE catalogue_article_previews (
  snapshot_id VARCHAR(32) NOT NULL REFERENCES catalogue_index_snapshots(id),
  page_id INTEGER NOT NULL CHECK(page_id > 0),
  wiki_title TEXT NOT NULL,
  snippet TEXT NOT NULL,
  image_url TEXT,
  is_sensitive BOOLEAN NOT NULL,
  artwork_checked BOOLEAN NOT NULL,
  revision_id BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(snapshot_id,page_id)
);
