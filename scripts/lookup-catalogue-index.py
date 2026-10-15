"""Read-only title lookup for existing Preview cards; request arrives over stdin."""
import json
import sqlite3
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")
directory = Path(sys.argv[1]).resolve()
db = sqlite3.connect((directory / "index.sqlite").as_uri() + "?mode=ro", uri=True)
result = {}
for title in json.load(sys.stdin):
    row = db.execute("SELECT page_id,views,article_bytes FROM articles WHERE title=?",
                     (title.replace(" ", "_"),)).fetchone()
    if row:
        result[title] = {"pageId": row[0], "views": row[1], "articleBytes": row[2]}
db.close()
json.dump(result, sys.stdout, ensure_ascii=False)
