"""Apply reviewed article exclusions to the committed set snapshot.

The full generator needs the Wikipedia category dump. This applies the same
editorial exclusions to the snapshot already in ``data/`` and bumps its
curation version, so a reviewed fix can ship without that dump:

    python -m scripts.catalogue_index.apply_set_exclusions --curation-version 9 --allow-applied

``--allow-applied`` accepts the entries earlier versions already removed, and
lists them, so a misspelled new title still shows.
"""
import argparse
import json
from pathlib import Path

from .curate_generated_sets import apply_article_exclusions, load_article_exclusions


def run(manifest_path, members_path, exclusions_path, version, allow_applied=False):
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if version <= manifest["curationVersion"]:
        raise ValueError("The curation version must increase so the snapshot gets a new ID")
    with members_path.open(encoding="utf-8") as source:
        rows = [json.loads(line) for line in source if line.strip()]
    exclusions = load_article_exclusions(
        exclusions_path, {entry["title"] for entry in manifest["sets"]}
    )
    present = {(row["set"], row["title"]) for row in rows}
    stale = sorted(
        (set_title, title)
        for set_title, titles in exclusions.items()
        for title in titles
        if (set_title, title) not in present
    )
    if stale and allow_applied:
        print(json.dumps({"notInSnapshot": stale}, ensure_ascii=False))
    elif stale:
        raise ValueError(f"Exclusions not found in the snapshot: {stale!r}")
    manifest, kept = apply_article_exclusions(manifest, rows, exclusions, version)
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    with members_path.open("w", encoding="utf-8", newline="\n") as output:
        for row in kept:
            output.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
    return len(rows) - len(kept)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, default=Path("data/collection-sets.en.json"))
    parser.add_argument("--members", type=Path, default=Path("data/collection-set-members.en.jsonl"))
    parser.add_argument("--article-exclusions", type=Path, default=Path("data/collection-set-article-exclusions.en.json"))
    parser.add_argument("--curation-version", type=int, required=True)
    parser.add_argument("--allow-applied", action="store_true")
    args = parser.parse_args()
    removed = run(
        args.manifest, args.members, args.article_exclusions, args.curation_version, args.allow_applied
    )
    print(json.dumps({"removed": removed, "curationVersion": args.curation_version}))


if __name__ == "__main__":
    main()
