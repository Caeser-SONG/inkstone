# 墨舟 · 纯白版第三轮体验设计说明

> 对象：纯白单主题（`src/white.css` / `src/App.tsx`，HEAD `0690707`，分支 `Caeser-SONG/white-only`）  
> 本轮交付：**只出设计说明与可交互设计稿，不改任何现有代码、配置或依赖**。  
> 交付物：`docs/white-ui-round3.md`（本文）、`design/round3.html`（离线单文件可交互设计稿）、`design/round3-qa/`（验证脚本、日志与截图）。

## 0. 一句话定位与本轮范围

**一句话定位**：在不改变纯白单主题气质与既有写作主路径的前提下，用四处克制、可验证的界面修订，把「新建章节」「编辑区边界」「文本光标」「排版调整」从“隐藏/默认/割裂”变成“看得见、点得到、跟得上”。

**本轮范围与边界**

- 只出设计说明 + 可交互设计稿 + 离线验证；**不修改 `src/`、配置文件、依赖，不提交、不推送、不切分支**。所有工程改动点仅作为交接建议列出。
- 保留项清单（设计稿中全部保留并还原）：
  - macOS 桌面布局：左上作品入口、右上三键胶囊（搜索 / 批注 / 专注，**形态与位置不动**）、居中正文、左下「更多」、底部悬浮胶囊；
  - 悬浮工具组、底部圆点章节导航、章节目录浮层、按住圆点预览、方向键 / 首尾键规则、底栏自动淡出与唤回；
  - 搜索、批注、专注、版本历史 / 导出 / 码字会话 / 人物 / 故事线 / 设置等入口与浮层心智（设计稿以示意浮层承载搜索/批注与互斥关系）；
  - 纯白 token：画布 `#FFFFFF`、正文 `--ink/--body #1D1D1F`、强调蓝 `--accent/--current #0066CC`、`--muted #56565C`、`--emphasis #3B3B40`、`--tint #EDEDF0`、`--edge #D3D3D8`、`--hover #EEEEF0`、`--glass/--panel #FFFFFF`、`--work-hover #F3F3F5`、`--focus #62626B` / `--ring`、`--float` 等（与 `src/white.css` 顶部一致，单一主题，无主题切换）；
  - 现有排版设置项与取值范围、默认值与按作品保存：每行字数 30–80（默认 38）、字号 15–20px（默认 18）、行距 1.60 / 1.84 / 2.05（默认 1.84）、字体 系统 / 宋体 / 黑体 / 楷体（默认系统），存储键 `inkstone.project.<id>.typography` 不变，`computeManuscriptWidth = ceil(N × fontSize × 1.017)` 不变；
  - 现有交互逻辑：新章撤销（新章未写正文时可撤销，写正文后拒绝并提示）、标题内联编辑与输入法组合期保护、滚动标题收拢、`⌘S` / `⌘⇧E` / `⌘/` 等既有快捷键。

---

## 1. 问题一：新建章节看不出是新建

### 问题

底部圆点轨道末尾只有一个 28×37 的光秃「＋」图标按钮（`.add-chapter-btn`），视觉上像轨道的一部分，容易被读成“下一个圆点 / 滚动箭头 / 装饰”；新建后只是多了一个圆点、当前章切换，标题仍显示“未命名章节”且不进入编辑态，用户不知道“新建”落在了哪里、下一步该做什么。

### 设计意图

把“章节列表”和“新建动作”在形态上分开：圆点仍是章节，胶囊是动作；新建立即给出可见落点（新圆点成为当前章 + 标题进入编辑态），并保留现有撤销与全部导航习惯。

### 具体方案

#### 1.1 位置与形态

| 项 | 规格 |
|---|---|
| 位置 | 仍在 `.track` 圆点序列之后、不离开底栏（章节圆按钮 → 圆点轨道 → 分隔线 → 胶囊 → 进度百分比） |
| 分隔线 `.add-chapter-sep` | `1px × 16px`，背景 `var(--edge)`，左右各留 8px 间距（track 既有 `gap: 4px` + 竖线 `margin: 0 4px`） |
| 胶囊 `.add-chapter-pill` | 高 `30px`；左右 padding `8px / 10px`；圆角 `999px`；白 / 透明底（`background: transparent`）；`1px solid transparent` 边框；`flex: none; white-space: nowrap` |
| 内部 | 左侧 13px 加号图标（`WhiteIcon add`，同 stroke 1.65）+ 文字「新章」：`12px / 字重 650 / letter-spacing .02em`，图标与文字间距 `5px` |
| 默认颜色 | 文字 `var(--muted)`（#56565C），透明底 |
| 层级 | `position: relative; z-index: 1`，压在 `.track:before` 轨道线上方，不被轨道线穿过 |
| 语义与提示 | `aria-label="新建下一章"`；`title="新建下一章（接在第 N 章之后）· ⌘⇧N"`，N 为当前作品章节总数（新建后实时更新） |
| 章节目录浮层 | 底部 `.add-chapter-row` 文案由「添加章节」统一改为「新建下一章」，`data-ux="add-chapter"` 与行为不变 |

> 不用实心蓝按钮：强调蓝 `#0066CC` 只留给当前章圆点 / 选区 / 自绘光标 / 主操作，胶囊保持安静。

#### 1.2 交互状态

| 状态 | 表现 |
|---|---|
| 默认 | 透明底，`--muted` 字；高度 30px，垂直居中于 43px 轨道 |
| hover | 底色 `var(--hover)`（#EEEEF0），文字 `var(--emphasis)`（#3B3B40） |
| `aria-expanded="true"` | 同 hover 底色与文字（为将来可能的弹出菜单预留；当前新建动作不展开） |
| active / pressed | 继承全局 `button:active` 并收为 `scale(.96)`，轻按有反馈 |
| focus-visible | 现有 `--ring`（`0 0 0 2px var(--focus)` 钴蓝焦点环） |
| 禁用 | 本动作不设禁用态（不限制章节数）；若未来加作品章节上限，用 `opacity .36` + `pointer-events: none`，不引入新色 |
| 窄窗 / 窄容器 | 900×640 下不换行、不挤压圆点、轨道无溢出；底栏容器宽度 `< 420px`（`@container (max-width: 420px)`，容器为 `.deck`）时隐藏文字，只保留 30×30 圆形图标态，仍保留 `aria-label="新建下一章"` 与 `title` |
| 专注态 | 底栏整体隐藏（现状不变），`⌘⇧N` 仍可在非组合输入时直接新建 |
| 底栏淡出 / 唤回 | 规则完全不变：输入 / 滚动后底栏 `data-collapsed="true"` 淡出，悬停底栏、键盘聚焦或停笔 / 停滚后唤回；胶囊随底栏一起出现 |

#### 1.3 新建反馈与落点

1. **点击 / Enter / Space / `⌘⇧N`** 触发 `createNewChapter()`（非输入法组合期，`isComposing / keyCode 229` 保护）。
2. 新章立即成为当前章：轨道上原当前章的蓝色胶囊回收为圆点，新章成为强调蓝胶囊（`--current` 底、`--on-current` 字），带序号 `07` 与章名标签。
3. **自动进入标题编辑态**：`chapter-title-input` 立即聚焦并全选文案「新章节」（`placeholder="新章节"` 作为兜底），`h1` 同时隐藏；直接键入即可覆盖，`Enter` 提交并回到正文，`Esc` 取消编辑并保留「未命名章节」（现有标题编辑的取消语义），失焦提交。
4. **反馈提示**：byline 变为 `0 字`，章节眉题变为 `第 7 章`；底部出现现有轻提示「已新建章节 · 撤销」（约 9 秒后可撤销）；写入正文后撤销被拒并提示「新章已有内容，无法撤销新建章节。」（沿用现有撤销逻辑）；撤销后回到原章节、原光标与滚动位置。
5. **快捷键 `⌘⇧N`**：非组合输入时直接新建下一章；输入法组合期、`compositionstart` 后不抢快捷键。标题编辑中同样可用。
6. **点击胶囊自身**不触发轨道拖拽预览；按住圆点滑动预览、点选跳章、方向键在圆点与胶囊间移动、`Home/End`、`Esc` 回到正文等规则不变；光标到胶囊时 `ArrowLeft` 回到最后一个章节圆点，从最后一个圆点 `ArrowRight` 到胶囊。

### 与纯白 token 及现有组件的关系

- 不新增颜色 token；全部复用 `--muted / --hover / --emphasis / --edge / --ring`。
- 右上三键胶囊、章节目录入口按钮、当前章选中样式（`--current` 底 + `--on-current` 字）均不改。
- 新章默认标题仍是「未命名章节」（`TitleEditing` 草稿为「新章节」），不影响现有 `Chapter.title` / `SavedChapter.title` / 版本记录标题同步逻辑。

### 工程实现建议（本轮不改）

- `src/white.css`：将 `.add-chapter-btn` 规则替换为 `.add-chapter-sep` + `.add-chapter-pill`（保留 `.add-chapter-btn` 作为兼容别名时可同时命中，便于渐进迁移）；`.deck` 增加 `container-type: inline-size`；增加 `@container (max-width: 420px)` 规则。
- `src/App.tsx`：
  - `.track` 渲染末尾：圆点后插入 `<span className="add-chapter-sep" aria-hidden="true" />` 与 `<button className="add-chapter-pill" …>`；
  - `handleTrackKeyDown`（HEAD 约 L1737）选择器由 `.add-chapter-btn` 改为 `.add-chapter-btn, .add-chapter-pill`，`aria-label` / `title` 按当前章节数生成；
  - `createNewChapter()`（HEAD 约 L909）：`setTitleEditing(true)`、`setTitleDraft("新章节")` 后在 `requestAnimationFrame` 中 `titleInputRef.current?.focus(); titleInputRef.current?.select()`；`titleInput` 增加 `placeholder="新章节"`；注意现有 `commitTitleEdit` 对空标题拒绝并保留原标题，需要按“空值回落未命名章节”调整；
  - 全局快捷键（HEAD 约 L2140–2230）增加 `(metaKey||ctrlKey) && shiftKey && code === "KeyN"` 分支，并确保在 `composingRef` / `isComposing` / `keyCode === 229` 之后才响应；
  - 章节目录 `.add-chapter-row`（HEAD 约 L2509）文案改为「新建下一章」。
- 撤销提示文案可统一为「已新建章节 · 撤销」（现状为「已新建第 N 章」；文案统一不影响逻辑）。

### 验收要点

- 默认态胶囊为带文字的「＋ 新章」，高 30px、圆角 999px、透明底、`--muted` 字，左侧有 1px × 16px `--edge` 竖分隔线且与圆点 / 胶囊各距 8px；无实心蓝底。
- hover / focus-visible / active / 窄容器 / 专注态表现符合上表；900×640 不换行、不挤出轨道；容器 `< 420px` 仅保留图标 + `aria-label`。
- 鼠标点击、键盘 Tab 聚焦后 Enter / Space、`⌘⇧N` 均可新建；组合输入期不响应；新章成为当前蓝胶囊且标题输入框聚焦全选「新章节」；byline 0 字、toast「已新建章节 / 撤销」可见；撤销可用，写入正文后撤销被拒并提示；撤销后恢复原章节与原光标 / 滚动位置。
- 章节目录底部按钮为「新建下一章」；全页不再出现「添加章节」。
- 底栏淡出 / 唤回、圆点预览、方向键规则回归通过；右上三键胶囊、章节目录入口按钮、当前章样式无变化。

---

## 2. 问题二：看不出哪里是编辑区

### 问题

正文在 `#FFFFFF` 画布上全宽排布、无任何可见边界：短章 / 空白章时页面大片纯白，作者分不清“哪里是纸、哪里是画布、写完的区域到哪里”；同时标题、byline、正文都像直接漂浮在窗口里。

### 设计意图

**不做灰底、不改画布 `#FFFFFF`**，而是加一张克制的「纸页」边界：让整块写作内容像一张白纸浮在白上。默认即显示，不靠 hover 提示；输入与滚动时不闪烁、不移动。

### 具体方案

#### 2.1 纸页 `.sheet`（内容层）

| 项 | 桌面（> 1000px） | 窄窗（≤ 1000px，含 900×640） |
|---|---|---|
| 承载内容 | 第 N 章眉题（`.meta-row`）+ 标题（`h1` / `.chapter-title-input`）+ byline + 正文 `textarea#writer` | 同左 |
| 宽度 | `min(100%, calc(var(--manuscript-width) + 128px))` | `min(100%, calc(var(--manuscript-width) + 56px))` |
| 背景 | `#FFFFFF` | `#FFFFFF` |
| 圆角 | `28px` | `22px` |
| 描边 | 1px，色值 `color-mix(in srgb, var(--edge) 55%, transparent)`（约 `#E7E7EA`） | 同左 |
| 投影 | `0 1px 2px rgba(0,0,0,.03), 0 14px 36px rgba(0,0,0,.045)` | 同左 |
| 内边距 | 上 `52px` / 左右 `64px` / 下 `96px` | 上 `36px` / 左右 `28px` / 下 `92px` |
| 最小高度 | `min(78vh, 860px)`（1440×900 为 702px，空白章也能看出写字区域） | 同左（900×640 为 499px） |
| 正文列 | 纸页内容盒宽度**严格等于** `--manuscript-width`（默认 696px），不改每行字数计算 | 900×640 时 752 − 56 = 696px，同样严格等于 |
| 高度增长 | 随正文内容自然增高（textarea 仍自动撑高，不是内部滚动框） | 同左 |
| 层级 | 内容层，位于底栏 / Aa 浮钮 / 排版浮层 / 搜索 / 批注 / 标题收拢等之下 | 同左 |

> **描边实现说明**：`1px solid` 边框会占用 2px 内容宽度，使正文列变成 694px，破坏“正文列严格等于 `--manuscript-width`”。设计稿与推荐实现用 `box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--edge) 55%, transparent), …` 绘制视觉完全一致的 1px 内描边（不占布局宽度，圆角自动贴合，可随投影一起过渡 / 关闭）；若工程上坚持写 `border: 1px solid …`，需把左右内边距写为 `63px`（窄窗 `27px`）抵消边框，视觉结果一致。

#### 2.2 外层与滚动

- `.viewport` 仍为唯一滚动容器（外层滚动、overscroll 抑制、顶部 54px / 底部 105px 的渐隐蒙版与细滚动条不变），滚动条与底栏悬浮关系不变，正文最后一行仍可点击、可选中。
- `.manuscript` 变为纸页外容器：`width: min(100%, calc(var(--manuscript-width) + 128px))`，`margin: 0 auto`，`padding: 125px 0 142px`（短屏 `96px / 115px`，专注态底部 `55px` 不变）。
- `.viewport` 左右留白仍以 `clamp(8px, calc((100vw - var(--manuscript-width)) / 2), var(--edge-space))` 自适应，纸页在 1440×900、1280×800、900×640 均不横向溢出。
- 左上作品入口与右上三键胶囊留在纸页之外的画布四角（`position: absolute; z-index: 4`），不进入纸页。

#### 2.3 交互状态

| 状态 | 表现 |
|---|---|
| 默认 | 白底 + 1px 极淡描边 + 柔和投影，常显（不依赖 hover） |
| hover | 无变化（纸页不响应 hover，保持安静） |
| `:focus-within`（正文或标题聚焦） | 不换蓝边、不改描边色，只把投影略微加深一档：`0 1px 2px rgba(0,0,0,.035), 0 18px 44px rgba(0,0,0,.06)` |
| 输入 / 滚动 | 纸页位置与投影不闪烁、不位移；标题收拢（`is-compact`）只改变标题字号与上下间距，纸页边界不跳动 |
| 章节切换 / 新建 / 空白章 | 纸页高度按最小高度与内容高度自适应（空白章仍保留纸页与写字区域），切换时不闪烁 |
| 专注态 | `.white-app.focus .sheet` 隐藏描边与投影（`box-shadow: none`），回到无边界沉浸排版；保留内边距，文字不横向位移；退出即恢复 |
| 窄窗 ≤ 1000px | 内边距收为 `36 / 28 / 92`，圆角 `22px`，宽度公式 `+ 56px`，不横向溢出 |
| 禁用 | 不适用（纸页为内容容器） |
| 浮层关系 | 纸页与底栏、Aa 浮钮、排版浮层、搜索 / 批注浮层、章节目录、toast 的层级不冲突：纸页只负责内容层的界定，所有浮层仍在其上方；底栏淡出 / 唤回、文末最后一行可点击规则不变 |

### 与纯白 token 及现有组件的关系

- 画布 `--canvas` 仍是 `#FFFFFF`；纸页本身也是 `#FFFFFF`，层次只靠 `--edge` 55% 描边 + 极柔投影，不引入灰色底、不新增 token。
- 纸页只是把现有 `.meta-row` / `h1` / `.byline` / `textarea#writer` 包进一层白底容器，**textarea 的 DOM 结构、类名、输入 / 选区 / 输入法 / 无障碍行为不变**；`--manuscript-width`、`--body-font-size`、`--body-line-height`、`--body-font-family`、`--body-letter-spacing` 的生效关系不变。
- 滚动收拢标题、章节切换、标题编辑焦点样式（`.chapter-title-input:focus` 无 box-shadow）等既有行为不冲突。

### 工程实现建议（本轮不改）

- `src/App.tsx`：在 `<article className="manuscript">` 内新增 `<div className="sheet">`，把 `.meta-row`、标题（`h1` / `input#chapter-name`）、`.byline`、`textarea#writer` 整体包入；纸页外不增加新的滚动容器。
- `src/white.css`：
  - 调整 `.manuscript`（HEAD 约 L259、L1820、L1890 及媒体查询）为外容器宽度公式；
  - 新增 `.sheet` 样式、`:focus-within` 投影加深、`@media (max-width: 1000px)` 窄窗内边距 / 圆角 / 宽度；
  - 专注态增加 `.white-app.focus .sheet { box-shadow: none !important; transition: none; }`；
  - 若使用真实 `border`，同步将窄窗 / 桌面左右 padding 各减 1px。
- 注意 `@media (max-height: 750px)` 下 `.manuscript` 的 `padding-top / padding-bottom` 与 `.writer` 的字号来源顺序（字号仍以变量 `--body-font-size` 为准，不被短屏覆盖）。

### 验收要点

- `body`、`.white-app`、`.sheet` 均为 `#FFFFFF`；纸页描边为 1px 极淡 `color-mix(--edge 55%)`，投影双层且默认常显；`focus-within` 不出现蓝边，仅投影加深。
- 1440×900：纸页宽 824px = 696 + 128，正文列 696px；内边距 52/64/96，圆角 28px，最小高度 702px；无横向溢出。
- 1280×800：纸页 824 / 正文 696，无横向溢出。
- 900×640：纸页 752 = 696 + 56，正文 696；内边距 36/28/92，圆角 22px；无横向溢出。
- 修改每行字数 / 字号时纸页外宽随 `--manuscript-width + 128px` 联动，正文列严格等于 `--manuscript-width`；空白章仍显示纸页与写字区域。
- 专注态描边 / 投影完全隐藏且退出恢复；底栏、标题收拢、浮层层级与文末点击规则回归通过。

---

## 3. 问题三：光标大小与文字大小不一致

### 问题

`textarea.writer` 使用浏览器原生 caret，只设置了 `caret-color: var(--accent)`。在 Chromium / WKWebView 下原生 caret 的高度等于**行盒高度**（18px 字号 / 1.84 行距 = 33.12px），粗细由浏览器决定（约 1px），与 18px 字的 em 盒明显割裂：光标像一根贯穿行距的细竖线，而不是贴着文字的一块“墨”。

### 设计意图

用一层**自绘文本光标（caret overlay）**精确控制尺寸，让光标跟随字号、行距与字体变化，始终只用强调蓝 `#0066CC`；同时完全保留 textarea 的原生编辑、输入法、选区与无障碍能力。

### 具体方案

#### 3.1 尺寸规则

- **正文光标（`.caret`）**
  - 宽：固定 **2px**（15–20px 字号区间内不随字号变化），`border-radius: 1px`；
  - 高：**1.2em**（`1.2 × fontSize`）；
  - 垂直位置：
    `top = 行盒顶 + (lineHeight × fontSize − 1.2 × fontSize) / 2`
    即垂直居中于该行文字的 em 盒，而不是撑满行盒；
  - 颜色：`var(--accent)`（#0066CC），`pointer-events: none`。
- **标题编辑态光标（`.title-caret`，对应 `.chapter-title-input`，字号 43–72px）**
  - 宽：**3px**，`border-radius: 1.5px`，同为 `var(--accent)`；
  - 高：**1.08em**（72px 字号 → 77.76px；43px → 46.44px）；
  - 位置：同样垂直居中于标题行盒：`top = 行盒顶 + (lineHeight × fontSize − 1.08 × fontSize) / 2`；标题行高 1.07，故相对行盒顶约 `−0.005 × fontSize`（72px 时约 −0.36px），视觉上与标题上沿几乎齐平，略高出一点是预期。

**字号 / 行距尺寸表（正文）**

| 字号 | 行距 | 行盒高（lineHeight × fontSize） | 光标宽 | 光标高（1.2em） | 行盒内顶部偏移 |
|---|---|---|---|---|---|
| 15px | 1.84（默认） | 27.6px | 2px | **18px** | `(27.6 − 18) / 2 = 4.8px` |
| **18px（默认）** | 1.84（默认） | 33.12px | 2px | **21.6px** | `(33.12 − 21.6) / 2 = 5.76px` |
| 20px | 1.84（默认） | 36.8px | 2px | **24px** | `(36.8 − 24) / 2 = 6.4px` |
| 18px | 1.60（紧凑） | 28.8px | 2px | **21.6px** | `(28.8 − 21.6) / 2 = 3.6px` |
| 18px | 2.05（舒展） | 36.9px | 2px | **21.6px** | `(36.9 − 21.6) / 2 = 7.65px` |

**标题光标示例**

| 标题字号 | 行盒高（1.07） | 光标宽 | 光标高（1.08em） | 顶部偏移 |
|---|---|---|---|---|
| 72px（1440 桌面） | 77.04px | 3px | 77.76px | −0.36px |
| 43px（最小值） | 46.01px | 3px | 46.44px | −0.215px |

#### 3.2 显示、常亮与闪烁规则

| 状态 | 行为 |
|---|---|
| 默认可见条件 | textarea 聚焦（`document.activeElement === editor`）且窗口聚焦、选区折叠（`selectionStart === selectionEnd`）且非输入法组合期 |
| 刚输入 / 点击 / 方向键后 | 常亮 **600ms**（`.is-solid`，`animation: none; opacity: 1`），每次按键 / 输入 / 点击都会重置 600ms 计时 |
| 常亮结束后 | 以 **1.06s** 周期闪烁：前约 **55%**（≈583ms）可见、后约 **45%**（≈477ms）隐藏（`caret-blink` 关键帧硬切，`opacity 1 → 0`） |
| 选区非折叠 | 隐藏覆盖层，只显示原生选区高亮（`::selection` 使用 `--selection-bg / --selection-text` 不变） |
| textarea 未聚焦 / 失焦 | 隐藏 |
| 窗口失焦 | 隐藏；窗口重新聚焦且编辑器仍有焦点时恢复 |
| 滚动 / 布局变化 | 位置实时重算（同步跟随，不改变 textarea 布局、不引起正文跳动） |
| `prefers-reduced-motion: reduce` | 不闪烁、常亮（`animation: none; opacity: 1`） |
| 输入法组合期 | 组合期间隐藏或保持静态由工程实现二选一（推荐组合期隐藏覆盖层，避免与系统候选窗 / 下划线重叠；组合结束后恢复常亮）；`compositionstart` 之后不抢 `⌘⇧P` / `⌘⇧N` 等快捷键 |
| 标题编辑态 | 同一套规则：宽 3px、高 1.08em、圆角 1.5px、`--accent`；自动全选「新章节」时选区非折叠 → 覆盖层隐藏，由选区高亮承担反馈；折叠后显示 |
| 专注态 | 光标保留（专注态只隐藏纸页描边 / 投影与外围控件） |
| 降级（无法绘制覆盖层时） | 保留原生 caret 并设 `caret-color: var(--accent)`，在无法绘制覆盖层的环境接受原生高度与粗细；覆盖层测量失败 / 非浏览器环境不启用透明化 |

#### 3.3 为什么不用原生 caret + 降级方案

- Chromium / WKWebView 没有暴露原生 caret 的宽、高、圆角或闪烁节奏 API；`caret-color` 之外**无法可靠控制粗细**，原生高度等于行盒高度（默认 33.12px），与 18px 字号割裂。即便通过 `line-height` 压缩行距来缩短原生光标，也会破坏正文排版本身，不可取。
- 因此推荐“**原生 textarea + 隐藏原生 caret + 自绘覆盖层**”：
  - 隐藏原生 caret 用 `caret-color: transparent`（**不是** `outline`、也**不是** `opacity`、不改 `::selection`）；textarea 仍保留原生输入、选区、撤销、输入法、拼写与无障碍语义；
  - 覆盖层 `.caret` 为 `position: fixed`（原型）或纸页内绝对定位（推荐实现），`pointer-events: none; z-index` 低于浮层、高于正文；
  - **降级方案**：能力检测失败 / 关闭脚本 / 不支持 overlay 测量时，不给 `#writer` 与 `.chapter-title-input` 设 `caret-color: transparent`，保留原生 caret 并设 `caret-color: var(--accent)`，可接受原生外观；标题输入框仍保持无焦点环（现有规则）。

#### 3.4 工程实现建议（本轮不改）

1. **复用并扩展现有镜像测量**：`App.tsx` 已有 `markerPoint(offset)`（HEAD 约 L401）用隐藏镜像 div（同 `clientWidth`、`white-space: pre-wrap`、`overflow-wrap: break-word`、`font`、`letterSpacing`、`lineHeight`、`tabSize`）加 `\u200b` 标记测量光标位置，用于底栏自动收起。建议扩展为 `measureCaretRect(editor, offset)`：
   - 镜像样式需与 textarea 完全一致：`font-family / font-size / font-weight / font-style / line-height / letter-spacing / tab-size / width: editor.clientWidth / white-space: pre-wrap / overflow-wrap: break-word / padding: 0 / border: 0 / box-sizing: border-box`；
   - 镜像内容 = `value.slice(0, offset)` + 标记 `<span>` + `value.slice(offset)`（保留后缀以保证自动换行与真实 textarea 一致）；
   - 标记 span 用 `display: inline-block; width: 0; height: <lineHeight>px; vertical-align: top`：其 `getBoundingClientRect()` 的 `left/top` 直接给出光标所在行的行盒顶与 x（相对镜像左上角），再叠加 textarea 的 `getBoundingClientRect()` 得到视口坐标；
   - 返回 `{ x, y, lineHeight, fontSize }`，`top = y + (lineHeight − 1.2 × fontSize) / 2`，`height = 1.2 × fontSize`；镜像节点可复用，不必每次创建销毁，但需在每次 `input / select / 字号 / 行距 / 字体 / 列宽变化 / scroll / resize` 后重算；用 `requestAnimationFrame` 合并高频更新，输入大章时仅在编辑器聚焦时测量。
   - 原型已验证该标记法与文本前缀宽度误差 < 0.5px、跨行后 y 精确落在第二行行盒内。
2. **标题光标测量**：`titleInput` 为单行 input，可用同字体 / 字重 / 字距的隐藏 span 测 `value.slice(0, selectionStart)` 宽度，`x = inputRect.left − input.scrollLeft + spanWidth`，`y = inputRect.top + (lineHeight − 1.08 × fontSize) / 2`；对输入框 `caret-color: transparent`。
3. **事件与计时器**：`focus / blur / input / select / click / keyup / selectionchange / compositionstart / compositionend / scroll(viewport) / resize / window blur / window focus`，以及字号 / 行距 / 字体变更后的重绘；用 600ms 计时器控制 `.is-solid`，清空 / 重置逻辑与原型一致；`prefers-reduced-motion` 由 CSS 媒体查询兜底。
4. **定位方式**：原型用 `position: fixed` 覆盖层 + `viewport scroll` 同步；工程实现建议把覆盖层放进 `.sheet` 内绝对定位（坐标减去 sheet 文档偏移），随外层文档滚动自动跟随，不进入 textarea 布局流；z-index 低于 top tools / deck / type-popover / panels / toast。
5. **兼容**：textarea 与镜像都使用相同字体栈（`--body-font-family`），字体切换后需重算；`white-space: pre-wrap` 下末尾换行 / 空行处标记可能落到下一行起点，与浏览器原生行为一致即可；“末尾刚好满行”边界可通过 QA 样张人工复核。

### 验收要点

- `#writer`（与标题输入态）计算样式 `caret-color: rgba(0,0,0,0)`；覆盖层只使用 `--accent`。
- 18px / 1.84：光标 2px × 21.6px、圆角 1px，顶部相对 33.12px 行盒偏移 5.76px；15px → 18px、20px → 24px；行距 1.60（28.8px）时仍为 21.6px 且偏移 3.6px。
- 光标 x / y 与镜像（及独立文本前缀宽度）对齐，误差 < 0.5px；换行后落到下一行并保持居中。
- 输入后 600ms 内常亮（`animation: none`、`opacity: 1`）；600ms 后 `caret-blink` 1.06s 周期，采样期内可见与隐藏交替；选区非折叠、失焦、窗口失焦均隐藏；选区折叠 / 重新聚焦恢复。
- `prefers-reduced-motion: reduce` 下不闪烁、持续 `opacity: 1`。
- 标题编辑态：3px × 1.08em、圆角 1.5px、`--accent`；全选时隐藏，折叠后显示。
- 纯白 token 不变，选区颜色与 `::selection` 不变；textarea 原生输入 / 选区 / 输入法 / 无障碍行为不变。

---

## 4. 问题四：每行字数 / 字号滑块埋在「更多」里

### 问题

排版设置（每行字数、字号、行距、字体）目前藏在左下「更多 → 排版…（⌘⇧P）」的居中 520px 模态 `TypographyModal` 里：写作时想微调每行字数或字号，需要离开正文、打开菜单、再打开大弹窗，且弹窗遮住正文，无法边调边看。

### 设计意图

让排版调整“随手可调、即时可见、不离开正文”：从「更多」菜单移除「排版…」，在纸页右缘放一个常驻但克制的「Aa」浮钮，点开锚定式排版浮层（popover），所有调整实时作用于正文与纸页宽度；`⌘⇧P` 仍作为开关快捷键。

### 具体方案

#### 4.1 入口：「Aa」排版浮钮 `.type-anchor`

| 项 | 规格 |
|---|---|
| 形态 | 36px 圆形按钮；白底 `var(--glass)`；`1px solid var(--edge)`；投影 `var(--float)`；文字「Aa」`13px / 字重 650`，字色 `var(--muted)` |
| 位置（桌面 > 1000px） | 骑在纸页右边缘：按钮中心对齐纸页右缘（一半在纸页外画布、一半在纸页上）；`left = clamp(12px, sheetRect.right − 18px, 100vw − 48px)`；纵向约 38% 视口高（`top: calc(38vh − 18px)`） |
| 位置（≤ 1000px，含 900×640） | 自动贴到视口右侧 **10px**（`right: 10px; left: auto`） |
| 层级 | `z-index: 9`（高于纸页与底栏，低于排版浮层 20 与 toast 30） |
| 默认 | `--glass` 底、`--edge` 边、`--muted` 字、`--float` 投影（低对比但常驻） |
| hover | 字色 `--emphasis`、底色 `--panel` |
| focus-visible | 字色 `--emphasis`、底色 `--panel`、焦点环 `var(--ring)` |
| 打开（`aria-expanded="true"`） | 字色 `--emphasis`、底色 `--panel`、`box-shadow: var(--ring)` |
| active | 继承全局并 `scale(.95)` |
| 输入 / 滚动时 | 可与底栏一样进入“安静”态（降低对比度），但**不消失、始终可点**；hover / 聚焦 / 展开立即恢复 |
| 专注态 | 隐藏（`display: none`），与底栏 / 更多一致 |
| 禁用 | 不适用（排版始终可用） |
| 语义 | `aria-label="排版设置"`、`aria-haspopup="dialog"`、`aria-expanded`、`aria-controls="type-popover"`、`title="排版 · ⌘⇧P"` |

#### 4.2 浮层：锚定式排版浮层 `.type-popover`

| 项 | 规格 |
|---|---|
| 宽度 | `min(304px, calc(100vw − 24px))` |
| 外观 | 白底 `var(--panel)`、`1px solid var(--edge)`、圆角 `22px`、投影 `var(--float)`、内边距 `14px` |
| 层级 | `z-index: 20`，在纸页、Aa 浮钮、底栏之上；主界面 toast 之下 |
| 锚定位置（1440 默认 38 字） | 位于 Aa 按钮下方、纸页右侧留白：`left = 100vw − 304 − 12 = 1124px`，正文列右缘为 1068px → **不遮正文列**、不遮 Aa 本身；`top = Aa.bottom + 10 ≈ 370px`（1440×900） |
| 锚定规则（桌面） | ① 若 Aa 右侧能完整放下 304px（超宽屏），浮层落在 Aa 右侧并对齐；② 默认桌面：若视口右侧留白能容纳（允许贴入纸页右侧 padding ≤ 40px，仍不盖正文列），落在 Aa 下方右侧留白；③ 纸页撑满视口（如 80 字档）时才翻转到 Aa 左侧；纵向始终夹在视口内（上 ≥ 70px，下 ≥ 底部 88px 安全区，避免压住底栏） |
| 锚定规则（≤ 1000px） | Aa 已贴右缘，浮层翻转到按钮左侧：`left = max(12px, Aa.left − 8 − 304px)`；900×640 时 `left = 542px`，不超出视口 |
| 与当前编辑行关系 | 默认落点在正文列右侧留白 / Aa 下方，不覆盖正文列与当前编辑行；窄窗下翻转到左侧为必要遮挡，位置贴近上半屏并避开底栏 |
| 标题行 | 左侧标题「排版」`14px / 695`；右侧 26px 圆形小关闭按钮（透明底、`--muted`，hover `--hover` 底 + `--emphasis`，focus-visible `--ring`），`aria-label="关闭排版"` |
| 底部 | 左侧文字按钮「恢复默认」（`12px / 600`、`--muted`，hover `--work-hover` 底 + `--emphasis`，focus-visible `--ring`）；右侧淡色提示「随作品保存」`11px --muted`；**不要「完成」按钮**（即时生效） |
| 动效 | 打开时 `white-in`（0.16s，上移 5px 淡入）；`prefers-reduced-motion` 下关闭动画 |

**浮层内容（全部沿用现有设置项、范围、默认值与按作品保存）**

1. **每行字数**
   - 标签「每行字数」`11.5px / 650 / --emphasis`；
   - 步进器：26px 圆形 `−` / `＋`（`--field` 底、`--emphasis` 字，hover `--hover`，focus-visible `--ring`，到达边界禁用 `opacity .36`、不可点）；中间数值 `38 字`（`12.5px / 650`、`tabular-nums`、固定约 52px 居中）；
   - 下方细滑轨：`input[type=range]` 高 20px，`accent-color: var(--accent)`（复用现有 accent 滑轨），可拖动，`30–80` 步进 1；
   - `aria-label="每行字数"`、`aria-valuemin/max/now`、`aria-valuetext="38 字"`；步进器 `aria-label="减少/增加每行字数"`；
   - 调整时实时更新 `--manuscript-width = ceil(N × fontSize × 1.017)`，正文列宽与纸页宽度立即联动，浮层与 Aa 按钮位置随之重算。
2. **字号**
   - 同结构步进器 `−` `18 px` `＋` 与细滑轨（可选拖动），范围 `15–20` 步进 1，`aria-valuetext="18 像素"`；
   - 调整时更新 `--body-font-size` 与列宽（每行字数 × 字号联动）、纸页宽度、光标尺寸与高度。
3. **行距**
   - 标签右侧小字显示当前倍率（如 `1.84`）；
   - 三档分段胶囊「紧凑 / 正文 / 舒展」：容器 `--field` 底、`padding: 3px`、圆角 `14px`、选项高 28px 圆角 `11px`、`12px / 600`；`role="radiogroup"` + `role="radio"` + `aria-checked`；
   - 默认 `--muted` 字；hover `--hover` 底 + `--emphasis` 字；选中 `--tint` 底 + `--accent` 字（可加极淡 `inset 0 0 0 1px color-mix(--accent 24%)`）；focus-visible `--ring`；对应值 `1.60 / 1.84 / 2.05`，更新 `--body-line-height`，正文即时重排，光标随行高居中。
4. **字体**
   - 四枚分段胶囊「系统 / 宋体 / 黑体 / 楷体」，每枚用自身字体栈渲染（`-apple-system…` / `"Songti SC"…` / `"PingFang SC"…` / `"Kaiti SC"…`），`role="radiogroup"` / `role="radio"` / `aria-checked`；
   - 选中态同上（`--tint` 底 + `--accent` 字）；hover / focus-visible / 禁用同分段规则；点击更新 `--body-font-family`，正文即时切换，光标 position 重算。
5. **底部**
   - 「恢复默认」把四项恢复为 `{ 38 字, 18 px, 1.84 正文, 系统 }`（不关闭浮层、焦点留在原处）；右侧「随作品保存」提示设置归属当前作品；
   - 无「完成」按钮，点击浮层外 / Esc 即收起，调整已经生效并沿用 `inkstone.project.<id>.typography` 持久化。

#### 4.3 交互与键盘

| 交互 | 规则 |
|---|---|
| 开关 | 点击 Aa 或 `⌘⇧P` 开关；`⌘⇧P` 在输入法组合期（`isComposing` / `composingRef` / `keyCode 229`）不响应 |
| 打开后焦点 | 进入浮层首个步进器（每行字数 `−`），`aria-expanded="true"` |
| Tab 顺序 | 字数 `−` → `＋` → 滑轨 → 字号 `−` → `＋` → 滑轨 → 行距 紧凑 → 正文 → 舒展 → 字体 系统 → 宋体 → 黑体 → 楷体 → 恢复默认（`Shift+Tab` 从首个步进器到达关闭按钮；关闭按钮在 DOM 标题行，视觉右上角） |
| 滑轨 / 步进器键盘 | 原生 range 方向键步进 1；按钮 Enter / Space 点击；到边界时对应 `−` / `＋` 禁用，不可再触发 |
| 调整中 | 浮层保持打开、焦点不丢；正文与纸页、Aa 位置、光标实时更新，不重置滚动位置、不丢正文内容 |
| Esc | 关闭浮层并把焦点还给 Aa 按钮（事件不继续冒泡） |
| 关闭按钮 | 关闭并焦点回到 Aa |
| 点击浮层外 | 关闭并把焦点还给 Aa；若点击的是正文 / 标题 / 其他可聚焦控件，则把焦点让给该控件（不抢焦点） |
| 与其它浮层互斥 | 打开排版浮层前自动收起更多菜单、章节目录 / 搜索 / 批注面板与其它工作台模态；打开这些浮层时也自动收起排版浮层；同一时刻只开一个 |
| 专注态 | Aa 与浮层隐藏；进入专注前自动收起浮层，退出后 Aa 恢复 |
| 窄窗 | 900×640 下浮层宽 304、`left 542`、翻转到 Aa 左侧，不出视口；`< 420px` 时宽度回落 `calc(100vw − 24px)` |
| 禁用 | 数值到达范围边界（字数 30 / 80、字号 15 / 20）时对应步进器禁用；滑轨在边界仍可聚焦但不可越界 |

#### 4.4 为什么不是放进右上三键胶囊，也不是底部圆点导航

- **右上三键胶囊**（搜索 / 批注 / 专注）是稳定的写作工具心智，位置与形态已由主人明确“不能改动”；把排版塞进去会变成第四个工具图标，既打破三键节奏，也会让“搜索 / 批注 / 专注”与排版设置的层级混淆（前两者是呼出式面板，排版是持续可见的参数调节）。
- **底部圆点导航**只负责“章节与新建下一章”：圆点 / 胶囊动作已经承担章节切换与新章入口；再放入字号或行距按钮会让导航语义失焦，也挤压窄窗轨道空间。
- **Aa 浮钮**贴在纸页边缘，与“纸页 / 正文”形成就近关系：看到字的边界就找得到排版；平时低对比不打扰，需要时一键展开。

#### 4.5 同步删除与工程实现建议（本轮不改）

- `src/components/white/MoreMenu.tsx`：从 `groups` 删除 `{ action: "typography", icon: "paragraph", text: "排版…", kbd: "⌘⇧P", ux: "menu-typography" }`（其余条目顺序不变）；可从 `MoreAction` 移除 `"typography"`（若其它地方不再引用）。
- **更多菜单项数口径说明**：本轮任务书列出的现有条目为 8 项（导出 Markdown、导入作品、版本历史、码字会话、人物、故事线、排版…、设置），删去「排版…」后为 **7 项**；设计稿按任务书口径实现并断言 7 项。HEAD `MoreMenu.tsx` 实际另有「新建作品…」（共 9 项），若实现时保留它，删去「排版…」后为 **8 项**。建议工程师保留「新建作品…」并把验收口径改为 8 项，或由主人确认是否一并移除「新建作品…」；无论哪种，「更多」里不再出现「排版…」与 `menu-typography`。
- `src/App.tsx`：
  - 移除 `workbenchModal === "typography"` 的 `<TypographyModal … />` 渲染（HEAD 约 L3300）及 `workbenchModal` 的 `"typography"` 分支（或保留兼容但不再由更多菜单触发）；
  - 新增 `typographyOpen` 状态与 `typeAnchorRef`；`⌘⇧P`（HEAD 约 L2215）改为 `toggleTypographyPopover()`（非专注态、组合期保护）；
  - 更多菜单 `handleMoreAction`（HEAD 约 L1160）移除 `"typography"` 分支；更多菜单、面板、工作台模态互斥逻辑中补充“开排版浮层先关其它，开其它先关排版”；
  - 全局 `pointerdown` 外点关闭、`Escape` 分支、`focusMode` 进入时关闭排版浮层；`⌘⇧N` 新建章节时也关闭排版浮层；
  - Aa 位置：根据 `sheetRef.current.getBoundingClientRect()` 与视口宽度在 `resize`、排版设置变化（列宽联动）时更新 `left`；≤1000px 用 CSS `right: 10px`；浮层位置根据 Aa 按钮与视口计算（见 4.2 规则），并用 `ResizeObserver` / 布局 effect 重算。
- `src/components/white/TypographyModal.tsx` → 改为 `TypographyPopover.tsx`（或原地改名为 popover 组件）：
  - 去掉 `ModalDialog` 包裹与 `.modal-head / .eyebrow / .modal-body` 结构；改为 `role="dialog" aria-label="排版"` 的非模态浮层（无遮罩、不锁定页面），props 增加 `anchorRef` / 定位或由父级传 `open`；
  - 控件由「滑块 + 数字输入」改为「步进器 + 细滑轨」，行距 / 字体沿用 `typographyLineHeightOptions`、`typographyFontOptions`（`src/services/typography.ts` 不改），每项 `aria-label / aria-valuenow / aria-valuetext`；
  - 「恢复默认」沿用 `defaultTypographySettings`；仍调用父级 `onChange` → `updateTypography`（HEAD 约 L1186）写回 `inkstone.project.<id>.typography`。
- `src/white.css`：新增 `.type-anchor`、`.type-popover`、`.type-head / .type-close / .type-field / .type-label-row / .type-stepper / .type-step / .type-val / .type-range / .type-seg / .type-seg-opt / .type-foot / .type-reset / .type-saved`；移除或停用 `.modal.mode-typography` 的 520px 模态样式；`.white-app.focus` 隐藏 `.type-anchor, .type-popover`；`@media (max-width: 1000px)` 中 Aa 贴右缘 10px。
- `docs/white-ui.md`：实现后更新「更多」菜单条目与「排版…（520px 浮层）」章节为「排版浮层（304px 锚定 popover）」（本轮不改）。

### 验收要点

- 更多菜单不再有「排版…」/ `menu-typography` / `⌘⇧P` 提示（按任务书口径 7 项，顺序为导出、导入、版本历史、码字会话、人物、故事线、设置）。
- Aa 为 36px 圆形按钮，桌面骑纸页右缘（中心对齐纸页右缘）、约 38vh；900×640 贴右缘 10px；hover / focus-visible / 打开态符合规格；输入 / 滚动不消失；专注态隐藏。
- 浮层 304px、圆角 22px、内边距 14px，桌面默认落在 Aa 下方右侧留白：不遮正文列、不遮 Aa；900×640 翻转到 Aa 左侧且不超出视口；无「完成」按钮。
- 每行字数 30–80、字号 15–20 的 `− / 数值 / ＋` 步进器与细滑轨可用，数值 `tabular-nums`，`aria-label / aria-valuenow / aria-valuetext` 同步，边界步进器禁用；调整时 `--manuscript-width / --body-font-size / --body-line-height / --body-font-family` 与正文、纸页宽度、Aa 位置实时更新，浮层保持打开。
- 行距三档、字体四档（各自字体渲染）选中态为 `--tint` 底 + `--accent` 字；恢复默认回到 38 字 / 18px / 1.84 / 系统。
- 打开后焦点在首个步进器；Tab 顺序符合 4.3；Esc / 关闭按钮 / 点外关闭焦点回到 Aa（点正文不抢焦点）；`⌘⇧P` 开关正常；输入法组合期不响应；与搜索 / 批注 / 更多 / 章节目录互斥；按作品保存键不变。

---

## 5. 相对现有实现增减清单（本轮均未实际修改）

| 类型 | 项目 | 预计涉及文件 | 说明 |
|---|---|---|---|
| 新增 | `.sheet` 纸页容器与样式 | `src/App.tsx`、`src/white.css` | 包裹 meta-row / 标题 / byline / textarea；白底、圆角 28（窄窗 22）、1px 淡描边（inset 环或 border+63px padding）、柔和投影、最小高度、焦点加深、专注态隐藏 |
| 新增 | `.add-chapter-sep` + `.add-chapter-pill`「＋ 新章」胶囊 | `src/App.tsx`、`src/white.css` | 1px×16px `--edge` 分隔线；30px 胶囊；容器 < 420px 仅图标 |
| 新增 | `.caret` 自绘光标覆盖层（正文 + 标题 `.title-caret`） | `src/App.tsx`、`src/white.css` | 2px×1.2em / 3px×1.08em；镜像测量；600ms 常亮 + 1.06s 闪烁；reduced-motion 常亮 |
| 新增 | `.type-anchor` Aa 浮钮 + `.type-popover` 排版浮层 | `src/components/white/TypographyModal.tsx`（改为 popover 或新增 `TypographyPopover.tsx`）、`src/App.tsx`、`src/white.css` | 36px 圆形浮钮骑纸页右缘；304px 锚定浮层；步进器 + 滑轨 + 分段胶囊；即时生效 |
| 新增 | `⌘⇧N` 新建下一章快捷键 | `src/App.tsx` | 非组合输入时触发；与点击 / Enter 同一 `createNewChapter` 路径 |
| 新增 | 评审 / 验收点（仅设计稿） | `design/round3.html`、`design/round3-qa/*`、`docs/white-ui-round3.md` | 独立评审开关（`.review-bar` 在 `.white-app` 外，默认关闭）、现状 / 新方案对照、4 个编号标注、check.cjs / check.log / 截图 |
| 修改 | 圆点轨道末尾按钮 | `src/App.tsx`、`src/white.css` | 光秃「＋」→「＋ 新章」胶囊；`handleTrackKeyDown` 选择器与 title；新章自动进入标题编辑态（「新章节」全选） |
| 修改 | 章节目录底部「添加章节」→「新建下一章」 | `src/App.tsx` | 文案统一，行为与 `data-ux="add-chapter"` 不变 |
| 修改 | `#writer` 与 `.chapter-title-input` 的 `caret-color` 透明化与镜像坐标 | `src/App.tsx`、`src/white.css` | `caret-color: transparent`；扩展 `markerPoint` 为 `measureCaretRect`；新增光标事件 / 计时 / 重算；降级保留原生 accent |
| 修改 | 专注态隐藏 Aa 与纸页描边 / 投影 | `src/white.css` | `.white-app.focus .sheet` 去投影；`.focus .type-anchor, .focus .type-popover` 隐藏；退出恢复 |
| 修改 | `TypographyModal` 居中模态 → 锚定 popover | `src/components/white/TypographyModal.tsx`、`src/App.tsx`、`src/white.css` | 去掉 `ModalDialog` / 遮罩 / 520px 模态；保留 `typography` 服务、范围、默认值与按作品存储键；`⌘⇧P` 改开关 popover |
| 删除 | 更多菜单「排版…」项及其 `menu-typography` 快捷提示 | `src/components/white/MoreMenu.tsx`、`src/App.tsx` | 其余项顺序不变；注意 HEAD 的「新建作品…」保留口径见 4.5 |
| 删除 | 居中排版模态（520px） | `src/components/white/TypographyModal.tsx`、`src/white.css` | 不再以居中 520px 模态出现 |
| 删除 | 光秃「＋」图标按钮的独立形态 | `src/App.tsx`、`src/white.css` | 由「＋ 新章」胶囊替代（设计稿评审「现状」对照中保留旧形态用于对照） |
| 不改（复用） | token、排版服务与存储、右上三键胶囊、底栏圆点导航、章节目录入口按钮、搜索 / 批注 / 专注等 | `src/services/typography.ts`、`src/white.css` 顶部 token、其它组件 | 仅只读参考；本轮零改动 |

---

## 6. 待产品负责人 / 主人确认的小取舍（最多 3 条）

1. **纸页描边默认常显，还是只在空白章 / 编辑时显示？**
   - 推荐默认：**默认常显**（安静的白纸边界，输入 / 滚动不闪烁；专注态仍隐藏）。理由：问题 2 的核心是“任何时刻都看得出编辑区”，若按状态显隐会造成边界闪烁与认知反复。
2. **新建章节后自动进入标题编辑态是否符合习惯？**
   - 推荐默认：**是**——新建后标题输入框立即聚焦并全选「新章节」，直接打字即覆盖；`Enter` 进正文，`Esc` 保留「未命名章节」并回到正文。若主人更习惯先写正文，可改为“只聚焦正文，标题仍点击编辑”。
3. **Aa 浮钮骑纸页右缘，还是贴视口右缘？**
   - 推荐默认：**桌面（> 1000px）骑纸页右缘、浮层落在按钮下方纸页右侧留白；≤ 1000px 自动贴视口右侧 10px**。理由：与纸页形成就近语义，且 1440 默认下浮层不遮正文列；窄窗贴边可避免遮挡正文更多。

---

## 7. 验证记录

### 7.1 环境与方式

- 环境：macOS，本机 **Google Chrome 159.0.8154.113**，`--headless=new` + DevTools Protocol（Node 24 原生 `WebSocket`，无第三方依赖）。
- 打开方式：`file:///Users/paolo/orca/workspaces/inkstone/white-only/design/round3.html`（纯离线单文件，无外部脚本 / 样式 / 字体 / 图片；外部 HTTP(S) 请求 0、资源加载 0）。
- 验证脚本：`design/round3-qa/check.cjs`；完整日志：`design/round3-qa/check.log`。
- 重新运行：`node design/round3-qa/check.cjs`（退出码 0）。
- 结果：**90 项检查全部通过，失败 0；页面异常 0、控制台错误 0**。

### 7.2 断言覆盖（对应 check.log）

| 分组 | 关键断言与实测值 |
|---|---|
| A. Token / 画布 / 纸页 / 初始布局 | `--canvas #ffffff`、`--ink/--body #1d1d1f`、`--accent/--current #0066cc`、`--edge #d3d3d8`、`--muted/--hover/--tint/--panel/--glass` 未变；body / `.white-app` / `.sheet` 背景均为 `rgb(255,255,255)`；无 `data-theme` / 主题切换 / 柔灰 / 鸢尾紫；1440×900 纸页 824px、正文 696px、内边距 52/64/96、圆角 28px、最小高 702px、inset 描边 + 双层投影；1280×800 纸页 824 / 正文 696 无溢出；评审开关在 `.white-app` 外且默认关闭、其文案不混入应用 chrome；更多菜单 7 项、顺序正确、无「排版」/ `menu-typography`，Esc 关闭并还焦点；章节目录按钮「新建下一章」，全页无「添加章节」 |
| B. ＋ 新章胶囊 / 新建 / 撤销 / `⌘⇧N` | 胶囊高 30 / 圆角 999 / padding 8·10 / 12px·650·.02em / 透明底 / `--muted` 字 / 非蓝底；分隔线 1×16 `--edge`，左右间距 8px；hover 底色 `--hover`、字 `--emphasis`（过渡结束后）；真实 Tab 可到达胶囊、Enter 新建；章节数 6→7、新章当前蓝胶囊（`rgb(0,102,204)`）、标题输入聚焦并全选「新章节」（0–3）、placeholder「新章节」、byline 0 字、toast「已新建章节 / 撤销」；撤销回到 6 章与原第 1 章并提示；`compositionstart` 期间 `⌘⇧N` 不新建，结束后 `⌘⇧N` 正常新建；标题编辑 Esc 取消保留「未命名章节」；写入正文后撤销被拒并提示；标题自绘光标 3px × 77.75px（72px × 1.08em）、圆角 1.5px、`--accent`，全选时隐藏 |
| C. 自绘光标 | `#writer` `caret-color: rgba(0,0,0,0)`；18px 时宽 2px、高 21.6px、圆角 1px、`#0066CC`，行盒 33.12px 内偏移 5.76px；x 与前缀文本宽度误差 < 0.5px；换行后落到第二行（偏移 33.12 + 5.76 = 38.88px）；输入后 immediate `is-solid` / `animation: none` / `opacity: 1`，600ms 后 `caret-blink` 1.06s，采样 `1,1,1,1,0,0,0,0,1,1,1,1` 可见/隐藏交替；选区非折叠隐藏、折叠恢复；失焦 / 窗口失焦隐藏；15px → 高 18px 顶偏 4.8px；20px → 高 24px 顶偏 6.4px；行距 1.60 @18px（28.8px 行盒）→ 高 21.6px 顶偏 3.6px；`prefers-reduced-motion: reduce` 下 800ms + 5 次采样均 `opacity 1`、`animation: none` |
| D. Aa 浮钮 + 排版浮层 | Aa 36×36 圆形、13px/650、`--muted`、白底 `--glass`、`--edge` 边；中心 x = 1132 = 纸页右缘；点击打开浮层宽 304、圆角 22、内边距 14、白底 `--panel`、`--edge` 边；位置 left 1124 > 正文列右缘 1068、不遮 Aa（位于其下方）；初始焦点 `chars-minus`；内容四组 + 恢复默认 + 随作品保存、无「完成」；字数 38→39（`--manuscript-width` 714、纸页 842、正文 714、aria 同步）→ 38 / 696；滑轨 45 字 → 列宽 824 / 正文 824；30 / 80 边界禁用；恢复默认回到 38 / 18 / 1.84 / 系统且浮层保持打开；字号 18→19（列宽 735、computed 19px、aria 同步），15 / 20 边界禁用；行距舒展 → `lineHeight 36.9px`、`--body-line-height 2.05`、选中 `--tint` 底 + `--accent` 字；紧凑 28.8 / 正文 33.12；字体宋体 → 正文与按钮均为宋体栈、楷体按钮用楷体栈；切回系统生效；Tab 序列 `chars-plus → chars-range → size-minus → size-plus → size-range → compact → body → relaxed → system → songti → heiti → kaiti → type-reset`（Shift+Tab 从首个步进器到关闭按钮）；Esc 关闭并焦点回到 Aa；`⌘⇧P` 开关且关闭后焦点回到 Aa；空白画布点击关闭并回到 Aa；搜索浮层与排版浮层互斥 |
| E. 专注态 | `.focus` 下隐藏 Aa / 底栏 / 更多 / 作品入口 / 搜索 / 批注，保留专注键；纸页 `box-shadow: none`；Esc 退出后纸页描边投影、Aa、底栏恢复 |
| F. 窄窗 900×640 | 纸页 752 = 696 + 56、正文 696、内边距 36/28/92、圆角 22px；无横向溢出；胶囊高 30、文字「新章」可见、`white-space: nowrap`、轨道无溢出、6 个圆点最小宽 38.4px 不被挤压；Aa 贴右缘 10px；排版浮层宽 304 翻转到左侧（left 542，不出视口）；420×640（deck 390 < 420）时胶囊仅图标 30×30 + `aria-label`，无溢出 |
| G. 评审 / 现状对照 | 评审开关默认关闭，打开后显示 4 个编号标注（1–4）且标注卡片均在视口内；切「现状」：光秃＋ 28×37、无纸页（shadow none / padding 0）、Aa 隐藏、原生 caret-color 恢复 `rgb(0,102,204)`、覆盖层隐藏、更多菜单 8 项含「排版… ⌘⇧P」；切回「新方案」全部恢复、更多菜单回到 7 项且无「排版」 |
| H. 异常 / 网络 | 页面异常 0、控制台错误 0、外部网络请求 0、无外部静态依赖且 `performance` 资源条目为空 |

### 7.3 截图清单（`design/round3-qa/`）

| 文件 | 尺寸 | 内容 |
|---|---|---|
| `01-first-screen-1440.png` | 1440×900 | 首屏：纸页边界 + 正文 + Aa 浮钮 + 底部「＋ 新章」胶囊；评审开关已隐藏 |
| `02-new-chapter-pill-and-created.png` | 1440×900 | 点击「＋ 新章」后：第 7 章成为当前蓝胶囊、标题「新章节」全选、byline 0 字、「已新建章节 / 撤销」toast |
| `03-typography-popover.png` | 1440×900 | Aa 浮钮（打开态焦点环）+ 304px 排版浮层（位于 Aa 下方、纸页右侧留白，不遮正文列） |
| `04-caret-closeup.png` | 680×320（340×160 @2x 裁剪） | 18px 正文自绘光标 2px × 21.6px 细节，与文字基线 / 行盒居中 |
| `05-more-menu-no-typography.png` | 1440×900 | 更多菜单 7 项（无「排版…」） |
| `06-narrow-900x640.png` | 900×640 | 窄窗：纸页 752、内边距 36/28/92、Aa 贴右缘 10px、胶囊不换行 |
| `07-focus-mode.png` | 1440×900 | 专注态：纸页描边 / 投影隐藏，外围绕控件隐藏，自绘光标保留 |
| `08-review-annotations.png` | 1440×900 | 评审工具栏展开、4 个编号标注点可见（评审开关仅在此时显示） |
| `09-review-current.png` | 1440×900 | 「现状」对照：光秃＋、无纸页、Aa 隐藏、更多出现「排版…」（附加对照图） |

> 说明：评审开关默认关闭且不混入应用 chrome；为满足“截图默认不带评审开关（或仅提供带标注版本）”，`01`–`07` 截图时脚本临时隐藏底部评审入口；`08`、`09` 为带标注 / 对照的评审版本。`1280×800` 已做断言验证（纸页 824 / 正文 696、无横向溢出），未单独存图。

### 7.4 未覆盖范围（需在实现阶段或真机补验）

- **Safari / WKWebView（Tauri 桌面壳）**：未实测。需补验 `color-mix()`、`@container` 容器查询、`caret-blink` 关键帧与 `caret-color: transparent`、自绘光标 fixed / absolute 定位以及弹窗焦点行为；若旧 WKWebView 不支持容器查询，可改用 JS 给 `.deck` 加 `data-narrow` 类实现同一阈值。
- **实体触控板 / 鼠标拖拽手感**：圆点按住预览、拖动预览与滚动手感仅通过协议事件与逻辑验证，未做真机手势体感测试。
- **真实中文输入法（IME）**：仅通过 `CompositionEvent` 模拟组合期保护；未覆盖真实候选窗定位、组合文本下划线、组合期光标覆盖层的观感。
- **无障碍朗读（VoiceOver）**：已补齐 `aria-label / aria-valuenow / aria-valuetext / aria-checked / aria-expanded` 与焦点顺序，但未做 VoiceOver 真机走查。
- **真实应用集成**：设计稿为独立离线原型，未接入 React / Tauri、未验证按作品持久化 `inkstone.project.<id>.typography`、未验证与版本历史 / 导出 / 设置等模态的联调；`src/` 零改动。
- **性能边界**：镜像测量在超长章节（数万字）下每次按键的布局开销，以及字体切换后光标重算的耗时，未做大文本压测；建议实现时复用镜像节点并用 `requestAnimationFrame` 合帧。
- **原生降级路径**：覆盖层不可用时的原生 caret 降级仅做设计约定，未在禁用脚本 / 旧内核环境中实测。
