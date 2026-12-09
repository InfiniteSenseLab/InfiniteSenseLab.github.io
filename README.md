# InfiniteSenseLab · 团队网站

多传感器时间同步方案的官方团队站。纯静态、零构建依赖，直接由 GitHub Pages 托管（仓库根目录即站点根目录）。

## 目录结构

```
.
├── index.html                        # 团队首页
├── products/
│   └── simplesensorsync/
│       ├── index.html                # 产品介绍页
│       └── docs.html                 # 产品文档（中英双语，?doc=<slug>#<anchor>）
├── assets/
│   ├── css/
│   │   ├── base.css                  # 设计令牌 + 通用组件（header/footer/按钮/卡片/动效）
│   │   ├── home.css                  # 首页
│   │   ├── product.css               # 产品介绍页
│   │   └── docs.css                  # 文档页
│   ├── js/
│   │   ├── site.js                   # 主题 / 语言 / 吸顶 / 滚动动效 / 示波器组件
│   │   └── docs.js                   # 文档渲染 / 搜索 / 目录 / 灯箱 / 路由
│   ├── data/docs/                    # 文档数据（由 tools/build_docs.py 生成）
│   │   ├── index.json                # 导航（分组 + 文档元信息）
│   │   ├── <slug>.<lang>.json        # 单篇文档片段（html + toc）
│   │   └── search.json               # 全文检索索引（按小节）
│   └── img/
│       ├── brand/                    # 品牌与产品实拍（含多尺寸 webp）
│       └── wiki/                     # 官方 wiki 镜像图（离线可用）
└── tools/
    ├── build_docs.py                 # wiki markdown → 文档 JSON
    ├── fetch_images.py               # 远程图片 → assets/img/wiki（curl）
    ├── fetch_missing_images.py       # 只补 image-map.json 里缺失的图（可断点续传）
    ├── mirror_images.mjs             # 用浏览器网络栈补图（curl 慢/超时时用这个）
    ├── optimize_assets.py            # 品牌图抠底 / 压缩 / webp 多尺寸
    ├── audit.mjs                     # 站点体检：溢出 / 断图 / 对比度 / 体积
    └── functional.mjs                # 交互验收：搜索 / 目录 / 复制 / 灯箱 / 深链 / 中英 / 主题
```

## 本地预览

```bash
cd InfiniteSenseLab.github.io
python3 -m http.server 8000     # 打开 http://127.0.0.1:8000
```

文档页通过 `fetch` 读取 `assets/data/docs/*.json`，请用 HTTP 服务器访问（`file://` 会被浏览器 CORS 拦截）。

## 重新生成文档数据

文档正文来自 SimpleSensorSync 官方 wiki 的 markdown（中英成对）：

```bash
python3 tools/fetch_images.py            # 1. 首次镜像 wiki 远程图（写入 tools/image-map.json）
python3 tools/fetch_missing_images.py    # 2a. 补抓已登记但缺失的图（curl，可断点续传）
node    tools/mirror_images.mjs          # 2b. curl 抓不动时改用浏览器网络栈补抓
python3 tools/build_docs.py              # 3. 生成 assets/data/docs/*.json
```

补图脚本都只处理 `tools/image-map.json` 里登记为「本地缺失」的条目，可反复运行。
上游已删除文件、或带过期签名的私有图床链接（永久 404）不会留下死图：
`build_docs.py` 会把它们替换成一行「示意图已从上游仓库移除」的说明。

`build_docs.py` 负责：GitHub 风格标题锚点（保留中文）、内部 wiki 链接改写为站内路由、图片本地化、代码块包裹、目录树、全文检索索引、中英回退标记。

## 站点体检

```bash
python3 -m http.server 8231 &
node tools/audit.mjs http://127.0.0.1:8231
```

`tools/audit.mjs` 在真实 Chrome 里跑 21 个用例（首页 / 产品页 / 文档页 × 1440·1024·390 · 深色·浅色·中英，
外加 10 篇文档的 390px 逐篇检查），输出横向溢出、断图、标题层级、重复 id、中英是否成对、
关键文字对比度、点击目标尺寸、页面体积与请求数；明细写入 `.cache/audit.json`。

```bash
node tools/functional.mjs http://127.0.0.1:8231   # 30 项交互验收
```

搜索（打开/聚焦/结果/高亮/↑↓/Enter/Esc）、代码复制到剪贴板、图片灯箱、
深链落点（含图片解码后的二次对齐）、上下篇、中英切换、主题切换与刷新后保持、
产品页子导航滚动、首页↔产品页↔文档页互链 —— 全部用例通过为 0 退出码。

## 新增一个产品

1. 复制 `products/simplesensorsync/` 为新目录，替换文案与数据；
2. 复用 `base.css` 的令牌与组件，不要另起视觉风格；
3. 在首页 `index.html` 的产品区新增卡片；
4. 若新产品也有 wiki 文档，改 `tools/build_docs.py` 顶部的文档注册表（slug / 分组 / 中英标题 / 源文件）后重新生成。

## 约定

- 不引入任何 CDN 或运行时框架，样式与脚本全部本地化。
- 多语言：静态文案用 `<span class="i18n-zh">…</span><span class="i18n-en">…</span>`，由 `html[data-lang]` 控制显示；文档内容按语言从数据文件加载。
- 主题：`html[data-theme="dark|light"]`，默认跟随系统，选择记录在 `localStorage`（`isl.theme`、`isl.lang`）。
- 动效尊重 `prefers-reduced-motion`。
- 文档图片全部本地化到 `assets/img/wiki/`（含 `width`/`height`，避免布局抖动）；文档正文允许长 URL 折行，窄屏不横向溢出。
- 产品页共用同一套结构类（`.product-hero / .product-nav / .spec-* / .cap-card / .dev-* / .sw-* / .qs-* / .dl-*`），换产品只换内容与配色变量。

## 部署

推送到 `main` 分支，GitHub Pages 直接发布根目录（已包含 `.nojekyll`，避免 Jekyll 处理下划线开头的路径）。
