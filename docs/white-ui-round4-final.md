# 墨舟 · 纯白版第四轮最终实现稿说明

> 交付物：`design/round4-final.html`（离线单文件可交互实现稿）、`design/round4-final-qa/`（`check.cjs` / `check.log` / `results.json` / 12 张截图）、`docs/white-ui-round4-final.md`（本文）。  
> 范围：只交付可交互实现稿，供产品负责人评审后再交工程师落地；**`src/`、`scripts/`、`package.json` 零改动**，未 commit / push / 切分支。

## 1. 锁定结果如何写入实现稿

`round4-final.html` 以 `design/round4.html` 为底稿，默认即最终方案，直接移除评审工具，不再提供任何切换：

| 已拍板项 | 实现稿中的落地 |
|---|---|
| 右上主操作胶囊方案 A | `.tools` 固定为「＋ 新建作品」段（`.new-work-seg`，`#new-work-seg`）｜1px×20px `.tools-sep`｜搜索/批注/专注三键；无方案 B 胶囊、无方案切换 |
| 纸页描边默认常显、专注态隐藏 | `.sheet` 白底、圆角 28（≤1000px 22）、1px inset 淡描边 + 双层柔和投影，`:focus-within` 仅加深投影；`.white-app.focus .sheet` 去描边投影 |
| 新建作品入口与浮层 | 浮层 `#new-work-popover` 为 324px、非模态、右对齐胶囊下方；空名/重名内联报错；创建后新增作品并切到第 1 章「未命名章节」、聚焦正文选区 0,0（不自动进标题编辑）、toast「已新建作品《X》」；`⌘⌥N` 打开并聚焦输入；「从文件导入…」关闭浮层并打开作品面板、高亮聚焦 `#import-drop` |
| 底部「＋ 新章」入口与标题编辑 | 圆点后 1px×16px 分隔线 + 30px `.add-chapter-pill`「＋ 新章」；点击/Enter/Space/`⌘⇧N` 新建下一章后自动进入标题编辑，输入框聚焦并全选「新章节」；Enter 提交并回正文；Esc 保留「未命名章节」并回正文；toast「已新建章节 · 撤销」；写入正文后撤销被拒绝并提示；章节目录底部为「新建下一章」 |
| 自绘光标 | `#writer-caret` / `#title-caret` 覆盖层：正文 2px × 1.2em（18px→21.6px、20px→24px、15px→18px），标题 3px × 1.08em；行盒内垂直居中、镜像测量；选区非折叠/失焦/输入法组合期隐藏；输入后 600ms 常亮 → `caret-blink` 1.06s 周期；`prefers-reduced-motion: reduce` 常亮；原生 `caret-color: transparent` |
| Aa 浮钮与 320px 浮层 | 桌面 36px 圆形浮钮骑纸页右缘（`top: calc(38vh - 18px)`，中心对齐纸页右缘），≤1000px 贴视口右 10px；浮层宽 `min(320px, calc(100vw - 24px))`、圆角 22、内边距 16、无「完成」；每行字数 30–80 / 字号 15–20 滑块 + ± 步进 + 刻度；行距 3 档、字体 4 档横向 `scroll-snap` 选择器（隐藏滚动条、支持键盘与滚轮横滚）；初始焦点进入字数 `−`；即时联动纸页宽/正文/光标/Aa；恢复默认；Esc / 点外关闭焦点回 Aa；拖动滑块期间浮层不重排 |
| 1280 宽 Aa 浮层翻转 | 1440 默认位于纸页右侧留白、不遮正文列与 Aa；1280 默认 38 字时右侧空间不足向左翻转（left 706 / right 1026，位于 Aa left 1034 左侧），允许临时盖住部分正文，不遮 Aa、不出视口 |
| 更多菜单 7 项 | 「导出 Markdown…」「导入作品…」｜「版本历史」「码字会话」「人物」「故事线」｜「设置…」；无「排版…」/「新建作品…」及旧 `data-ux` |
| 作品面板 | 保留作品切换、行内新建（空名/重名/超长校验）、导入（示例稿件与文件/格式/20MB 校验）与行内 `…` →「导出 Markdown…」 |
| 搜索/批注/专注 | 均保留且互斥；专注态隐藏作品入口、新建作品段/分隔线、Aa、排版浮层、新建作品浮层、搜索/批注、底栏、更多与 toast/notice，仅保留专注退出键；Esc 退出后恢复 |

## 2. 与 `design/round4.html` 的差异

1. **去掉评审条与评审数据**：删除 `.review-bar`、`.review-annotations`、评审 CSS 与 JS、`data-compare` / `data-scheme`、A/B 切换与现状对照逻辑；应用内不再出现「评审 / 现状 / 新方案 / 方案 B / 标注」文案或控件。
2. **删除方案 B 与现状专用 DOM/CSS**：移除 `#new-work-pill-b`、`#add-chapter-legacy`、旧 9 项更多菜单分支与所有 `[data-compare="current"]` 样式；新建作品定位与焦点归还统一指向 `#new-work-seg`。
3. **交互细节收紧**：新建作品打开时同步聚焦 `#nw-input`（仍保留 rAF 二次聚焦）；专注态额外隐藏 `.w-toast` 瞬时提示；`window.__final` 作为 QA 只读钩子（替代 `window.__round4`）。
4. **成品化补全（不增删已定功能）**：搜索浮层改为真实检索当前作品章节（标题/正文命中列表、关键词高亮、点击结果跳转并选中原文、`↓`/`Enter` 键盘操作）；批注浮层展示本章 2 条作者手记列表；更多菜单/导出的提示文案去掉「设计稿示意」；文档标题改为「墨舟 · 纯白版最终实现稿」。
5. **离线与主题约束不变**：仍为单 HTML 文件、无外链、无外部脚本/字体/图片、无主题切换或暗色；纯白 token 与圆角/投影/动效体系沿用。

## 3. 交接给工程师的要点

- **入口与互斥**：`openNewWorkPopover` / `closeNewWorkPopover` / `toggleNewWorkPopover`、`openTypePopover` / `closeTypePopover` / `toggleTypePopover`、`openPanel`、`openMoreMenu`、`setFocusMode` 互相调用关闭逻辑；工程落地时沿用现有 `dialogMode` / `workbenchModal` / `moreOpen` 互斥检查，并补充 `typeOpen` / `newWorkOpen` 状态。
- **新建作品**：工程接入走 `createBlankProject(title, existing)` + `saveProjects` + `switchProject`，创建成功后 `newWorkOpen = false`、切换作品并聚焦 `#writer` 到 0,0、显示 9 秒 toast；「从文件导入…」复用 `openWorksPanel(true, workButtonRef)` 聚焦 `#import-drop`；重名/空名/超长校验在两处入口（浮层与作品面板）保持同一文案。
- **新章节标题态**：`createNewChapter` 创建后需将 `titleEditing` 置为 true、草稿设为「新章节」、聚焦并 `select()`；Enter 提交（空值回落「未命名章节」）并聚焦正文，Esc 取消并保留「未命名章节」且聚焦正文；撤销需在标题编辑态下也能退出编辑并恢复原章；写正文后撤销拒绝不能回归。
- **自绘光标**：工程可复用现有镜像测量并扩展为 `measureCaretRect`；标题输入框用同字体/字重/字距的隐藏 span 测前缀宽；`caretSolidTimer` 600ms 与 CSS `caret-blink` 1.06s 保持不变；测量异常时降级保留 `caret-color: var(--accent)`。
- **Aa 浮层**：`positionTypeAnchor` 桌面取 `.sheet` 右缘 − 18 并夹在视口内，≤1000px 改 `right: 10px; left: auto`；`positionPopover` 用 `editor.getBoundingClientRect().right` 判断右侧留白，1280 翻转；Slider 拖动期间跳过重排，`pointerup` 后归位；`TypographySettings` 的 30–80 / 15–20 / 1.60·1.84·2.05 / system·songti·heiti·kaiti 与 `inkstone.project.<id>.typography` 存储键不变。
- **更多菜单**：从 `MoreMenu.tsx` 删除「排版…」与「新建作品…」、`menu-typography` / `menu-new-work` 与对应 `MoreAction`；`⌘⇧P` 仅作 Aa 浮层开关。
- **无障碍**：保留 `aria-expanded` / `aria-haspopup="dialog"` / `aria-controls` / `aria-valuemin|max|now|valuetext` / `role="radiogroup"` + `role="radio"` + roving tabindex；Esc 关闭归还触发元素焦点；点击可聚焦元素外关闭不抢焦点。

## 4. 验收结果

- 运行：`node design/round4-final-qa/check.cjs`（离线 `file://`，本机 Chrome headless + CDP，`check.log` 与 `results.json` 同步输出）。
- 结果：**34 / 34 项通过，0 失败**；页面异常 0、`console.error` 0、外部网络请求 0、外部静态依赖 0、资源条目 0。
- 覆盖要点：
  - 首屏纯白 token、纸页几何（824 = 696 + 128、圆角 28、padding 52/64/96、最小高 702、inset+双层投影、focus-within 加深且不换蓝边）、方案 A 胶囊 292×52、Aa 骑纸页右缘、`＋ 新章` 30px 胶囊 + 1px×16px 分隔线、无评审残留。
  - 新建作品：324px 浮层右对齐、自动聚焦、空名/重名内联错误、创建后切换并聚焦正文选区 0,0（标题仍为 h1「未命名章节」）、toast、`⌘⌥N` 与 Esc 还焦点、「从文件导入…」定位高亮导入区、作品面板切换/行内新建/导出。
  - Aa：滑块真实鼠标点击联动列宽/纸页/Aa、−＋ 与键盘 Home/End、边界禁用、字号 20/15 联动、行距三档/字体四档滚动选择器点击/键盘/滚轮横滚、选中 tint+accent、恢复默认、Esc 还焦点、与搜索/批注互斥。
  - 1280×800 默认 38 字浮层向左翻转且可临时盖正文；900×640 纸页 752/正文 696、padding 36/28/92、Aa 贴右 10px、浮层翻转左侧、无溢出。
  - 新章节：`＋ 新章` 与 `⌘⇧N` 自动进入标题编辑并全选「新章节」、Enter/Esc 行为、目录「新建下一章」、撤销与写入正文后拒绝撤销。
  - 自绘光标：15/18/20px 尺寸（18/21.6/24px）、镜像误差 <0.5px、行距 1.60 顶偏 3.6px、输入 600ms 常亮后 `caret-blink` 1.06s、选区/失焦/组合期隐藏、标题 3px×1.08em、reduced-motion 常亮。
  - 更多 7 项（无排版/新建作品）与键盘/Esc/点外关闭；专注态隐藏纸页描边投影与外围控件、Esc 退出恢复。
- 截图清单（`design/round4-final-qa/`，共 12 张）：
  `01-first-screen-1440.png`、`02-new-work-popover.png`、`03-new-work-created.png`、`04-typography-popover.png`、`05-typography-scroll-picker.png`、`06-narrow-900x640.png`、`07-aa-flip-1280x800.png`、`08-new-chapter-title-edit.png`、`09-more-menu.png`、`10-focus-mode.png`、`11-works-panel.png`、`12-narrow-aa-popover-900x640.png`。

## 5. 交付边界确认

- `git status --short` 只有未跟踪的 `docs/` 与 `design/` 设计交付文件；`src/`、`scripts/`、`package.json` 零改动。
- 未删除/覆盖既有 `docs/white-ui-round3.md`、`docs/white-ui-round4.md`、`design/round3*`、`design/round4*`；未 commit / push / 切分支。
- 仅在本机 Chrome headless 离线验证；Safari / WKWebView / Tauri 原生窗口与真实输入法候选窗未实测。
