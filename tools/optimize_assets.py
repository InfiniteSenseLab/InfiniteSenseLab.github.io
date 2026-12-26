#!/usr/bin/env python3
"""品牌图处理：抠白底、生成 WebP 多尺寸版本，减小页面体积。"""
from __future__ import annotations

from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets" / "img" / "brand"


def drop_white_background(src: Path, dest: Path, core_thresh: int = 160, floor: int = 2) -> None:
    """把白底抠成连续软边 alpha（做完会去掉白边）。

    旧做法是阈值 + floodfill + MinFilter：alpha 只有 0/255 两档，边缘留着
    半白过渡像素，缩小后就是毛刺 + 白晕。这里改成两步：
    1) 多源 BFS 距离变换：每个像素取最近「实心像素」的颜色当纯前景色 F
       （实心 = 255 - min(r,g,b) >= core_thresh，本图实心区在 170 以上，干净分离）；
    2) 白色 W -> F 连线上的最小二乘投影求覆盖率 a，输出 (F, a*255)。
    于是边缘拿到 0..1 的连续 alpha，且颜色是纯前景色，贴任何底色都没有白边。
    """
    im = Image.open(src).convert("RGB")
    w, h = im.size
    px = im.load()
    dist = [[255 - min(px[x, y]) for x in range(w)] for y in range(h)]
    owner: list[list[tuple[int, int] | None]] = [[None] * w for _ in range(h)]
    q: deque[tuple[int, int]] = deque()
    for y in range(h):
        for x in range(w):
            if dist[y][x] >= core_thresh:
                owner[y][x] = (x, y)
                q.append((x, y))
    neighbours = ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1))
    while q:
        x, y = q.popleft()
        sx, sy = owner[y][x]  # type: ignore[misc]
        for dx, dy in neighbours:
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and owner[ny][nx] is None:
                owner[ny][nx] = (sx, sy)
                q.append((nx, ny))
    out = Image.new("RGBA", (w, h), (255, 255, 255, 0))
    op = out.load()
    for y in range(h):
        for x in range(w):
            if dist[y][x] <= floor:
                continue
            sx, sy = owner[y][x]  # type: ignore[misc]
            fr, fg, fb = px[sx, sy]
            vr, vg, vb = 255 - fr, 255 - fg, 255 - fb
            den = vr * vr + vg * vg + vb * vb
            if den == 0:
                continue
            r, g, b = px[x, y]
            a = ((255 - r) * vr + (255 - g) * vg + (255 - b) * vb) / den
            a = 0.0 if a < 0 else 1.0 if a > 1 else a
            alpha = round(a * 255)
            if alpha <= 0:
                continue
            op[x, y] = (fr, fg, fb, alpha)
    out.save(dest)
    print(f"{dest.relative_to(ROOT)}  {w}x{h}  soft-edge px {sum(1 for y in range(h) for x in range(w) if 0 < out.getpixel((x, y))[3] < 250)}")

def responsive(src: Path, stem: str, widths: tuple[int, ...]) -> None:
    im = Image.open(src).convert("RGBA")
    for w in widths:
        if w > im.width:
            continue
        out = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        dest = BRAND / f"{stem}-{w}.webp"
        out.save(dest, "WEBP", quality=88, method=6)
        print(f"{dest.relative_to(ROOT)}  {out.size[0]}x{out.size[1]}  {dest.stat().st_size // 1024} KB")


def crop_mark(src: Path, dest: Path, gap: int = 24) -> None:
    """从整幅 logo（标记 + 字标）里裁出左侧无限环标记，供 favicon 等正方形场景用。

    横向按「连续有内容列」切第一块 = 标记本体，字标与标记之间必有空隙；
    纵向取内容范围，再补成正方形（透明边），保证 favicon 不变形。
    """
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    a = a_mask = im.getchannel("A").point(lambda v: 255 if v > 12 else 0)
    bbox = a_mask.getbbox()
    left, top, right, bottom = bbox if bbox else (0, 0, w, h)
    cols = [a_mask.crop((x, 0, x + 1, h)).getbbox() is not None for x in range(w)]
    cut = right
    for x in range(left, right):
        if not cols[x] and all(not cols[min(x + k, w - 1)] for k in range(1, gap + 1)):
            cut = x
            break
    side = max(bottom - top, cut - left)
    cx, cy = (left + cut) // 2, (top + bottom) // 2
    box = (cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)
    out = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    out.alpha_composite(im.crop(box))
    out.save(dest, optimize=True)
    print(f"{dest.relative_to(ROOT)}  {side}x{side}  {dest.stat().st_size // 1024} KB")


def main() -> None:
    logo = BRAND / "logo.png"
    drop_white_background(logo, BRAND / "logo-mark.png")
    crop_mark(BRAND / "logo-mark.png", BRAND / "logo-icon.png")
    responsive(BRAND / "logo-mark.png", "logo-mark", (320, 640))
    # 方形标记 309x309：favicon / apple-touch-icon 直接用 png，webp 备用
    responsive(BRAND / "logo-icon.png", "logo-icon", (64, 180))
    responsive(BRAND / "board-v4.png", "board-v4", (800, 1400))
    responsive(BRAND / "all-sensor.png", "all-sensor", (720, 1200))
    responsive(BRAND / "web-ui.png", "web-ui", (560, 900))


if __name__ == "__main__":
    main()
