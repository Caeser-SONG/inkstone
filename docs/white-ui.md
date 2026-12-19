# 墨舟 · 纯白单主题写作界面

本分支把设计师定稿的「纯白单主题」交互原型落进现有 React + Tauri 应用。默认入口是纯白写作界面，原有完整工作台（故事线、人物、工作组、资料库、模型设置、创作宪章、Skills、导入导出、码字统计、AI 续写等）可从左上作品浮层底部的「完整工作台」进入，仍共用同一套存储与后端能力。

## 关键取舍

- **纯白是唯一主题**：样式 token 集中在 `src/white.css` 的 `.white-app` 作用域，不再读取或写入 `inkstone-mac-palette` / 任何主题偏好；旧值（如 `mist`、`iris`）会被忽略且不报错。没有调色按钮、主题菜单、主题快捷键或 `data-theme` 分支。
- **复用现有存储与原生能力**：作品与章节仍走 `inkstone.projects`、`inkstone.project.<id>.saved-chapters`、`saveSavedChapter`（Tauri 下写入 SQLite 与 Markdown 镜像）和版本历史键。新增键均以 `inkstone.project.<id>.` 开头，可被现有 SQLite 迁移/缓存机制一起持久化：
  - `.white-drafts`：输入过程的实时草稿（关闭/重开后恢复未提交的编辑）。
  - `.white-notes`：本章批注（作者手记，独立于变化确认）。
  - `.writing-position`：复用连载交接的 `WritingPosition`，扩展可选 `selectionEnd` 以恢复选区；`cursorOffset`/`scrollTop` 与原数据结构兼容。
  - `.serial-handoff`：复用 `feat: persist serial writing handoff state` 的 `SerialHandoffState`（保存报告、待确认变化、已确认事实等）。
- **旧数据迁移**：全新安装或仅含旧默认示例作品且无稿件时，播种设计师原型的两部作品（最后一班电梯 / 天台借书处）与第 4 章落笔点；已有真实旧作品/稿件（含早期 `inkstone.saved-chapters`）会原样保留，不会被示例覆盖。

## P0 状态逻辑

### 1. 底部章节导航不遮挡正文

- `.manuscript` 底部留白 `142px`（短屏 `115px`），大于导航高度（约 `61px`）+ 底部间距（`26px`/`18px`），滚动到底时最后一行完整位于导航上方，可点击与选择。
- 自动收起：编辑器聚焦时，用与正文同字体的镜像测量光标位置；当光标/输入点进入底部区域（`caretY > viewport.bottom - 210`）时，导航 `data-collapsed="true"`，根节点加 `.deck-auto-hidden`，淡出且 `pointer-events: none`。
- 指针进入导航区域（底部感应带）或键盘聚焦导航内任一控件时，强制恢复显示（`deckHovered || deckFocused`）；光标离开底部后自动恢复。状态可在 DOM 上直接检查：`.deck[data-collapsed]`、`.white-app.deck-auto-hidden`。

### 2. 续写前状态

- 重开作品时从 `.writing-position` 恢复上次章节、光标/选区偏移与滚动位置；通过 `restoreWritingPosition` / 兼容旧字段读取。
- 光标在章首（offset 0）或空白章（且不是第一章）时，才在左侧按需展开「续写前」面板；光标离开章首、切换章节、进入专注、打开其它浮层或保存后出现变化面板时自动退出/隐藏，可手动收起。
- 面板数据来自 `readWritingHandoff`（复用连载交接的上一章结尾摘录、已确认事实、待回收伏笔与本章目标）；不足 3 条时用前文章节末尾摘录补足，最多 3 条，均可点击跳到对应章节并选中原文。

### 3. 本章变化待确认

- 保存（`⌘S` 或点击保存状态）调用 `recordChapterSave` 生成保存差异报告，再调用 `analyzeSaveReport`：
  - 已配置模型：使用 `analyzeChapterChange` 真实模型提取；
  - 未配置模型：使用 `extractLocalChangeCandidates`，从真实保存差异做确定性本地示例提取（不伪造 AI 调用，面板会明确标注「本地确定性示例提取」）；
  - `analyzeSaveReport` 第 6 个参数可注入自定义 `ChapterChangeExtractor`，便于后续接入其它提取服务或测试。
- 每条变化可回到原文、确认或忽略；状态为 `pending / confirmed / ignored` 并显示计数。批注与变化确认使用不同数据模型和入口。
- 仅 `resolveInboxChange(..., { type: "confirm" })` 会写入 `state.facts`（已确认故事记忆），忽略/待确认不会写入。所有 AI 续写/写作搭档/故事分析最终经 `services/piAgent.ts → buildLayeredMemory → confirmedStoryFacts(projectId)` 读取这份已确认上下文，因此只有已确认变化进入下一章 AI 上下文。

## 验证

```bash
npm run verify:white
# 等价于 npm run build && node scripts/verify-white.cjs
```

脚本使用本机 Google Chrome headless + DevTools Protocol（无额外 npm 依赖），启动 `vite preview` 与本地 OpenAI 兼容模型桩，在 1440×900 @2x、zh-CN、`prefers-reduced-motion: reduce`、独立 `user-data-dir` 下覆盖：纯白 token 与无主题残留、旧主题键回落、搜索、输入法组合期、批注、章节导航预览、专注、标题收拢、底部导航不遮挡与自动收起/悬停/聚焦恢复、续写位置恢复、续写前情面板、变化确认、模型/本地提取入口、已确认变化进入 AI 上下文、作品切换、重开持久化与旧数据兼容。
