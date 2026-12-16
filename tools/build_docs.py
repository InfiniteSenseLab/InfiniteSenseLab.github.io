#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_docs.py —— SimpleSensorSync 文档数据构建管线（离线、零依赖、幂等）

把官方 wiki 的中英 markdown 预编译成 `assets/data/docs/` 下的 JSON，供
`products/simplesensorsync/docs.html` 在前端纯静态渲染（无 CDN、无构建服务器）。

用法
----
    python3 tools/build_docs.py \\
        --wiki /home/lyy/下载/SimpleSensorSync.wiki \\
        --repo .                     # 默认就是本脚本所在仓库根目录

可选参数
    --wiki PATH         wiki markdown 源目录（只读，脚本不会写入）
    --repo PATH         仓库根目录（默认取脚本上一级目录）
    --out PATH          输出目录（默认 <repo>/assets/data/docs）
    --image-map PATH    远程图 → 本地路径映射（默认 <repo>/tools/image-map.json）
    --img-base PATH     图片在站点里的相对前缀（默认 ../../assets/img/wiki/，
                        即从 /products/simplesensorsync/docs.html 出发）
    --strict            发现残留的 wiki 内链/未知锚点时以非 0 退出（默认只告警）
    -q / --quiet        只打印汇总

产出
----
1. `index.json`              —— 目录：groups + 每篇的 slug/分组/双语标题/简介/字数/日期
2. `<slug>.<lang>.json`      —— 单篇单语言片段：html / toc / minutes / fallbackLang
3. `search.json`             —— `{"zh": [...], "en": [...]}`，按标题切分的小节纯文本

契约
----
* schema 见 `.cache/docs-contract.md` 第 4 节；slug 注册表来自第 5 节（本文件硬编码）。
* 只依赖 Python 3 标准库 + `markdown` 3.10.2（+ 可选 PIL 12.x 用于读图片尺寸）。

源 markdown 预处理（渲染前，纯文本层面）
--------------------------------------
* ```` ```json lines ```` 这类多词 info string：markdown 3.10.2 的 fenced_code 正则
  匹不上，整块会退化成普通段落 —— 预处理截到第一个词。
* 围栏前后补空行：wiki 里 `> 请直接复制粘贴` 紧跟围栏（中间无空行）时，
  围栏会被上一段吞掉，JSON 配置块直接消失。
* 「引导句 + 列表」补空行：`sane_lists` 不允许列表紧贴段落，而 wiki 大量这么写
  （`1. …` / `- …`），补空行后才会渲染成真正的 `<ol>`/`<ul>`。

处理流程（render 阶段全部在 HTML 上做后处理，避免被 markdown 转义）
------------------------------------------------------------------
a. 标题锚点：自定义 slugify（NFKC → 小写 → 去 markdown/HTML 标点与全角符号 →
   空白折叠为 `-`，保留中日韩字符，与 GitHub 锚点风格一致；重复标题依次加 `-1`/`-2`）。
   通过 `toc` 扩展的 `slugify=` 参数注入，保证 `<h2 id>` 与 toc 中 id 完全一致。
b. 首 h1：正文首个块级元素若是 `<h1>` 且文字等于文档标题（中或英），整段移除
   （页面已显示标题，避免重复）。
c. 链接：`href="..."` 正则改写。
   * `https://github.com/InfiniteSenseLab/SimpleSensorSync/wiki/<page>#<anchor>`
     （含百分号编码，先 unquote）→ `?doc=<slug>[#<anchor>]`；page 按 slug / 中英源文件名匹配。
   * 同篇相对链接 `(固件烧录与配置)`、`(SDK示例#锚点)` → 同上。
   * 未注册的 wiki 页面 → 先还原成 GitHub wiki 绝对地址，再统一拆成纯文字
     （站点不链出 Wiki，`_WIKI_ANCHOR_RE` 保留可见文字、去掉 <a>）。
   * 锚点校验：目标片段里不存在该 id 时，按「编号前缀 + SequenceMatcher」保守修复
     （源里 `#32-mid360和多个usb免驱相机同步` 就是改标题后遗留的过期锚点）；
     修不了才保留原样并打印 `[broken]` 告警。
   * 其它 http(s) 外链、`#anchor`、`mailto:` 原样保留。
d. 图片：`<img src>` 命中 `image-map.json` 且本地文件存在（非空、可被 PIL 打开）→
   `../../assets/img/wiki/<file>`；否则保留原始远程 URL。统一加
   `class="doc-img" loading="lazy" decoding="async"`，本地图补 `width/height`（PIL 实测）
   防抖动；丢弃内联 `style="width:50%"` / `width="45%"` 之类百分比尺寸，交给 CSS。
   `<p align="center">` → `<p class="doc-figure">`（保留子节点）。
e. 代码块：统一在 HTML 阶段把 `<pre><code>` 包成
   `<div class="doc-code" data-lang="x"><button class="doc-code__copy">复制</button><pre>...</pre></div>`；
   多词 info string（```` ```json lines ````）只取第一个词作为 data-lang。
f. 表格：`<table>` 外包 `<div class="doc-table">`；`<blockquote>` 原样保留。
g3. 跨语言尾巴（`drop_language_switcher()`）：删掉页尾只有一个语言跳转链接的
    `<blockquote>`（`> 📝 English Page` / `> 📝 中文页面`）及其前面的 `<hr>`，
    站点用右上角语言切换代替；正文里的引用块不动。
f2. 段落结构（`restructure_paragraphs()`）：把「引导句 + 配图」同段拆成文字段与
    `<p class="doc-figure">`，图片独占一行；`<p><p …>…</p></p>` 这类非法嵌套
    把内层提成同级段落；纯图片段落保持原状，避免无谓 diff。
f3. 裸 URL（`autolink_bare_urls()`）：正文里没被 `<a>` 包住的 http(s) 地址补成链接，
    行尾的句读符号留在链接外。
g. 清洗：删除空 `<p></p>`、折叠 3 行以上空行、保留 `<br>`；不做其它强清洗（源可信）。
h. toc：只保留 level 2/3（children 嵌套），`text` 为去标签、解实体的纯文本；
   若某篇只有 h1（如日志/MVS 指南），退化为 h1 列表，避免空目录。
i. search.json：按标题切分（h1–h4），`text` 为该小节纯文本（压缩空白、截断 800 字符，
   含代码块内容，便于搜 `SetUsbLink` 等 API），跳过空小节。
j. minutes：中文按 400 字/分钟、英文按 200 词/分钟估算，四舍五入，最小 1。
k. fallbackLang：`python-sdk` 无英文源 → `python-sdk.en.json` 存在但内容是中文、
   `"lang":"zh"`、`"fallbackLang":"zh"`，并且 index.json 里 `hasLang.en=false`。
l. 输出 UTF-8、`ensure_ascii=False`；可重复运行，打印统计，成功返回 0。

刻意保留的小取舍
----------------
* `$$...$$` 公式块无 MathJax（禁止 CDN）→ 去掉 `$$` 包裹，放进
  `<div class="doc-math"><code>...</code></div>`，保证不出现裸露的 `$$`。
* 少见的 `资源下载中心` / `外观尺寸` / `固件系统解析` 等页面不在 10 篇注册表内，
  链接改写为 GitHub wiki 绝对地址（外链），不参与站内路由。
* 装饰性 emoji（📁 ⚙️ 🛠️）与组合符不进锚点：GitHub 会保留 emoji，但 `⚙️` 的
  U+FE0F 会让锚点变成 `️-sdk运行与同步`（首字符不可见 + 前导 `-`）。这里连符号
  一起丢弃并 strip，得到 `sdk运行与同步`，更适合作 URL 片段。
* toc 严格按契约只收 level 2/3；少数 wiki 源把顶层小节写成 `#`（h1），这部分不会
  出现在目录里（html 里仍有 id，锚点可达），只有整篇仅 h1 的文档（MVS/日志）才
  退化为 h1 列表，避免空目录。
* search 小节的 800 字符上限会让超长代码块里的 API 名被截掉，所以代码文本单独
  算预算：先放正文，再把代码（放不下时用「标识符清单」，调用名优先）填进剩余预算。
* `index.json` 的 `generated` 是构建时间戳，重复运行时该字段会变（其余 21 个文件
  字节级一致）。
* 自检脚本不是交付物，放在 `.cache/check_docs.py`，用 `python3 .cache/check_docs.py`
  跑完 10 组断言。
"""

from __future__ import annotations

import argparse
import difflib
import html as htmllib
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

try:
    import markdown
except ImportError:  # pragma: no cover
    sys.exit("需要 python-markdown：pip install markdown==3.10.2")

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None

PRODUCT = "simplesensorsync"

# ---------------------------------------------------------------------------
# 契约第 4/5 节：分组 + slug 注册表（三处必须一致：本脚本 / docs.html / 索引）
# ---------------------------------------------------------------------------
GROUPS = [
    {"id": "start", "title": {"zh": "快速开始", "en": "Get started"}},
    {"id": "hardware", "title": {"zh": "硬件", "en": "Hardware"}},
    {"id": "software", "title": {"zh": "软件与 SDK", "en": "Software & SDK"}},
    {"id": "internals", "title": {"zh": "深入原理", "en": "Under the hood"}},
]

REGISTRY = [
    {
        "slug": "overview",
        "fw": ["2026", "2027"],
        "group": "start",
        "title": {"zh": "产品概览", "en": "Overview"},
        "src": {"zh": "Home.md", "en": "Home-EN.md"},
        "desc": {
            "zh": "从烧写固件、配置参数到验证传感器同步的完整上手路径。",
            "en": "The full path from flashing firmware to verifying sensor synchronisation.",
        },
    },
    {
        "slug": "firmware",
        "fw": ["2026"],
        "pair": "firmware-v4-2027",
        "group": "start",
        "title": {"zh": "固件烧录与配置", "en": "Firmware Flashing & Setup"},
        "src": {"zh": "固件烧录与配置.md", "en": "Firmware-Flashing-and-Configuration.md"},
        "desc": {
            "zh": "进入下载模式、上传 UF2 固件，并用网页工具或串口下发 JSON 参数。",
            "en": "Enter download mode, upload the UF2 firmware and push JSON parameters via the web tool or a serial console.",
        },
    },
    {
        "slug": "wiring",
        "fw": ["2026", "2027"],
        "group": "hardware",
        "title": {"zh": "传感器接线图鉴", "en": "Sensor Wiring Guide"},
        "src": {"zh": "传感器接线图鉴.md", "en": "Sensor-Wiring-Guide.md"},
        "desc": {
            "zh": "相机、雷达、GPS 与 IMU 的接线方式，以及逐类的同步验证方法。",
            "en": "Wiring for cameras, LiDARs, GPS and IMUs, plus per-class sync verification.",
        },
    },
    {
        "slug": "architecture",
        "fw": ["2026", "2027"],
        "group": "hardware",
        "title": {"zh": "硬件系统架构", "en": "Hardware Architecture"},
        "src": {"zh": "硬件系统架构.md", "en": "Hardware-System-Architecture.md"},
        "desc": {
            "zh": "同步板的接口定义、主控与电源规格、LED 指示与通信能力。",
            "en": "Interface definitions, MCU and power specs, LED indicators and connectivity.",
        },
    },
    {
        "slug": "mvs",
        "fw": ["2026", "2027"],
        "group": "hardware",
        "title": {"zh": "MVS 使用指南", "en": "MVS User Guide"},
        "src": {"zh": "MVS使用指南.md", "en": "MVS-User-Guide.md"},
        "desc": {
            "zh": "用海康 MVS 配置相机名称、触发方式与曝光，并核对触发帧率。",
            "en": "Configure camera name, trigger mode and exposure in Hikrobot MVS, then check the trigger frame rate.",
        },
    },
    {
        "slug": "sdk-usage",
        "fw": ["2026", "2027"],
        "group": "software",
        "title": {"zh": "SDK 运行与同步", "en": "SDK Operation & Sync"},
        "src": {"zh": "SDK运行与同步.md", "en": "SDK-Operation-and-Synchronization.md"},
        "desc": {
            "zh": "串口与网口连接、多传感器同步运行、ROS1/ROS2 例程与自定义相机。",
            "en": "Serial and Ethernet links, multi-sensor synchronised runs, ROS1/ROS2 examples and custom cameras.",
        },
    },
    {
        "slug": "sdk-examples",
        "fw": ["2026", "2027"],
        "group": "software",
        "title": {"zh": "SDK 示例", "en": "SDK Examples"},
        "src": {"zh": "SDK示例.md", "en": "SDK-Examples.md"},
        "desc": {
            "zh": "五个示例工程：自定义相机、视频相机、LVI 视频相机与网口工业相机。",
            "en": "Five demo projects: custom camera, video camera, LVI video camera and GigE industrial camera.",
        },
    },
    {
        "slug": "python-sdk",
        "fw": ["2026", "2027"],
        "group": "software",
        "title": {"zh": "Python SDK", "en": "Python SDK"},
        # 仅中文源：英文片段按 fallbackLang 回落到中文
        "src": {"zh": "PythonSDK.md", "en": None},
        "desc": {
            "zh": "infinite_sense_core 的安装、GUI 与命令行用法，以及消息/触发 API。",
            "en": "Install infinite_sense_core, use the GUI or CLI, and subscribe through the messaging and trigger APIs.",
        },
    },
    {
        "slug": "logging",
        "fw": ["2026", "2027"],
        "group": "software",
        "title": {"zh": "日志使用指南", "en": "Log Guide"},
        "src": {"zh": "日志使用指南.md", "en": "Log-Usage-Guide.md"},
        "desc": {
            "zh": "用 SetLogPath 开启日志、运行同步器生成日志文件并取回分析。",
            "en": "Enable logging with SetLogPath, run the synchroniser to produce log files and collect them.",
        },
    },
    {
        "slug": "internals",
        "fw": ["2026"],
        "pair": "protocol-v4-2027",
        "group": "internals",
        "title": {"zh": "系统解析", "en": "System Analysis"},
        "src": {"zh": "系统解析.md", "en": "System-Analysis.md"},
        "desc": {
            "zh": "时间管理、同源 PWM、PPS+GPRMC 时序与 JSON 通信协议。",
            "en": "Time management, same-source PWM, PPS+GPRMC timing and the JSON protocol.",
        },
    },
    {
        "slug": "firmware-v4-2027",
        "group": "start",
        # 固件版本切换：V4-2027 的配置键与 V4-2026 完全不同，各写一套文档
        "fw": ["2027"],
        "pair": "firmware",
        "dir": "tools/fw2027",
        "title": {"zh": "固件配置（V4-2027）", "en": "Firmware Setup (V4-2027)"},
        "src": {"zh": "firmware.zh.md", "en": "firmware.en.md"},
        "desc": {
            "zh": "完整配置步骤：烧写固件、连串口、下发参数、回读确认、恢复出厂，附参数表与字段说明。",
            "en": "Full setup walkthrough: flash the firmware, connect over serial, send parameters, read back, factory reset — with the full parameter table.",
        },
    },
    {
        "slug": "protocol-v4-2027",
        "group": "internals",
        "fw": ["2027"],
        "pair": "internals",
        "dir": "tools/fw2027",
        "title": {"zh": "协议与实现（V4-2027）", "en": "Protocol & Internals (V4-2027)"},
        "src": {"zh": "protocol.zh.md", "en": "protocol.en.md"},
        "desc": {
            "zh": "帧类型、状态字节、PTP 粗对时、时间基准与时钟校准、触发输出与网络上报。",
            "en": "Frame types, status byte, PTP coarse sync, timebase and clock disciplining, trigger outputs and network reporting.",
        },
    },
]

LANGS = ("zh", "en")

# ---------------------------------------------------------------------------
# 标题锚点：GitHub 风格的 slugify
# ---------------------------------------------------------------------------
# 契约点名的标点（全角形式 EFKC 之后会折成半角，故只需列半角 + 少量 CJK 标点）
_SLUG_DROP = set("`*_[](){}#!<>:\"'/\\|,.;?+=~^&%@$")
_SLUG_DROP |= set("、。，．：；！？　「」『』【】《》〈〉·—–…‘’“”（）〔〕［］｛｝＜＞＃＆％＠＄＋＝＿｜～")

_WS_RE = re.compile(r"[\s\u00a0\u3000]+")


def base_slug(value: str) -> str:
    """NFKC → 小写 → 去标点/符号/emoji/控制符 → 空白折叠成 '-'。保留中日韩字符。"""
    s = unicodedata.normalize("NFKC", value or "")
    s = s.lower()
    kept = []
    for ch in s:
        if ch in _SLUG_DROP:
            continue
        cat = unicodedata.category(ch)
        if cat[0] in ("S", "C", "M"):
            # S：emoji / ×/ © 等符号（装饰性，GitHub 会保留，这里去掉以免锚点出现不可见字符）
            # C：控制/格式字符  M：组合符与变体选择符（⚙️ 的 U+FE0F 就属于 M，去掉才不留首尾 '-'）
            continue
        kept.append(ch)
    s = "".join(kept)
    s = _WS_RE.sub("-", s.strip())
    s = s.strip("-")
    s = re.sub(r"-{2,}", "-", s)
    return s


def make_slugifier():
    """每篇文档一个实例：保证重复标题得到 -1 / -2（契约要求，非 markdown 默认的 _1）。"""
    used: dict[str, int] = {}
    ids: set[str] = set()

    def slugify(value: str, separator: str = "-") -> str:
        s = base_slug(value) or "section"
        if s not in ids:
            ids.add(s)
            used.setdefault(s, 0)
            return s
        n = used.get(s, 0)
        while True:
            n += 1
            cand = f"{s}{separator}{n}"
            if cand not in ids:
                used[s] = n
                ids.add(cand)
                return cand

    return slugify


# ---------------------------------------------------------------------------
# markdown 源预处理
# ---------------------------------------------------------------------------
_FENCE_RE = re.compile(r"^(?P<indent>[ ]{0,3})(?P<fence>`{3,}|~{3,})[ ]*(?P<info>.*?)[ ]*$")


_LIST_ITEM_RE = re.compile(r"^[ ]{0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+\S")
_HTML_LINE_RE = re.compile(r"^[ ]{0,3}<")
_TABLE_LINE_RE = re.compile(r"^[ ]{0,3}\|")

_TABLE_HTML_RE = re.compile(r"<table(\s[^>]*)?>(.*?)</table>", re.S)
_TABLE_CELL_RE = re.compile(r"<(td|th)((?:\s[^>]*)?)>(.*?)</\1>", re.S)
_TAG_ONLY_RE = re.compile(r"<[^>]+>")
# 显示宽度超过这个单位数（一个汉字 ≈ 2 单位）的单元格才允许换行
_PROSE_CELL_UNITS = 46


def _display_units(text: str) -> int:
    return sum(2 if ord(ch) > 0x2E80 else 1 for ch in text)


def _mark_prose_cells(match: re.Match) -> str:
    open_tag, inner = match.group(1) or "", match.group(2)

    def one(cell: re.Match) -> str:
        tag, attrs, content = cell.group(1), cell.group(2) or "", cell.group(3)
        text = _TAG_ONLY_RE.sub("", content).strip()
        if _display_units(text) <= _PROSE_CELL_UNITS:
            return f"<{tag}{attrs}>{content}</{tag}>"
        if 'class="' in attrs:
            attrs = attrs.replace('class="', 'class="is-prose ', 1)
        else:
            attrs = attrs + ' class="is-prose"'
        return f"<{tag}{attrs}>{content}</{tag}>"

    return f"<table{open_tag}>{_TABLE_CELL_RE.sub(one, inner)}</table>"



def preprocess_markdown(text: str) -> str:
    """规范化围栏代码块与紧贴段落的列表（两处都是 wiki 源的写法习惯）。

    1. markdown 3.10.2 的 fenced_code 正则只接受 ```` ```lang ````，多词 info
       string（```` ```json lines ````）会让整块退化成普通段落 —— 截到第一个词。
    2. 围栏与相邻行之间补空行，避免围栏被上一段吞掉或把下一段并进代码块
       （`> 请直接复制粘贴` 紧跟 ```` ```json ```` 就是这么坏的）。
    3. `sane_lists` 不允许列表紧贴段落，但 wiki 源大量写作「引导句 + 列表」，
       这里在列表起始前补空行，保证 `1. …` / `- …` 都渲染成真正的列表。
    4. 表格紧贴上一段时（引导句 + `| 参数 | …` 表头，中间无空行），`tables`
       扩展认不出表头，整张表会退化成一段竖线文字 —— 表格前后各补一个空行。
    """
    src_lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out: list[str] = []
    in_fence = False
    in_table = False
    fence_body_start = 0  # 围栏内容的起点（用来剔掉代码块首尾的空行）
    for line in src_lines:
        fence = _FENCE_RE.match(line)
        if fence:
            # ```` ```json lines ```` → 只取第一个词，否则 fenced_code 的正则匹不上
            info = (fence.group("info") or "").strip().split(" ")[0] if fence.group("info").strip() else ""
            # 只在「开围栏」前补空行；收围栏前补空行会往代码块里塞一个空行
            # （页面上表现为代码框底部多一行空白，复制时也带出来）
            if not in_fence and out and out[-1].strip():
                out.append("")
            if in_fence:
                # 收围栏：先剔掉代码块尾部的空行（源码里常在收围栏前留一个空行，
                # 渲染出来就是代码框底部多一行空白）
                while len(out) > fence_body_start and not out[-1].strip():
                    out.pop()
            out.append(f"{fence.group('indent')}{fence.group('fence')}{info}")
            in_fence = not in_fence
            fence_body_start = len(out)
            continue
        if in_fence:
            # 代码块开头的空行同样没有意义（会在代码框顶部留一行空白）
            if not line.strip() and len(out) == fence_body_start:
                continue
            out.append(line)
            continue
        # 4. 表格紧贴上一段（`PPS信号和GPRMC信号的时序输出` 下一行直接是 `| 参数 | …`）
        #    时，tables 扩展认不出表头，整张表会退化成一段竖线文字
        is_table_line = bool(_TABLE_LINE_RE.match(line))
        if is_table_line and not in_table:
            if out and out[-1].strip() and not _TABLE_LINE_RE.match(out[-1]):
                out.append("")
            in_table = True
        elif in_table and not is_table_line:
            in_table = False
            if line.strip():
                out.append("")

        if out:
            prev = out[-1]
            prev_stripped = prev.strip()
            starts_list = bool(_LIST_ITEM_RE.match(line))
            prev_is_para = (
                prev_stripped
                and not _LIST_ITEM_RE.match(prev)
                and not prev_stripped.startswith(("#", ">", "|", "<", "!"))
                and not _HTML_LINE_RE.match(prev)
                and not _TABLE_LINE_RE.match(prev)
                and not prev.startswith("    ")
                and not prev.rstrip().endswith("|")
            )
            if starts_list and prev_is_para:
                out.append("")
            elif prev_stripped == "" or prev_stripped.startswith(("#", ">", "<")):
                pass
        out.append(line)
    # 收围栏后紧跟正文时补一个空行（否则 fenced_code 会把正文并进代码块或者吞掉）；
    # 只为「收围栏」补，开围栏后补等于往代码块顶上塞一行空白。
    lines = "\n".join(out).split("\n")
    fixed: list[str] = []
    in_fence = False
    for i, line in enumerate(lines):
        fixed.append(line)
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            nxt = lines[i + 1] if i + 1 < len(lines) else None
            if not in_fence and nxt is not None and nxt.strip():
                fixed.append("")
    return "\n".join(fixed)


# ---------------------------------------------------------------------------
# HTML 后处理
# ---------------------------------------------------------------------------
_ATTR_RE = re.compile(r"""([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))""")
_IMG_RE = re.compile(r"<img\b([^>]*?)(/?)>", re.I)
_H1_RE = re.compile(r"<h1\b([^>]*)>(.*?)</h1>", re.I | re.S)
_HREF_RE = re.compile(r'href="([^"]*)"')
_PRE_ANY_RE = re.compile(r"<pre(?P<attrs>[^>]*)>(?P<body>.*?)</pre>", re.S | re.I)
_HEAD_RE = re.compile(r"<h([1-6])([^>]*)>(.*?)</h\1>", re.S | re.I)
_WIKI_URL_RE = re.compile(
    r"^https?://github\.com/InfiniteSenseLab/SimpleSensorSync/wiki(?:/(?P<page>[^?#]*))?(?P<query>\?[^#]*)?(?P<anchor>#.*)?$",
    re.I,
)
_SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.\-]*:")
# wiki 源里用页尾 blockquote 做「跨语言跳转」（`> 📝 English Page` / `> 📝 中文页面 (Chinese Page)`），
# 站点自带语言切换，这类尾巴整段删掉。
# 只匹配「不含嵌套 blockquote 的最后一个引用块」，否则会把前面正经引用块整段吞掉。
_TRAIL_BLOCKQUOTE_RE = re.compile(
    r"<blockquote>(?P<body>(?:(?!<blockquote>|</blockquote>).)*)</blockquote>\s*$", re.S | re.I
)
_LANG_SWITCH_TEXT_RE = re.compile(r"English Page|Chinese Page|中文页面|英文页面", re.I)

# 站点不再链出 GitHub Wiki：指向 wiki 页面的 <a> 一律拆成纯文字（保留可见文字）。
_WIKI_ANCHOR_RE = re.compile(
    r'<a\b[^>]*\bhref="https?://github\.com/InfiniteSenseLab/SimpleSensorSync/wiki(?:/[^"]*)?"[^>]*>(.*?)</a>',
    re.S | re.I,
)

# 早期把配置工具托管在 Netlify；现在工具已整合进站内（products/simplesensorsync/studio.html）。
# wiki 源里的旧域名统一改写成站内相对地址，避免重新生成文档时又把外链带回来。
_TOOL_PAGE_HOSTS = {
    "imaginative-fenglisu-9fcdf0.netlify.app": "studio.html",
}
# 旧域名被当作「链接文字」时（wiki 里就是直接把 URL 写在正文中），
# 一并换成可读的站内工具名，避免页面上再出现已下线的外链。
_TOOL_LINK_TEXT = {
    "zh": " SimpleSensorSync Studio（本站「配置工具」页）",
    "en": " SimpleSensorSync Studio (this site's Config studio page)",
}
_TOOL_TEXT_RE = re.compile(
    r"(?P<scheme>https?://)?(?P<host>"
    + "|".join(re.escape(h) for h in _TOOL_PAGE_HOSTS)
    + r")(?::\d+)?/?(?=[\s，,。.、；;）)\]<]|$)",
    re.I,
)
_TOOL_PAGE_RE = re.compile(
    r"^https?://(?P<host>" + "|".join(re.escape(h) for h in _TOOL_PAGE_HOSTS) + r")(?::\d+)?(?P<path>/[^?#]*)?(?P<anchor>#.*)?$",
    re.I,
)

# 站点侧不再展示的小节：wiki 源里保留原文，生成文档时连标题带内容一起去掉，
# toc 与 search.json 会同步少掉这些条目（slug -> {语言: 标题 id 集合}）。
_DROP_SECTIONS = {
    "architecture": {
        # 对外文档不列具体芯片型号：主控规格整节去掉，网口只讲接口能力不讲 W5500
        "zh": {"主控规格", "网口芯片"},
        "en": {"main-controller-specifications", "ethernet-chip"},
    },
}

# 图片源 URL 清理：GitHub 网页地址（/blob/）浏览器无法当图片用，换成 raw 直链；
# 带过期签名的私有图床链接（JWT 已失效，永远 404）直接丢弃，避免站点上留下死图。
_DEAD_IMG_HOSTS = ("private-user-images.githubusercontent.com",)
# 上游 wiki 里指向已删除文件的链接（raw 直链实测 404，仓库里已无这两个文件）
_DEAD_IMG_URLS = (
    "https://github.com/InfiniteSenseLab/SimpleSync/blob/main/assets/picture/link/GPS.jpg",
    "https://github.com/InfiniteSenseLab/SimpleSync/blob/main/assets/picture/monitor.png",
)


def normalize_remote_image(url: str) -> str:
    """把 GitHub 网页链接转成可直接引用的 raw 链接。"""
    if "github.com/" in url and "/blob/" in url:
        head, _, tail = url.partition("github.com/")
        repo_part, _, rest = tail.partition("/blob/")
        if repo_part and rest:
            return f"https://raw.githubusercontent.com/{repo_part}/{rest}"
    return url


def is_dead_image(url: str) -> bool:
    """永久取不到的图：过期签名图床，或上游已删除的文件。"""
    return any(host in url for host in _DEAD_IMG_HOSTS) or url in _DEAD_IMG_URLS


def parse_attrs(text: str) -> dict[str, str]:
    out = {}
    for m in _ATTR_RE.finditer(text):
        key = m.group(1).lower()
        val = m.group(3) if m.group(3) is not None else (
            m.group(4) if m.group(4) is not None else m.group(5) or ""
        )
        out[key] = htmllib.unescape(val)
    return out


def strip_tags(value: str) -> str:
    return re.sub(r"<[^>]+>", "", value or "")


def plain_text(value: str) -> str:
    """html → 纯文本：去标签、解实体、压缩空白。"""
    txt = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", value or "")
    txt = re.sub(r"(?is)<br\s*/?>", " ", txt)
    txt = re.sub(r"(?is)</(p|div|li|tr|h[1-6]|blockquote|pre)>", " ", txt)
    txt = strip_tags(txt)
    txt = htmllib.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def normalize_title(value: str) -> str:
    """用于比较“首 h1 是否等于文档标题”：去标点、去空白、小写。"""
    s = unicodedata.normalize("NFKC", value or "").lower()
    return "".join(ch for ch in s if ch.isalnum() or unicodedata.category(ch)[0] == "L")


def load_image_map(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as fh:
        data = json.load(fh)
    return {k.strip(): v for k, v in data.items() if isinstance(v, str)}


def image_dimensions(path: Path):
    if Image is None:
        return None
    try:
        with Image.open(path) as im:
            w, h = im.size
        if w > 0 and h > 0:
            return int(w), int(h)
    except Exception:
        return None
    return None


class Renderer:
    """单篇单语言的渲染器：把 markdown 变成契约要求的 fragment。"""

    def __init__(self, repo: Path, image_map: dict[str, str], img_base: str, lookup):
        self.repo = repo
        self.image_map = image_map
        self.img_base = img_base  # e.g. "../../assets/img/wiki/"
        self.lookup = lookup  # page 名 → slug
        self._dim_cache: dict[str, tuple[int, int] | None] = {}
        self.missing_images: list[tuple[str, str]] = []  # (slug, url)
        self.used_images: list[str] = []  # 本地化成功的图片 url
        self.unresolved_links: list[str] = []
        self.rewritten_links = 0
        self.rewritten_tool_links = 0  # 旧 Netlify 配置工具 → 站内 studio.html
        self.rewritten_tool_texts = 0  # 旧 Netlify 域名作为链接文字被改写的次数
        self.unwrapped_wiki_links = 0  # 指向 GitHub Wiki 的 <a> 被拆成纯文字的次数
        # 跨篇锚点校验（阶段一先注册所有片段的 id，阶段二改写链接时用）
        self.anchor_ids: dict[str, set[str]] = {}
        self.anchor_repairs: list[tuple[str, str, str]] = []  # (slug, 旧锚点, 新锚点)
        self.anchor_broken: list[tuple[str, str]] = []  # (slug, 锚点)
        self.current_lang = "zh"

    # -- 图片 ---------------------------------------------------------------
    def _localize(self, url: str):
        """远程 URL → (站点相对路径, 本地 Path)；命中不了返回 (None, None)。"""
        if not url:
            return None, None
        for cand in (url, url.split("?")[0], url.split("#")[0]):
            rel = self.image_map.get(cand) or self.image_map.get(cand.strip())
            if not rel:
                continue
            local = (self.repo / rel).resolve()
            try:
                if not local.is_file() or local.stat().st_size <= 0:
                    continue
            except OSError:
                continue
            return f"{self.img_base}{local.name}", local
        return None, None

    def rewrite_images(self, html_text: str, slug: str) -> str:
        def repl(m: re.Match) -> str:
            attrs = parse_attrs(m.group(1))
            src = attrs.get("src", "").strip()
            alt = attrs.get("alt", "")
            if is_dead_image(src):
                # 永久 404 的图：换成一行说明，避免站点上出现死图占位
                self.missing_images.append((slug, src + " [dropped:dead]"))
                note = (
                    "示意图已从上游仓库移除"
                    if self.current_lang == "zh"
                    else "This figure has been removed from the upstream repository"
                )
                return f'<p class="doc-figure-missing">{htmllib.escape(note)}</p>'
            local_url, local_path = self._localize(src)
            if local_url:
                final_src = local_url
                self.used_images.append(src)
            else:
                final_src = normalize_remote_image(src)
                self.missing_images.append((slug, final_src))
            parts = [
                f'src="{htmllib.escape(final_src, quote=True)}"',
                f'alt="{htmllib.escape(alt, quote=True)}"',
                'class="doc-img"',
                'loading="lazy"',
                'decoding="async"',
            ]
            if local_path is not None:
                key = str(local_path)
                if key not in self._dim_cache:
                    self._dim_cache[key] = image_dimensions(local_path)
                dims = self._dim_cache[key]
                if dims:
                    parts.append(f'width="{dims[0]}"')
                    parts.append(f'height="{dims[1]}"')
            # 内联 style / 百分比 width|height 一律丢弃，交给 docs.css
            return "<img " + " ".join(parts) + ">"

        return _IMG_RE.sub(repl, html_text)

    # -- 锚点 ---------------------------------------------------------------
    def register_anchors(self, slug: str, lang: str, ids) -> None:
        """登记某片段实际生成的标题 id（阶段一结尾调用）。"""
        self.anchor_ids[f"{slug}.{lang}"] = set(ids)

    def _fix_anchor(self, slug: str, anchor: str) -> str:
        """校验目标片段里是否存在该锚点；过期锚点按编号前缀做一次保守修复。"""
        if not anchor:
            return anchor
        ids = (
            self.anchor_ids.get(f"{slug}.{self.current_lang}")
            or self.anchor_ids.get(f"{slug}.zh")
            or self.anchor_ids.get(f"{slug}.en")
        )
        if not ids:
            return anchor
        if anchor in ids:
            return anchor
        for cand in ids:
            if cand.casefold() == anchor.casefold():
                self.anchor_repairs.append((slug, anchor, cand))
                return cand
        prefix = anchor.split("-", 1)[0]
        best, best_ratio = None, 0.0
        if prefix.isdigit():
            for cand in ids:
                if cand.split("-", 1)[0] != prefix:
                    continue
                ratio = difflib.SequenceMatcher(None, anchor, cand).ratio()
                if ratio > best_ratio:
                    best, best_ratio = cand, ratio
        if best and best_ratio >= 0.6:
            self.anchor_repairs.append((slug, anchor, best))
            return best
        self.anchor_broken.append((slug, anchor))
        return anchor

    # -- 链接 ---------------------------------------------------------------
    def rewrite_links(self, html_text: str, lang: str = "zh") -> str:
        self.current_lang = lang

        def repl(m: re.Match) -> str:
            url = htmllib.unescape(m.group(1))
            new = self._rewrite_one(url)
            if new is None:
                return m.group(0)
            self.rewritten_links += 1
            return f'href="{htmllib.escape(new, quote=True)}"'

        html_text = _HREF_RE.sub(repl, html_text)

        # 站内不留 GitHub Wiki 外链：未收录页面已在上一步还原成 wiki 绝对地址，
        # 这里统一把这类 <a> 拆成纯文字（文字保留，链接去掉）。
        def unwrap(m: re.Match) -> str:
            self.unwrapped_wiki_links += 1
            return m.group(1)

        html_text = _WIKI_ANCHOR_RE.sub(unwrap, html_text)

        # 旧 Netlify 域名若作为正文/链接文字出现（wiki 原文就是裸 URL），
        # 换成可读的站内工具名，按当前语言取文案。
        label = _TOOL_LINK_TEXT.get(self.current_lang) or _TOOL_LINK_TEXT["zh"]

        def text_repl(m: re.Match) -> str:
            self.rewritten_tool_texts += 1
            return label

        return _TOOL_TEXT_RE.sub(text_repl, html_text)

    def _rewrite_one(self, url: str):
        raw = url.strip()
        if not raw or raw.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
            return None

        # 旧 Netlify 配置工具 → 站内配置工具页
        tool = _TOOL_PAGE_RE.match(raw)
        if tool:
            page = _TOOL_PAGE_HOSTS.get(tool.group("host").lower())
            if page:
                anchor = (tool.group("anchor") or "")[1:]
                self.rewritten_tool_links += 1
                return f"{page}#{anchor}" if anchor else page

        wiki = _WIKI_URL_RE.match(raw)
        if wiki:
            page = htmllib.unescape(_unquote(wiki.group("page") or ""))
            anchor = _unquote(wiki.group("anchor") or "")
            anchor = anchor[1:] if anchor.startswith("#") else anchor
            slug = self.lookup(page) if page else None
            if slug:
                anchor = self._fix_anchor(slug, anchor)
                return f"?doc={slug}#{anchor}" if anchor else f"?doc={slug}"
            # 未注册的 wiki 页面：还原成 wiki 绝对地址（外链），不留在站内
            self.unresolved_links.append(raw)
            return None

        if _SCHEME_RE.match(raw) or raw.startswith("//") or raw.startswith("?"):
            return None  # 外链 / 站内已改写链接
        if raw.startswith("/"):
            return None

        path, _, frag = raw.partition("#")
        # 站内配置工具页：仓库内源文档会直接写 studio.html?fw=2027，原样保留
        if path.split("?")[0].strip() == "studio.html":
            return raw
        path = _unquote(path).strip()
        if path.endswith(".md"):
            path = path[:-3]
        slug = self.lookup(path) if path else None
        if slug:
            frag = _unquote(frag)
            frag = self._fix_anchor(slug, frag) if frag else frag
            return f"?doc={slug}#{frag}" if frag else f"?doc={slug}"
        # 相对链接指向未收录页面 → 还原为 GitHub wiki 绝对地址，避免站内 404
        stem = _quote(path.strip("/"))
        self.unresolved_links.append(raw)
        return f"https://github.com/InfiniteSenseLab/SimpleSensorSync/wiki/{stem}"

    # -- 代码块 -------------------------------------------------------------
    def wrap_code_blocks(self, html_text: str) -> str:
        """`<pre>`（含 `<pre><code>`）统一包成 doc-code 容器。

        单遍 re.sub 完成，避免把已经包好的容器再包一层。
        """

        def lang_of(attrs: str) -> str:
            m = re.search(r'class\s*=\s*"([^"]*)"', attrs or "")
            if not m:
                return ""
            for token in m.group(1).split():
                if token.startswith("language-"):
                    return token[len("language-"):].strip().lower()
                if token.lower() in ("hljs", "highlight"):
                    continue
                return token.strip().lower()
            return ""

        def repl(m: re.Match) -> str:
            attrs = m.group("attrs") or ""
            body = m.group("body")
            cm = re.match(r"(?s)\s*<code(?P<cattrs>[^>]*)>(?P<code>.*)</code>\s*$", body)
            if cm:
                lang = lang_of(cm.group("cattrs") or "")
                code = cm.group("code")
                cls = f' class="language-{lang}"' if lang else ""
                inner = f"<pre><code{cls}>{code}</code></pre>"
            else:
                lang = lang_of(attrs)
                inner = f"<pre>{body}</pre>"
            lang = lang or "text"
            return (
                f'<div class="doc-code" data-lang="{lang}">'
                '<button class="doc-code__copy" type="button">复制</button>'
                f"{inner}</div>"
            )

        return _PRE_ANY_RE.sub(repl, html_text)


def _unquote(value: str) -> str:
    from urllib.parse import unquote

    try:
        return unquote(value, errors="replace")
    except Exception:  # pragma: no cover
        return value


def _quote(value: str) -> str:
    from urllib.parse import quote

    try:
        return quote(value, safe="-_.~")
    except Exception:  # pragma: no cover
        return value


def build_markdown() -> "markdown.Markdown":
    return markdown.Markdown(
        extensions=[
            "tables",
            "fenced_code",
            "sane_lists",
            "attr_list",
            "md_in_html",
            "def_list",
            "footnotes",
            "abbr",
            "toc",
        ],
        extension_configs={
            "toc": {
                "slugify": make_slugifier(),
                "toc_depth": "1-6",
                "anchorlink": False,
                "permalink": False,
                "title": "",
            }
        },
        output_format="html5",
    )


def convert_math_blocks(html_text: str) -> str:
    """`$$ ... $$` → <div class="doc-math"><code>…</code></div>（无 CDN MathJax）。"""
    pattern = re.compile(r"<p>\s*\$\$(.+?)\$\$\s*</p>", re.S)

    def repl(m: re.Match) -> str:
        body = m.group(1)
        body = re.sub(r"(?is)<br\s*/?>", "\n", body)
        body = strip_tags(body)
        body = htmllib.unescape(body).strip()
        return f'<div class="doc-math"><code>{htmllib.escape(body)}</code></div>'

    return pattern.sub(repl, html_text)


def _flatten_tokens(tokens):
    """toc_tokens（递归树）→ 按文档顺序摊平，便于按层级重建嵌套。"""
    for tok in tokens:
        yield tok
        yield from _flatten_tokens(tok.get("children") or [])


def build_toc(toc_tokens):
    """toc_tokens → 契约结构：只保留 level 2/3（children 嵌套）。

    4 级以下丢弃（html 里仍保留 id，可被锚点跳转）。
    若整篇只有 h1（如 MVS / 日志指南），退化为 h1 列表，避免空目录。
    """
    flat = list(_flatten_tokens(toc_tokens or []))
    nodes = []
    for tok in flat:
        level = int(tok.get("level", 0))
        if level not in (2, 3):
            continue
        node = {
            "id": tok.get("id", ""),
            "text": plain_text(tok.get("name") or tok.get("html") or ""),
            "level": level,
            "children": [],
        }
        if level == 3 and nodes:
            nodes[-1]["children"].append(node)
        else:
            nodes.append(node)
    if not nodes:
        for tok in flat:
            if int(tok.get("level", 0)) != 1:
                continue
            nodes.append(
                {
                    "id": tok.get("id", ""),
                    "text": plain_text(tok.get("name") or tok.get("html") or ""),
                    "level": 1,
                    "children": [],
                }
            )
    return nodes


def count_minutes(text: str) -> int:
    cjk = len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]", text))
    words = len(re.findall(r"[A-Za-z][A-Za-z0-9_'’.-]*", text))
    total = cjk / 400.0 + words / 200.0
    return max(1, int(total + 0.5))


def section_text(body_html: str, limit: int = 800) -> str:
    """小节纯文本（≤ limit），且保证代码块里的 API 名一定进索引。

    wiki 里 `SetUsbLink` 这类 API 只出现在代码块中，而代码块常在长小节末尾；
    简单截断前 800 字符会把它们切掉。策略：正文让出预算给代码；代码本身还超预算
    时，用「代码片段 + 标识符清单」填充剩余预算（标识符清单只为可搜，不追求可读）。
    """
    body_html = re.sub(r"(?is)<button\b.*?</button>", " ", body_html)
    code = " ".join(
        t for t in (plain_text(m.group("body")) for m in _PRE_ANY_RE.finditer(body_html)) if t
    )
    prose = plain_text(_PRE_ANY_RE.sub(" ", body_html))
    if not code:
        return prose[:limit]

    budget = max(200, limit - len(code) - 1)
    head = prose[:budget].strip()
    remaining = max(0, limit - len(head) - 1)
    if len(code) <= remaining:
        return (head + " " + code).strip()[:limit]

    # 标识符清单：调用名（foo( 形式的 API）优先，其次是其余词元，
    # 这样即便代码块很长，SetUsbLink 之类 API 也能落在预算内。
    calls = re.findall(r"(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]{2,})\s*\(", code)
    words = re.findall(r"(?<![A-Za-z0-9_])([A-Za-z_][A-Za-z0-9_]{2,})", code)
    seen = list(dict.fromkeys(calls))
    seen_set = set(seen)
    seen += [w for w in dict.fromkeys(words) if w not in seen_set]
    id_part = " ".join(seen)
    id_budget = min(len(id_part), 320)
    excerpt = code[: max(0, remaining - id_budget - 1)] if id_budget else code[:remaining]
    id_part = id_part[: max(0, remaining - len(excerpt) - 1)]
    parts = [head, excerpt, id_part]
    return " ".join(x for x in parts if x).strip()[:limit]


def split_sections(html_text: str, doc_title: str, slug: str):
    """按 h1–h4 切分小节，产出 search.json 条目。"""
    heads = list(_HEAD_RE.finditer(html_text))
    entries = []
    if not heads:
        text = plain_text(re.sub(r"(?is)<button\b.*?</button>", " ", html_text))
        if text:
            entries.append(
                {
                    "doc": slug,
                    "docTitle": doc_title,
                    "id": "",
                    "title": doc_title,
                    "level": 1,
                    "text": text[:800],
                }
            )
        return entries

    intro = plain_text(re.sub(r"(?is)<button\b.*?</button>", " ", html_text[: heads[0].start()]))

    for idx, head in enumerate(heads):
        attrs = parse_attrs(head.group(2))
        hid = attrs.get("id", "")
        level = int(head.group(1))
        title = plain_text(head.group(3))
        start = head.end()
        end = heads[idx + 1].start() if idx + 1 < len(heads) else len(html_text)
        text = section_text(html_text[start:end])
        if idx == 0 and intro:
            text = (intro + " " + text).strip()[:800]
        if not text:
            continue
        entries.append(
            {
                "doc": slug,
                "docTitle": doc_title,
                "id": hid,
                "title": title,
                "level": level,
                "text": text,
            }
        )
    return entries


def wiki_updated(wiki_dir: Path, files) -> str:
    """取源文件最近一次提交日期（YYYY-MM-DD）；非 git 仓库则退回 mtime。"""
    best = ""
    for name in files:
        if not name:
            continue
        path = wiki_dir / name
        if not path.is_file():
            continue
        date = ""
        try:
            res = subprocess.run(
                ["git", "-C", str(wiki_dir), "log", "-1", "--format=%ad", "--date=short", "--", name],
                capture_output=True,
                text=True,
                timeout=15,
            )
            if res.returncode == 0:
                date = res.stdout.strip()
        except Exception:
            date = ""
        if not date:
            date = _mtime_date(path)
        best = max(best, date) if best else date
    return best or _mtime_date(wiki_dir)


def _mtime_date(path: Path) -> str:
    try:
        import datetime

        return datetime.date.fromtimestamp(path.stat().st_mtime).isoformat()
    except OSError:
        return ""


_ID_RE = re.compile(r'\sid="([^"]+)"')


def map_outside_pre(html_text: str, fn) -> str:
    """对 `<pre>…</pre>` 之外的片段应用 fn，代码块内容原样保留。"""
    out, pos = [], 0
    for m in _PRE_ANY_RE.finditer(html_text):
        out.append(fn(html_text[pos:m.start()]))
        out.append(m.group(0))
        pos = m.end()
    out.append(fn(html_text[pos:]))
    return "".join(out)


def effective_lang(doc: dict, lang: str) -> str:
    """该片段实际承载的语言（缺英文时回落中文）。"""
    return "en" if doc["src"].get(lang) else "zh"


def convert_document(doc: dict, lang: str, wiki_dir: Path, src_dir: Path | None = None) -> dict:
    """阶段一：markdown → 未后处理的 html（标题锚点已由 toc 扩展写入）。"""
    src_name = doc["src"].get(lang)
    fallback = None
    if not src_name:
        src_name = doc["src"]["zh"]
        fallback = "zh"
    src_path = (src_dir or wiki_dir) / src_name
    raw = src_path.read_text(encoding="utf-8-sig")

    md = build_markdown()
    body = md.convert(preprocess_markdown(raw))
    toc_tokens = list(md.toc_tokens or [])

    body = convert_math_blocks(body)

    # b. 首 h1 去重：正文以 `# 标题` 开头且等于页面已显示的文档标题时移除
    first = _H1_RE.search(body)
    h1_removed = 0
    if first and not body[: first.start()].strip():
        h1_text = plain_text(first.group(2))
        candidates = {normalize_title(doc["title"]["zh"]), normalize_title(doc["title"]["en"])}
        if normalize_title(h1_text) in candidates:
            body = body[: first.start()] + body[first.end():]
            h1_removed = 1

    display_title = doc["title"]["zh"] if lang == "zh" else doc["title"]["en"]
    return {
        "doc": doc,
        "lang": lang,
        "effective_lang": "zh" if fallback else lang,
        "fallback": fallback,
        "src": src_name,
        "html": body,
        "toc_tokens": toc_tokens,
        "title": display_title,
        "h1_removed": h1_removed,
        "ids": set(_ID_RE.findall(body)),
    }


def drop_sections(html_text: str, ids) -> str:
    """按标题 id 删掉整个小节：从标题行起，到下一个 h2–h4 标题之前（含小节内的全部块）。"""
    for sid in ids:
        pattern = re.compile(
            r'<h[2-4] id="%s"[^>]*>.*?(?=<h[2-4][\s>]|\Z)' % re.escape(sid),
            re.S,
        )
        html_text = pattern.sub("", html_text, count=1)
    return html_text


def prune_toc(toc, ids):
    """同步摘掉被删小节在 toc 里的节点（含嵌套）。"""
    out = []
    for node in toc:
        if node.get("id") in ids:
            continue
        node["children"] = prune_toc(node.get("children") or [], ids)
        out.append(node)
    return out


# wiki 源里的硬错字：生成时纠正（键值都脱离代码块生效）
_TEXT_FIXES = (
    # RS-483 不是标准电平，实为 RS-485（wiki 源 硬件系统架构 / Hardware-System-Architecture 笔误）
    ("483或232", "485或232"),
    ("RS-483", "RS-485"),
)

_EXCLAIM_RULES = (
    # 「注意 ！！！！：…」→「注意：…」
    (re.compile(r"注意\s*！{2,}\s*[：:]\s*"), "注意："),
    # 「！！！ 部分设备…」→「注意：部分设备…」（连写感叹号会落到行首，违反中文避头尾）
    (re.compile(r"！{2,}\s+"), "注意："),
    # 句末叠用的「！！」收成句号
    (re.compile(r"！{2,}"), "。"),
    (re.compile(r"IMPORTANT\s*!{2,}\s*:\s*"), "IMPORTANT: "),
    (re.compile(r"!{3,}"), "!"),
)


# ---------------------------------------------------------------------------
# 段落结构修正（wiki 源里「文字 + 图片」挤在同一段 / <p> 套 <p>）
# ---------------------------------------------------------------------------
_IMG_ONLY_RE = re.compile(r"<img\b[^>]*>", re.I)
_P_OPEN_RE = re.compile(r"<p(?=[\s>])[^>]*>", re.I)
_P_TAG_RE = re.compile(r"<p(?=[\s>])[^>]*>|</p\s*>", re.I)
_P_TOKEN_RE = re.compile(r"(<p(?=[\s>])[^>]*>(?:(?!<p[\s>]).)*?</p>|<img\b[^>]*>)", re.S | re.I)
_TAG_SPLIT_RE = re.compile(r"(<[^>]+>)")
_TRAILING = ".,;:!?)]}，。、；：！？）】》”’…"


def _p_spans(chunk: str) -> list[tuple[int, int, int, int]]:
    """扫出最外层 `<p …>…</p>` 的 (start, inner_start, inner_end, end)，按深度配对。"""
    spans: list[tuple[int, int, int, int]] = []
    pos = 0
    while True:
        open_m = _P_OPEN_RE.search(chunk, pos)
        if not open_m:
            return spans
        depth = 1
        for tag in _P_TAG_RE.finditer(chunk, open_m.end()):
            if tag.group(0).lower().startswith("</p"):
                depth -= 1
                if depth == 0:
                    spans.append((open_m.start(), open_m.end(), tag.start(), tag.end()))
                    pos = tag.end()
                    break
            else:
                depth += 1
        else:  # 没有闭合标签，放弃这一层
            return spans


def restructure_paragraphs(html_text: str) -> str:
    """拆开「文字 + 图片」同段与 `<p>` 套 `<p>`，让图独占一行、段落边界正确。

    wiki 源常见两种写法：
    1. 引导句与配图写在同一段（`类似下图：<img …>`），图片被当行内元素插进句子
       中间，中文没有词间空格，图会紧贴文字；拆成「文字段 + doc-figure」。
    2. `<p><p class="doc-figure-missing">…</p></p>`：`<p>` 不能嵌套，浏览器会
       提前闭合外层，留下空段落并吞掉后续兄弟节点；把内层提成同级段落。
    纯图片段落不动（`<p><img></p>`、`<p class="doc-figure">…</p>` 保持原状），
    避免无谓的 diff。
    """

    def _rebuild(attrs: str, inner: str) -> str:
        inner = _process(inner)
        has_img = "<img" in inner.lower()
        has_nested = bool(_P_OPEN_RE.search(inner))
        if not has_img and not has_nested:
            return f"<p{attrs}>{inner}</p>"
        if has_img and not has_nested and not strip_tags(inner).strip():
            return f"<p{attrs}>{inner}</p>"  # 纯图片段落：原样保留
        parts: list[str] = []
        buf: list[str] = []
        imgs: list[str] = []

        def _flush_text() -> None:
            text = "".join(buf).strip()
            buf.clear()
            if text:
                parts.append(f"<p>{text}</p>")

        def _flush_imgs() -> None:
            if imgs:
                parts.append('<p class="doc-figure">\n' + "\n".join(imgs) + "\n</p>")
                imgs.clear()

        for token in _P_TOKEN_RE.split(inner):
            if not token:
                continue
            if _IMG_ONLY_RE.fullmatch(token):
                _flush_text()
                imgs.append(token)
            elif token.lower().startswith("<p"):
                _flush_text()
                _flush_imgs()
                parts.append(token)
            else:
                _flush_imgs()
                buf.append(token)
        _flush_text()
        _flush_imgs()
        return "\n".join(parts) if parts else f"<p{attrs}>{inner}</p>"

    def _process(chunk: str) -> str:
        spans = _p_spans(chunk)
        if not spans:
            return chunk
        out: list[str] = []
        prev = 0
        for start, inner_start, inner_end, end in spans:
            out.append(chunk[prev:start])
            attrs = chunk[start + len("<p") : inner_start - 1]
            out.append(_rebuild(attrs, chunk[inner_start:inner_end]))
            prev = end
        out.append(chunk[prev:])
        return "".join(out)

    return map_outside_pre(html_text, _process)


def autolink_bare_urls(html_text: str) -> str:
    """正文里的裸 URL（没被 `<a>` 包住的）补成链接，避免长链接把整行撑开。"""

    def _fix(chunk: str) -> str:
        out: list[str] = []
        in_anchor = 0

        def _sub(m: re.Match) -> str:
            url, tail = m.group(0), ""
            while url and url[-1] in _TRAILING:
                tail = url[-1] + tail
                url = url[:-1]
            if len(url) <= len("https://") or " " in url:
                return m.group(0)
            return f'<a href="{url}">{url}</a>{tail}'

        for token in _TAG_SPLIT_RE.split(chunk):
            if not token:
                continue
            if token.startswith("<"):
                low = token.lower()
                if low.startswith("<a ") or low.startswith("<a>"):
                    in_anchor += 1
                elif low.startswith("</a"):
                    in_anchor = max(0, in_anchor - 1)
                out.append(token)
                continue
            out.append(token if in_anchor else re.sub(r"https?://[^\s<>\"']+", _sub, token))
        return "".join(out)

    return map_outside_pre(html_text, _fix)


def normalize_prose(html_text: str) -> str:
    """规整正文里的标点病（连写感叹号等）。代码块内保持原文不动。"""

    def _fix(chunk: str) -> str:
        for wrong, right in _TEXT_FIXES:
            chunk = chunk.replace(wrong, right)
        for pattern, repl in _EXCLAIM_RULES:
            chunk = pattern.sub(repl, chunk)
        return chunk

    return map_outside_pre(html_text, _fix)


def drop_language_switcher(html_text: str) -> str:
    """删掉 wiki 源页尾的「跨语言跳转」尾巴（站点右上角已有语言切换）。

    形态固定为文档最后一个 `<blockquote>`，里面只有一个指向同篇文档的链接：
    `> 📝 [English Page](Home)` / `> 📝 中文页面 (Chinese Page)`。
    删掉 blockquote 本身，连同它前面的分隔线 `<hr>`（有的篇目有、有的没有）。
    只认最后一个 blockquote 且文字命中语言标记，正文里的引用块不受影响。
    """
    m = _TRAIL_BLOCKQUOTE_RE.search(html_text)
    if not m:
        return html_text
    text = re.sub(r"<[^>]+>", "", m.group("body")).strip()
    if not _LANG_SWITCH_TEXT_RE.search(text):
        return html_text
    before = re.sub(r"(?:\s*<hr\s*/?>)+\s*$", "", html_text[: m.start()])
    return before.rstrip() + "\n"


def finalize_document(conv: dict, renderer: Renderer):
    """阶段二：链接/图片/代码块/表格/清洗 → (fragment, stats)。"""
    doc = conv["doc"]
    lang = conv["lang"]
    body = conv["html"]

    body = renderer.rewrite_links(body, conv["effective_lang"])  # c. 链接
    body = renderer.rewrite_images(body, doc["slug"])  # d. 图片
    body = renderer.wrap_code_blocks(body)       # e. 代码块
    # f. 表格外包 / 图片容器
    body = re.sub(
        r"<table(\s[^>]*)?>", lambda m: f'<div class="doc-table"><table{m.group(1) or ""}>', body
    )
    body = body.replace("</table>", "</table></div>")

    # 表格单元格默认不折行（见 assets/css/docs.css），只有长文本格才允许换行，
    # 由这里按「显示宽度」判断后打上 .is-prose：中日韩字符按 2 个单位计。
    body = _TABLE_HTML_RE.sub(_mark_prose_cells, body)
    body = re.sub(r"<p\s+align\s*=\s*[\"']center[\"']\s*>", '<p class="doc-figure">', body, flags=re.I)
    body = re.sub(r"<p\s+align\s*=\s*[\"']center[\"']\s*/>", '<p class="doc-figure"></p>', body, flags=re.I)
    # f2. 段落结构：图解混排拆段、<p> 套 <p> 解嵌套、裸 URL 转链接
    body = restructure_paragraphs(body)
    body = autolink_bare_urls(body)
    # g. 清洗（空格行/换行折叠只作用于代码块之外，保住代码里的空行）
    body = re.sub(r"<p>\s*</p>\s*", "", body)
    body = re.sub(r"<div class=\"doc-table\">\s*</div>", "", body)

    # g1. 标点规整（wiki 源不动，站点侧统一收干净）
    body = normalize_prose(body)

    # g2. 站点侧删除的小节（wiki 源保留，站点不展示）
    drop_ids = _DROP_SECTIONS.get(doc["slug"], {}).get(conv["effective_lang"], set())
    if drop_ids:
        body = drop_sections(body, drop_ids)

    # g3. 页尾「跨语言跳转」链接（站点已有语言切换，不再展示）
    body = drop_language_switcher(body)

    # g4. 站点侧导流：接线图鉴顶部加一条「可交互网页接线图」入口
    if doc["slug"] == "wiring":
        if conv["effective_lang"] == "en":
            banner = (
                '<blockquote><p><strong>Interactive wiring diagrams:</strong> every hookup on this page also exists '
                'as a live SVG diagram — switch scenarios, hover to highlight a net, and read the same wiring table '
                'in dark or light theme. <a href="wiring.html">Open the V4 wiring workbench</a>.</p></blockquote>'
            )
        else:
            banner = (
                '<blockquote><p><strong>交互式网页接线图：</strong>本页每种接法都有可交互的 SVG 版本——按场景切换、'
                '悬停高亮同一根网络，还附同源接线表。<a href="wiring.html">打开 V4 接线工作台</a>。</p></blockquote>'
            )
        body = banner + "\n" + body

    def _tidy(chunk: str) -> str:
        chunk = re.sub(r"\n{3,}", "\n\n", chunk)
        chunk = re.sub(r">\s*\n\s*<", ">\n<", chunk)
        return chunk

    body = map_outside_pre(body, _tidy).strip()

    toc = build_toc(conv["toc_tokens"])
    if drop_ids:
        toc = prune_toc(toc, drop_ids)
    text_for_minutes = plain_text(re.sub(r"(?is)<button\b.*?</button>", " ", body))
    minutes = count_minutes(text_for_minutes)

    fragment = {
        "slug": doc["slug"],
        "lang": "zh" if conv["fallback"] else lang,
        "fallbackLang": conv["fallback"],
        "title": conv["title"],
        "html": body,
        "toc": toc,
        "minutes": minutes,
    }
    stats = {
        "minutes": minutes,
        "chars": len(text_for_minutes),
        "cjk": len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]", text_for_minutes)),
        "words": len(re.findall(r"[A-Za-z][A-Za-z0-9_'\u2019.-]*", text_for_minutes)),
        "h1_removed": conv["h1_removed"],
        "toc": len(_flatten(toc)),
        "src": conv["src"],
        "fallback": conv["fallback"],
        "title": conv["title"],
    }
    return fragment, stats


def _flatten(toc):
    out = []
    for node in toc:
        out.append(node)
        out.extend(_flatten(node.get("children") or []))
    return out


def build_lookup() -> dict:
    """wiki 页面名 / 源文件名 / slug → slug。"""
    table: dict[str, str] = {}

    def put(key: str, slug: str):
        if not key:
            return
        k = key.strip().strip("/")
        for variant in (k, k[:-3] if k.lower().endswith(".md") else k):
            if not variant:
                continue
            low = variant.casefold()
            table.setdefault(low, slug)
            table.setdefault(low.replace("_", "-"), slug)
            table.setdefault(low.replace(" ", "-"), slug)
            table.setdefault(low.replace(" ", "-").replace("_", "-"), slug)

    for doc in REGISTRY:
        put(doc["slug"], doc["slug"])
        for lang in LANGS:
            name = doc["src"].get(lang)
            if name:
                put(name, doc["slug"])
        put(doc["title"]["zh"], doc["slug"])
        put(doc["title"]["en"], doc["slug"])
    # GitHub wiki 的 Home 页别名
    table.setdefault("home", "overview")
    table.setdefault("home-en", "overview")
    table.setdefault("wiki", "overview")
    return table


def main(argv=None) -> int:
    here = Path(__file__).resolve()
    default_repo = here.parent.parent
    ap = argparse.ArgumentParser(description="构建 SimpleSensorSync 文档 JSON 数据")
    ap.add_argument("--wiki", default="/home/lyy/下载/SimpleSensorSync.wiki")
    ap.add_argument("--repo", default=str(default_repo))
    ap.add_argument("--out", default=None)
    ap.add_argument("--image-map", default=None)
    ap.add_argument("--img-base", default="../../assets/img/wiki/")
    ap.add_argument("--strict", action="store_true")
    ap.add_argument("-q", "--quiet", action="store_true")
    args = ap.parse_args(argv)

    repo = Path(args.repo).resolve()
    wiki_dir = Path(args.wiki).expanduser()
    out_dir = Path(args.out).resolve() if args.out else repo / "assets" / "data" / "docs"
    image_map_path = Path(args.image_map) if args.image_map else repo / "tools" / "image-map.json"

    if not wiki_dir.is_dir():
        print(f"[error] wiki 源目录不存在：{wiki_dir}", file=sys.stderr)
        return 2

    image_map = load_image_map(image_map_path)
    lookup = build_lookup()
    renderer = Renderer(repo, image_map, args.img_base, lambda page: lookup.get((page or "").strip().casefold()))
    out_dir.mkdir(parents=True, exist_ok=True)

    import datetime

    generated = datetime.datetime.now().astimezone().replace(microsecond=0).isoformat()

    index_docs = []
    search = {"zh": [], "en": []}
    written: list[tuple[str, int]] = []
    per_doc_stats = []
    removed_h1_total = 0

    print(f"repo      : {repo}")
    print(f"wiki      : {wiki_dir}")
    print(f"output    : {out_dir}")
    print(f"image-map : {image_map_path} ({len(image_map)} entries)")
    print("-" * 78)

    # 阶段一：全部转 html，先收集锚点，供跨篇链接校验/修复
    converted = []
    for doc in REGISTRY:
        doc_dir = (repo / doc["dir"]) if doc.get("dir") else wiki_dir
        for lang in LANGS:
            conv = convert_document(doc, lang, wiki_dir, doc_dir)
            renderer.register_anchors(doc["slug"], conv["effective_lang"], conv["ids"])
            converted.append(conv)

    # 阶段二：后处理 + 落盘
    by_key = {(c["doc"]["slug"], c["lang"]): c for c in converted}
    for doc in REGISTRY:
        slug = doc["slug"]
        fragment_minutes = {}
        has_lang = {"zh": True, "en": bool(doc["src"].get("en"))}
        for lang in LANGS:
            fragment, stats = finalize_document(by_key[(slug, lang)], renderer)
            removed_h1_total += stats["h1_removed"]
            frag_path = out_dir / f"{slug}.{lang}.json"
            payload = json.dumps(fragment, ensure_ascii=False, indent=2) + "\n"
            frag_path.write_text(payload, encoding="utf-8")
            written.append((frag_path.name, len(payload.encode("utf-8"))))
            fragment_minutes[lang] = fragment["minutes"]
            for entry in split_sections(fragment["html"], fragment["title"], slug):
                search[lang].append(entry)
            per_doc_stats.append((slug, lang, stats, frag_path.stat().st_size))

        doc_dir = (repo / doc["dir"]) if doc.get("dir") else wiki_dir
        index_docs.append(
            {
                "slug": slug,
                "group": doc["group"],
                "fw": doc.get("fw", ["2026"]),
                "pair": doc.get("pair"),
                "title": {"zh": doc["title"]["zh"], "en": doc["title"]["en"]},
                "desc": {"zh": doc["desc"]["zh"], "en": doc["desc"]["en"]},
                "hasLang": has_lang,
                "minutes": fragment_minutes,
                "updated": wiki_updated(doc_dir, [doc["src"].get("zh"), doc["src"].get("en")]),
            }
        )

    index_payload = {
        "generated": generated,
        "product": PRODUCT,
        "groups": GROUPS,
        "docs": index_docs,
    }
    index_path = out_dir / "index.json"
    text = json.dumps(index_payload, ensure_ascii=False, indent=2) + "\n"
    index_path.write_text(text, encoding="utf-8")
    written.append((index_path.name, len(text.encode("utf-8"))))

    search_path = out_dir / "search.json"
    stext = json.dumps(search, ensure_ascii=False, separators=(",", ":")) + "\n"
    search_path.write_text(stext, encoding="utf-8")
    written.append((search_path.name, len(stext.encode("utf-8"))))

    # ---------------- 统计输出 ----------------
    print(
        f"{'doc':<13}{'lang':<5}{'title':<24}{'总字符':>8}{'汉字':>7}{'英文词':>8}"
        f"{'分钟':>5}{'toc':>5}{'h1-':>4}{'bytes':>9}  fallback"
    )
    print("-" * 100)
    for slug, lang, stats, size in per_doc_stats:
        print(
            f"{slug:<13}{lang:<5}{stats['title'][:22]:<24}{stats['chars']:>8}{stats['cjk']:>7}"
            f"{stats['words']:>8}{stats['minutes']:>5}{stats['toc']:>5}{stats['h1_removed']:>4}"
            f"{size:>9}  {stats['fallback'] or '-'}"
        )
    print("-" * 100)

    total_missing = len(renderer.missing_images)
    print("-" * 78)
    print(f"生成文件           : {len(written)} 个（index.json + search.json + {len(REGISTRY)}×{len(LANGS)} 片段）")
    for name, size in sorted(written):
        print(f"  {name:<26}{size:>9} bytes")
    print(f"search.json 体积   : {search_path.stat().st_size} bytes "
          f"(zh {len(search['zh'])} 节 / en {len(search['en'])} 节)")
    print(f"图片：本地化 {len(set(renderer.used_images))} 条引用，缺失 {total_missing} 条引用")
    if renderer.missing_images:
        for slug, url in sorted(set(renderer.missing_images)):
            print(f"  [missing] {slug:<12} {url}")
    print(f"改写链接           : {renderer.rewritten_links} 条")
    if renderer.anchor_repairs:
        print(f"修复过期锚点       : {len(set(renderer.anchor_repairs))} 条")
        for slug, old, new in sorted(set(renderer.anchor_repairs)):
            print(f"  [repaired] {slug:<12} #{old}  →  #{new}")
    if renderer.anchor_broken:
        print(f"未解析锚点         : {len(set(renderer.anchor_broken))} 条")
        for slug, anchor in sorted(set(renderer.anchor_broken)):
            print(f"  [broken] {slug:<12} #{anchor}")
    if renderer.unresolved_links:
        for url in sorted(set(renderer.unresolved_links)):
            print(f"  [offline-doc] {url}")
    if renderer.unwrapped_wiki_links:
        print(f"去掉的 wiki 外链    : {renderer.unwrapped_wiki_links} 条（文字保留）")
    print(f"移除的重复首 h1    : {removed_h1_total} 个")
    print(f"index.json docs    : {len(index_docs)} 篇（注册表 {len(REGISTRY)} 篇）")

    status = 0
    if total_missing:
        status = 0  # 缺失图片是已知情况（下载失败），不算失败
    if args.strict and (renderer.unresolved_links or total_missing):
        status = 1
    return status


if __name__ == "__main__":
    sys.exit(main())
