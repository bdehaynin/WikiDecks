"""Checkpointed eligibility/traffic staging and compact immutable chunk export."""
import base64
import bz2
import calendar
import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import time
import zlib
from contextlib import contextmanager
from pathlib import Path
from .download import atomic_json, log

PAGE_PREFIX = re.compile(rb"^\((\d+),(-?\d+),'((?:[^'\\]|\\.)*)',([01]),")
PROP_PREFIX = re.compile(rb"^\((\d+),'((?:[^'\\]|\\.)*)',")
CATEGORY_PREFIX = re.compile(rb"^\((\d+),")
TARGET_PREFIX = re.compile(rb"^\((\d+),(-?\d+),'((?:[^'\\]|\\.)*)'\)")
MYSQL_ESCAPES = {ord("0"): b"\0", ord("n"): b"\n", ord("r"): b"\r", ord("t"): b"\t",
                 ord("b"): b"\b", ord("Z"): b"\x1a"}
CHUNK_SIZE = 4096
TRAFFIC_BATCH_SIZE = 20_000
TIERS = ["COMMON", "PC", "RARE", "SUPER_RARE", "ULTRA_RARE", "LEGENDARY"]


def mysql_text(value):
    return re.sub(rb"\\(.)", lambda match: MYSQL_ESCAPES.get(match[1][0], match[1]), value).decode("utf-8")


def parse_page(line):
    match = PAGE_PREFIX.match(line)
    if not match:
        raise ValueError("Unexpected page tuple format")
    # Validate the pinned schema before using these column positions.
    if match[2] != b"0" or match[4] != b"0":
        return None
    tail = line[match.end():].rstrip(b"\r\n,;")
    if not tail.endswith(b")"):
        raise ValueError("Truncated page tuple")
    columns = tail[:-1].split(b",")
    if len(columns) != 8:
        raise ValueError("Expected one page tuple per line in this pinned dump")
    size = int(columns[5])
    if size < 500:
        return None
    title = mysql_text(match[3])
    if title in ("Main_Page", "Wikipedia", "Portal:Current_events"):
        return None
    if any(char in title for char in "\t\r\n\0"):
        raise ValueError("Invalid control characters in article title")
    return int(match[1]), title, size


def connect(root):
    db = sqlite3.connect(root / "index.sqlite")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=FULL")
    db.execute("PRAGMA cache_size=-131072")
    db.execute("PRAGMA temp_store=MEMORY")
    db.executescript("""
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS articles (
        page_id INTEGER PRIMARY KEY, title TEXT NOT NULL UNIQUE,
        article_bytes INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS category_links (
        page_id INTEGER NOT NULL, category TEXT NOT NULL,
        PRIMARY KEY (page_id, category)
      );
      CREATE INDEX IF NOT EXISTS category_links_category ON category_links(category, page_id);
      CREATE TABLE IF NOT EXISTS category_counts (
        category TEXT PRIMARY KEY, member_count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS link_targets (
        target_id INTEGER PRIMARY KEY, namespace INTEGER NOT NULL, title TEXT NOT NULL
      );
    """)
    return db


def meta(db, key, default=None):
    row = db.execute("SELECT value FROM metadata WHERE key=?", (key,)).fetchone()
    return json.loads(row[0]) if row else default


def set_meta(db, key, value):
    db.execute("INSERT INTO metadata VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
               (key, json.dumps(value)))


def sql_records(path, table, checkpoint):
    # Reopening gzip replays decompression, but committed SQL records are skipped.
    # Downloaded bytes and applied rows are never repeated after an interruption.
    in_table = False
    columns = []
    header = False
    expected = (["page_id", "page_namespace", "page_title", "page_is_redirect", "page_is_new",
                 "page_random", "page_touched", "page_links_updated", "page_latest", "page_len",
                 "page_content_model", "page_lang"] if table == "page" else
                ["pp_page", "pp_propname", "pp_value", "pp_sortkey"] if table == "page_props" else
                ["lt_id", "lt_namespace", "lt_title"] if table == "linktarget" else
                ["cl_from", "cl_sortkey", "cl_timestamp", "cl_sortkey_prefix", "cl_type",
                 "cl_collation_id", "cl_target_id"])
    with gzip.open(path, "rb") as stream:
        for line_number, line in enumerate(stream, 1):
            if line.startswith(f"CREATE TABLE `{table}`".encode()):
                in_table = True
            elif in_table:
                match = re.match(rb"\s+`([^`]+)`", line)
                if match:
                    columns.append(match[1].decode("ascii"))
                elif line.startswith(b")"):
                    if columns != expected:
                        raise ValueError(f"Unexpected {table} schema: {columns}")
                    in_table = False
                    header = True
            if line_number <= checkpoint:
                continue
            if line.startswith(b"("):
                if not header:
                    raise ValueError("SQL rows appeared before a validated CREATE TABLE header")
                yield line_number, line
            elif line.startswith(f"INSERT INTO `{table}` VALUES".encode()) and line.strip() != f"INSERT INTO `{table}` VALUES".encode():
                raise ValueError("This importer requires the validated multiline dump tuple format")
        if not header:
            raise ValueError(f"Missing SQL table header: {table}")


def import_pages(db, root, source):
    if meta(db, "pages_complete", False):
        return
    last_line = meta(db, "pages_line", 0)
    pending = []
    processed = 0
    for line_number, line in sql_records(root / source["name"], "page", last_line):
        row = parse_page(line)
        if row:
            pending.append(row)
        processed += 1
        if processed % 50_000 == 0:
            db.executemany("INSERT INTO articles(page_id,title,article_bytes) VALUES (?,?,?)", pending)
            set_meta(db, "pages_line", line_number)
            db.commit()
            pending.clear()
            if processed % 1_000_000 == 0:
                log(stage="pages", sqlLine=line_number, eligible=db.execute("SELECT count(*) FROM articles").fetchone()[0])
    db.executemany("INSERT INTO articles(page_id,title,article_bytes) VALUES (?,?,?)", pending)
    set_meta(db, "pages_complete", True)
    db.commit()
    log(stage="pages", status="complete", eligibleBeforeDisambiguation=db.execute("SELECT count(*) FROM articles").fetchone()[0])


def import_properties(db, root, source):
    if meta(db, "properties_complete", False):
        return
    last_line = meta(db, "properties_line", 0)
    pending = []
    processed = 0
    for line_number, line in sql_records(root / source["name"], "page_props", last_line):
        match = PROP_PREFIX.match(line)
        if not match:
            raise ValueError("Unexpected page-properties tuple format")
        if match[2] == b"disambiguation":
            pending.append((int(match[1]),))
        processed += 1
        if processed % 100_000 == 0:
            db.executemany("DELETE FROM articles WHERE page_id=?", pending)
            set_meta(db, "properties_line", line_number)
            db.commit()
            pending.clear()
            if processed % 5_000_000 == 0:
                log(stage="properties", sqlLine=line_number)
    db.executemany("DELETE FROM articles WHERE page_id=?", pending)
    set_meta(db, "properties_complete", True)
    db.commit()
    log(stage="properties", status="complete", eligible=db.execute("SELECT count(*) FROM articles").fetchone()[0])


def parse_category_link(line):
    """Read the direct page/link-target pair from a normalized categorylinks tuple."""
    match = CATEGORY_PREFIX.match(line)
    if not match:
        raise ValueError("Unexpected category-links tuple format")
    # cl_sortkey is binary and can contain commas/quotes that do not follow
    # SQL string escaping, so do not attempt to split the full row.
    target = re.search(rb",(\d+)\)\s*[,;]?$", line)
    if not target:
        raise ValueError("Category-links row has no normalized target ID")
    return int(match[1]), int(target[1])


def parse_link_target(line):
    """Read a category title from the normalized linktarget table."""
    match = TARGET_PREFIX.match(line)
    if not match:
        raise ValueError("Unexpected link-target tuple format")
    title = mysql_text(match[3]).replace("_", " ").strip()
    return int(match[1]), int(match[2]), title


def import_link_targets(db, root, source):
    """Stage normalized MediaWiki link targets so categorylinks IDs can be resolved."""
    if meta(db, "link_targets_complete", False):
        return
    checkpoint = meta(db, "link_targets_line", 0)
    pending = []
    processed = 0
    for line_number, line in sql_records(root / source["name"], "linktarget", checkpoint):
        target_id, namespace, title = parse_link_target(line)
        if namespace == 14:
            if not title or any(char in title for char in "\t\r\n\0"):
                raise ValueError("Invalid category link-target title")
            pending.append((target_id, namespace, title))
        processed += 1
        if processed % 100_000 == 0:
            db.executemany("INSERT OR REPLACE INTO link_targets(target_id,namespace,title) VALUES (?,?,?)", pending)
            set_meta(db, "link_targets_line", line_number)
            db.commit()
            pending.clear()
    if pending:
        db.executemany("INSERT OR REPLACE INTO link_targets(target_id,namespace,title) VALUES (?,?,?)", pending)
    set_meta(db, "link_targets_complete", True)
    db.commit()
    log(stage="link-targets", status="complete",
        categoryTargets=db.execute("SELECT count(*) FROM link_targets").fetchone()[0])


def import_category_links(db, root, source):
    """Import direct category labels for eligible articles from categorylinks.sql."""
    if meta(db, "categories_complete", False):
        return
    checkpoint = meta(db, "categories_line", 0)
    pending = []
    processed = 0
    db.execute("CREATE TEMP TABLE IF NOT EXISTS pending_category_links (page_id INTEGER, target_id INTEGER)")

    def flush(line_number):
        db.executemany("INSERT INTO pending_category_links(page_id,target_id) VALUES (?,?)", pending)
        db.execute("""
          INSERT OR IGNORE INTO category_links(page_id,category)
          SELECT p.page_id,replace(t.title,'_',' ') FROM pending_category_links p
          JOIN articles a ON a.page_id=p.page_id
          JOIN link_targets t ON t.target_id=p.target_id AND t.namespace=14
        """)
        db.execute("DELETE FROM pending_category_links")
        set_meta(db, "categories_line", line_number)
        db.commit()
        pending.clear()

    for line_number, line in sql_records(root / source["name"], "categorylinks", checkpoint):
        page_id, target_id = parse_category_link(line)
        pending.append((page_id, target_id))
        processed += 1
        if processed % 100_000 == 0:
            flush(line_number)
            if processed % 5_000_000 == 0:
                log(stage="categories", sqlLine=line_number,
                    memberships=db.execute("SELECT count(*) FROM category_links").fetchone()[0])
    if pending:
        flush(meta(db, "categories_line", checkpoint) if processed == 0 else line_number)
    set_meta(db, "categories_complete", True)
    db.commit()
    log(stage="categories", status="complete",
        memberships=db.execute("SELECT count(*) FROM category_links").fetchone()[0])


def build_category_counts(db):
    """Persist full-snapshot direct category sizes for deterministic curation."""
    if meta(db, "category_counts_complete", False):
        return
    db.execute("DELETE FROM category_counts")
    db.execute("""
      INSERT INTO category_counts(category,member_count)
      SELECT category,COUNT(*) FROM category_links GROUP BY category
    """)
    count = db.execute("SELECT count(*) FROM category_counts").fetchone()[0]
    qualifying = db.execute("SELECT count(*) FROM category_counts WHERE member_count>=20").fetchone()[0]
    set_meta(db, "category_counts_complete", True)
    db.commit()
    log(stage="category-counts", status="complete", distinctCategories=count,
        qualifyingCategories=qualifying)


def parse_traffic(line):
    fields = line.rstrip(b"\n").split(b" ", 5)
    if len(fields) not in (5, 6):
        raise ValueError("Unexpected pageview row shape")
    title_raw = fields[1].decode("utf-8")
    title = json.loads(title_raw) if title_raw.startswith('"') else title_raw
    access, count = (fields[3], fields[4]) if len(fields) == 6 else (fields[2], fields[3])
    if access not in (b"desktop", b"mobile-web", b"mobile-app"):
        raise ValueError(f"Unknown traffic access dimension: {access!r}")
    views = int(count)
    if views < 0 or views > 2**53 - 1:
        raise ValueError("Invalid traffic count")
    return views, title


@contextmanager
def traffic_stream(path):
    if os.environ.get("WIKIDECKS_INDEX_NATIVE_7ZIP") != "1":
        with bz2.open(path, "rb") as stream:
            yield stream
        return
    executable = shutil.which("7z") or "C:/Program Files/7-Zip/7z.exe"
    if not Path(executable).is_file():
        raise ValueError("Requested native 7-Zip decompressor is not installed")
    process = subprocess.Popen([executable, "x", "-so", "-bsp0", "-mmt=4", str(path)],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1024*1024,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        yield process.stdout
    finally:
        if process.poll() is None:
            process.terminate()  # English coverage is complete before the other projects end.
        process.wait(timeout=10)
        process.stdout.close()
        process.stderr.close()


def resumed_traffic_lines(stream, checkpoint):
    """Replay compressed bytes in large C-level reads, skipping committed lines cheaply."""
    remaining = checkpoint
    last_log = time.monotonic()
    prefix = b""
    while remaining:
        block = stream.read(16 * 1024 * 1024)
        if not block:
            raise ValueError("Traffic checkpoint exceeds the pinned source")
        newlines = block.count(b"\n")
        if newlines >= remaining:
            prefix = block.split(b"\n", remaining)[-1]
            remaining = 0
        else:
            remaining -= newlines
        if time.monotonic() - last_log >= 20:
            log(stage="traffic-resume", skippedLines=checkpoint - remaining, checkpoint=checkpoint)
            last_log = time.monotonic()
    line_number = checkpoint
    if prefix:
        fragments = prefix.split(b"\n")
        for fragment in fragments[:-1]:
            line_number += 1
            yield line_number, fragment + b"\n"
        if fragments[-1]:
            line_number += 1
            yield line_number, fragments[-1] + stream.readline()
    for line in stream:
        line_number += 1
        yield line_number, line


def import_traffic(db, root, source):
    if meta(db, "traffic_complete", False):
        return
    checkpoint = meta(db, "traffic_line", 0)
    last_project = b"en.wikipedia" if checkpoint else b""
    seen_english = bool(checkpoint)
    pending = []
    english_rows = meta(db, "traffic_rows", 0)
    complete = False
    last_log = time.monotonic()
    with traffic_stream(root / source["name"]) as stream:
        for line_number, line in resumed_traffic_lines(stream, checkpoint):
            project = line.partition(b" ")[0]
            if project < last_project:
                raise ValueError("Project ordering changed; refusing partial traffic coverage")
            last_project = project
            if project == b"en.wikipedia":
                seen_english = True
            if seen_english and project > b"en.wikipedia":
                complete = True
                break
            if line_number <= checkpoint or project != b"en.wikipedia":
                if time.monotonic() - last_log >= 20:
                    log(stage="traffic", project=project.decode("ascii"), sourceLine=line_number, englishRows=english_rows)
                    last_log = time.monotonic()
                continue
            pending.append(parse_traffic(line))
            english_rows += 1
            if len(pending) >= TRAFFIC_BATCH_SIZE:
                db.executemany("UPDATE articles SET views=views+? WHERE title=?", pending)
                set_meta(db, "traffic_line", line_number)
                set_meta(db, "traffic_rows", english_rows)
                db.commit()
                pending.clear()
                if time.monotonic() - last_log >= 20:
                    log(stage="traffic", project="en.wikipedia", sourceLine=line_number, englishRows=english_rows)
                    last_log = time.monotonic()
    if not complete:
        raise ValueError("Did not observe the complete English traffic section")
    db.executemany("UPDATE articles SET views=views+? WHERE title=?", pending)
    set_meta(db, "traffic_complete", True)
    set_meta(db, "traffic_rows", english_rows)
    db.commit()
    log(stage="traffic", status="complete", rows=english_rows)


def build_eligibility(root, manifest):
    db = connect(root)
    identity = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
    if meta(db, "sources", identity) != identity:
        raise ValueError("Local staging database belongs to different source files")
    set_meta(db, "sources", identity)
    db.commit()
    sources = {source["kind"]: source for source in manifest["sources"]}
    try:
        import_pages(db, root, sources["pagetable"])
        import_properties(db, root, sources["pagepropstable"])
    finally:
        db.close()


def build_index(root, manifest):
    build_eligibility(root, manifest)
    db = connect(root)
    identity = meta(db, "sources")
    sources = {source["kind"]: source for source in manifest["sources"]}
    try:
        import_traffic(db, root, sources["traffic"])
        eligible = db.execute("SELECT count(*) FROM articles").fetchone()[0]
        buckets = [{"views": views, "articles": count} for views, count in
                   db.execute("SELECT views,count(*) FROM articles GROUP BY views ORDER BY views DESC")]
        year, month = map(int, manifest["month"].split("-"))
        days = calendar.monthrange(year, month)[1]
        histogram = {"complete": True, "windowDays": days, "eligibleArticles": eligible,
                     "sourcesIdentity": identity, "buckets": buckets,
                     "windowStart": manifest["month"] + "-01", "windowEnd": manifest["month"] + f"-{days:02d}"}
        atomic_json(root / "histogram.json", histogram)
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        log(stage="index", status="complete", eligibleArticles=eligible, trafficBuckets=len(buckets))
    finally:
        db.close()


def build_categories(root, manifest):
    """Add full-catalog direct category links to an already verified eligible index."""
    db = connect(root)
    try:
        if not all(meta(db, f"{phase}_complete", False) for phase in ("pages", "properties")):
            raise ValueError("Build and verify article eligibility before importing categories")
        sources = {source["kind"]: source for source in manifest["sources"]}
        if not {"categorylinkstable", "linktargettable"}.issubset(sources):
            raise ValueError("Full-catalog collection sets require categorylinks and linktarget sources")
        import_link_targets(db, root, sources["linktargettable"])
        import_category_links(db, root, sources["categorylinkstable"])
        build_category_counts(db)
    finally:
        db.close()


def export_chunks(root, manifest):
    db = connect(root)
    try:
        if not all(meta(db, f"{phase}_complete", False) for phase in ("pages", "properties", "traffic")):
            raise ValueError("Cannot export an incomplete source index")
        policy = json.loads((root / "policy.json").read_text(encoding="utf-8"))
        histogram = json.loads((root / "histogram.json").read_text(encoding="utf-8"))
        verification = json.loads((root / "verification.json").read_text(encoding="utf-8"))
        if not verification.get("passed") or verification.get("sourcesIdentity") != histogram["sourcesIdentity"]:
            raise ValueError("Bulk/API verification must pass for this exact source snapshot before export")
        if policy["sourcesIdentity"] != histogram["sourcesIdentity"]:
            raise ValueError("Rarity policy belongs to different source data")
        snapshot_id = hashlib.sha256((histogram["sourcesIdentity"] + json.dumps(policy, sort_keys=True)).encode()).hexdigest()[:32]
        destination = root / "chunks.ndjson"
        temporary = destination.with_suffix(".part")
        counts = {tier: 0 for tier in TIERS}
        chunk_counts = {tier: 0 for tier in TIERS}
        total_bytes = 0
        whole_hash = hashlib.sha256()
        thresholds = sorted(policy["thresholds"], key=lambda row: row["minPageviews"])
        with temporary.open("wb") as output:
            for position, threshold in enumerate(thresholds):
                tier = threshold["rarity"]
                ceiling = thresholds[position+1]["minPageviews"] if position+1 < len(thresholds) else 2**63-1
                cursor = db.execute("SELECT page_id,title,views,article_bytes FROM articles WHERE views>=? AND views<? ORDER BY page_id",
                                    (threshold["minPageviews"], ceiling))
                while rows := cursor.fetchmany(CHUNK_SIZE):
                    raw = ''.join(f"{page_id}\t{views}\t{size}\t{title}\n" for page_id, title, views, size in rows).encode("utf-8")
                    payload = zlib.compress(raw, level=9)
                    record = {"snapshotId": snapshot_id, "rarity": tier, "chunkIndex": chunk_counts[tier],
                              "cardCount": len(rows), "rawBytes": len(raw), "sha256": hashlib.sha256(payload).hexdigest(),
                              "payload": base64.b64encode(payload).decode("ascii")}
                    encoded = (json.dumps(record, separators=(',', ':')) + '\n').encode()
                    output.write(encoded)
                    whole_hash.update(encoded)
                    counts[tier] += len(rows)
                    chunk_counts[tier] += 1
                    total_bytes += len(payload)
                log(stage="export", rarity=tier, articles=counts[tier], chunks=chunk_counts[tier])
        if sum(counts.values()) != histogram["eligibleArticles"] or counts != policy["counts"]:
            raise ValueError("Export counts disagree with the calibrated complete histogram")
        temporary.replace(destination)
        atomic_json(root / "export.json", {"snapshotId": snapshot_id, "chunkSize": CHUNK_SIZE,
                    "eligibleArticles": sum(counts.values()), "counts": counts, "chunkCounts": chunk_counts,
                    "compressedBytes": total_bytes, "chunksSha256": whole_hash.hexdigest(), "policy": policy,
                    "sources": {**manifest, "sources": [json.loads((root / (source["name"] + ".receipt.json")).read_text(encoding="utf-8")) for source in manifest["sources"]]},
                    "windowStart": histogram["windowStart"], "windowEnd": histogram["windowEnd"]})
        log(stage="export", status="complete", snapshotId=snapshot_id, compressedMiB=round(total_bytes/1024**2, 1))
    finally:
        db.close()
