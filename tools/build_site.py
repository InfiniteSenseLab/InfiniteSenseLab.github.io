#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_site.py —— 静态站点的「模板 + 清单」渲染器（离线、零依赖、幂等）

站点是多产品站：每加一个产品，只需在 `tools/site/products/` 里放一份清单、
在 `tools/site/pages/<id>/` 里放它的页面正文，然后跑本脚本。
页头、页脚、`<head>`、资源版本号全部来自模板与 `tools/site/site.config.json`，
不再在 9 个 HTML 里各复制一份。

用法
----
    python3 tools/build_site.py            # 渲染并写回 9 个页面
    python3 tools/build_site.py --check     # 只校验：生成物与磁盘不一致则退出码 1
    python3 tools/build_site.py --quiet     # 只打印汇总

目录
----
    tools/site/site.config.json          全站共享：资源版本戳、导航、页脚品牌/联系、页脚列
    tools/site/products/<id>.json        清单：输出目录、相对前缀、页脚列、每页元数据
    tools/site/partials/head.html        <!DOCTYPE> → </head>（`<body>` 开标签由脚本拼）
    tools/site/partials/header.html      页头（含 navDesktop / navMobile / actionsTop / actionsExtra 插槽）
    tools/site/partials/footer.html      页脚（含 footerColumns 插槽）
    tools/site/partials/docs-search.html     docs 页页头插槽 1：搜索按钮
    tools/site/partials/docs-backlinks.html  docs 页页头插槽 2：返回产品页 / 配置工具
    tools/site/pages/<id>/<page>.html    页面 `<body>` 正文，页头页脚位置写占位符：
                                            <!-- @@HEADER@@ -->  <!-- @@FOOTER@@ -->

模板变量（`{{name}}`，可出现在 partials、nav href、body attrs、页面正文里）
--------------------------------------------------------------------------
    {{rel}}   页面到仓库根的前缀：产品页 `../../`，首页空
    {{v}}     资源版本戳 = site.config.json 的 assetVersion（改一处，全站生效）
    {{logoV}} 品牌 logo 版本号

清单 schema（tools/site/products/<id>.json）
------------------------------------------
    id          产品 id，同时是正文目录名（tools/site/pages/<id>/）
    name        产品名（页脚默认显示名）
    status      launched | soon（仅用于首页产品卡等后续扩展）
    outDir      输出目录，相对仓库根（首页为 "."）
    rel         页面到仓库根的前缀
    navScope    用 site.config.json 的哪套导航：home | product
    footer.columns  页脚列（zh/en + links，联系列由 site.config.json 统一追加）
                    link: {"href", "label"} 或 {"href", "zh", "en"}，
                          可加 "current": "<page id>"（该页自动加 aria-current="page"）、
                              "external": true（加 target/rel）
    pages.<page>    页面元数据：
        title       [中文标题, 英文标题]（英文进 data-title-en）
        desc        meta description
        css         CSS 文件名列表（自动拼 {{rel}}assets/css/<name>?v={{v}}）
        bodyClass   <body class="…">，可省略
        attrs       额外 body 属性，值是模板串，如 {"data-wiring-data": "{{rel}}assets/data/wiring-v5.json?v={{v}}"}
        brandProduct  页头产品标语（可含 i18n span）
        navKey      导航高亮项 key；省略则不标 aria-current
        chrome      "docs" 时额外渲染搜索按钮与两个 backlink
        out         输出文件名，默认 `<page>.html`

契约
----
* 只依赖 Python 3 标准库；不联网、不读外部状态；同一输入重复执行结果逐字节相同。
* 生成物（9 个 HTML）提交进仓库，GitHub Pages 零构建；`--check` 可在 CI/提交前跑。
* 模板里出现未定义的 `{{token}}` 会直接抛错，避免静默漏渲染。
"""

import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
SITE = ROOT / "tools" / "site"

TOKEN = re.compile(r"\{\{(\w+)\}\}")
INLINE_TOKEN = re.compile(r"[ \t]*\{\{(\w+)\}\}[ \t]*")
LEFTOVER = re.compile(r"\{\{")

HEADER_SLOT = "<!-- @@HEADER@@ -->"
FOOTER_SLOT = "<!-- @@FOOTER@@ -->"


class BuildError(RuntimeError):
    pass


def read_json(path: pathlib.Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def render(tpl: str, vars_: dict, blocks: dict) -> str:
    """行级占位符插入多行块（空值删整行），行内 `{{name}}` 做字符串替换。"""
    out = []
    for line in tpl.split("\n"):
        m = INLINE_TOKEN.fullmatch(line)
        if m and m.group(1) in blocks:
            block = blocks[m.group(1)]
            if block:
                out.append(block)
            continue
        out.append(TOKEN.sub(lambda mm: str(vars_[mm.group(1)]), line))
    return "\n".join(out)


def render_nav(cfg: dict, scope: str, key: str, rel: str):
    desktop, mobile = [], []
    for item in cfg["nav"][scope]:
        href = item["href"].replace("{{rel}}", rel)
        cur = ' aria-current="page"' if item.get("key") == key else ""
        desktop.append('        <a href="%s" class="i18n-zh"%s>%s</a>' % (href, cur, item["zh"]))
        desktop.append('        <a href="%s" class="i18n-en"%s>%s</a>' % (href, cur, item["en"]))
        mobile.append(
            '      <a href="%s"%s><span class="i18n-zh">%s</span>'
            '<span class="i18n-en">%s</span></a>' % (href, cur, item["zh"], item["en"])
        )
    return "\n".join(desktop), "\n".join(mobile)


def footer_link(link: dict, page_id: str) -> str:
    attrs = ' href="%s"' % link["href"]
    if link.get("current") == page_id:
        attrs += ' aria-current="page"'
    if link.get("external"):
        attrs += ' target="_blank" rel="noopener"'
    if "label" in link:
        body = link["label"]
    else:
        body = '<span class="i18n-zh">%s</span><span class="i18n-en">%s</span>' % (link["zh"], link["en"])
    return "          <a%s>%s</a>" % (attrs, body)


def render_footer_columns(columns: list, page_id: str) -> str:
    out = []
    for col in columns:
        lines = [
            '        <div class="footer-col">',
            '          <h4 class="i18n-zh">%s</h4>' % col["zh"],
            '          <h4 class="i18n-en">%s</h4>' % col["en"],
        ]
        lines += [footer_link(link, page_id) for link in col["links"]]
        lines.append("        </div>")
        out.append("\n".join(lines))
    return "\n".join(out)


def body_open_tag(page: dict, title_zh: str, title_en: str, vars_: dict) -> str:
    cls = page.get("bodyClass") or ""
    attrs = [
        (k, TOKEN.sub(lambda m: str(vars_[m.group(1)]), str(val)))
        for k, val in (page.get("attrs") or {}).items()
    ]
    if not cls and not attrs:
        return '<body data-title-zh="%s" data-title-en="%s">' % (title_zh, title_en)
    pairs = ([("class", cls)] if cls else []) + attrs
    pairs += [("data-title-zh", title_zh), ("data-title-en", title_en)]
    head, *rest = pairs
    lines = ['<body %s="%s"' % head]
    lines += ['      %s="%s"' % (k, v) for k, v in rest]
    return "\n".join(lines) + ">"


def render_page(cfg: dict, partials: dict, manifest: dict, page_id: str, page: dict) -> str:
    rel = manifest["rel"]
    v = cfg["assetVersion"]
    title_zh, title_en = page["title"]

    vars_ = {
        "rel": rel,
        "v": v,
        "logoV": cfg["logoVersion"],
        "titleZh": title_zh,
        "titleEn": title_en,
        "desc": page["desc"],
        "brandProduct": page.get("brandProduct") or manifest["name"],
        "copyright": cfg["copyright"],
        "tagline": cfg["tagline"],
        "footerTaglineZh": cfg["footerBrand"]["zh"],
        "footerTaglineEn": cfg["footerBrand"]["en"],
    }

    docs_chrome = page.get("chrome") == "docs"
    if docs_chrome:
        chrome_attrs = {
            "langAttrsZh": ' aria-label="中文"',
            "langAttrsEn": ' aria-label="English"',
            "themeAttrs": ' aria-label="切换主题 / Toggle theme" aria-pressed="false"',
        }
        actions_top = render(partials["docs-search"], vars_, {}).rstrip("\n") + "\n"
        actions_extra = "\n" + render(partials["docs-backlinks"], vars_, {})
    else:
        chrome_attrs = {"langAttrsZh": "", "langAttrsEn": "", "themeAttrs": ' aria-label="Toggle theme"'}
        actions_top = ""
        actions_extra = ""

    nav_desktop, nav_mobile = render_nav(cfg, manifest["navScope"], page.get("navKey"), rel)

    header_blocks = {
        "navDesktop": nav_desktop,
        "navMobile": nav_mobile,
        "actionsTop": actions_top,
    }
    header_vars = dict(vars_, actionsExtra=actions_extra, **chrome_attrs)
    header = render(partials["header"], header_vars, header_blocks).rstrip("\n")

    columns = list(manifest["footer"]["columns"]) + [cfg["footerContact"]]
    footer = render(
        partials["footer"],
        vars_,
        {"footerColumns": render_footer_columns(columns, page_id)},
    ).rstrip("\n")

    fragment_path = SITE / "pages" / manifest["id"] / ("%s.html" % page_id)
    if not fragment_path.is_file():
        raise BuildError("缺少页面正文：%s" % fragment_path.relative_to(ROOT))
    fragment = fragment_path.read_text(encoding="utf-8")
    if HEADER_SLOT not in fragment or FOOTER_SLOT not in fragment:
        raise BuildError("正文缺少页头/页脚占位符：%s" % fragment_path.relative_to(ROOT))
    fragment = fragment.replace(HEADER_SLOT, header).replace(FOOTER_SLOT, footer)
    # 正文里也可能写 {{v}}（脚本/数据引用），复用同一套变量
    fragment = TOKEN.sub(lambda m: str(vars_[m.group(1)]), fragment)

    stylesheets = "\n".join(
        '  <link rel="stylesheet" href="%sassets/css/%s?v=%s" />' % (rel, name, v) for name in page["css"]
    )
    head = render(partials["head"], vars_, {"stylesheets": stylesheets})

    html = head + body_open_tag(page, title_zh, title_en, vars_) + fragment + "</body>\n</html>\n"

    leftover = LEFTOVER.search(html)
    if leftover:
        raise BuildError(
            "未渲染的模板记号 %s…：%s" % (html[leftover.start(): leftover.start() + 40].split("\n")[0], fragment_path.relative_to(ROOT))
        )
    return html


def load_site():
    cfg = read_json(SITE / "site.config.json")
    partials = {
        name: (SITE / "partials" / ("%s.html" % name)).read_text(encoding="utf-8")
        for name in ("head", "header", "footer", "docs-search", "docs-backlinks")
    }
    manifests = []
    for path in sorted((SITE / "products").glob("*.json")):
        manifest = read_json(path)
        manifest["_path"] = path
        manifests.append(manifest)
    return cfg, partials, manifests


def main() -> int:
    ap = argparse.ArgumentParser(description="渲染站点页面（tools/site → 站点 HTML）")
    ap.add_argument("--check", action="store_true", help="只校验生成物是否最新，不写文件")
    ap.add_argument("--quiet", action="store_true", help="只打印汇总")
    args = ap.parse_args()

    cfg, partials, manifests = load_site()

    written, stale = 0, []
    for manifest in manifests:
        out_dir = ROOT / manifest["outDir"]
        for page_id, page in manifest["pages"].items():
            html = render_page(cfg, partials, manifest, page_id, page)
            out_path = out_dir / page.get("out", "%s.html" % page_id)
            rel_out = out_path.relative_to(ROOT)
            old = out_path.read_text(encoding="utf-8") if out_path.exists() else None
            if old == html:
                if not args.quiet:
                    print("  [same] %s" % rel_out)
                continue
            stale.append(str(rel_out))
            if args.check:
                print("  [stale] %s" % rel_out)
            else:
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_text(html, encoding="utf-8")
                written += 1
                if not args.quiet:
                    print("  [write] %s" % rel_out)

    total = sum(len(m["pages"]) for m in manifests)
    print("页面 %d 个（清单 %d 份）" % (total, len(manifests)))
    if args.check:
        if stale:
            print("有 %d 个页面与模板不一致，跑 python3 tools/build_site.py 重新生成" % len(stale))
            return 1
        print("生成物已是最新")
        return 0
    print("写入 %d 个，未变 %d 个" % (written, total - written))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BuildError as exc:
        print("构建失败：%s" % exc, file=sys.stderr)
        sys.exit(2)
