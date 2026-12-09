#!/usr/bin/env python3
"""下载 wiki 中引用的远程图片到本地，保证站点离线可用。

使用 curl（并发 6 路）替代 urllib，兼容 GitHub attachments 的重定向与限速。

用法:
    python3 tools/fetch_images.py [--wiki DIR] [--out DIR] [--force]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WIKI = Path("/home/lyy/下载/SimpleSensorSync.wiki")
MAP_FILE = ROOT / "tools" / "image-map.json"

IMG_PATTERNS = [
    re.compile(r"!\[[^\]]*\]\((https?://[^)\s]+)\)"),
    re.compile(r"<img[^>]*src=\"(https?://[^\"]+)\""),
]
BLOB_REWRITE = "https://github.com/InfiniteSenseLab/SimpleSync/blob/main/"
RAW_PREFIX = "https://raw.githubusercontent.com/InfiniteSenseLab/SimpleSync/main/"


def collect_sources(wiki: Path) -> list[str]:
    urls: list[str] = []
    for md in sorted(wiki.glob("*.md")):
        text = md.read_text(encoding="utf-8")
        for pat in IMG_PATTERNS:
            for m in pat.finditer(text):
                url = m.group(1)
                if url not in urls:
                    urls.append(url)
    return urls


def extension_for(url: str) -> str:
    path = url.split("?")[0].lower()
    for cand in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"):
        if cand in path:
            return cand
    return ".png"


def fetch(job: tuple[str, str, Path]) -> tuple[str, bool, str]:
    url, fetch_url, dest = job
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    cmd = [
        "curl",
        "-sSL",
        "--fail",
        "--max-time",
        "45",
        "--retry",
        "1",
        "--retry-delay",
        "2",
        "--retry-all-errors",
        "-A",
        "Mozilla/5.0 (X11; Linux x86_64) InfiniteSenseLab-site-builder/1.0",
        "-o",
        str(tmp),
        fetch_url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not tmp.exists() or tmp.stat().st_size < 512:
        tmp.unlink(missing_ok=True)
        return url, False, (res.stderr or "empty file").strip().splitlines()[-1][:120]
    tmp.replace(dest)
    return url, True, f"{dest.stat().st_size // 1024} KB"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wiki", default=str(DEFAULT_WIKI))
    ap.add_argument("--out", default=str(ROOT / "assets" / "img" / "wiki"))
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    out_rel = Path(args.out).resolve().relative_to(ROOT)
    mapping: dict[str, str] = {}
    if MAP_FILE.exists():
        mapping = json.loads(MAP_FILE.read_text(encoding="utf-8"))

    jobs: list[tuple[str, str, Path]] = []
    for url in collect_sources(Path(args.wiki)):
        fetch_url = RAW_PREFIX + url[len(BLOB_REWRITE):] if url.startswith(BLOB_REWRITE) else url
        rel = mapping.get(url) or str(out_rel / (hashlib.sha1(url.encode()).hexdigest()[:12] + extension_for(url)))
        dest = ROOT / rel
        mapping[url] = rel
        if dest.exists() and not args.force:
            continue
        jobs.append((url, fetch_url, dest))

    print(f"{len(mapping) - len(jobs)} cached, {len(jobs)} to download", flush=True)

    def save() -> None:
        MAP_FILE.write_text(json.dumps(mapping, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    save()
    failed = []
    try:
        with ThreadPoolExecutor(max_workers=6) as pool:
            for url, ok, info in pool.map(fetch, jobs):
                if ok:
                    print(f"ok   {mapping[url]}  {info}", flush=True)
                else:
                    failed.append(url)
                    print(f"FAIL {info}  <- {url[:90]}", flush=True)
                save()
    finally:
        save()
    print(f"done: {len(mapping)} mapped, {len(failed)} failed")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
