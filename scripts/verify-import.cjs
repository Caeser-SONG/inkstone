#!/usr/bin/env node
/* Import splitting rules unit verification (no extra dependencies; uses installed typescript). */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");

function loadTs(relative, mocks = {}) {
  const filename = path.join(root, relative);
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  const requireMock = (id) => {
    if (mocks[id]) return mocks[id];
    throw new Error(`Unexpected require(${id})`);
  };
  new Function("exports", "require", "module", output)(module.exports, requireMock, module);
  return module.exports;
}

const importer = loadTs("src/services/importWorks.ts", {
  "@tauri-apps/api/core": { invoke: async () => "" },
});

let failed = 0;
const results = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failed++;
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const md = importer.parseImportedText(
  "# 书城\n\n## 第一章 初见\n\n内容一\n\n## 第二章 重逢\n\n内容二",
  "稿件.md",
  "md",
);
check("Markdown：# 书名、## 分章", md.title === "书城" && md.chapters.length === 2 && md.chapters[0].title === "第一章 初见" && md.chapters[0].content === "内容一" && md.chapters[1].title === "第二章 重逢", JSON.stringify(md));

const mdH1 = importer.parseImportedText("# 甲章\n\n一\n\n# 乙章\n\n二", "旧稿.md", "md");
check("Markdown：无 ## 时多个 # 作为章节、书名取文件名", mdH1.title === "旧稿" && mdH1.chapters.length === 2 && mdH1.chapters[0].title === "甲章" && mdH1.chapters[1].title === "乙章", JSON.stringify(mdH1));

const txt = importer.parseImportedText(
  "第一章 开端\n\n正文甲。\n\n第二章 发展\n\n正文乙。",
  "测试文本.txt",
  "txt",
);
check("纯文本：识别「第X章」行分章并剥离序号前缀", txt.title === "测试文本" && txt.chapters.length === 2 && txt.chapters[0].title === "开端" && txt.chapters[1].title === "发展" && txt.chapters[1].content === "正文乙。", JSON.stringify(txt));

const para = "字".repeat(520);
const aggregated = importer.parseImportedText(`${para}\n\n${para}`, "长文.txt", "txt");
check("约 900 字按段落聚合分段（第 N 节）", aggregated.chapters.length === 2 && aggregated.chapters[0].title === "第 1 节" && aggregated.chapters[1].title === "第 2 节", JSON.stringify(aggregated.chapters.map((c) => [c.title, c.content.length])));

const single = importer.parseImportedText("只有一段短文本。", "短篇.txt", "txt");
check("单章短文本：以文件名为章名", single.title === "短篇" && single.chapters.length === 1 && single.chapters[0].title === "短篇" && single.chapters[0].content === "只有一段短文本。", JSON.stringify(single));

const docxLike = importer.parseImportedText("第一段。\n\n第二段。", "真实文档.docx", "docx");
check("Word 提取文本按段落聚合为单章（无标题时以文件名命名）", docxLike.chapters.length === 1 && docxLike.chapters[0].title === "真实文档" && docxLike.chapters[0].content.includes("第一段。\n\n第二段。"), JSON.stringify(docxLike));

const draft = importer.toDraft("第一段。\n\n\n第二段。");
check("导入草稿生成全角两格缩进段落", draft === "　　第一段。\n\n　　第二段。", JSON.stringify(draft));

console.log(`\n${results.length - failed}/${results.length} import checks passed.`);
if (failed) process.exitCode = 1;
