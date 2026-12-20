# 墨舟 · 纯白版第四轮设计说明：主页入口、右上胶囊重设计、滑块 / 滚动选择器与示例组件

> 对象：纯白单主题（`src/white.css` / `src/App.tsx`，HEAD `0690707`，分支 `Caeser-SONG/white-only`）  
> 交付形态：**原型 HTML + 语言描述（设计说明）+ 示例组件代码**；**只出设计，不改 `src/`、不改任何现有代码 / 配置 / 依赖，不 commit / push / 改分支**。  
> 本轮新增文件（仅此四组）：`docs/white-ui-round4.md`（本文）、`design/round4.html`（离线单文件可交互原型）、`design/round4-components.tsx` + `design/round4-components.css`（示例组件代码）、`design/round4-qa/`（验证脚本、日志、`results.json` 与 14 张截图）。  
> 上一轮交付保持只读不动：`docs/white-ui-round3.md`、`design/round3.html`、`design/round3-qa/`。

---

## 0. 一句话定位与本轮范围

**一句话定位**：在第三轮已认可的「纸页 / 新章胶囊 / 自绘光标 / Aa 排版浮钮」基础上，把「新建作品」放到主页右上主操作胶囊里，保留主人喜欢的圆角玻璃胶囊造型；同时把 Aa 排版浮层里的连续量改成滑块、离散量改成横向滚动选择器，并用一张统一的圆角 / 高度 / 投影 / 字体 / 颜色 / 动效表把新增组件收进同一套纯白语言。

**本轮范围与边界**

- 只新增 `docs/white-ui-round4.md` 与 `design/round4*`；`src/`、配置、依赖、分支零改动；所有工程改动点只作为交接建议（见第 9 节）。
- 纯白单主题 token **不变**：画布 `#FFFFFF`、正文 `--ink / --body #1D1D1F`、强调 `--accent / --current #0066CC`、`--muted #56565C`、`--emphasis #3B3B40`、`--tint #EDEDF0`、`--edge #D3D3D8`、`--hover #EEEEF0`、`--work-hover #F3F3F5`、`--glass / --panel #FFFFFF`、`--focus #62626B` / `--ring`、`--float`；无主题切换、无暗色、无柔灰 / 鸢尾紫、无渐变、无彩色状态底。
- 第 3 轮全部能力在第 4 轮原型中保留并通过回归：纸页 1px 淡描边 + 柔和投影、自绘光标、`＋ 新章` 胶囊 + 标题编辑态 + 撤销、`⌘⇧N`、按住 / 悬停圆点预览、底栏自动淡出与唤回、搜索 / 批注 / 更多 / Aa 互斥、专注态隐藏外围控件与纸页描边、`prefers-reduced-motion`。
- 第 4 轮评审开关（独立于 `.white-app`、默认关闭）：现状 / 新方案对照、方案 A / 方案 B 切换（默认 A）、4 个编号标注。

---

## 1. 本轮背景与已拍板事项

### 1.1 背景

第三轮提出四个体验问题（新章看不出是新建 / 看不出编辑区 / 光标与字号割裂 / 排版埋在更多里），设计已获产品负责人认可；主人拍板了其中三项（纸页描边默认常显、新章自动进入标题编辑态、Aa 浮钮骑纸页右缘），并提出新的方向：

- 「新建作品」不要再藏在左下「更多」里，要放到主页顶部或右侧显眼处；
- 右上角三键胶囊的**功能可以改，但圆角胶囊造型要保留**——主人喜欢这个圆角胶囊设计；
- 字号、每行字数用**滑块**，字体 / 行距这类离散项用**滚动选择器 / 分段胶囊**，点开后出现、即时联动正文；
- 可以把一些功能放主页，但纸页位置与组件样式要统一和谐；交付要包含**原型 HTML + 语言描述 + 示例组件代码**。

### 1.2 已拍板（固定，不再讨论）

**第三轮沿用（4 项）**

1. **纸页描边默认常显**：输入 / 滚动不闪烁，专注态隐藏；纯白画布 `#FFFFFF` + 白色纸页 + 1px 极淡描边 + 柔和投影 + 内边距，窄窗收紧（圆角 28 → 22，内边距 52/64/96 → 36/28/92）。
2. **新建章节后自动进入标题编辑态**：全选「新章节」，Enter 进正文，Esc 保留「未命名章节」并回正文；底部「＋ 新章」胶囊 + 1px×16px 分隔线；`⌘⇧N` 新建下一章；章节目录底部「新建下一章」。
3. **Aa 排版浮钮位置**：桌面骑纸页右缘（约 38% 视口高），窄窗（≤1000px）贴视口右侧 10px；`⌘⇧P` 开关；专注态隐藏。
4. **交付形态**：原型图 HTML + 语言描述（设计说明）+ 示例组件代码；本轮只出设计，不改现有代码。

**本轮新拍板（4 项）**

5. **「新建作品」放主页显眼处**（推荐方案 A：右上主操作胶囊带文字主段），不能藏在「更多」菜单里。
6. **右上角保留圆角玻璃胶囊造型**（高 52px、padding 6px、图标圆按钮 39px、gap 4px、白底 + 1px edge + `--float`）；胶囊内从左到右为「＋ 新建作品」｜分隔线｜搜索｜批注｜专注。
7. **每行字数 / 字号用滑块；行距 / 字体用横向滚动选择器**；都是点开后出现、拖动 / 点选即时联动正文与纸页。
8. **主页 5 个常驻锚点 + 组件样式统一表**（第 2、6 节）：纸页位置与组件圆角 / 高度 / 投影 / 字体 / 颜色 / 动效统一；「更多」菜单收敛为 7 项（删除「排版…」与「新建作品…」）。

---

## 2. 主页信息架构：常驻 5 个锚点

### 2.1 五个锚点一览

| # | 位置 | 锚点 | 职责 | 不承载 |
|---|---|---|---|---|
| 1 | 左上 | 作品切换胶囊（图标 + 「墨舟 · 写作」+ 当前作品名 ⌄） | 打开作品面板：**切换 / 新建 / 导入 / 行内导出（`…` → 导出 Markdown…）** | 不直接放排版、设置、版本等二级功能 |
| 2 | 右上 | **主操作胶囊**（方案 A）：`＋ 新建作品 ｜ 搜索 ｜ 批注 ｜ 专注` | 主页级「开始 / 工具」动作：新建作品浮层、搜索浮层、批注浮层、专注模式 | 不放排版（排版就近纸页，见锚点 4）、不放导入 / 导出 |
| 3 | 中央 | 白色纸页 `.sheet` | 章节眉题 + 可编辑标题 + byline（字数 · 已保存到本机 · 版本历史）+ 正文；默认 1px 淡描边 + 柔和投影 + 内边距 | 不做滚动容器（滚动仍由 `.viewport` 承担） |
| 4 | 纸页右缘 | 36px「Aa」排版浮钮 | 打开 320px 排版浮层（每行字数 / 字号滑块 + 行距 / 字体横向滚动选择器 + 恢复默认） | 不承载搜索 / 新建等动作 |
| 5 | 底部 | 章节导航胶囊（目录圆钮 + 圆点轨道 + 分隔线 + 「＋ 新章」胶囊 + 进度 %）+ 左下低对比「更多」 | 章节跳转 / 预览 / 新建下一章 / 进度；左下「更多」= 导出 / 导入 / 工作台 / 设置（7 项） | 圆点只表达章节；「更多」不再出现排版与新建作品 |

### 2.2 主界面文字版布局示意（1440×900，方案 A）

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│  [封面] 墨舟 · 写作                                  ┌────────────────────────────┐   │
│         最后一班电梯 ⌄                                │ ＋ 新建作品 │ 🔍  💬(2)  ⛶ │   │
│  （锚点①：作品切换）                                  └────────────────────────────┘   │
│                                                       （锚点②：主操作胶囊，高 52）      │
│                    ┌─────────────────────────────────────────────┐  (Aa)             │
│                    │  ¶ 第 1 章                                  │  （锚点④）         │
│                    │  最后一班电梯                                │                     │
│                    │  176 字 · 已保存到本机 · 版本历史            │                     │
│                    │  ─────────────────────────────────────────  │                     │
│                    │  正文正文正文正文正文正文正文正文正文正文…    │                     │
│                    │  （锚点③：白色纸页 .sheet，居中，常显描边）  │                     │
│                    └─────────────────────────────────────────────┘                     │
│                                                                                        │
│  ··· 更多（7 项）          ┌──────────────────────────────────────────────┐            │
│  （锚点⑤左）              │ (≡)  [01 最后一班电梯]  ● ● ● ● ● │ ＋ 新章  100% │            │
│                           └──────────────────────────────────────────────┘            │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.3 判断原则：什么放主页，什么留在浮层 / 更多

1. **主页只留「此刻写作要用、或开始写作要用」的 5 个锚点**：切换作品、新建作品 / 搜索 / 批注 / 专注、纸页本身、就近排版 Aa、章节导航与更多。每一个锚点只承担一类语义，不把二级管理功能平铺到主页。
2. **一次性 / 低频管理动作留在浮层、面板或「更多」**：导入、导出、版本历史、码字会话、人物、故事线、设置保留在左下「更多」或作品面板；打开后自动收起其它浮层，同一时刻只开一个。
3. **就近原则**：与正文表现直接相关的排版参数（字数 / 字号 / 行距 / 字体）贴在纸页右缘（Aa），不塞进顶栏胶囊、也不塞进底栏；与「作品」直接相关的切换 / 新建 / 导入 / 导出放在作品切换面板里。
4. **入口可以多路径，能力只有一套**：「新建作品」同时在右上胶囊（主入口）与作品面板（行内表单）存在；「导入作品」同时在更多菜单与新建作品浮层（「从文件导入…」）存在——它们都落到同一套现有工作台逻辑（`WorksPanel` / `importWorks`），不新建第二套状态。

**归属对照表**

| 功能 | 常驻主页 | 浮层 / 面板 | 更多菜单 | 说明 |
|---|---|---|---|---|
| 切换当前作品 | 左上作品名 | 作品面板列表 | — | 行内显示章节数 / 当前章 / 字数 |
| 新建作品 | 右上「＋ 新建作品」（A） | 324px 新建作品浮层；作品面板行内表单 | —（已删） | 主入口走浮层；面板内行内表单保留 |
| 搜索全文 / 本章批注 / 专注 | 右上三键 | 搜索 / 批注浮层 | — | 功能与第 3 轮一致 |
| 排版（字数 / 字号 / 行距 / 字体） | Aa 浮钮 | 320px 排版浮层 | —（已删） | `⌘⇧P` 开关 |
| 新建下一章 | 底栏「＋ 新章」胶囊 | 章节目录底部「新建下一章」 | — | `⌘⇧N` |
| 导入作品 | — | 作品面板导入区；新建作品浮层「从文件导入…」定位 | 导入作品… | txt / md / doc / docx，≤20MB |
| 导出行内导出 / 导出 Markdown… | — | 作品行内 `…` → 导出 Markdown… | 导出 Markdown… | 能力沿用 |
| 版本历史 / 码字会话 / 人物 / 故事线 / 设置 | — | 既有浮层 / 抽屉 | 7 项中的 5 项 | 入口不变 |

---

## 3. 「新建作品」入口

### 3.1 为什么放在右上主操作胶囊

- 主人明确要求「新建作品不放更多，放主页面顶部或右侧显眼处」。右上角是视觉落点最稳定、最像「开始一个动作」的位置，与 macOS 工具组习惯一致。
- 右上胶囊本来只承载「搜索 / 批注 / 专注」三个即时动作；把「＋ 新建作品」作为带文字的主段放在最左，胶囊就从「三个图标」升级为「一个主页级工具组」：**左侧表达当前作品，右侧承载主页级动作**，左右分工清晰。
- 相比左上再加一枚胶囊（方案 B），方案 A 只保留一个右侧胶囊锚点，不拉长左上作品切换区，不增加主页胶囊数量（详见 3.5）。

### 3.2 主段位置、尺寸与状态（方案 A）

| 项 | 规格（原型实测 1440×900 / 1440 下） |
|---|---|
| 位置 | 右上主操作胶囊最左侧：`「＋ 新建作品」段 → 1px×20px 分隔线 → 搜索 → 批注 → 专注` |
| 外层胶囊 | 高 `52px`、`padding: 6px`、`gap: 4px`、圆角 `26px`（胶囊 999 级）、白底 `--glass` + `1px solid --edge` + `--float`；总宽实测 **292px**（规格约 300px；由主段 `min-width: 140px` + 分隔线 + 3×39px 图标圆按钮 + 间距 + 内边距组成） |
| 「＋ 新建作品」段 | 高 `39px`、圆角 `999px`、`padding: 0 14px 0 10px`、`min-width: 140px`、透明底、`flex: none; white-space: nowrap` |
| 内部 | 左侧加号 `WhiteIcon add` 14px，颜色 `--accent`；文字「新建作品」`13px / 650`，颜色 `--ink`；图标与文字间距 6px |
| 分隔线 `.tools-sep` | `1px × 20px`，`--edge`，左右 margin 2px（与 gap 4px 合计约 6px 呼吸） |
| 三键图标 | 搜索 / 批注 / 专注各 `39px` 圆形；批注保留未处理计数徽标（示例为 2，`--accent` 底、白字、2px 白色描边） |
| 默认 | 透明底、`--ink` 字、加号 `--accent`（**不加实心蓝底**） |
| hover / 打开态 | 底色 `--work-hover`（#F3F3F5），文字 `--emphasis`（#3B3B40）；`aria-expanded="true"` 同 hover |
| active | `transform: scale(.97)`（覆盖全局按钮 `.95`） |
| focus-visible | 现有 `--ring`（`0 0 0 2px var(--focus)` #62626B） |
| 禁用 | 不适用 |
| 窄窗 900×640 | 胶囊仍 292px，不与左上作品切换重叠（实测间距 > 14px）、不出视口、不挤压纸页标题（顶栏在纸页外独立绝对定位） |
| 极窄窗 ≤640px（420×640） | 主段收为 39px 图标按钮（隐藏文字、`aria-label="新建作品"`），分隔线隐藏，胶囊约 182px，不溢出 |
| 键盘 / 语义 | `<button aria-label="新建作品" aria-haspopup="dialog" aria-expanded aria-controls="new-work-popover" aria-keyshortcuts="Meta+Alt+N" title="新建作品 · ⌘⌥N">`；Enter / Space 打开（输入法组合期不响应） |
| 专注态 | 隐藏主段、分隔线、搜索、批注与左上作品切换；「专注」键保留用于退出 |

### 3.3 新建作品浮层 `.new-work-popover`（324px）

**位置与锚定**

- 方案 A：在**整只右上胶囊正下方右对齐**弹出（`right = 胶囊 right`，`top = 胶囊 bottom + 10px`），宽 `min(324px, calc(100vw - 24px))`；不跳页、不居中、不遮罩（`aria-modal="false"`，无 backdrop）。1440 实测：`left 1066 / right 1390 / top 89 / bottom 321`，在 Aa 浮钮上沿（324）之上留 3px，不遮 Aa。
- 窄窗 900×640 实测：`left 545 / right 869 / top 83 / bottom 315`，与胶囊右缘对齐、不出视口；底部空间不足时自动向上翻转。
- 方案 B（仅评审）：锚定在左上独立「＋ 新建作品」胶囊下方左对齐（1440 实测 `left 244 / top 89`）。

**浮层规格**

| 项 | 规格 |
|---|---|
| 容器 | 宽 324px；圆角 `22px`；内边距 `16px`；白底 `--panel`；`1px solid --edge`；`--float` 投影；入场 `r4-white-in / white-in 0.18s ease-out`（位移 5px 内） |
| 标题行 | 左「新建作品」14px / 695；右侧 26px 圆形关闭按钮（`aria-label="关闭新建作品"`） |
| 作品名 | `<label for="nw-input">作品名</label>` 12px / 650 `--emphasis`；单行输入框高 38px、圆角 `14px`、`--field` 底、placeholder「给新作品起个名字」，聚焦时白底 + `--edge` 边 + `--ring`，**自动聚焦** |
| 主按钮 | 「＋ 创建并开始写作」整行宽，沿用现有主按钮 `.btn-primary`（`--accent` 底、白字、圆角胶囊） |
| 次链 | 「从文件导入…」文字按钮（上传图标 13px + 12px / 600 `--muted`，hover `--work-hover` + `--emphasis`）→ 关闭浮层、打开作品面板并聚焦 / 高亮导入区（`#import-drop`） |
| 说明 | 「新作品保存在本机，可随时在左上角切换。」11px `--muted`，顶部 65% `--edge` 分隔线 |

**状态与错误态**

| 状态 | 表现 |
|---|---|
| 打开 | 清空输入与错误；`aria-expanded="true"`；`requestAnimationFrame` 聚焦输入框（不用 `alert()` / 居中模态） |
| 输入中 | 任意输入自动清除内联错误（`aria-invalid` 移除） |
| 空名提交 | 输入框下方内联错误（`role="alert"`，13px `alert` 图标 + `--ink` 650 文字）：「请填写作品名。」；输入框边框 accent 混合色、`aria-invalid="true"`；浮层不关闭；焦点回输入框 |
| 超过 30 字 | 「作品名最多 30 个字。」（`maxlength=30` 软限制 + 提交校验兜底） |
| 重名提交 | 「已有同名作品，请换一个名字。」；不创建、不切换、不关闭 |
| 提交成功 | 新作品创建并切入第 1 章「未命名章节」、关闭浮层、焦点落正文（自绘光标常亮）、toast「已新建作品《作品名》」（无撤销按钮，约 9s 自动消失） |
| Esc | 关闭浮层并把焦点还给当前锚点（方案 A：`#new-work-seg`；方案 B：`#new-work-pill-b`）；输入法组合期不抢键 |
| 点外 | 点空白画布：阻止抢焦点、关闭并把焦点还给锚点；点正文 / 其它可聚焦控件：关闭但不抢焦点（让点击目标正常获得焦点） |
| 从文件导入… | 关闭浮层；打开作品面板，聚焦导入区并显示 2px `--ring` 高亮（`is-focus`） |
| 专注态 / 现状对照 | 浮层与入口隐藏；打开其它浮层（搜索 / 批注 / 更多 / 作品面板 / 排版）前自动关闭新建浮层 |

### 3.4 创建后的落点与反馈

1. 新作品加入作品列表（原型内存；工程接入走 `createBlankProject` + `saveProjects` / `saveWhiteDrafts` / `saveWorkVersions`），第 1 章为「未命名章节」、0 字、无内容。
2. 立即切换到新作品：左上作品名更新、纸页标题「未命名章节」、章节眉题「第 1 章」、底栏唯一当前胶囊 `01 未命名章节`、进度 0%、byline `0 字`；应用新作品默认排版（38 字 / 18px / 1.84 / 系统 → 正文列 696px、纸页 824px）。
3. 浮层关闭；焦点落到正文 `textarea#writer`（选区 0,0，自绘光标 `is-solid` 常亮 600ms）；新作品首章标题保持可点击 / Enter 编辑，沿用现有标题内联编辑能力。**待确认点 2**：是否也要像「＋ 新章」一样自动进入标题编辑态（当前推荐先聚焦正文，不打断“先写两句”的路径）。
4. 底部现有 toast 显示「已新建作品《作品名》」，无撤销按钮（新建作品可切回旧作品，不提供撤销删除，避免误删）。
5. 重开浮层 / 作品面板仍能看到新作品（原型会话内保留；真实应用按本机存储持久化）。
6. `⌘⌥N`（Meta+Alt+N，Windows / Linux Ctrl+Alt+N）：非组合输入时打开新建作品浮层并聚焦输入框；已在浮层内则重新聚焦输入框；`compositionstart` 之后、`isComposing / keyCode 229` 期间不响应。`⌘⇧N` 已给「新建下一章」，`⌘⌥N` 与现有 `⌘⌥↓` / `⌘⌥A` 不冲突（工程接入时需把 `KeyN` 加进 `isAppShortcut` 的 `altKey` 白名单并位于输入法保护之后）。

### 3.5 方案 A（推荐）与方案 B 对比

| 维度 | 方案 A（推荐，默认） | 方案 B（评审对照，仅设计稿开关内可切） |
|---|---|---|
| 位置 | 「＋ 新建作品」是右上主操作胶囊最左侧带文字主段 | 左上作品切换右侧加一枚独立「＋ 新建作品」玻璃胶囊（高 52 / 圆角 26 / 白底 + 1px edge + `--float`）；右上保持原三键胶囊 |
| 实测 | 右上胶囊 292px（含主段 + 分隔线 + 3 键）；浮层 324px 右对齐胶囊下方；不遮 Aa（top 89 / bottom 321，Aa top 324） | 独立胶囊 107px 宽，距作品切换 10px；右上三键胶囊 139px；浮层在独立胶囊下方左对齐（left 244），**会盖住纸页左上标题区**（纸页 left 308） |
| 语义 | 一个动作胶囊承载全部主页级工具；左上只表达“当前作品 / 切换”，左右分工清晰 | 作品族语义更强（切换与新建挨在一起）；但「新建作品」是动作而非“当前作品”，与作品切换器并排略混语义 |
| 视觉锚点 | 主页仍只有 1 处胶囊（右上） | 主页新增两处胶囊（左上独立 + 右上三键），视觉锚点变多，左上区域被拉长 |
| 浮层遮挡 | 浮层在右上，位于纸页右侧留白与顶栏下方，基本不遮正文 / 标题 | 浮层从左上展开，直接遮挡章节眉题与大标题左侧 |
| 窄窗 / 极窄窗 | 900 宽仍不重叠；≤640 主段收为 39px 图标 | 900 宽左上 = 作品切换 184 + 10 + 独立胶囊 107 ≈ 301，右上三键 139，仍可；420 宽更紧 |
| 结论 | **推荐 A**：一个动作胶囊承载全部主页级工具，左右分工清晰，新增锚点最少 | 仅保留在评审开关内供主人对比位置，默认不启用 |

### 3.6 与作品面板 / 导入的关系

- **能力并存，不重复造逻辑**：作品面板（左上作品切换点开，360px / 圆角 22px / 白底）继续提供：切换作品（点击作品行，活动行显示对勾）、新建作品（行内表单：空名 / 重名 / 超长同样内联报错，成功后提示「已新建《X》，点击作品行即可开始写作。」但不自动切换）、导入（点击 / 拖拽 txt、md、doc、docx，≤20 MB；解析态 → 成功态「已导入《X》 共 N 章 · 约 X 字」+「打开作品 / 继续导入」；示例稿件「雨夜归舟.md」）、每行 `…` 行内菜单「导出 Markdown…」。
- **主入口在右上胶囊**，浮层里「从文件导入…」不直接开文件选择器，而是关闭浮层并打开作品面板、聚焦并高亮导入区，复用既有工作台导入逻辑与错误文案。
- 作品面板与新建浮层互斥打开；点外 / Esc 关闭；作品面板打开时点击其它顶栏入口会切换。
- 原型中为验证「排版按作品保存」与切换，内置第二部作品《雾中站台》（42 字 / 17px / 舒展 2.05 / 宋体），切回《最后一班电梯》恢复其默认排版。

### 3.7 更多菜单：最终 7 项

- 新方案菜单分组与顺序（3 组 7 项）：
  - **作品**：导出 Markdown…（⌘⇧X）、导入作品…（⌘⇧O）
  - **工作台**：版本历史（⌘⇧H）、码字会话（⌘⇧T）、人物（⌘⇧C）、故事线（⌘⇧L）
  - **设置**：设置…（⌘,）
- 移除：「排版…」（⌘⇧P 仅作 Aa 浮层开关，不再出现在菜单）与「新建作品…」（主入口移到右上胶囊，作品面板内仍保留新建）。
- **兼容说明**：HEAD `0690707` 的 `MoreMenu.tsx` 实际有 **9 项**（作品组含「新建作品…」、工作台组含「排版…」）。本轮两项都移除，验收口径明确为 **7 项**；评审开关的「现状」对照里保留 9 项供对比。导入作品仍留在更多菜单（且点击后打开作品面板并聚焦导入区）。

### 3.8 验收要点（新建作品）

- 方案 A 胶囊含「＋ 新建作品」主段 + 1px×20px 分隔线 + 3 个 39px 图标按钮（批注保留计数徽标），高 52 / padding 6 / 圆角 26 / gap 4 / 白底 + edge + float；主段 39px 高 / 999px 圆角 / padding 10·14 / 14px accent 加号 / 13px·650 ink 字 / 透明底；hover `--work-hover` + `--emphasis`、active `scale(.97)`、focus-visible `--ring`；总宽 292px，不挤压左上作品切换。
- 鼠标点击 / 键盘 Enter / `⌘⌥N` 打开 324px 浮层；输入框自动聚焦；空名 / 重名 / 超长内联报错不弹 alert；提交成功切换新作品、第 1 章「未命名章节」、聚焦正文、toast「已新建作品《X》」；重开面板 / 浮层仍存在。
- Esc / 关闭按钮 / 点空白关闭并归还焦点到「＋ 新建作品」；「从文件导入…」打开作品面板并聚焦导入区。
- 方案 B 仅在评审开关切换后出现：左上独立玻璃胶囊可见、右上回到三键；点击同样可新建作品；Esc 焦点回到独立胶囊。
- 更多菜单 7 项且顺序正确，无「排版」「新建作品」字样与 `data-ux="menu-typography" / "menu-new-work"`；作品面板 4 项能力（切换 / 新建 / 导入 / 行内导出）均在。

---

## 4. 右上胶囊重设计

### 4.1 保留了什么（主人喜欢的设计）

- **圆角玻璃胶囊造型**：外层仍是白色玻璃（`--glass`）+ `1px solid --edge` + `--float` 柔和投影，位置仍在右上角，高度 52px / 圆角 26px（胶囊级 999 视觉），padding 6px、gap 4px。
- **图标圆按钮**：搜索 / 批注 / 专注仍是 39px 圆形按钮、`--tool-text` 图标色、hover `--hover` + `--emphasis`、打开 / 按下 `--tint` + `--emphasis`；批注保留未处理计数徽标（`--accent` 底 + 白字 + 2px 白色描边）。
- **白底 + 1px 淡边 + 浮投影**的统一浮层质感，没有改成实心色块或分段控件。

### 4.2 改了什么

- 在胶囊最左侧新增**带文字的「＋ 新建作品」主段**（39px 高、999 圆角、透明底、加号 `--accent`、文字 13px/650 `--ink`），后接 `1px × 20px --edge` 竖分隔线，再接三键。
- 胶囊从 3 键（147px）变为主段 + 分隔线 + 3 键（实测 292px ≈ 300px），整体仍不挤压标题、不出视口；≤640px 主段收为 39px 图标按钮。
- 胶囊只增加「新建作品」一个动作，不改变三键的图标语义与排序。

### 4.3 三键搜索 / 批注 / 专注功能不变的理由

- 这三个动作是写作时的**高频即时工具**，且都与「当前正文 / 当前窗口状态」直接相关：搜索与批注是呼出式非模态浮层，专注是窗口级模式切换；三者已形成稳定的肌肉记忆（`⌘F` / 批注徽标 / `⌘⇧E`），第 4 轮没有必要改动。
- 新增「新建作品」是“起始动作”，放在工具组最左并用文字 + 分隔线区分层级；三键保持纯图标，避免整只胶囊文字过多、视觉重心右移。
- 排版不放进胶囊：排版是持续可见的参数调节，贴在纸页右缘 Aa 更就近；放进来会变成第四 / 第五个图标，稀释三键节奏（沿用第 3 轮判断）。

### 4.4 尺寸与窄窗

| 场景 | 表现 |
|---|---|
| 1440×900 | 胶囊 292×52，右缘贴 `--edge-space`（50.4px）；浮层右对齐胶囊右缘，不遮 Aa |
| 1280×800 | 胶囊不挤压左上作品切换（间距 > 600px），纸页 824 / 正文 696 不变 |
| 900×640 | 胶囊 292×52，右缘距视口 31.5px，左缘距作品切换 > 14px；顶栏顶 y=17，纸页 top 96 无重叠 |
| 420×640 | 主段收为 39px 图标（`aria-label="新建作品"`），分隔线隐藏；胶囊约 182px，左上作品文字截断，无横向溢出 |
| 专注态 | 主段 / 分隔线 / 搜索 / 批注 / 作品入口隐藏，仅保留 39px 专注键（仍在胶囊容器内） |

### 4.5 工程交接与验收

- `src/App.tsx` 顶栏：`.top` 右侧 `.tools.glass` 内最前插入「＋ 新建作品」`button.new-work-seg` 与 `span.tools-sep`；`.top` 左侧可用 `.top-lead` 包裹 `.work`（为方案 B 预留，生产不启用）。`openPanel` / 专注态逻辑把 `newWorkOpen` 纳入互斥与隐藏。
- `src/white.css`：按 `design/round4-components.css` 第 1 节新增 `.new-work-seg / .tools-sep / .top-lead` 与 `.tools` 尺寸调整；`.white-app.focus` 隐藏 `.new-work-seg / .tools-sep`。
- 验收：第 3.8 节胶囊几何 / 状态与截图 `01-first-screen-1440.png`、`09-review-variant-b.png`、`10-scheme-b-with-popover.png`。

---

## 5. Aa 排版浮层：滑块与横向滚动选择器

### 5.1 为什么用滑块 + 横向滚动选择器

- **连续量用滑块**（每行字数 30–80、字号 15–20）：范围大、需要“拖动手感 + 实时预览”。滑块 + 右侧大数值 + 两端刻度 + 两侧 −/＋ 微调，比一排 −/＋ 步进器更直观地表达“当前处于范围的哪里”，拖动时纸页宽度、Aa 位置、正文与自绘光标同步变化，写作不打断。
- **离散量用横向滚动选择器**（行距 3 档、字体 4 档）：选项少但每个选项需要展示自己的样张（行距的两行名称 + 数值；字体的 22px「墨」字用各自字体渲染）。卡片 + 横向 `scroll-snap` 比一排小胶囊 / 下拉更可读，也避免小按钮挤在一行；在 320px 浮层内仍可滑动看到全部选项。
- 所有控件都留在纸页旁（Aa 下方），不离开正文、不遮正文列（桌面 1440 默认），即时联动、无「完成」按钮。

### 5.2 浮层整体

| 项 | 规格（原型实测） |
|---|---|
| 入口 | 纸页右缘 36px 圆形「Aa」浮钮（第 3 轮沿用）：桌面中心对齐纸页右缘（1440 时 x=1132）、`top: calc(38vh - 18px)` = 324；≤1000px 贴视口右缘 10px；专注态隐藏 |
| 打开态 | Aa 保持激活：`--ring`（2px #62626B）+ `--emphasis` 文字 + 白底；`aria-expanded="true"`；`⌘⇧P` 开关 |
| 浮层 | 宽 `min(320px, calc(100vw - 24px))`；内边距 `16px`；圆角 `22px`；白底 `--panel`；`1px solid --edge`；`--float` 投影；入场 0.18s ease-out（位移 5px） |
| 头部 | 「排版」14px/695 + 26px 圆形关闭按钮（`aria-label="关闭排版"`） |
| 底部 | 「恢复默认」文字按钮（回到 38 字 / 18px / 正文 1.84 / 系统）+ 右侧淡色「随作品保存」11px `--muted`；**无「完成」按钮** |
| 桌面定位（1440） | Aa 下方、纸页右侧留白：`left = vw - 320 - 12 = 1108`，`top = Aa.bottom + 10 = 370`，bottom ≈ 866；`left 1108 ≥ 正文列右缘 1068`，不遮正文列、不遮 Aa；底部不足时向上翻转 |
| 空间不足 | 1280×800（右侧留白 < 320）与窄窗（≤1000）向左翻转；900×640 实测 `left 526 / right 846 / top 120 / bottom 616`，不出视口、不遮 Aa；`< 320px` 宽时浮层宽回落 `100vw - 24px` |
| 拖动锁定 | 拖动滑块期间浮层不重排（避免纸页变宽时浮层翻转、滑块从指针下跳走）；松手后再归位 / 翻转 |
| 初始焦点 | 打开后焦点进入首个控件（字数 − 按钮）；Tab 顺序见 5.5 |

### 5.3 滑块：每行字数 / 字号

| 项 | 每行字数 | 字号 |
|---|---|---|
| 范围 / 步进 / 默认 | 30–80 / 1 / 38 | 15–20 / 1 / 18px |
| 右侧值 | `38 字`，13px / 650 / `tabular-nums` / `--ink` | `18 px`，同规格 |
| 两端刻度 | `30` / `80`，11px `--muted` | `15` / `20` |
| 微调按钮 | 两侧 32px 圆形 `−` / `＋` 图标按钮，默认底色 `--hover`（#EEEEF0），hover `--tint`，active `scale(.94)`，禁用 `opacity .36` | 同左 |
| 轨道 | 高 4px、圆角 999px；已选段 `--accent`，未选段 `--edge`；已选宽度按进度 `8px + (100% - 16px) × p` 绘制（与拇指中心对齐） | 同左 |
| 拇指 | 16px 白色圆（#FFFFFF）+ 1px `--edge` + 小投影 `0 1px 3px rgba(22,22,22,.16)`；hover / active 放大 1.15 并带 `--ring`；focus-visible 放大 1.1 并带 `--ring` | 同左 |
| 实现 | **原生 `<input type="range">`** 透明轨道 + 自绘 rail / fill / thumb（保留原生拖动、键盘与无障碍语义），`role` 隐式为 slider，带 `aria-label / aria-valuemin / aria-valuemax / aria-valuenow / aria-valuetext` | 同左 |
| 键盘 | ← / → 步进 1；Home → 30；End → 80（原生 range 行为）；到边界时对应 −/＋ 禁用 | ← / → 步进 1；Home → 15；End → 20 |
| 实时联动 | 拖动 / 键盘 / −＋ 即时写入 `--manuscript-width = ceil(N × fontSize × 1.017)`，纸页宽 = 列宽 + 128、正文列宽、Aa 位置、自绘光标 x 同步；不改正文内容 | 写入 `--body-font-size`，纸页宽 / 列宽联动，自绘光标高 = 1.2em 且按新行盒居中；数值文本 `18 px` / `aria-valuetext="18 像素"` |
| 与现有实现关系 | 替换 `TypographyModal.tsx` 里的「滑块 + 数字输入 + 步进器」混合形态；范围 / 步进 / 默认值不变 | 同左 |

### 5.4 横向滚动选择器：行距 / 字体

**行距选择器（3 档）**

| 项 | 规格 |
|---|---|
| 选项 | 紧凑 `1.60` / 正文 `1.84`（默认）/ 舒展 `2.05` |
| 卡片 | 宽 `88px`、高 `46px`、圆角 `14px`；内部两行：名称 `12px / 650` + 数值 `11px --muted`；间距 2px |
| 容器 | `display: flex; gap: 8px; overflow-x: auto; scroll-snap-type: x mandatory; scroll-padding-left: 2px`；隐藏滚动条（`scrollbar-width: none` + `::-webkit-scrollbar { display: none }`）；项 `scroll-snap-align: start`；3 项 3×88+16=280px + 4px padding 在 320px 浮层内等宽排布（无需滚动，仍可 Tab / 点击） |
| 未选 | 白底 #FFFFFF + `1px solid --edge`；名称 `--emphasis` |
| 选中 | `--tint`（#EDEDF0）底 + `1px` accent 混合描边 `color-mix(--accent 45%, --edge)` + 名称 `--accent`；数值保持 `--muted` |
| 交互 | 点击即时改 `--body-line-height`（正文行高 = 1.60/1.84/2.05 × 字号），自绘光标按新行盒重新居中；hover `--work-hover`；active `scale(.97)`；focus-visible `--ring` |
| 键盘 / ARIA | 容器 `role="radiogroup" aria-labelledby="lbl-lh" aria-label="行距"`；项 `role="radio" aria-checked tabindex`（roving tabindex：仅选中项 `0`）；← / → / ↑ / ↓ 移动选择并聚焦、Home / End、Enter / Space 选择；垂直滚轮在可横向滚动时转横向，触控板横向滑动原生支持 |

**字体选择器（4 档）**

| 项 | 规格 |
|---|---|
| 选项 | 系统（默认）/ 宋体 / 黑体 / 楷体；各字体栈与 `src/services/typography.ts` 一致（`system` 标签在浮层内显示为「系统」） |
| 卡片 | 宽 `72px`、高 `62px`、圆角 `14px`；上方 22px「墨」用各自字体渲染（`font-family` 内联各栈），下方名称 `11px / 650` |
| 容器 | 同款横向 `scroll-snap` + 隐藏滚动条；4 项 4×72+3×8=312px（+4px padding）> 320px 浮层内容宽 290px → **可横向滑动**（实测 `scrollWidth 316 / clientWidth 290`），首屏露出第 4 张「楷体」卡片边缘作为可滚动提示 |
| 选中 / 未选 | 同左（`--tint` 底 + accent 混合描边 + 卡片文字与「墨」字 `--accent`） |
| 交互 | 点击即时改 `--body-font-family`（正文与光标镜像同步使用新字体栈）；滚轮纵向转横向（实测 `scrollLeft > 0`）；键盘 ← / → / ↑ / ↓ / Home / End 切换并自动滚动到可见；点击时 `scrollIntoView` 到最近可见位置 |
| ARIA | 同左，`role="radiogroup" aria-labelledby="lbl-font" aria-label="字体"`、项 `role="radio" aria-checked` |

### 5.5 键盘、ARIA 与焦点管理

- **打开**：点击 Aa 或 `⌘⇧P`（非组合输入、非专注态）打开；焦点进入 `#chars-minus`（字数 −），再 Tab 顺序：
  `chars-range → chars-plus → size-minus → size-range → size-plus → 行距选中项 → 字体选中项 → type-reset`（行距 / 字体选择器各自只有一个 Tab 停靠点）；Shift+Tab 从 `chars-minus` 回到关闭按钮 `type-close`。
- **关闭**：Esc / 关闭小按钮 / 点空白画布 → 关闭并归还焦点到 Aa；点正文等可聚焦元素 → 关闭但不抢焦点；`⌘⇧P` 再次按下关闭并归还焦点到 Aa。
- **互斥**：打开搜索 / 批注 / 更多 / 作品面板 / 新建作品浮层时自动收起排版浮层；打开排版浮层时自动收起这些浮层与预览；进入专注态关闭并隐藏。
- **输入法保护**：所有快捷键（`⌘⇧P` / `⌘⇧N` / `⌘⌥N`）与选择器键盘处理在 `compositionstart` 之后、`isComposing / keyCode 229` 期间直接返回，不抢键。
- **reduced-motion**：`prefers-reduced-motion: reduce` 下浮层 / 选择器 / 新建作品浮层无动画过渡（`animation: none; transition: none`、`scroll-behavior: auto`），自绘光标常亮不闪烁。

### 5.6 实时联动链路

```
拖动滑块 / 键盘 / −＋ / 点击选择器
  → typography（每行字数、字号、行距、字体）
  → 写入 .white-app CSS 变量：--manuscript-width、--body-font-size、--body-line-height、--body-font-family、--body-letter-spacing
  → resizeEditor（textarea 高度）；纸页 .manuscript / .sheet 宽度联动；正文列严格等于 --manuscript-width
  → positionTypeAnchor（Aa 跟随纸页右缘；窄窗固定右 10）；positionPopover（浮层重算，拖动中跳过）
  → updateWriterCaret（自绘光标镜像重新测量：2px × 1.2em，行盒内居中）
  → 同步当前作品 typography（工程：updateTypography → saveTypographySettings，键 inkstone.project.<id>.typography 不变）
```

### 5.7 与第 3 轮 Aa 浮钮 / 纸页的关系

- **沿用**：Aa 浮钮形态（36px 圆形 / 白底 / edge / float / 13px·650「Aa」）、桌面骑纸页右缘约 38vh、≤1000px 贴右 10px、`⌘⇧P`、专注隐藏、打开态 `--ring + --emphasis`；纸页与 `--manuscript-width = ceil(N × fontSize × 1.017)` 计算不变；排版范围 / 默认值 / 按作品保存不变。
- **修改**：浮层宽 304 → **320px**、内边距 14 → **16**、标题行 / 间距按新字号阶梯；每行字数 / 字号由“步进器为主 + 滑轨”改为**滑块为主 + 右侧大数值 + 两端刻度 + 两侧 −/＋ 微调**；行距 / 字体由分段胶囊改为**横向滚动选择器**（88×46 / 72×62 卡片）；底部去掉旧版紧凑排布，保持「恢复默认 + 随作品保存」；新增拖动期间浮层不重排的细节。
- **删除**：旧居中 520px 排版模态（`TypographyModal` + `ModalDialog` 包裹）、「排版…」更多菜单项。

### 5.8 验收要点（Aa 浮层）

- 320px / 圆角 22 / 内边距 16 / 白底 edge float；1440 落在 Aa 下方纸页右侧留白（left 1108 ≥ 正文列右缘 1068、top 370 ≥ Aa.bottom 360、不遮 Aa）；Aa 打开态 ring + emphasis；无「完成」。
- 滑块：30–80 / 15–20、步进 1、默认 38 / 18；轨道 4px（accent / edge）、拇指 16px 白圆 + 1px edge + 投影；数值 13px/650 tabular-nums；刻度与 32px −/＋；`aria-valuenow / aria-valuetext` 同步；**真实鼠标拖动**与 ←/→/Home/End 生效；拖字数联动 `--manuscript-width`、纸页、正文列、Aa；拖字号联动正文 computed 字号与光标高（15→18px、18→21.6px、20→24px）及行盒居中；边界 −/＋ 禁用。
- 选择器：行距 88×46、字体 72×62、圆角 14、选中态 `--tint` + accent 混合边 + accent 字；横向 scroll-snap + 隐藏滚动条；字体容器可横向滚动（316 > 290）且滚轮可滚；点击 / 键盘方向键 / Home / End 即时生效（舒展 36.9px / 紧凑 28.8px；宋体 / 黑体 / 楷体字体栈）；roving tabindex 正确。
- Tab 顺序、初始焦点、Esc / 点外 / `⌘⇧P`、搜索 / 批注 / 更多 / 新建作品 / 作品面板互斥、专注隐藏、reduced-motion 均通过。

---

## 6. 纸页与组件样式统一表

以下规则写进 `design/round4.html`、`design/round4-components.css` 并在 `design/round4-components.tsx` 中贯彻；不新增颜色 token。

### 6.1 圆角阶梯

| 层级 | 圆角 | 应用 |
|---|---|---|
| 纸页 | `28px`（窄窗 ≤1000px `22px`） | `.sheet` |
| 大浮层 / 菜单 / 弹出层 | `22px` | 新建作品浮层、排版浮层、作品面板 / 章节 / 搜索 / 批注面板、更多菜单、章末预览（本轮把旧面板 29px、预览 28px 统一收为 22px） |
| 胶囊按钮 | `999px` | 「＋ 新建作品」主段、`＋ 新章`、按钮、review / toast 按钮 |
| 工具容器 | 高 `52px` / 圆角 `26px` | 右上主操作胶囊、左上方案 B 胶囊、底栏章节胶囊（deck） |
| 图标按钮 | 圆形（`50%`） | 39px 顶栏工具 / 底栏圆钮、36px Aa、33px 面板关闭、32px 滑块 −/＋、26px 浮层关闭、30px 作品行 `…` |
| 输入框 / 卡片 | `14px` | 新建作品输入框、排版选择器卡片（行距 / 字体）、作品行、菜单项 / 导入区 / 行内表单输入（12px 紧凑项除外） |
| 行内小项 | `10–12px` | 菜单项 12px、导入链接 8–10px、toast action 12px 等沿用第 3 轮 |

### 6.2 高度与投影

| 项 | 规格 |
|---|---|
| 主浮层 | 统一 `--float` 柔和投影 + `1px solid --edge` + 白底 `--panel`；同类浮层不出现第二套阴影 / 边框（新建作品浮层、排版浮层、作品面板、更多菜单、章末预览、toast 均遵守） |
| 纸页 | `inset 0 0 0 1px color-mix(--edge 55%, transparent)` 淡描边 + 两层柔和投影 `0 1px 2px rgba(0,0,0,.03), 0 14px 36px rgba(0,0,0,.045)`；`:focus-within` 投影略深、不换蓝边；专注态去描边 / 投影 |
| 顶栏 / 底栏容器 | 高 52px、圆角 26px；padding 6px、gap 4px（deck 6px 8px / gap 8px 保持内容宽度 538） |
| 按钮 | 主按钮 `.btn-primary` 高 34–36px、圆角 17–18px；`＋ 新章` 30px；顶栏 / Aa / −＋ 见上 |
| 浮层宽度 | 新建作品 324px；排版 320px；作品面板 360px；章节 340px；搜索 / 批注 358px；更多 252px |

### 6.3 字体阶梯

| 用途 | 规格 |
|---|---|
| 控件标签（每行字数 / 字号 / 行距 / 字体 / 作品名 / 分组小标） | `12px / 650`，`--emphasis`，`letter-spacing .01em` |
| 主数值（38 字 / 18 px / 进度 %） | `13px / 650`，`tabular-nums`，`--ink` |
| 浮层标题 / 菜单标题 | `14px / 695–700`（新建作品 / 排版），面板标题 `16px / 695`，菜单项 `13px` |
| 说明 / 淡色提示 | `11–12px`，`--muted`，行高 1.45–1.55 |
| 作品名输入 | `13.5px`；卡片选择器名称 12px（字体卡 11px）、数值 11px；字体卡「墨」22px |
| 中文 eyebrow | 保留现有中文眉题（章节眉题 `.meta`、菜单分组），不新增全大写英文 eyebrow 装饰 |
| 正文 | `--body-font-size`（15–20，默认 18）/ `--body-line-height`（1.60 / 1.84 / 2.05）/ `--body-font-family` / `letter-spacing .017em`，不变 |

### 6.4 颜色纪律

- 强调蓝 `#0066CC` **只用于**：当前章胶囊圆点 / 标签、选区与自绘光标、滑块已选段、选中项文字 / 描边（行距 / 字体卡片、选择器选中态、Aa 打开态 ring 之外的 accent 文本）、主按钮（「创建并开始写作」）、「＋」图标（新建作品 / 新章 / 作品面板新建）、批注计数徽标、导入成功提示文字、toast / review 的强调按钮与标注点编号。
- 其余全部白 / 墨 / 灰阶：浮层白底 + `--edge` 描边；作品名错误为 `--ink` 650 文字 + accent 图标 / 输入框 accent 混合边（不铺错误红底）；行距 / 字体未选白底；hover 仅 `--hover / --work-hover / --tint`。
- **无渐变**（进度感只由 rail + fill 两段实色表达）、**无彩色状态底**、无暗色、无柔灰 / 鸢尾紫。

### 6.5 动效

| 场景 | 时长 / 曲线 |
|---|---|
| hover / 文本 / 底色变化 | `0.16–0.18s` ease（默认 ease） |
| 浮层弹出 | `0.18s ease-out`，`r4-white-in / white-in`：透明度 + 位移 5px（≤6px） |
| 按钮 active | `scale(.95 / .97 / .96 / .94)` 轻按反馈 |
| 光标 | 输入后常亮 600ms → `r4-caret-blink / caret-blink` 1.06s 周期（约 55% 可见） |
| 选择器滚动 | 键盘切换 `scrollTo({ behavior: "smooth" })`；滚轮直接改 `scrollLeft` |
| reduced-motion | 全部 `animation: none; transition: none; scroll-behavior: auto`；光标常亮 `opacity: 1` |

---

## 7. 相对现有实现（HEAD `0690707`）增减清单

> 本轮**均未实际修改** `src/`；下表为交接清单。评审开关与现状对照仅存在于 `design/round4.html`。

### 7.1 新增

| 项目 | 预计涉及文件 | 说明 |
|---|---|---|
| 顶栏「＋ 新建作品」主段 + 1px×20px 分隔线（方案 A 胶囊结构） | `src/App.tsx`、`src/white.css` | `.new-work-seg` + `.tools-sep`；`⌘⌥N` 开关与组合期保护 |
| 新建作品锚定浮层 `NewWorkPopover`（324px） | 新增 `src/components/white/NewWorkPopover.tsx`（或 App 内）、`src/App.tsx`、`src/white.css` | 校验空 / 超长 / 重名；自动聚焦；Esc / 点外归还焦点；「从文件导入…」→ 打开作品面板导入区；创建后切换新作品 + 聚焦正文 + toast「已新建作品《X》」 |
| 滑块组件 `TypeSlider`（原生 range + 自绘 rail / fill / thumb） | `src/components/white/`（可从 `round4-components.tsx` 拆出）、`src/white.css` | 每行字数 30–80 / 字号 15–20；右侧 13px/650 数值、刻度、32px −/＋；ARIA 与键盘；拖动锁定浮层 |
| 横向滚动选择器 `ScrollPicker` | `src/components/white/`、`src/white.css` | 行距 3 档（88×46）/ 字体 4 档（72×62）；横向 scroll-snap、隐藏滚动条、滚轮转横向、radiogroup / roving tabindex / 方向键 / Home / End / Enter / Space |
| `Sheet` / `NewChapterPill` / `CaretOverlay` 组件化封装（第 3 轮能力） | `src/App.tsx` / `src/components/white/`、`src/white.css` | 将第 3 轮设计稿能力落进 React 组件；示例见 `design/round4-components.tsx` |
| 评审开关方案 A/B 切换 + 4 个编号标注 + 现状对照（仅设计稿） | `design/round4.html`、`design/round4-qa/*` | 独立 `.review-bar` 默认关闭；现状呈现 HEAD 的 9 项更多菜单 / 旧三键胶囊 / 无 Aa / 无纸页 |
| 示例组件代码与样式 | `design/round4-components.tsx`、`design/round4-components.css` | 非生产代码，未接入 `src/`；仅 `import react` |
| 本轮设计说明与验证 | `docs/white-ui-round4.md`、`design/round4-qa/check.cjs`、`check.log`、`results.json`、14 张截图 | 118 项断言全部通过 |

### 7.2 修改

| 项目 | 预计涉及文件 | 说明 |
|---|---|---|
| 右上胶囊结构 | `src/App.tsx`、`src/white.css` | `.tools` 高 52 / padding 6 / 圆角 26 / gap 4，`.tool` 39px；最左新增 `.new-work-seg` + `.tools-sep`；其余三键不变 |
| Aa 排版浮层由「步进器 + 滑轨 + 分段胶囊」改为「滑块 + 横向滚动选择器」 | `src/components/white/TypographyModal.tsx` → `TypographyPopover.tsx`、`src/App.tsx`、`src/white.css` | 浮层宽 304 → 320、内边距 14 → 16；`TypographySettings` / `services/typography.ts` 不变；仍按作品保存 |
| 更多菜单移除「排版…」与「新建作品…」 | `src/components/white/MoreMenu.tsx`、`src/App.tsx` | 9 项 → **7 项**；`MoreAction` 可移除 `"typography"` / `"new-work"`；`handleMoreAction` 去掉 `new-work` 分支（导入分支改为打开作品面板并聚焦导入区） |
| 顶栏 / 面板 / 底栏圆角与高度统一 | `src/white.css` | `.panel-dialog` 29 → 22px；`.peek` 28 → 22px；`.deck` 高 52 / 圆角 26；`.tools` 见上 |
| 专注态隐藏项 | `src/white.css`、`src/App.tsx` | 额外隐藏 `.new-work-seg / .tools-sep`（或整个 `.top-lead`）与新建作品浮层；三键中搜索 / 批注隐藏、专注键保留 |
| 快捷键表 | `src/App.tsx` | 新增 `⌘⌥N`（Meta+Alt+N）打开新建作品浮层；`isAppShortcut` 的 `altKey` 白名单加入 `KeyN`；`⌘⇧P` 改为开关 Aa 排版浮层（不再打开居中模态） |
| docs | `docs/white-ui.md`（实现后更新，本轮不改） | 更多菜单 7 项、新建作品浮层、Aa 排版浮层（滑块 + 滚动选择器）、组件统一口径 |

### 7.3 删除

| 项目 | 预计涉及文件 | 说明 |
|---|---|---|
| 更多菜单「排版…」项、`menu-typography`、`⌘⇧P` 菜单提示 | `src/components/white/MoreMenu.tsx`、`src/App.tsx` | 排版仅由 Aa 浮钮 / `⌘⇧P` 开关 |
| 更多菜单「新建作品…」项、`menu-new-work` | `src/components/white/MoreMenu.tsx`、`src/App.tsx` | 主入口移到右上胶囊；作品面板内行内新建保留 |
| 旧居中 520px 排版模态 | `src/components/white/TypographyModal.tsx`（被 Popover 替换）、`src/white.css` | 去掉 `ModalDialog` / 遮罩 / `.modal.mode-typography` 样式；`services/typography.ts` 与持久化键不动 |
| 排版浮层内旧「数字输入 + 步进器混合形态 / 分段胶囊」 | `TypographyModal.tsx`、`src/white.css` | 被滑块 + 横向滚动选择器替换 |

### 7.4 不改（复用）

| 项目 | 说明 |
|---|---|
| 纯白 token（`src/white.css` 顶部） | 全部沿用，零新增颜色 |
| 搜索 / 批注 / 专注功能与图标 | 三键图标、徽标、浮层、`⌘F` / `⌘⇧E` 不变 |
| 作品面板能力（`WorksPanel.tsx`） | 切换 / 新建 / 导入（txt、md、doc、docx ≤20 MB、示例稿件）/ 行内导出全部保留；只是从作品面板打开时位置在左上作品切换下方 |
| 排版范围 / 默认值 / 按作品存储 | 30–80、15–20、1.60/1.84/2.05、系统/宋体/黑体/楷体；`inkstone.project.<id>.typography`；`computeManuscriptWidth = ceil(N × fontSize × 1.017)` |
| 纸页方案（第 3 轮） | 尺寸 / 内边距 / 圆角 / 描边 / 投影 / 窄窗 / 专注隐藏全部沿用 |
| 底栏章节导航 | 圆点、当前蓝胶囊、目录、按住 / 悬停预览、底栏淡出唤回、`＋ 新章`、撤销、⌘⇧N |
| 自绘光标 | 2px × 1.2em（正文）/ 3px × 1.08em（标题）、600ms 常亮 + 1.06s 闪烁、reduced-motion 常亮、缺省降级 |
| 标题内联编辑 / 输入法组合期保护 / 既有快捷键 | 行为不变；新快捷键遵守同一组合期保护 |

---

## 8. 示例组件代码说明（`design/round4-components.tsx` + `.css`）

### 8.1 文件头与定位

- 两个文件顶部均有注释：用途、对应设计说明章节（第 3–7 节 / 第 3、4、6、7 节）、**非生产代码**、**未接入 `src/`**。
- TSX 只 `import` 自 `react`（含类型），无任何外部依赖；`WhiteIcon` 在文件内按 `WhiteIcons.tsx` 同一套路径内联最小子集，注释标明工程接入时替换为 `./WhiteIcons` 的 `WhiteIcon`。
- 事件回调 props 清晰暴露；受控状态（`TypographySettings`）由父级持有，浮层内部状态（标题 / 错误 / 位置）组件内部管理。

### 8.2 组件清单与职责

| 组件 | 导出 | 关键 props | 职责 / 对应原型 |
|---|---|---|---|
| `TopActionCapsule` | 导出 | `noteCount`、`newWorkOpen / searchOpen / notesOpen / focusMode`、`newWorkButtonRef`、`onNewWork / onSearch / onNotes / onToggleFocus`、`className` | 右上主操作胶囊（方案 A）：`new-work-seg` + `tools-sep` + 搜索 / 批注（徽标）/ 专注；对应 3.2 / 4 节 |
| `NewWorkPopover` | 导出 | `open`、`anchorRef`、`align`、`existingTitles`、`onCreate`、`onImport`、`onClose({restoreFocus})` | 324px 浮层：自动聚焦、空 / 超长 / 重名校验、Enter 提交、Esc / 点外关闭并归还焦点、点空白不抢焦点、resize 重定位；对应 3.3 节 |
| `Sheet` | 导出 | `children`、`id`、`className`、`aria-label` | 白色纸页容器（`.sheet`）；对应 6.1 / 7.4 节 |
| `NewChapterPill` | 导出 | `onCreate`、`chapterCount`、`className` | `＋ 新章` 胶囊 + 1px×16px 分隔线，`title` 动态「接在第 N 章之后 · ⌘⇧N」；对应 5.4 节 / 第 3 轮 |
| `CaretOverlay` | 导出（含 `measureCaret`、`measureTitleCaret`） | `editorRef`、`variant: "body" \| "title"`、`active`、`windowFocused`、`composing`、`revision`、`className` | 镜像测量 + 2px×1.2em / 3px×1.08em；600ms 常亮 → CSS 1.06s 闪烁；选区非折叠 / 失焦 / 窗口失焦 / 组合期隐藏；reduced-motion 由 CSS 常亮；对应 5 节 / 第 3 轮 |
| `ScrollPicker` | 导出（可复用子组件） | `label`、`labelledBy`、`options`、`value`、`onChange`、`variant: "lineHeight" \| "font"` | 横向 scroll-snap 选择器：行距 / 字体卡片、隐藏滚动条、垂直滚轮转横向、radiogroup + roving tabindex + 方向键 / Home / End / Enter / Space、选中自动滚入可见 |
| `TypeSlider` | 导出 | `id`、`label`、`value`、`min`、`max`、`step`、`displayValue`、`valueText`、`onChange`、`onSliderPointerDown`、`firstStepperRef` | 原生 range + 自绘 rail / fill / thumb + 32px −/＋ + 刻度 + 13px 数值；ARIA；`--p` 进度变量 |
| `TypePopover` | 导出 | `open`、`anchorRef`、`value`、`onChange`、`onClose`、`textColumnRight`、`savedHint` | 320px 排版浮层：头部 + 两个滑块 + 行距 / 字体选择器 + 恢复默认 / 随作品保存；定位（Aa 下方留白 / 空间不足向左上翻转 / 窄窗左翻）、拖动期间不重排、初始焦点、Esc / 点外、互斥由父级调用 open/close 控制 |
| `DEFAULT_TYPOGRAPHY`、`FONT_OPTIONS`、`LINE_HEIGHT_OPTIONS`、`computeManuscriptWidth`、`typographyCssVars` | 导出 | — | 与 `src/services/typography.ts` 对齐的常量与工具函数 |
| 使用示意 | 文件末尾注释 | — | 展示 `TopActionCapsule` / `TypePopover` / `NewWorkPopover` / `CaretOverlay` / `Sheet` / `NewChapterPill` 在 App 中的接线方式（注释，不参与运行） |

### 8.3 样式文件约定

- `design/round4-components.css` 只写第四轮新增 / 修改的类：`.top-lead`、`.tools`（尺寸）、`.new-work-seg`、`.tools-sep`、`.new-work-pill-b`（方案 B 评审）、`.new-work-popover` 系列、`.sheet`、`.add-chapter-sep / .add-chapter-pill`、`.caret`、`.type-anchor / .type-popover` 系列（含滑块与选择器）；不重复定义 token。
- 每个 token 使用 `var(--x, fallback)`：`--edge, --accent, --tint, --hover, --work-hover, --muted, --emphasis, --ink, --panel, --glass, --field, --float, --ring, --canvas, --on-primary, --dot-ring`。
- 覆盖 hover / focus-visible / active / 选中（`aria-checked="true"` / `aria-expanded="true"` / `aria-pressed="true"`）/ 禁用 / 窄窗（≤1000、≤640、`@container max-width 420px`）/ 专注态 / `prefers-reduced-motion`。
- 与原型类名一致：`new-work-seg / new-work-popover / nw-* / type-anchor / type-popover / type-slider / type-range / type-pick / type-pick-item / pick-name / pick-note / pick-glyph / add-chapter-pill / caret / sheet`。

### 8.4 编译自检

- 未接入项目编译（不加入 `src/` / `tsconfig` 构建）；仅对单文件做隔离类型检查：

```bash
./node_modules/.bin/tsc --noEmit --jsx react-jsx --skipLibCheck --strict \
  --target ES2022 --module ESNext --moduleResolution bundler --lib ES2022,DOM \
  design/round4-components.tsx
# TypeScript 5.8.3 · exit 0（无输出、无错误）
```

- 已人工通读全部组件：`dangerouslySetInnerHTML` 仅用于内联图标；`useLayoutEffect` 依赖完整；无未定义变量；`React.FormEvent` 已改为导入的 `FormEvent`；滑块的 `onPointerDown` 锁定在 `TypeSlider` 的 `.type-slider-row`（非选择器）。

---

## 9. 工程交接要点（对应文件，不实际改代码）

| 文件 | 要做的事 | 注意 |
|---|---|---|
| `src/App.tsx` | ① 顶栏 `.tools.glass` 最前插入 `＋ 新建作品` 主段与 `.tools-sep`（可用 `TopActionCapsule` 对照）；② 新增 `newWorkOpen` / `newWorkAnchorRef`，与搜索 / 批注 / 更多 / 作品面板 / 排版 / 专注互斥；③ 新增 `NewWorkPopover`：校验 → `createBlankProject` + `saveProjects` + 切换作品 + 聚焦正文 + toast「已新建作品《X》」；「从文件导入…」→ `openWorksPanel(true, workButtonRef.current)`；④ `⌘⌥N` 打开新建作品（`isAppShortcut` 的 `altKey` 白名单加 `KeyN`，组合期保护之后）；⑤ `⌘⇧P` 改为开关 `TypePopover`（替换 `openWorkbench("typography")`）；⑥ 移除 `handleMoreAction` 的 `new-work` / `typography` 分支；`import` 分支聚焦导入区；⑦ 维持按作品 `typography` 状态与 `updateTypography`（写入 `inkstone.project.<id>.typography`）；⑧ `CaretOverlay` 可替换现有 fixed 覆盖层逻辑（或保留现有实现只接组件）。 | 工作台模态 / 面板关闭逻辑里补充 `newWorkOpen`；点击空白关闭时 `preventDefault` 归还焦点；作品面板位置改为锚定左上作品切换（现有 App 的 `positionPanel` 已按 owner 计算，核对即可）；方案 B 生产不启用 |
| `src/white.css` | 合并 `design/round4-components.css` 第 1–7 节；调整 `.tools / .tool / .badge` 尺寸、`.panel-dialog` 圆角 22、`.peek` 圆角 22、`.deck` 高 52 / 圆角 26；专注态隐藏项。 | 全部使用现有 token；纸页 1px inset 环保持不占正文列宽；`@container (max-width: 420px)` 依赖 `.deck { container-type: inline-size }`（第 3 轮已加）；`@media (max-width: 1000px)` 中 Aa 贴右 10px |
| `src/components/white/MoreMenu.tsx` | 从 `groups` 删除「新建作品…」与「排版…」；`MoreAction` 移除 `"new-work"`、`"typography"`（若其它地方不再引用）；保留分组标签 作品 / 工作台 / 设置与既有快捷键提示。 | 最终 7 项顺序固定；HEAD 原有 9 项，此处一并收口 |
| `src/components/white/TypographyModal.tsx` → `TypographyPopover.tsx`（或新增后删除旧文件） | 去掉 `ModalDialog` / `.modal-head / .eyebrow / .modal-body`；改为 `role="dialog" aria-modal="false" aria-label="排版"` 的 320px 非模态浮层；内部用 `TypeSlider` × 2 + `ScrollPicker` × 2；底部「恢复默认」+「随作品保存」；打开时初始焦点到 `chars-minus`；Esc / 点外关闭归还焦点到 Aa；拖动滑块期间浮层不重排。 | 保留 props `project`（用于按作品保存 / 提示）与 `onChange(next)`；常量从 `src/services/typography.ts` 导入；`defaultTypographySettings` 用于恢复默认；`aria-valuetext` 用「38 字」「18 像素」 |
| `src/services/typography.ts` | **不改**。 | 范围 / 默认值 / 字体栈 / `computeManuscriptWidth` / `typographyCssVars` 原样使用；组件代码内 `FONT_OPTIONS / LINE_HEIGHT_OPTIONS / DEFAULT_TYPOGRAPHY` 与之对齐（字体系统标签在浮层内显示「系统」） |
| `src/components/white/WorksPanel.tsx` | **不改**（保留切换 / 新建 / 导入 / 行内导出）；若要统一视觉可把 `.new-work-form` 输入圆角对齐 14px。 | 从新建作品浮层「从文件导入…」进入时继续用 `focusImportSignal` 聚焦 `#import-drop`；原型额外有 `is-focus` ring 高亮，可在 `WorksPanel` 里增加 |
| `src/components/white/ModalDialog.tsx` | 排版不再使用；其它模态继续使用。 | 不改通用行为 |
| `docs/white-ui.md` | 实现后更新：入口与浮层（更多 7 项、新建作品浮层、Aa 排版浮层 320px 滑块 + 滚动选择器、⌘⌥N、⌘⇧P 开关浮层）、统一圆角表 | 本轮不改文档 |

---

## 10. 验收要点与验证记录

### 10.1 验收要点（对照任务书）

- 画布 #FFFFFF、纸页 #FFFFFF 与淡描边 / 投影、token 未变；无主题切换 / 旧主题色；无外部请求 / 静态外链；页面异常 0、控制台错误 0。
- 方案 A：右上胶囊含「新建作品」段 + 分隔线 + 3 个图标按钮；点击 / 键盘 Enter 打开 324px 浮层；空名 / 重名内联错误；输入名称创建后作品切换、第 1 章「未命名章节」、正文聚焦、toast 出现、重开仍在；Esc / 点空白焦点回到「＋ 新建作品」；`⌘⌥N` 可开且组合期不抢键；「从文件导入…」打开作品面板并聚焦导入区。
- 方案 B（评审开关切换）：左上独立胶囊出现、右上回到 3 键；同样可新建作品；Esc 焦点回到独立胶囊。
- 更多菜单 7 项且无「排版」「新建作品」；作品面板仍可切换 / 新建 / 导入 / 行内导出；现状对照回到 HEAD 9 项。
- Aa 浮层：每行字数滑块拖动改变值并联动 `--manuscript-width` / 纸页 / 正文 / Aa；字号滑块联动正文大小与自绘光标尺寸；行距 / 字体滚动选择器可点击、可键盘方向键 / Home / End 选择并实时生效；字体容器可横向滚动且滚轮可滚；Esc 关闭焦点回 Aa；`⌘⇧P` 开关；互斥与专注隐藏。
- 纸页 / 光标 / ＋新章 / 标题编辑 / 撤销 / 底栏淡出 / 预览 / 跳章 / 专注 / reduced-motion 等第 3 轮能力回归。
- 1440×900、1280×800、900×640 无横向溢出；420×640 极窄窗收为图标。
- 示例组件代码 `round4-components.tsx` 隔离 `tsc --noEmit` 通过（exit 0），已人工通读并标注未接入项目编译。

### 10.2 环境与方式

- 环境：macOS，本机 **Google Chrome 159.0.8154.113**，`--headless=new` + DevTools Protocol（Node v24.16.0 原生 `WebSocket`，零第三方依赖）。
- 打开方式：`file:///Users/paolo/orca/workspaces/inkstone/white-only/design/round4.html`（离线单文件，无外部脚本 / 样式 / 字体 / 图片；外部 HTTP(S) 请求 0、资源加载 0）。
- 验证脚本：`design/round4-qa/check.cjs`；日志：`design/round4-qa/check.log`；结构化结果：`design/round4-qa/results.json`。
- 重新运行：`node design/round4-qa/check.cjs`（退出码 0）。
- 结果：**118 项检查全部通过，失败 0；页面异常 0、控制台错误 0；外部请求 0；静态外链 0。**

### 10.3 断言覆盖与实测（对应 `check.log` / `results.json`）

| 分组 | 关键断言与实测值 |
|---|---|
| A. Token / 纸页 / 5 锚点 / 方案 A 胶囊 | `--canvas #ffffff`、`--ink/--body #1d1d1f`、`--accent/--current #0066cc`、`--edge #d3d3d8`、`--muted #56565c`、`--hover #eeeef0`、`--tint #ededf0`、`--work-hover #f3f3f5`、`--emphasis #3b3b40`、`--focus #62626b` 未变；body / `.white-app` / `.sheet` 均 `rgb(255,255,255)`；无主题切换 / 柔灰 / 鸢尾紫；1440 纸页 824 = 696 + 128、内边距 52/64/96、圆角 28、最小高 702、inset 描边 + 双层投影；1280 纸页 824 / 正文 696 无溢出；评审条在 `.white-app` 外且默认隐藏、含 A/B 按钮、文案不进 chrome；胶囊 292×52、padding 6、圆角 26、gap 4、白底 + edge + float；顺序 `new-work-seg → tools-sep → search → notes → focus`；主段 140×39、999 圆角、padding 10/14、加号 14 accent、13px/650 ink、透明底；分隔线 1×20 edge；三键 39×39；hover `rgb(243,243,245)` / `rgb(59,59,64)`、active `matrix(0.97…)`、Tab focus-visible `rgb(98,98,107) 0 0 0 2px` |
| B. 方案 A 新建作品 | 浮层 324px / 圆角 22 / padding 16 / 白底 + edge + float / 非模态；右对齐胶囊（right ≈ 胶囊 right、top 在胶囊下方 10px 内）；标题 / 标签 / placeholder / 主按钮 / 次链 / 输入框自动聚焦；Esc 关闭焦点回 `new-work-seg`；Enter 打开并聚焦 `nw-input`；关闭按钮归还焦点；空名内联错误「请填写作品名。」（role=alert、`aria-invalid`、不关浮层）；重新输入清除错误；重名「已有同名作品，请换一个名字。」；输入「雪夜行舟」Enter 提交：作品数 3、切换到《雪夜行舟》、1 章「未命名章节」、`第 1 章`、`0 字`、1 个 segment、浮层关闭、焦点 `#writer`、自绘光标常亮 21.6px、纸页 824 / 列宽 696、toast「已新建作品《雪夜行舟》」无撤销；重开作品面板 3 部且当前为新作品；重开浮层输入同名仍判重；切回《最后一班电梯》（6 章、正文恢复）、再切回新作品仍在；点空白关闭焦点回锚点；「从文件导入…」→ 作品面板打开、导入区聚焦 + `is-focus` 2px ring；组合期 `⌘⌥N` 不打开、结束后打开并聚焦输入框 |
| C. 方案 B / 现状对照 | 切 B：左上独立胶囊显示（高 52、圆角 26、白底 + edge + float、加号 accent、距作品切换 10px），右上胶囊回到 3 键 139px（新建段 / 分隔线隐藏），A/B aria-pressed 正确；点击 B 胶囊打开同一浮层左对齐独立胶囊（left 244 / top 89 / 324px）；B 下新建《潮汐笔记》成功；B 下 Esc 焦点回 `new-work-pill-b`；切回 A 恢复。现状对照：旧三键 43px（胶囊高 55）、无新建段 / 无 B 胶囊、纸页无描边内边距、无 Aa、裸＋ 显示、原生 caret accent；更多菜单 9 项含「新建作品…」「排版…」；切回新方案恢复 |
| D. 更多菜单 / 作品面板 | 更多菜单 7 项顺序 `导出 Markdown… / 导入作品… / 版本历史 / 码字会话 / 人物 / 故事线 / 设置…`，分组 3，无排版 / 新建作品文案与 ux，焦点在首项，Esc 还焦点；更多 → 导入作品… 打开作品面板并聚焦 `#import-drop`；作品面板 360px / 圆角 22 / 位于作品切换下方 / 2 部作品（最后一班电梯、雾中站台）并标当前；行内 `…` 菜单「导出 Markdown…」→ 提示导出《雾中站台》.md 并收起；切换《雾中站台》→ 3 章、应用其按作品排版（42 字 / 17px / 舒展 2.05 / 宋体、列宽 `ceil(42×17×1.017)=727`）、切回《最后一班电梯》恢复 38/18/1.84/系统 / 824px；面板内新建：行内表单聚焦、空名 / 重名报错、成功加入《临时作品》并提示、不自动切换；导入示例：解析态 spinner「正在解析《雨夜归舟.md》」→ 成功态「已导入《雨夜归舟》 共 3 章」+ 打开作品 / 继续导入 + 加入列表 →「打开作品」切到《雨夜归舟》3 章聚焦正文 |
| E. Aa 浮层：滑块 / 滚动选择器 | Aa 36px 圆形白底 edge float、中心 x=1132=纸页右缘、top=324=38vh−18；点开浮层 320px / 圆角 22 / padding 16 / 白底 + edge + float / 无「完成」/ 四组标签 / 恢复默认 / 随作品保存；1440 落在 Aa 下方留白（side below、left 1108 ≥ 正文右 1068、top 370 ≥ Aa bottom 360、bottom 866）、Aa 打开态 ring + emphasis；初始焦点 `chars-minus`；字数滑块 30–80/1/38、`aria-label/valuenow/valuetext` 同步；轨道 4px（edge / accent）、拇指 CSS 规则 16px 白圆 + 1px edge + 投影 + hover/active/focus 放大与 ring、数值 13px/650 tabular-nums ink、刻度 30/80、−＋ 32px 圆 `--hover`；**真实鼠标拖动** 38 → ≈60 字、数值 / aria 同步、列宽 = `ceil(chars×18×1.017)`、纸页 = 列宽 + 128、Aa 中心跟随纸页右缘；恢复默认回 38/18/1.84/系统/824 且浮层保持；键盘 End→80（＋禁用）/Home→30（−禁用、无溢出）/→→32/←→31；−＋ 步进 38↔39（714/842）；字号滑块 15–20/1/18、`18 px`、刻度 15/20；拖动到 20px → 正文 20px、列宽 `ceil(38×20×1.017)`、光标高 24px 居中新行盒；Home→15px（−禁用、光标 18px 居中）；行距 3 档卡片 88×46 / 圆角 14 / 名称 12 / 数值 11 / scroll-snap x mandatory / 隐藏滚动条；选中「正文」`--tint` 底 + accent 混合边 + accent 字 + roving tabindex；点击「舒展」2.05（36.9px）；键盘 ←→ body 33.12 / Home 紧凑 28.8 / End 舒展 36.9；字体 4 档卡片 72×62 / 圆角 14 / 22px 墨字 4 套字体栈 / 11px 名称 / scrollW 316 > clientW 290；滚轮横向滚动 scrollLeft > 0；点击宋体生效 + 选中态；键盘 → 黑体、End 楷体并自动滚动；Tab 序列 `chars-range → chars-plus → size-minus → size-range → size-plus → body → system → type-reset`，Shift+Tab 从 `chars-minus` 到 `type-close`；Esc 回 Aa；`⌘⇧P` 开关（开聚焦 chars-minus、关回 Aa）；点空白关闭回 Aa；搜索 ↔ 排版、排版 ↔ 新建作品 / 作品面板互斥；搜索 ↔ 批注 ↔ 新建作品互斥（开批注收搜索、开新建作品收批注并聚焦输入框） |
| F. 第 3 轮能力回归 | ＋新章 30/999/8·10/12·650/transparent/muted、分隔线 1×16 edge 间距 8、deck 52/26；点击后 7 章、当前蓝胶囊、标题输入全选「新章节」、toast 已新建章节 / 撤销、Esc 保留「未命名章节」回正文、撤销回 6 章 / 第 1 章并提示；新章写正文后撤销被拒；⌘⇧N 组合期保护与新建；18px 光标 2×21.6 / 圆角 1 / accent / 居中 5.76 / x 对齐 / 原生透明 / 600ms 常亮 → 1.06s blink；选区隐藏 / 恢复、失焦隐藏；底栏输入淡出 + 约 0.9s 恢复；按住圆点 >180ms 弹出章末预览、拖动后松手不跳章，悬停圆点预览标题 / 章节 / 摘要 + 探测点、移出隐藏；点击第 2 个圆点跳章《雨停之前》；专注态隐藏 top-lead / 新建段 / 分隔线 / 搜索 / 批注 / Aa / 底栏 / 更多、保留专注键、纸页无阴影，Esc 恢复；reduced-motion 无动画过渡、光标常亮 |
| G. 首屏与窄窗 | 01 首屏 1440 方案 A 无评审条；900×640 纸页 752 / 正文 696 / 内边距 36/28/92 / 圆角 22 / 无溢出、胶囊 292 不挤压作品切换、Aa 右 10px、＋新章不换行；900 下排版浮层翻左（left 526 / right 846 / top 120 / bottom 616）可横向滚动；900 下新建作品浮层 324 右对齐胶囊（left 545 / right 869 / top 83 / bottom 321）；420×640 新建主段 39px 图标 + aria、新章胶囊 30px 图标 + aria、无溢出 |
| H. 评审标注 | 展开评审条 + 标注：4 个编号 1–4，标注点与卡片全部在视口内，文案对应作品切换 / 主操作胶囊 / Aa 排版浮层 / 更多；`12-review-annotations.png` |
| I. 异常 / 网络 | 运行时异常 0、控制台错误 0、外部网络请求 0、无静态外链且 `performance` 资源条目为空 |

### 10.4 截图清单（`design/round4-qa/`）

| 文件 | 尺寸 | 内容 |
|---|---|---|
| `01-first-screen-1440.png` | 1440×900 | 首屏方案 A（无评审条）：右上主操作胶囊「＋ 新建作品｜搜索｜批注(2)｜专注」、纸页、Aa、底栏＋新章 |
| `02-new-work-popover-open.png` | 1440×900 | 点击「＋ 新建作品」：324px 浮层右对齐胶囊下方、输入框聚焦、不遮 Aa |
| `03-new-work-created.png` | 1440×900 | 创建《雪夜行舟》：左上作品名更新、第 1 章「未命名章节」0 字、自绘光标、toast「已新建作品《雪夜行舟》」、单章底栏 |
| `04-typography-popover-sliders.png` | 1440×900 | Aa 打开态 + 320px 排版浮层：两个滑块 + 行距三档 + 字体卡（第 4 张露出一角提示可滑动） |
| `05-typography-scroll-picker.png` | 1440×900 | 字体选择器滚到右侧选中「楷体」、行距「舒展」、正文实时切换为楷体 / 2.05 行高 |
| `06-more-menu-7-items.png` | 1440×900 | 左下更多菜单 7 项（作品 2 / 工作台 4 / 设置 1），无排版 / 新建作品 |
| `07-new-chapter-pill-created.png` | 1440×900 | 点击「＋ 新章」：第 7 章「新章节」全选标题编辑态、toast「已新建章节 / 撤销」 |
| `08-narrow-900x640.png` | 900×640 | 窄窗：纸页 752、Aa 贴右 10px、主操作胶囊不挤压作品切换、＋新章不换行 |
| `09-review-variant-b.png` | 1440×900 | 评审方案 B：左上作品切换右侧独立「＋ 新建作品」玻璃胶囊、右上回到三键 |
| `10-scheme-b-with-popover.png` | 1440×900 | 方案 B 点击打开同一浮层（左对齐独立胶囊下方，可见遮挡标题区） |
| `11-focus-mode.png` | 1440×900 | 专注态：纸页描边投影隐藏、外围控件隐藏、只留专注键与蓝色光标 |
| `12-review-annotations.png` | 1440×900 | 评审工具条展开 + 4 个编号标注（①作品切换 ②主操作胶囊 ③Aa 排版 ④更多 / 新章） |
| `13-works-panel.png` | 1440×900 | 作品面板：2 部作品、当前对勾、行内 `…`、新建作品主按钮、导入区（txt/md/doc/docx + 示例稿件） |
| `14-works-import-success.png` | 1440×900 | 作品面板：行内新建《临时作品》提示 + 示例导入成功态（《雨夜归舟》3 章） |

> 01–08、11、13、14 截图时临时隐藏右下评审入口；09、10、12 为评审版本（09/10 也隐藏了底部评审条以展示方案 B 界面本身，方案 B 通过评审条切换）。

### 10.5 未覆盖范围（需实现阶段 / 真机补验）

- **Safari / WKWebView（Tauri 桌面壳）**：未实测。需补验 `input[type=range]` 的 `::-webkit-slider-thumb` 自绘样式、`color-mix()`、`@container`、`scroll-snap`、`translate` 动画与 `caret-color: transparent`；若旧 WKWebView 不支持，可退回原生 thumb 外观或对滑块改用自定义指针事件实现。
- **真实触控板 / 鼠标拖拽手感**：滑块拖动（含拖动期间浮层锁定）、滚轮转横向滚动、圆点按住预览只通过 CDP 事件验证逻辑，未做实体设备体感测试；拖动锁定后松手浮层翻转的观感需真机确认。
- **真实中文输入法（IME）**：仅用 `CompositionEvent` 模拟组合期保护；未覆盖候选窗定位与组合文本下划线。
- **无障碍朗读（VoiceOver）**：已补齐 `role="slider"`（原生 range）+ `aria-valuenow / valuetext`、`radiogroup / radio / aria-checked`、`aria-expanded / aria-controls / aria-invalid / role=alert` 与焦点顺序，未做 VoiceOver / NVDA 真机走查。
- **真实应用集成**：原型为独立离线文件，新建作品、导入、按作品持久化、toast 为内存模拟；未接入 React / Tauri，未验证 `inkstone.project.<id>.typography`、`saveProjects`、`WorksPanel` 的真实联调；`src/` 零改动。
- **示例组件编译范围**：`round4-components.tsx` 仅做单文件隔离 `tsc --noEmit`（通过），未接入 Vite 构建、未做单元测试 / 运行时快照。
- **超长文本 / 性能**：大章节下每次拖动滑块（每帧 `resizeEditor` + 镜像测量 + 浮层位置计算）未做压测；建议工程中用 `requestAnimationFrame` 合帧并复用镜像节点。
- **1280×800 的 Aa 浮层**：按规则右侧留白不足时向左翻转，会遮住纸页右侧一部分正文（浮层宽 320 > 右侧留白），本轮只在 1440 / 900 实测截图，1280 仅验证纸页与胶囊不溢出。

---

## 11. 给主人 / 产品负责人的待确认点（≤3）

1. **「新建作品」入口：方案 A（右上主操作胶囊主段）还是方案 B（左上独立玻璃胶囊）？——推荐 A。**  
   推荐 A 的理由：一只动作胶囊承载全部主页级工具（新建 / 搜索 / 批注 / 专注），左上只表达“当前作品 / 切换”，左右分工清晰；主页仍只有一处胶囊锚点，新建浮层落在右上留白，不遮纸页标题。B 的作品族语义更强，但会让主页新增两处胶囊、拉长左上区，且浮层从左上展开会遮挡大标题。评审开关里已可一键切换 A/B 供对比（`09-review-variant-b.png` / `10-scheme-b-with-popover.png`）。

2. **新建作品提交成功后，默认聚焦正文还是像「＋ 新章」一样进入标题编辑态？——推荐聚焦正文。**  
   当前原型与推荐：创建后直接切到第 1 章「未命名章节」并聚焦正文（自绘光标常亮），标题保持可点击 / Enter 编辑；理由是新建作品后最常见的动作是“先写两句”，而作品名已在浮层里填过，不必再打断一次。如果主人更希望沿用“新章自动全选标题”的一致节奏，可改为自动进入标题编辑态（全选「未命名章节」）。

3. **Aa 排版浮层在 1280×800 等“纸页右侧留白不足 320px”的桌面宽度下的取舍——推荐按现规则向左翻转。**  
   1440×900 浮层完整落在纸页右侧留白、不遮正文列；1280×800 右侧留白约 280px，放不下 320px 浮层，现规则向左翻转会盖住纸页右侧一部分正文（仍不遮 Aa，松手 / 关闭即恢复）。备选是始终贴右缘、允许压住纸页右缘 40px 而不翻转。请确认是否接受“空间不足时向左翻转”的现有规则。
