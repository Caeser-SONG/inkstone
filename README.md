# 墨舟 · 纯白单主题写作工作台

墨舟是面向中文长篇小说作者的 macOS 本地优先桌面编辑器。当前分支为设计师定稿的「墨舟 · 纯白单主题」一页式写作工作台：纯白是唯一主题（无调色/主题入口，旧 `inkstone-mac-palette` 偏好会被忽略并回落纯白），所有能力通过按需浮层、菜单与右侧抽屉呈现在同一页，不跳转其它工作区。

## 核心能力

- **正文第一**：居中 704px 正文列、72px 章节标题滚动收拢、18px / 1.84 行高正文、全角两格缩进、钴蓝光标、上下渐隐遮罩、底部章节圆点导航与章末预览、返回写作位置、专注模式。
- **写作主路径**：全文搜索、选区批注、本章批注、底部导航自动淡出并在悬停/聚焦时唤回、重开恢复章节/光标选区/滚动位置、按需展开续写前情、本章变化待确认并只将已确认变化写入下一章 AI 上下文。
- **左上作品面板**：作品切换、新建作品、行内「…」导出 Markdown、导入作品（`txt` / `md` / `doc` / `docx`，≤ 20 MB，支持点击/拖放/示例稿件）。导入成功不会自动打开新作品；每部作品有独立章节、人物、故事线、版本、会话与写作设置。
- **左下「更多」菜单（⌘/）**：导出 Markdown（⌘⇧X）、导入作品（⌘⇧O）、版本历史（⌘⇧H）、码字会话（⌘⇧T）、人物（⌘⇧C）、故事线（⌘⇧L）、设置（⌘,）。
- **导出 Markdown 浮层**：当前章 / 整部作品，默认包含作品标题与章节名、默认不附作者手记；实时预览、字符/行数统计、复制（含回退）与 `.md` 下载。
- **版本历史浮层（720px 两栏）**：章节切换、版本列表（时间/字数/字数差/摘要/首行）、正文预览、恢复前内联确认、恢复前自动备份 1 条、内联与底部轻提示撤销、`⌘S` 手动保存快照（不重复）。
- **码字会话浮层**：本次会话计时、本次净增字数、今日字数、最近 7 天柱状（今日唯一强调色）、会话记录（写入手写会话记录键）、结束并记录本次会话。
- **人物 / 故事线右侧抽屉**：人物搜索/分组筛选/编辑/新建/跳到首次登场；故事线三态状态切换、线性章节节点跳章、新增故事线；数据按作品持久化，作者手改优先于 Agent 抽取（只补空字段/新增，冲突可见提示并保留作者版本）。
- **设置浮层**：全局模型设置（Provider / 模型名 / 服务地址 / API Key 掩码与显隐 / 真实测试连接 / 保存）与三个作品级写作开关（自动保存、专注时隐藏浮层、进入章首自动显示前情）。无任何主题/外观选项。
- **AI 能力**：保留 `generateNovelContinuation`、`analyzeChapterChange`、`analyzeSavedChapters`、分层故事记忆等底层服务；续写与变化提取通过全局模型配置调用，只有已确认变化进入下一章 AI 上下文。

## 模型与密钥安全

- 模型字段存全局 `inkstone.model-config`（`provider` / `model` / `baseUrl` / `agentInterval`），切换作品保持一致。
- **API Key 不写入 localStorage 或明文文件**：macOS/Tauri 桌面端通过 Rust 命令调用系统钥匙串 `security`，服务名 `com.inkstone.studio.api-key`、账户 `model-config`。旧版本遗留的明文 `apiKey` 在首次启动时自动迁移到钥匙串并从配置中清空。
- 浏览器预览环境提供明确的内存桩降级：Key 只保存在当前页面内存，刷新后丢失，不会落入 localStorage。
- 「测试连接」为真实 HTTP 探活（GET `/models`，带认证头；Tauri 下经 Rust `curl` 命令，浏览器预览下经 `fetch`），缺字段/HTTP 错误/不可达均有可读提示。

## 导入与导出默认

- 导入章节切分顺序：Markdown `#` 书名 / `##` 分章（兼容多个 `#`）→ 纯文本「第X章」行分章 → 约 900 字按段落聚合为「第 N 节」；单章使用文件名/书名。每个导入章节生成 1 条「导入时的文本」版本快照。
- `.docx` 使用真实 zip + XML（`word/document.xml`）解析段落与实体：桌面端在 Rust 侧实现并有单元测试，浏览器预览提供等价的 zip/XML 回退解析；`.doc` 在 macOS 桌面端使用 `textutil`。
- 导出默认包含作品标题与章节名、默认不附作者手记（无批注时禁用并提示），支持复制与下载 `.md`。

## 构建与验证

```bash
npm install
npm run build            # tsc + vite build
npm run verify:white     # 构建 + Chrome headless/CDP 全量自动验证
cd src-tauri && cargo test && cargo check
npx tauri build --ignore-version-mismatches --bundles app
```

- 自动验证覆盖：纯白 token / 无主题残留、写作主路径与原有回归、新入口（鼠标与快捷键）、产物与源码静态扫描、导出/版本/会话/人物/故事线/设置、真实连接测试成功/失败/缺字段、导入（示例/txt/md/docx/异常）、作者手改优先合并单元测试、窄屏布局、重开持久化等。
- Tauri 依赖版本不一致时需加 `--ignore-version-mismatches`；DMG 打包在无 Finder 会话环境可能超时，`.app` 可直接产出。

## 数据结构与文档

- 作品、章节正文、版本、人物、故事线、会话与写作设置都使用 `inkstone.project.<projectId>.*` 键，可继续随现有 `nativeStore` 迁移/缓存机制持久化到本机 SQLite 与 Markdown 镜像。
- 详细架构、存储键、状态逻辑与未实测范围见 [纯白写作界面说明](docs/white-ui.md) 与 [架构说明](docs/architecture.md)。

## 项目结构

```text
src/
  App.tsx                 一页式纯白写作工作台
  white.css               纯白 token 与全部界面/浮层样式
  components/white/       导出、版本、会话、人物、故事线、设置、作品、更多菜单等浮层组件
  services/               存储、模型与钥匙串、导入导出、版本、会话、人物/故事线合并、连载交接与 AI 服务
  types/                  作品、章节、连载交接、工作台类型
  data/                   示例作品与初始数据
src-tauri/                Tauri macOS 容器、SQLite/Markdown 镜像、docx 解析、Keychain 与模型探活命令
scripts/                  verify-white / verify-merge / verify-import 自动验证脚本
docs/                     架构与界面说明
```
