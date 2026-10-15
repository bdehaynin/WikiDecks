"""Bounded, read-only population audit of a Wikimedia monthly *user* dump.

Streams the alphabetically ordered project prefix through en.wikipedia, keeping
only a histogram and the top 10,000 candidates. No app/database writes. A partial
run is explicitly incomplete and cannot be used to set a rarity policy.
"""

import argparse
import bz2
import heapq
import json
import re
import time
import urllib.request
from pathlib import Path

FLOORS = [1_000, 2_000, 10_000, 20_000, 50_000, 75_000, 100_000,
          125_000, 150_000, 200_000, 250_000, 500_000]
EXCLUDED = re.compile(
    r"^(?:Special|Wikipedia|File|Image|Category|Portal|Help|Template|Talk|User|"
    r"User_talk|Wikipedia_talk|File_talk|Category_talk|Template_talk|Help_talk|"
    r"Draft|Draft_talk|Module|Module_talk|MediaWiki|MediaWiki_talk|Book|TimedText):",
    re.IGNORECASE,
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("month", help="Completed calendar month, YYYY-MM")
    parser.add_argument("--max-mib", type=int, default=3072)
    parser.add_argument("--max-seconds", type=int, default=300)
    args = parser.parse_args()
    if not re.fullmatch(r"\d{4}-(?:0[1-9]|1[0-2])", args.month):
        parser.error("month must be YYYY-MM")
    if args.max_mib <= 0 or args.max_seconds <= 0:
        parser.error("budgets must be positive")

    year = args.month[:4]
    compact = args.month.replace("-", "")
    url = ("https://dumps.wikimedia.org/other/pageview_complete/monthly/"
           f"{year}/{args.month}/pageviews-{compact}-user.bz2")
    request = urllib.request.Request(url, headers={
        "User-Agent": "WikiDecks/0.1 (https://wiki-decks.com; rarity population audit)"
    })
    started = time.monotonic()
    downloaded = 0
    rows = 0
    candidates = 0
    malformed = 0
    null_id_titles = 0
    complete = False
    finished_section = False
    stop_reason = "budget exhausted"
    seen_english = False
    last_project = b""
    pending_title = None
    pending_views = 0
    pending_valid_id = False
    histogram = {floor: 0 for floor in FLOORS}
    top = []
    watched = {title: None for title in [
        "ChatGPT", "United_States", "Taylor_Swift", "World_War_II",
        "Albert_Einstein", "Pokémon", "Dune_(novel)", "Main_Page",
    ]}

    def finish_title():
        nonlocal candidates, null_id_titles
        if pending_title is None:
            return
        if pending_title in watched:
            watched[pending_title] = pending_views
        if pending_title in ("-", "Main_Page") or EXCLUDED.match(pending_title):
            return
        if not pending_valid_id:
            null_id_titles += 1
            return
        candidates += 1
        for floor in FLOORS:
            if pending_views >= floor:
                histogram[floor] += 1
        row = (pending_views, pending_title)
        if len(top) < 10_000:
            heapq.heappush(top, row)
        elif row > top[0]:
            heapq.heapreplace(top, row)

    decoder = bz2.BZ2Decompressor()
    buffer = b""
    next_progress = 64 * 1024 * 1024
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            while downloaded < args.max_mib * 1024 * 1024:
                if time.monotonic() - started >= args.max_seconds:
                    break
                chunk = response.read(min(1024 * 1024, args.max_mib * 1024 * 1024 - downloaded))
                if not chunk:
                    finish_title()
                    complete = seen_english and malformed == 0
                    stop_reason = "end of file"
                    break
                downloaded += len(chunk)
                data = decoder.decompress(chunk)
                if decoder.eof and decoder.unused_data:
                    # Wikimedia may concatenate independent bzip2 streams.
                    remaining = decoder.unused_data
                    while remaining:
                        decoder = bz2.BZ2Decompressor()
                        data += decoder.decompress(remaining)
                        remaining = decoder.unused_data if decoder.eof else b""
                elif decoder.eof:
                    decoder = bz2.BZ2Decompressor()
                lines = (buffer + data).split(b"\n")
                buffer = lines.pop()
                for line in lines:
                    fields = line.split(b" ", 5)
                    if len(fields) not in (5, 6):
                        malformed += 1
                        continue
                    project = fields[0]
                    if project < last_project:
                        raise ValueError("Project order is not monotonic; early-stop audit is unsafe")
                    last_project = project
                    if project > b"en.wikipedia" and seen_english:
                        finish_title()
                        complete = malformed == 0
                        finished_section = True
                        stop_reason = "complete English project section"
                        break
                    if project != b"en.wikipedia":
                        continue
                    seen_english = True
                    rows += 1
                    # Six columns: project/title/pageid/access/month-total/hour-counts.
                    # Known legacy missing-ID rows have only five columns.
                    title_raw = fields[1].decode("utf-8", errors="strict")
                    title = json.loads(title_raw) if title_raw.startswith('"') else title_raw
                    pageid, access, views = fields[2:5] if len(fields) == 6 else (b"null", fields[2], fields[3])
                    if access not in (b"desktop", b"mobile-web", b"mobile-app"):
                        raise ValueError(f"Unexpected access dimension: {access!r}")
                    count = int(views)
                    if count < 0:
                        raise ValueError("Negative pageview total")
                    if pending_title != title:
                        finish_title()
                        pending_title = title
                        pending_views = 0
                        pending_valid_id = False
                    pending_views += count
                    pending_valid_id = pending_valid_id or pageid.isdigit() and int(pageid) > 0
                if finished_section:
                    break
                if downloaded >= next_progress:
                    print(json.dumps({"downloadedMiB": round(downloaded / 1024**2),
                                      "project": last_project.decode(), "englishRows": rows,
                                      "seconds": round(time.monotonic() - started)}), flush=True)
                    next_progress += 64 * 1024 * 1024
    except Exception as error:
        stop_reason = f"{type(error).__name__}: {error}"

    ordered = sorted(top, reverse=True)
    report = {
        "source": url, "month": args.month, "agent": "user", "access": "all-access",
        "completeEnglishSection": complete, "stopReason": stop_reason,
        "downloadedBytes": downloaded, "seconds": round(time.monotonic() - started, 2),
        "englishRows": rows, "candidateTitles": candidates, "malformedRows": malformed,
        "excludedNullIdTitles": null_id_titles,
        "caveats": [
            "Calendar month, not an arbitrary trailing-30-day window.",
            "Main-namespace candidates with a positive page ID, not disambiguation/size eligibility-verified cards.",
            "Title groups aggregate human traffic across access types; redirects are not added to canonical titles.",
            "Early-stop stream audit has not verified the checksum of the entire compressed source file.",
            "Do not use incomplete section statistics as a population result.",
        ],
        "atOrAbove": histogram,
        "candidateRankCutoffs": {str(rank): {"views": ordered[rank-1][0], "title": ordered[rank-1][1]}
                                 for rank in (1700, 3000, 4000, 4500, 5000, 6000)
                                 if len(ordered) >= rank},
        "watchedTitles": watched,
        "top1000": [{"title": title, "views": views} for views, title in ordered[:1000]],
    }
    output = Path(".cache/catalogue-index")
    output.mkdir(parents=True, exist_ok=True)
    path = output / f"population-audit-{args.month}.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(path), "complete": complete, "stopReason": stop_reason,
                      "atOrAbove": histogram, "candidateRankCutoffs": report["candidateRankCutoffs"]}), flush=True)
    if not complete:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
