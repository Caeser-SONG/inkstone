# 架构说明

## 一页式纯白工作台

`src/App.tsx` 是唯一界面入口：默认写作页只保留正文、左上作品入口、右上三键（搜索 / 本章批注 / 专注）、底部章节导航与左下「更多」。其余能力通过互斥的 L1/L2 浮层呈现：

- 非模态轻浮层：更多菜单、作品行内菜单、前情卡、本章变化面板、搜索/批注/章节目录/作品面板。
- 原生模态 `<dialog>`：导出、版本历史、码字会话、设置，以及人物、故事线右侧抽屉；打开新浮层会先关闭既有面板/菜单/前情/变化提醒，进入专注会收起新浮层与入口。
- 所有浮层关闭后焦点归还触发入口（无触发控件则回正文），焦点可见统一 2px 焦点环，`prefers-reduced-motion` 关闭动效。

## 数据边界与存储

`NovelProject` 是作品元数据和章节目录；正文以 `SavedChapter` 独立保存。桌面版启动时通过 `nativeStore.ts` 调用 Tauri 命令把 WebView 数据迁移到本机 SQLite（`inkstone.sqlite3`，WAL 模式），`chapters` 表按 `(project_id, chapter_id)` 存储并在每次保存时写入 `~/Documents/墨舟作品/<作品ID>/chapters/` Markdown 镜像与备份。

工作台新增数据统一使用 `inkstone.project.<projectId>.<suffix>`：

- `.white-drafts` / `.white-notes` / `.writing-position` / `.serial-handoff`：草稿、批注、落笔点与变化确认。
- `.characters` / `.storylines`：人物与故事线（含 `authorEdited` / `authorFields`）。
- `.settings`：写作选项 `autoSave / focusHideOverlays / autoRecap`。
- `.chapter.<chapterId>.history` 与 `.version-history`：每章版本历史及兼容汇总。
- `.writing-sessions` / `.active-writing-session`：码字会话记录与当日会话状态。
- `.character-conflicts` / `.storyline-conflicts`：Agent 抽取与作者手改冲突提示。

## 人物/故事线作者优先合并

`services/authorPriority.ts` 提供纯合并函数：作者编辑后记录 `authorEdited: true` 与 `authorFields`，Agent 候选只能补空字段或新增条目，不能覆盖作者手改字段；与作者字段冲突时保留作者版本并生成可见冲突记录。`services/workbenchData.ts` 暴露 `applyAgentCharacterCandidates` / `applyAgentStorylineCandidates` / `applyStoryAnalysisPeople` 适配入口，把合并结果与冲突写入本机；没有 Agent/StoryAnalysis 结果时不伪造抽取。

## 模型配置与系统钥匙串

- 全局模型字段保存在 `inkstone.model-config`（apiKey 恒为空字符串）。
- `src-tauri/src/keychain.rs` 封装 `save_model_api_key` / `read_model_api_key` / `model_api_key_status` / `delete_model_api_key`，通过 macOS `security` CLI 写入系统钥匙串：服务 `com.inkstone.studio.api-key`，账户 `model-config`。
- `src/services/keychain.ts` 在非 Tauri 浏览器预览中使用内存桩；旧版本明文 `apiKey` 由 `migrateModelSecrets` 迁移到钥匙串/内存桩并从配置中清除。
- `src-tauri/src/model_probe.rs` 与 `services/modelConfig.ts` 实现真实 GET `/models` 连接测试（带认证头），缺字段/HTTP 错误/不可达均返回可读结果。

## 导入导出与文档解析

- `services/importWorks.ts`：txt/md 真实读取；docx 在 Tauri 下调用 `extract_word_text`（`src-tauri/src/docx.rs` 解析 zip 中央目录、解压 `word/document.xml`、保留段落与 XML 实体，附 Rust 单元测试），浏览器预览用等价 zip/XML 回退解析；`.doc` 在 macOS 下交给 `textutil`。章节切分顺序为 Markdown `#`/`##` → 纯文本「第X章」行 → 约 900 字段落聚合；每章写入「导入时的文本」版本快照。
- `services/exportWorks.ts`：构建 Markdown 纯函数，默认包含标题/章节名、默认不附作者手记；复制使用 Clipboard API 并回退 `execCommand`，下载使用 Blob 链接。
- `services/versionService.ts`：生成唯一版本、手动保存去重、恢复前自动备份与撤销移除。
- `services/sessions.ts`：按作品维护当日会话基线、已挣字数与 7 天柱状数据。

## AI 与变化确认

`services/piAgent.ts` 是模型请求统一运行时（Pi Agent Core + OpenAI Completions 适配器），`services/memory.ts` 构建长期/工作/检索三层有界上下文，工作层通过 `confirmedStoryFacts` 读取「本章变化待确认」中已确认的故事记忆。模型提取 `analyzeChapterChange` 与本地确定性差异示例均通过 `analyzeSaveReport` 的提取器入口接入；未配置模型时明确标注本地示例而非伪造 AI 调用。
