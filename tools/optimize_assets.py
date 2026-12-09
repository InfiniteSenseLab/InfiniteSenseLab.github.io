#!/usr/bin/env python3
"""品牌图处理：抠白底、生成 WebP 多尺寸版本，减小页面体积。"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets" / "img" / "brand"


def drop_white_background(src: Path, dest: Path, threshold: int = 242) -> None:
    """把与图像边界连通的近白色区域变透明，保留内部的白色细节。"""
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    # 近白掩码：白底为 255，其它为 0
    gray = im.convert("L")
    mask = gray.point(lambda v: 255 if v >= threshold else 0)
    # 从四边向内扩散，标记背景
    flood = mask.copy()
    for x in range(w):
        for y in (0, h - 1):
            if flood.getpixel((x, y)) == 255:
                ImageDraw.floodfill(flood, (x, y), 128, thresh=1)
    for y in range(h):
        for x in (0, w - 1):
            if flood.getpixel((x, y)) == 255:
                ImageDraw.floodfill(y and (0, y) or (x, y), (x, y), 128, thresh=1)
    alpha = im.getchannel("A")
    px = alpha.load()
    fp = flood.load()
    for y in range(h):
        for x in range(w):
            if fp[x, y] == 128:
                px[x, y] = 0
    # 轻微收缩边缘，去掉白边毛刺
    alpha = alpha.filter(ImageFilter.MinFilter(3))
    im.putalpha(alpha)
    im.save(dest)


def responsive(src: Path, stem: str, widths: tuple[int, ...]) -> None:
    im = Image.open(src).convert("RGBA")
    for w in widths:
        if w > im.width:
            continue
        out = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        dest = BRAND / f"{stem}-{w}.webp"
        out.save(dest, "WEBP", quality=88, method=6)
        print(f"{dest.relative_to(ROOT)}  {out.size[0]}x{out.size[1]}  {dest.stat().st_size // 1024} KB")


def main() -> None:
    logo = BRAND / "logo.png"
    drop_white_background(logo, BRAND / "logo-mark.png")
    responsive(BRAND / "logo-mark.png", "logo-mark", (320, 640))
    responsive(BRAND / "board-v4.png", "board-v4", (800, 1400))
    responsive(BRAND / "all-sensor.png", "all-sensor", (720, 1200))
    responsive(BRAND / "web-ui.png", "web-ui", (560, 900))


if __name__ == "__main__":
    main()
