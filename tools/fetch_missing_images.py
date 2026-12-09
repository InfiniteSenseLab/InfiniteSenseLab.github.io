#!/usr/bin/env python3
"""补齐 image-map.json 里声明了但本地缺失的 wiki 图片。

- 只下载 `tools/image-map.json` 中映射文件不存在的条目（幂等，可反复运行）
- GitHub blob 链接自动转 raw.githubusercontent.com
- 支持断点续传（先落 `<name>.part`，校验可被 PIL 打开后再改名）
- 过大的位图会等比缩到 1600px 宽以内并重新压缩；GIF 原样保留（保留动图）
- 过期签名的 private-user-images 链接直接跳过（JWT 已失效，必然 404）

用法：
    python3 tools/fetch_missing_images.py            # 下载缺失项
    python3 tools/fetch_missing_images.py --report   # 只报告不下载
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

REPO = Path(__file__).resolve().parent.parent
MAP_PATH = REPO / "tools" / "image-map.json"
UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)
SKIP_HOSTS = ("private-user-images.githubusercontent.com",)
MAX_WIDTH = 1600
BIG_BYTES = 900 * 1024


def resolve_url(url: str) -> str:
    """GitHub 网页链接 → raw 直链。"""
    if "github.com/" in url and "/blob/" in url:
        parts = url.split("github.com/", 1)[1].split("/blob/", 1)
        if len(parts) == 2:
            return "https://raw.githubusercontent.com/" + parts[0] + "/" + parts[1]
    return url


def curl(url: str, dest: Path) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "curl", "-sS", "-L", "-A", UA,
        "--retry", "3", "--retry-delay", "2", "--retry-all-errors",
        "--connect-timeout", "20", "--max-time", "900",
        "-C", "-", "-o", str(dest), url,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True)
    except OSError as exc:
        print(f"    ! curl 无法启动: {exc}")
        return False
    if proc.returncode != 0:
        print(f"    ! curl rc={proc.returncode} {proc.stderr.strip()[:120]}")
        return False
    return True


def usable(path: Path) -> tuple[bool, str]:
    """能不能当图片用：非空、能被 PIL 打开、尺寸合理。"""
    try:
        if not path.is_file() or path.stat().st_size < 512:
            return False, "空或过小"
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            w, h = im.size
            fmt = im.format or "?"
        if w < 8 or h < 8:
            return False, f"尺寸异常 {w}x{h}"
        return True, f"{fmt} {w}x{h} {path.stat().st_size // 1024}KB"
    except Exception as exc:  # noqa: BLE001
        return False, f"打不开: {type(exc).__name__}"


def optimize(path: Path) -> None:
    """位图过大时等比缩小并重新编码；GIF/SVG 不动。"""
    try:
        with Image.open(path) as im:
            fmt = (im.format or "").upper()
            if fmt in {"GIF", "SVG"}:
                return
            w, h = im.size
            big = path.stat().st_size > BIG_BYTES or w > MAX_WIDTH
            if not big:
                return
            im = im.convert("RGB") if fmt in {"JPEG", "JPG"} else im.convert("RGBA")
            if w > MAX_WIDTH:
                im = im.resize((MAX_WIDTH, round(h * MAX_WIDTH / w)), Image.LANCZOS)
            if fmt in {"JPEG", "JPG"}:
                im.convert("RGB").save(path, "JPEG", quality=86, optimize=True, progressive=True)
            else:
                im.save(path, "PNG", optimize=True)
            print(f"    ~ 已优化 → {im.size[0]}x{im.size[1]} {path.stat().st_size // 1024}KB")
    except Exception as exc:  # noqa: BLE001
        print(f"    ! 优化跳过: {exc}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--report", action="store_true", help="只列出缺失项，不下载")
    args = ap.parse_args()

    image_map: dict[str, str] = json.loads(MAP_PATH.read_text(encoding="utf-8"))
    missing = []
    for url, rel in image_map.items():
        local = REPO / rel
        ok, _ = usable(local)
        if not ok:
            missing.append((url, local))

    print(f"image-map 共 {len(image_map)} 条，缺失 {len(missing)} 张")
    if args.report or not missing:
        for url, local in missing:
            print(f"  - {local.relative_to(REPO)}  ←  {url[:100]}")
        return 0

    ok_count = skip_count = fail_count = 0
    for url, local in missing:
        print(f"\n→ {local.relative_to(REPO)}")
        if any(host in url for host in SKIP_HOSTS):
            print("    · 跳过：签名已过期的私有图片链接")
            skip_count += 1
            continue
        part = local.with_suffix(local.suffix + ".part")
        if not curl(resolve_url(url), part):
            fail_count += 1
            continue
        good, info = usable(part)
        if not good:
            print(f"    ! 下载结果不可用（{info}），保留远程引用")
            part.unlink(missing_ok=True)
            fail_count += 1
            continue
        part.replace(local)
        print(f"    ✓ {info}")
        optimize(local)
        ok_count += 1

    print(f"\n完成：成功 {ok_count} / 跳过 {skip_count} / 失败 {fail_count}")
    return 0 if fail_count == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
