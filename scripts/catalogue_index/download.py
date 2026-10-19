"""Pinned, range-resumable downloads. Partial bytes are never silently discarded."""
import hashlib
import json
import os
import re
import shutil
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

USER_AGENT = "WikiDecks/0.1 (https://wiki-decks.com; source index importer)"


def log(**values):
    print(json.dumps(values, ensure_ascii=False), flush=True)


def atomic_json(path, body):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(body, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def request(url, **kwargs):
    return urllib.request.urlopen(urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, **kwargs.pop("headers", {})}, **kwargs), timeout=45)


@contextmanager
def file_lock(path):
    with path.open("a+b") as lock:
        if lock.tell() == 0:
            lock.write(b"0")
            lock.flush()
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            lock.seek(0)
            if os.name == "nt":
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_UN)


def prepare_sources(root, month, wiki_date):
    with file_lock(root / "manifest.lock"):
        return _prepare_sources(root, month, wiki_date)


def _prepare_sources(root, month, wiki_date):
    path = root / "sources.json"
    if path.exists():
        manifest = json.loads(path.read_text(encoding="utf-8"))
        if manifest["month"] != month or manifest["wikiDate"] != wiki_date:
            raise ValueError("Cached source dates do not match the requested snapshot")
        kinds = {source["kind"] for source in manifest["sources"]}
        if {"pagetable", "pagepropstable", "categorylinkstable", "linktargettable", "traffic"}.issubset(kinds):
            return manifest
        log(stage="sources", status="refreshing-manifest", reason="new required source tables")
    with request(f"https://dumps.wikimedia.org/enwiki/{wiki_date}/dumpstatus.json") as response:
        status = json.load(response)
    sources = []
    for job_name, suffix in (("pagetable", "-page.sql.gz"), ("pagepropstable", "-page_props.sql.gz"),
                             ("linktargettable", "-linktarget.sql.gz"),
                             ("categorylinkstable", "-categorylinks.sql.gz")):
        job = status["jobs"][job_name]
        if job["status"] != "done":
            raise ValueError(f"Pinned dump job is not complete: {job_name}")
        files = [(name, meta) for name, meta in job["files"].items() if name.endswith(suffix)]
        if len(files) != 1:
            raise ValueError(f"Ambiguous dump file: {job_name}")
        name, meta = files[0]
        sources.append({"name": name, "url": "https://dumps.wikimedia.org" + meta["url"],
                        "size": meta["size"], "sha1": meta["sha1"], "kind": job_name})
    compact = month.replace("-", "")
    sources.append({"name": f"pageviews-{compact}-user.bz2", "kind": "traffic",
                    "url": f"https://dumps.wikimedia.org/other/pageview_complete/monthly/{month[:4]}/{month}/pageviews-{compact}-user.bz2"})
    for source in sources:
        with request(source["url"], method="HEAD") as response:
            length = int(response.headers["Content-Length"])
            if source.get("size", length) != length:
                raise ValueError("Publisher manifest and HTTP length disagree")
            source.update(size=length, etag=response.headers.get("ETag"),
                          lastModified=response.headers.get("Last-Modified"))
    manifest = {"version": 1, "month": month, "wikiDate": wiki_date, "sources": sources}
    atomic_json(path, manifest)
    return manifest


def digest(path, algorithm):
    result = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def download_one(root, source, opener=request, sleep=time.sleep):
    with file_lock(root / (source["name"] + ".lock")):
        return _download_one(root, source, opener, sleep)


def _download_one(root, source, opener, sleep):
    destination = root / source["name"]
    partial = destination.with_suffix(destination.suffix + ".part")
    receipt_path = destination.with_suffix(destination.suffix + ".receipt.json")
    if destination.exists():
        if destination.stat().st_size != source["size"]:
            raise ValueError(f"Completed cache has the wrong length: {destination.name}")
        receipt = json.loads(receipt_path.read_text(encoding="utf-8")) if receipt_path.exists() else None
        if not receipt or receipt["url"] != source["url"] or receipt["sha256"] != digest(destination, "sha256"):
            raise ValueError(f"Completed cache checksum cannot be verified: {destination.name}")
        log(stage="download", file=destination.name, status="verified-cache")
        return receipt
    last_log = 0
    for attempt in range(6):
        offset = partial.stat().st_size if partial.exists() else 0
        if offset > source["size"]:
            raise ValueError("Partial download exceeds the pinned source length")
        if offset == source["size"]:
            break
        headers = {"Range": f"bytes={offset}-"}
        validator = source.get("etag")
        if validator and not validator.startswith("W/"):
            headers["If-Range"] = validator
        elif source.get("lastModified"):
            headers["If-Range"] = source["lastModified"]
        try:
            with opener(source["url"], headers=headers) as response:
                if response.status == 206:
                    match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
                    if not match or int(match[1]) != offset or int(match[3]) != source["size"]:
                        raise ValueError("Range response does not match the cached source offset")
                elif response.status != 200 or offset != 0:
                    raise ValueError("Server refused range resume; retained partial bytes")
                if source.get("etag") and response.headers.get("ETag") != source["etag"]:
                    raise ValueError("Source ETag changed; retained partial bytes")
                with partial.open("ab") as stream:
                    while block := response.read(1024 * 1024):
                        if offset + len(block) > source["size"]:
                            raise ValueError("HTTP source exceeded its pinned length")
                        stream.write(block)
                        offset += len(block)
                        now = time.monotonic()
                        if now - last_log >= 15:
                            log(stage="download", file=destination.name, receivedMiB=round(offset / 1024**2),
                                totalMiB=round(source["size"] / 1024**2), percent=round(100 * offset / source["size"], 1))
                            last_log = now
                    stream.flush()
                    os.fsync(stream.fileno())
            if offset == source["size"]:
                break
            raise OSError("Short HTTP response")
        except (OSError, urllib.error.URLError) as error:
            if attempt == 5:
                raise
            log(stage="download", file=destination.name, retry=attempt + 1, reason=type(error).__name__)
            sleep(min(2**attempt, 30))
    if partial.stat().st_size != source["size"]:
        raise ValueError("Incomplete download cannot be finalized")
    if source.get("sha1") and digest(partial, "sha1") != source["sha1"]:
        raise ValueError(f"Publisher checksum mismatch: {partial.name}; retained for inspection")
    receipt = {**source, "sha256": digest(partial, "sha256"),
               "publisherChecksumVerified": bool(source.get("sha1"))}
    atomic_json(receipt_path, receipt)
    os.replace(partial, destination)
    log(stage="download", file=destination.name, status="complete", sha256=receipt["sha256"])
    return receipt


def download_sources(root, manifest):
    remaining = sum(max(0, source["size"] - (root / (source["name"] + ".part")).stat().st_size)
                    if (root / (source["name"] + ".part")).exists() else source["size"]
                    for source in manifest["sources"] if not (root / source["name"]).exists())
    if shutil.disk_usage(root).free < remaining + 5 * 1024**3:
        raise ValueError("Insufficient local disk space for source cache and staging")
    with ThreadPoolExecutor(max_workers=3) as workers:
        return list(workers.map(lambda source: download_one(root, source), manifest["sources"]))
