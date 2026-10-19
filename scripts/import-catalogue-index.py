"""Local stages of the resumable source index; Preview publication is handled by TypeScript."""
import argparse
from pathlib import Path
from catalogue_index.download import prepare_sources, download_sources, file_lock, log


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--month", required=True)
    parser.add_argument("--wiki-date", required=True)
    parser.add_argument("--stage", choices=["download", "eligibility", "build", "export", "categories"], default="build")
    parser.add_argument("--native-7zip", action="store_true", help="Use an installed 7-Zip for faster local BZip2 replay")
    args = parser.parse_args()
    if args.native_7zip:
        import os
        os.environ["WIKIDECKS_INDEX_NATIVE_7ZIP"] = "1"
    import datetime
    import calendar
    datetime.datetime.strptime(args.month, "%Y-%m")
    datetime.datetime.strptime(args.wiki_date, "%Y%m%d")
    year, month = map(int, args.month.split("-"))
    if calendar.monthrange(year, month)[1] != 30:
        parser.error("This monthly importer requires an exact 30-day calendar month; other months need a daily-window aggregation.")
    root = Path(".cache/catalogue-index") / f"{args.month}-{args.wiki_date}"
    root.mkdir(parents=True, exist_ok=True)
    manifest = prepare_sources(root, args.month, args.wiki_date)
    source_filter = {
        "eligibility": lambda source: source["kind"] != "traffic",
        "categories": lambda source: source["kind"] in {"categorylinkstable", "linktargettable"},
    }.get(args.stage, lambda source: True)
    download_sources(root, {**manifest, "sources": [source for source in manifest["sources"] if source_filter(source)]})
    log(stage="sources", status="verified", directory=str(root))
    if args.stage != "download":
        from catalogue_index.pipeline import build_categories, build_eligibility, build_index, export_chunks
        with file_lock(root / "pipeline.lock"):
            if args.stage == "build":
                build_index(root, manifest)
            elif args.stage == "eligibility":
                build_eligibility(root, manifest)
            elif args.stage == "categories":
                build_categories(root, manifest)
            else:
                export_chunks(root, manifest)


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    main()
