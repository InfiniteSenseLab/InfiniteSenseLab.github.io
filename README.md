# InfiniteSenseLab · 团队网站

多传感器时间同步方案的官方团队站。纯静态、零构建依赖，直接由 GitHub Pages 托管（仓库根目录即站点根目录）。

## 目录结构

```
.
├── index.html                        # 团队首页
├── products/
│   ├── simplesensorsync/             # SimpleSensorSync（V4，已发布）
│   │   ├── index.html                # 产品介绍页
│   │   ├── docs.html                 # 产品文档（中英双语，?doc=<slug>#<anchor>）
│   │   ├── wiring.html               # V4 接线指导（可交互 SVG 接线图）
│   │   └── studio.html               # 网页配置工具（Web Serial 串口读写板卡参数）
│   └── simplesensorsync-v5/          # SimpleSensorSync V5（下一代，敬请期待，占位页）
│       ├── index.html                # V5 产品页（定位 + 发布状态）
│       ├── docs.html                 # V5 文档占位
│       ├── studio.html               # V5 配置工具占位
│       └── wiring.html               # V5 接线指导（与 V4 共用同一个渲染器）
├── assets/
│   ├── css/
│   │   ├── base.css                  # 设计令牌 + 通用组件（header/footer/按钮/卡片/动效）
│   │   ├── home.css                  # 首页
│   │   ├── product.css               # 产品介绍页
│   │   ├── docs.css                  # 文档页
│   │   ├── wiring.css                # 接线图页（V4 / V5 共用：.wiring-* + SVG 线色变量）
│   │   ├── studio.css                # 配置工具页（.studio 作用域内覆盖，不污染站点样式）
│   │   └── v5.css                    # V5 占位页专用（.v5-* / .soon），其余沿用 base + product
│   ├── js/
│   │   ├── site.js                   # 主题 / 语言 / 吸顶 / 滚动动效 / 示波器组件
│   │   ├── docs.js                   # 文档渲染 / 搜索 / 目录 / 灯箱 / 路由
│   │   └── wiring.js                 # 接线图 SVG 渲染器（V4 / V5 共用：数据驱动，悬停高亮 / 场景切换 / 双语）
│   ├── data/
│   │   ├── wiring-v4.json            # V4 接线结构化数据（板端接口 / 场景 / 引脚定义 / 须知）
│   │   ├── wiring-v5.json            # V5 接线结构化数据（同上 + 板框尺寸 / 端口布局 / 槽位 / 默认预设）
│   │   └── docs/                     # 文档数据（由 tools/build_docs.py 生成）
│   │       ├── index.json            # 导航（分组 + 文档元信息）
│   │       ├── <slug>.<lang>.json    # 单篇文档片段（html + toc）
│   │       └── search.json           # 全文检索索引（按小节）
│   └── img/
│       ├── brand/                    # 品牌与产品实拍（含多尺寸 webp）
│       └── wiki/                     # 官方 wiki 镜像图（离线可用）
└── tools/
    ├── build_docs.py                 # wiki markdown → 文档 JSON
    ├── build_site.py                 # 模板 + 清单 → 9 个页面 HTML（页头 / 页脚 / <head> 的唯一来源）
    ├── site/                         # 站点模板与清单
    │   ├── site.config.json          # 全站共享：资源版本戳、导航、页脚品牌 / 联系列
    │   ├── products/*.json           # 每个产品一份清单：输出目录、页脚列、每页元数据
    │   ├── partials/                 # head.html / header.html / footer.html / docs 页两个插槽
    │   └── pages/<id>/<page>.html    # 页面 <body> 正文片段（页头页脚处留 @@HEADER@@ / @@FOOTER@@）
    ├── fetch_images.py               # 远程图片 → assets/img/wiki（curl）
    ├── fetch_missing_images.py       # 只补 image-map.json 里缺失的图（可断点续传）
    ├── mirror_images.mjs             # 用浏览器网络栈补图（curl 慢/超时时用这个）
    ├── optimize_assets.py            # 品牌图抠底 / 裁方形标记 / 压缩 / webp 多尺寸
    ├── audit.mjs                     # 站点体检：溢出 / 断图 / 对比度 / 体积
    └── functional.mjs                # 交互验收：搜索 / 目录 / 复制 / 灯箱 / 深链 / 中英 / 主题
```

## 本地预览

```bash
cd InfiniteSenseLab.github.io
python3 -m http.server 8000     # 打开 http://127.0.0.1:8000
```

文档页通过 `fetch` 读取 `assets/data/docs/*.json`，请用 HTTP 服务器访问（`file://` 会被浏览器 CORS 拦截）。

## 页面结构：模板 + 清单（tools/build_site.py）

9 个 HTML 的**页头、页脚、`<head>`、资源版本号不是各写一份**，而是由模板渲染出来的：

```bash
python3 tools/build_site.py            # 渲染并写回 9 个页面（幂等，结果逐字节相同）
python3 tools/build_site.py --check     # 只校验生成物是否最新，不一致退出码 1（提交前 / CI 跑）
```

- `tools/site/partials/head.html` / `header.html` / `footer.html`：`<head>`、页头、页脚。页头的
  `navDesktop` / `navMobile` / `actionsTop` 与页脚的 `footerColumns` 是行级插槽（值为空就整行消失）；
  `docs` 页专用插槽在 `partials/docs-search.html`（搜索按钮）与 `partials/docs-backlinks.html`（返回产品页 / 配置工具），
  只有清单里写了 `"chrome": "docs"` 的页面才会插进去。
- `tools/site/products/<id>.json`：一个产品一份清单——`outDir` / `rel` / `navScope`、页脚列（`footer.columns`，
  `current` 自动给该页链接加 `aria-current="page"`，`external` 自动加 `target` + `rel="noopener"`）、
  每个页面的 `title[zh,en]` / `desc` / `css` / `bodyClass` / `attrs` / `brandProduct` / `navKey` / `chrome`。
  联系列与品牌标语是全站共享的，写在 `site.config.json`（`footerContact` / `footerBrand`）。
- `tools/site/pages/<id>/<page>.html`：页面 `<body>` 正文原文，页头 / 页脚的位置写成
  `<!-- @@HEADER@@ -->` / `<!-- @@FOOTER@@ -->`，脚本替换成渲染好的页头页脚。
- 模板变量：`{{rel}}`（到仓库根的前缀，产品页 `../../`、首页空）、`{{v}}`（资源版本戳，全站一个）、
  `{{logoV}}`（logo 版本号）。模板里出现未定义的 `{{token}}` 会直接报错，不会静默漏渲染。
  `site.config.json` 里 `assetVersion` 改了要全站重建；品牌图（`assets/img/brand/logo*.png`）改了就把
  `logoVersion` +1，模板里所有 logo 引用都带 `?v={{logoV}}` 破缓存（页头 / 页脚用宽版 `logo-mark.png`，
  favicon 用方形 `logo-icon.png`，两者都由 `tools/optimize_assets.py` 从 `logo.png` 生成）。
- **只改页头 / 页脚 / 导航 / 页脚链接**：改 `tools/site/`，跑一次 `build_site.py`，不要直接手改生成物
  （下次渲染会被覆盖）。只改某页正文：改 `tools/site/pages/…` 里那个片段再跑脚本。
- 生成物（9 个 HTML）照旧提交进仓库，GitHub Pages 仍是零构建。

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
`build_docs.py` 会把整段图片占位直接删掉，页面上不留任何说明文字。

`build_docs.py` 负责：GitHub 风格标题锚点（保留中文）、内部 wiki 链接改写为站内路由、图片本地化、代码块包裹、目录树、全文检索索引、中英回退标记。

## V4 接线指导（网页接线图）

`products/simplesensorsync/wiring.html` 用可交互的 SVG 画 V4 接线，替代原来散在 wiki 里的手绘照片：

- 数据在 `assets/data/wiring-v4.json`：`ports`（板端 11 个接口，每个引脚的 `label/kind/desc`）、
  `scenarios`（11 个设备模板：12 V 供电、主机（上位机）、3 类相机、4 类雷达、GPS、外接 IMU）、`templates` / `templateGroups`
  （设备面板：槽位类型 pwm/pps/fixed 与最大数量；带 `role:"host"` 的模板是主机）、`presets`（视觉惯性 / 激光视觉 / 测绘全配 / 清空）、
  `pinoutGroups`、`rules`。文案是 `{zh,en}` 成对对象；加设备模板只改 JSON，不改渲染器。
- 渲染在 `assets/js/wiring.js`：板卡画成 V4 的 PCB 外形（板框、安装孔、丝印，**不画芯片/网络芯片/IMU**）；
  端子默认贴着板边：顶边 5 路 PWM 横排、向上出线，底边 PPS 输出/输入横排、向下出线，右边 12V / USB-C / 网口竖排、
  向右出线（端子可拖动换边）。用到的端子高亮，引脚名随端子方向旋转（顶边向下读、底边向上读、右侧/左侧横排）。
  板内丝印只留一行 `SimpleSensorSync V4`。
- **多设备同画布**：上方设备面板可连续添加多台相机/雷达/GPS/IMU/主机/电源（按空闲接口自动分配 CAM 1–4、
  PPS OUT 1/2 等槽位，满了禁用；每个模板可 `−` 移除最后一个），或直接点预设组合。`?p=vision|lidar|survey|empty`
  可深链；清空后仍可在同一画布重新添加。
- **主机（上位机）与数据线**：`host` 模板带 `usb1–4` / `eth1–4` / `uart1` 三组端口（引脚 `pool: usb|eth|uart`），
  模板里若写 `hostLink`（`dev/pin/pool/kind/net/label/note`），`buildCanvasScenario()` 第二遍会为该实例的对应引脚
  连一条数据线到主机上空闲的同类端口（已被板卡 Type-C / 网口占用的端口会跳过，一组用完则复用同组最后一个端口），
  设备侧引脚是场景里新增的 `data` 引脚（USB / ETH / UART）。因此画布上相机、雷达、IMU 都是「触发/授时接板卡、
  数据线接主机」；`hostLink` 只在画布模式生效，主机没添加时不画这些线。
- **设备 / 端子可拖动 + 最短路**：设备框（双面转换器除外）可拖到板卡四周任意位置（世界范围比初始视窗大），
  拖动时设备框跟着指针走（`clampDeviceFree()` 只夹在世界边界内，压到板框 / 别的设备不再卡住），
  松手时 `settleDevice()` 再避让：压在板框或别的设备上就扔给 `nearestFreePos()` 以落点为中心按曼哈顿距离
  一圈圈向外扫（整幅画布，12 px 步进）找最近的可放位置，实在没空位才退回原位，所以画布上不会留着重叠的设备，
  也不会出现「从左边拖到右边被弹回来」；同一个 `nearestFreePos()` 也管 Tab 旋转换宽高后的落位；
  板卡本体（`.board-group`，含板框、安装孔、丝印与上面的端子）可整块拖动（`state` 之外的
  `BOARD.x / BOARD.y` 是当前位置，`setBoardPos()` 会把已拖到别处的端子按同样位移带走，设备与连线随即重排；
  板框用与设备同一块禁放区避让，不会压到设备；换预设或「重置位置」回到 `BOARD_HOME`），
  板卡端子（接口）可沿整个板框拖动——拖到另一条边附近即吸附换边（端子横竖与引脚名方向随之转向），
  同一条边上的端子自动避让不重叠；拖动画布空白处可平移整个画布（线缆/引脚仍保留点击高亮）；
  触屏上横向手势仍走容器的原生横向滚动，纵向手势由 `viewBox` 平移接管（`.wiring-svg` / `.wiring-canvas`
  用 `touch-action: pan-x`，设备与端子本身是 `touch-action: none`，所以拖拽不受影响）；
  引脚自动朝向板卡；连线用 A* 正交最短路（带启发式；板框、设备框为障碍，障碍外侧留分层车道，
  弯折、重复线段、交叉都有惩罚，端点先垂直出线再入轨；弯折成本还按「距这条线的设备端多远」加权
  ——`gridRoute(start, goal, obstacles, usedSegs, far, startDir, endDir)`，越靠近设备端拐越便宜
  （0.3 倍 BEND）、越靠近板端拐越贵（1.7 倍），起止方向也计入，所以走线会尽量晚拐），拖动时实时重排；
  标签做成线上的胶囊小标，动态选位并避让设备、板框与已有标签；工具条「重置位置」恢复默认摆位。
  默认摆位按设备接入的板边放置（顶边器件在板上方、底边器件在下方、右侧器件在右边）。
  线色由 `kind` 映射到 `--kw-*` 变量（`trigger/pps/uart/p12/p5/p33/gnd/data/nc`），深/浅主题自动换色。
- **选中设备旋转**：在画布上点一下设备框选中它（`state.selectedDev`，`.is-selected` 加粗描边、标题变主题色），
  选中后按 `Tab` 把设备框顺时针转 90°（`state.rot[devId]` 存 0..3 步，`Shift+Tab` 反向，`Esc` 取消选中；
  焦点在按钮/链接上时不抢 `Tab`）。旋转把竖版卡片（`DEV_W × devHeight()`）换成长宽互换的横版：
  卡片内容仍按竖版排版，整组套 `transform="rotate(90 cx cy)"`；引脚坐标用 `rotateLocal()` 绕框心换算，
  出线方向用 `rotateSide()` 一起转（右侧引脚变底边）。转后先以原中心落位，压到板框或别的设备时
  `nearestFreePos()` 先在 ±240 内找最近空位，再退回 `findFreeSpot()` 全画布找位；
  双面出线的固定设备（不在 `devSides` 里）不参与旋转。换预设 /「重置位置」会把旋转一起清掉。
- 交互：悬停或点击线缆/引脚会高亮同一 `net`（同网络跨多个线段一起亮）；点击可固定高亮。
  工具条切换流动脉冲（PPS/触发/串口）与线缆标签；`prefers-reduced-motion` 下自动停掉动画。
- 口径：物理针脚顺序图上不保证，页面写明「以板面丝印和原理图为准」；接口定义与
  《硬件系统架构》一致，场景来自《传感器接线图鉴》。两篇文档顶部都会导流到本页。
- 改 `wiring.js` / `wiring.css` 时记得 bump `tools/site/site.config.json` 的 `assetVersion` 再跑 `tools/build_site.py`
  （V4 / V5 两个接线页的 `?v=` 会一起换新）。

## V5 接线指导（同一个渲染器，换一份数据）

`products/simplesensorsync-v5/wiring.html` 是 V5 的接线工作台，版式与交互和 V4 完全一致，
**`wiring.js` / `wiring.css` 由 V4、V5 共用**，两者只是 `assets/data/wiring-v*.json` 不同：

- 数据源由页面 `<body data-wiring-data="../../assets/data/wiring-v5.json">` 指定（缺省回落到 wiring-v4.json），
  所以加产品线不需要复制渲染器。
- 布局也进了 JSON：`board`（`w/h/r` 板框尺寸）、`layout`（`top/bottom/left/right` 四边端子的
  `dx` / `dy` 偏移）、`slots`（共享槽位，如 `{"io": ["io1"…"io8"]}`）、`defaultPreset`（`?p=` 缺省值）。
  左边界面的端口（`layout.left`）是 V5 新增的能力，V4 的左列仍按旧逻辑。
- V5 数据：13 个板端接口（8 路 6 针 IO 通道 + GNSS 授时输入 + UART0/PPS 输出 + KF301 电源 / Type-C / 网口）、
  10 个设备模板（3 类相机、Livox Mid360、RS-232 雷达、GPS、外接 IMU、通用 IO 触发、电源、上位机）、
  3 个预设（视觉惯性 / 激光视觉 / 测绘）。IO 路的三个电平脚（1.8 V / 3.3 V / 5 V）是三路单向电平输出、
  同一路一次只能接一种，所以 `usb-camera` 等模板的 `slot` 是 `io`（每台设备自动占一路 IO），触发线用的是该路的 `io_3v3` 脚。
- V5 仍在开发：文案只写引脚名、电平与电源链路，**不写内部器件型号与 GPIO 编号**（稳压 IC、电平转换 IC、
  网络芯片、电阻位号一律不提；以前的 `AMS1117-3.3` / `GPIO18–25` / `SN74LVC1T45` / `TPS54302` / `RP2350` / `W5500` 已删掉），
  固件行为 / 配置键 / 时间报文格式一律写「以 V5 正式文档为准」（场景里的 `config` 是占位句）。
- 新增线色 `--kw-p18`（1.8 V）以及图例里的 3.3 V / 1.8 V 短线（`.kw-line--p33` / `.kw-line--p18`）。
- `#wiringPinouts` / `#wiringRules` 在 `init()` 里首屏渲染（之前 `renderAll()` 只在切换语言时跑，
  首屏那两块是空的 —— V4 同样受影响，已一并修好）。

## 文档表格自适应

- `tools/build_docs.py` 按显示宽度（汉字记 2 单位）给单元格分类：超过 `_PROSE_CELL_UNITS`（46）
  的格子打 `.is-prose`，只有这类格子允许折行；其余单元格 `white-space: nowrap`。
- CSS 里表格是 `width: max-content; min-width: 100%`：短表铺满正文，宽表按内容排；≥1180px 时
  `.doc-table` 可放宽到 `100vw - 380px` 借用右侧空白，窄屏在表内横向滚动（细滚动条）。
- 结构约定：生成器输出 `<div class="doc-table"><table>`，`docs.js` 不再套 `.table-wrap`；
  旧手写页面的 `.table-wrap` 样式保留。
- 想整体放宽/收紧折行阈值，只改 `_PROSE_CELL_UNITS`。

## 文档目录的收起/展开

- >1024px：左栏是固定栏，栏头有「收起目录」按钮，收起后正文自己吃满（1440 下 818→1113px），
  工具条里出现「目录」按钮可再展开；状态存在 `localStorage: isl:docs-nav-collapsed`。
- ≤1024px：左栏变抽屉，工具条「目录」按钮开、遮罩/关闭按钮关，与收起状态互不影响。
- 相关选择器：`[data-sidebar-collapse]`、`[data-sidebar-toggle]`、`.docs-shell.is-nav-collapsed`。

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

1. 复制 `tools/site/products/simplesensorsync.json` 为新 `tools/site/products/<id>.json`，改 `id` / `name` / `outDir` /
   `pages` 元数据与 `footer.columns`（页头页脚不用管，渲染器会给）；
2. 复制 `tools/site/pages/simplesensorsync/` 为新 `tools/site/pages/<id>/`，替换正文与数据；
3. `python3 tools/build_site.py` 生成 `products/<id>/` 下的 HTML（清单 id 就是正文目录名）；
4. 复用 `base.css` 的令牌与组件，不要另起视觉风格；
5. 在首页 `index.html` 的产品区新增卡片（正文片段：`tools/site/pages/_home/index.html`），并在首页清单
   `tools/site/products/_home.json` 的页脚列里补上入口，再跑一次脚本；
6. 若新产品也有 wiki 文档，改 `tools/build_docs.py` 顶部的文档注册表（slug / 分组 / 中英标题 / 源文件）后重新生成；
7. 还没有实拍图与规格、只想先把入口摆出来的产品，照 `products/simplesensorsync-v5/` 的四页占位写（见下一节）。

## 约定

- 不引入任何 CDN 或运行时框架，样式与脚本全部本地化。
- 多语言：静态文案用 `<span class="i18n-zh">…</span><span class="i18n-en">…</span>`，由 `html[data-lang]` 控制显示；文档内容按语言从数据文件加载。
- 主题：`html[data-theme="dark|light"]`，默认跟随系统，选择记录在 `localStorage`（`isl.theme`、`isl.lang`）。
- 动效尊重 `prefers-reduced-motion`。
- **固件版本切换只有一套实现**：`base.css` 里的 `.fw-switch`（`__label / __seg / __btn / __tag`，紧凑版 `.fw-switch--mini`）。文档页侧栏、文档页移动端工具条与配置工具版本条都用它，只有外壳不同（`.docs-fwbar` / `.docs-fwmini` / `.version-bar`）。JS 只负责切换 `.is-active` 与 `aria-pressed`，两页都是（`docs.js`、`studio-shell.js` 同时设这两个），样式都认这两种状态。
- 版本字段一律对外写全名 **V4-2026 / V4-2027**（侧栏迷你按钮也是，不再缩写成 `2026`）；固件内部代号 `new_core_rtk_v1.1` 只出现在源码注释与本 README，界面文案、面板副标题、日志行、报文对照标题都不出现。
- **文档按固件分版本**：V4-2026 与 V4-2027 的配置键完全不同，两版文档各自独立。`index.json` 里每篇都有 `fw`（适用版本数组）与可选 `pair`（另一版本的同主题文档）；文档页用 `?fw=2026|2027` 切换（缺省 2026，与既有的收录链接一致），切换只换目录与正文，不换页面。目录、上/下一篇、搜索结果都按当前版本过滤；点开另一版本的结果会自动切过去。当前版本不适用的文档（例如在 2027 模式下打开 `internals`）会显示提示条并给出对应版本入口。
- V4-2027 的两篇文档源不在 wiki 里，而是仓库内的 `tools/fw2027/*.md`（`firmware.zh/en.md`、`protocol.zh/en.md`），注册表用 `"dir": "tools/fw2027"` 指向它们——内容依据 `MultiSensorDataDistributionSystem/ardunio/new_core_rtk_v1.1` 的源码与 `tools/V4New.html` 的协议表整理，改固件行为时两处要一起更新。新增文档时记得同时写 `fw`，否则默认只算 V4-2026。
- 文档内容以 wiki 为源，**站点侧要删/改的地方写进 `tools/build_docs.py`**，不要只手改 JSON（下次生成会被覆盖）：删小节用 `_DROP_SECTIONS`（按标题 id，连标题带紧随的列表/表格一起删，toc 与 `search.json` 同步少掉），旧域名改写用 `_TOOL_PAGE_HOSTS` / `_TOOL_LINK_TEXT`。**站点不对外链出 GitHub Wiki**：页面本身（首页 / 产品页 / 文档页 / 配置工具页的页脚「资源」、文档页侧栏、产品页下载区）与 `docs.js` 的「在 GitHub 上编辑此页」都已去掉 wiki 入口；正文里指向 wiki 页面的链接由 `_WIKI_ANCHOR_RE` 在生成时拆成纯文字（保留可见文字、去掉 `<a>`），源里未收录的页面（如「外观尺寸」）不会再把外链带回来。
- 每篇文档末尾原本都有一条跨语言跳转（`> 📝 English Page` / `> 📝 中文页面 (Chinese Page)`），由 `drop_language_switcher()` 在生成时连同前面的 `<hr>` 一起删掉——站点右上角已有语言切换，不需要重复入口；正文里的引用块（`<blockquote>`）不受影响，匹配只认「末尾且不含嵌套引用」的那一个。
- 文档图片全部本地化到 `assets/img/wiki/`（含 `width`/`height`，避免布局抖动）；文档正文允许长 URL 折行，窄屏不横向溢出。
- 中文排版约定：正文行宽按语种分开定（中文 `--docs-content-w: 728px` @17px ≈ 35 字/行；英文 686px @16.5px ≈ 70 字符/行）；`body` 上开 `text-autospace: normal`（中英/中数自动留 1/8 em 间隙，代码块内用 `no-autospace` 保持对齐）；正文用 `overflow-wrap: break-word` 而不是 `anywhere`（后者会让「，」「。」被挤到行首），长 URL 由 `.doc-body a` 单独放开；段末孤字行用 `text-wrap: pretty` 抑制。wiki 源里连写的「！！！」属于源数据问题，由 `build_docs.py` 的 `normalize_prose()` 在生成时收干净（代码块内不动）。源里还有三类「该换行没换」的写法，也由生成器兜住：表格紧贴上一段（`preprocess_markdown()` 补空行，否则整张表退化成竖线文字）；引导句与配图写在同一段（`restructure_paragraphs()` 拆成文字段 + `doc-figure`，图独占一行）；`<p>` 套 `<p>`（同函数解嵌套）。正文里的裸 URL 由 `autolink_bare_urls()` 补成链接。表格外壳类名是 `.doc-table`，`docs.css` 里与早期的 `.table-wrap` 共用同一套外观。
- 产品页「支持设备」的动图是内联 SVG + CSS 关键帧（`product.css` 里 `.sync-anim` / `.sp-*` / `.dev-*` 图标），不加载图片、不跑 JS：桌面用 960×322 的横版时序图，≤700px 换成 360×486 的竖排版（横版缩到手机上文字会看不清），`prefers-reduced-motion: reduce` 时全部动画停用、结构与连线保留。改图元时两边要一起改，它们共用同一套 `.sp-*` 类。
- 支持设备动图讲的是**时间基准**，不只讲触发沿：GNSS 的 1PPS 定相位、NMEA 的 UTC 定绝对时间（合起来是板卡系统时间），PTP 粗对时（`a`/`b` 两帧往返）把这块时钟对齐上位机。图里的 `PTP` 双向虚线（`.sp-ptp`）与每台设备右侧的时间戳（`.sp-t--ts`）就是这两个要素，改文案时别只写「五路触发来自同一时钟」。
- 面板里的串口波特率 `hint` 只写**接的是什么设备**（`USB Type-C 调试口` / `雷达` / `GPS/RTK`），不写 `→ Serial1（硬件 uart0）` 这类内部接线；硬件串口编号改了不该让用户重记一遍说明。
- 配置工具面板**不写行内 style**：数值状态用 `.status-value`（18px）/ `.small`（14px）/ `.big`（20px），文件选择框用 `.import-file` 隐藏，间距交给组件默认值。两版面板的对应字段字号必须一致（`#statusLastCfg` 都用 `.small`）。
- 产品页共用同一套结构类（`.product-hero / .product-nav / .spec-* / .cap-card / .dev-* / .sw-* / .qs-* / .dl-*`），换产品只换内容与配色变量。
- 配置工具页（`studio.html`）的样式全部限定在 `.studio` 作用域内，避免工具的历史类名（`.card / .section / .title / .status`）与 `base.css` 互相覆盖。
- 缓存：GitHub Pages 给静态资源带 `max-age=600`。**改动 `assets/css/*.css` 或 `assets/js/*.js` 后，把 `tools/site/site.config.json` 的 `assetVersion`（当前 `20261217s`）改成新值再跑 `python3 tools/build_site.py`**——9 个页面里所有 `?v=`（css / js / `data-wiring-data`）会一次换新，否则访客可能十分钟内仍看到旧样式/脚本；文档 JSON 由 `docs.js` 以 `cache: "no-cache"` 协商缓存，且会把自身 `?v=` 透传到数据 URL（bump 一次即可全链路换新），改完刷新即可生效。

## 配置工具（SimpleSensorSync Studio）

`products/simplesensorsync/studio.html` 是整合进站点的网页配置工具，通过浏览器 Web Serial API 读写同步板参数。**两版固件的配置键完全不同，页面顶部用版本开关切换，一套 DOM 只挂载当前版本**：

- 需要桌面版 Chrome / Edge（≥ 89）且页面跑在 `https://` 或 `localhost` 下；无 Web Serial 时页面顶部会给出提示并禁用连接按钮。
- 协议：每行一条 JSON。`{"f":"cfg",...}` 为配置帧（`action:"load"` 读、无 `action` 写），`{"f":"log","l":"INFO","msg":"…"}` 为设备日志。
- V4-2026（SimpleSensorSync 固件）：键为 `hz_cam_1..4` / `cam1_ms..cam4_ms` / `imu2_ms` / `pps_ms`、`uart_0|1|2_baud_rate`、`use_gps|use_pps|imu|mid360`、`version`、`xtal_diff`、`sleep`。
- V4-2027（内部代号 `new_core_rtk_v1.1`，占空比触发；界面上只写 V4-2027）：键改为 `hz_cam_1..4` + `duty_cam_1..4` / `duty_imu_2` / `duty_pps`、`typc / lidar / gps`、`gps_enable / pps_enable / imu_enable / pps_mid360`、`boot_delay`；另带 PTP 粗对时、实时数据面板（节拍 / IMU / GNSS 帧率、触发状态字节）与报文字段对照表。缺键一律「保留原值」，旧键已被固件删除。导出的配置文件按版本命名：`simplesensorsync-v4-2026.json` / `simplesensorsync-v4-2027.json`。
- 结构：`studio.html` 只有外壳（hero + `.version-bar` + `<div data-studio-host>`），两套面板各放在 `<template data-panel="2026|2027">` 里——两版的 DOM id 完全同名，所以**任何时刻只允许存在一个面板**。`assets/js/studio-shell.js` 解析 `?fw=`（缺省 2026），切换时先 `unmount()` 旧模块、清空宿主、克隆模板、再 `mount(root)`，并用 `history.replaceState` 把 `?fw=` 写回地址；面板模块约定为 `window.StudiOS["2026"|"2027"] = { mount(root), unmount() }`，实现在 `studio-v4-2026.js` / `studio-v4-2027.js`。
- 两版面板的标题随版本走：`SimpleSensorSync Studio 2026` / `… 2027`，`studio-shell.js` 同时更新 `document.title`；启动日志行统一为 `SimpleSensorSync Studio <版本> 就绪`。
- 面板内的按钮不用内联 `onclick`：模板里标 `data-act="loadConfig"` 之类，由模块 `mount()` 统一绑定；文案用 `data-en` / `data-en-html` / `data-en-ph` 标注英文，由 shell 的 `applyI18n()` 在挂载与 `isl:lang` 时整体替换（2026 面板沿用站点原有的 `.i18n-zh/.i18n-en` 双 span 方案）。
- 编辑面板时改模板，不要再往 `studio.html` 里写内联脚本；模块内部的运行态（串口、日志、帧率）都在 `mount()` 里复位，切换版本等于一次干净的重新初始化。
- 早期版本把工具托管在 `imaginative-fenglisu-9fcdf0.netlify.app`，该地址已下线；站内所有入口与文档（`firmware` 篇）都指向 `studio.html`，`build_docs.py` 里的 `_TOOL_PAGE_HOSTS` 会把 wiki 源中的旧域名自动改写成站内地址。

## SimpleSensorSync V5（敬请期待）

`products/simplesensorsync-v5/` 是下一代产品 **SimpleSensorSync V5** 的占位目录，四页都是「敬请期待」，没有真实规格：

- **V5 是独立产品，不是 V4 的又一个固件版本**：V4-2026 / V4-2027 是同一块 V4 硬件上的两个软件版本，共用 `products/simplesensorsync/` 的文档与配置工具；V5 是新一代硬件，独立成一条产品线，有自己的 `index.html`（定位 + 发布状态）、`docs.html`（文档占位）、`studio.html`（配置工具占位）。
- **V5 不进文档页的 `?fw=` 开关**：那个开关是 V4 的两个固件版本；V5 用自己的页面。等 V5 真要多篇文档时，再决定是给 `build_docs.py` 的注册表加 product 维度，还是另起一套数据。
- 样式只用 `base.css` 的令牌 + `product.css` 的 `.product-hero / .product-nav` + `v5.css` 的 `.v5-* / .soon`；没有实拍图，首页那张卡片右侧的「V5 / COMING SOON」字标是内联 SVG（`home.css` 的 `.product-card__media--soon` + `.v5-mark__*`），拿到图后照 V4 的 `<picture>` 写法换成 webp 多尺寸 `<img>`。
- 产品编号：V4 = `P-01`，V5 = `P-02`；首页 roadmap 里的在研项顺延为 `P-03`–`P-05`。
- 上线时要改的地方：四页的「敬请期待」文案与按钮（正文片段在 `tools/site/pages/simplesensorsync-v5/`）、首页卡片与
  `tools/site/products/simplesensorsync-v5.json` 的页脚列（改完跑 `tools/build_site.py`）、`v5.css`（可并回 `product.css`），
  以及 `tools/audit.mjs` 的 `pages` 列表里那几条 V5 用例。

## 部署

推送到 `main` 分支，GitHub Pages 直接发布根目录（已包含 `.nojekyll`，避免 Jekyll 处理下划线开头的路径）。
