#!/usr/bin/env node
/* Author-priority merge unit verification (no extra dependencies; uses installed typescript). */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

function loadTsModule(relative, mocks = {}) {
  const filename = path.join(root, relative);
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  const requireMock = (id) => {
    if (mocks[id]) return mocks[id];
    throw new Error(`Unexpected require(${id}) from ${relative}`);
  };
  new Function("exports", "require", "module", output)(module.exports, requireMock, module);
  return module.exports;
}

const workbenchTypes = loadTsModule("src/types/workbench.ts");
void workbenchTypes;
const merge = loadTsModule("src/services/authorPriority.ts");

let failed = 0;
const results = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failed++;
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// 1. Author edits are never overwritten; blank fields can be filled; new entries added.
const existingChars = [
  {
    id: "c-author",
    name: "夏闻",
    role: "",
    group: "main",
    line: "作者亲自改写的简介。",
    firstChapter: 0,
    storylines: ["sl-father"],
    authorEdited: true,
    authorFields: ["name", "line"],
  },
  {
    id: "c-seed",
    name: "旧配角",
    role: "配角",
    group: "support",
    line: "原有一句话。",
    firstChapter: 1,
    storylines: [],
  },
];
const charCandidates = [
  { name: "夏闻", role: "Agent 想改身份", line: "Agent 想覆盖作者简介", group: "support" },
  { name: "旧配角", role: "Agent 想改旧配角", line: "Agent 想覆盖旧简介" },
  { name: "新角色", role: "新登场", line: "Agent 新增的人物", group: "mentioned", firstChapter: 2 },
];
const charResult = merge.mergeAgentCharacters(existingChars, charCandidates);
const updatedAuthor = charResult.items.find((item) => item.id === "c-author");
check("作者手改字段不被 Agent 覆盖（保留作者版本）", updatedAuthor.name === "夏闻" && updatedAuthor.line === "作者亲自改写的简介。" && updatedAuthor.group === "main", JSON.stringify(updatedAuthor));
check("空白字段可由 Agent 补全", updatedAuthor.role === "Agent 想改身份" && charResult.filled.some((entry) => entry.id === "c-author" && entry.field === "role"), JSON.stringify(charResult.filled));
check("作者手改冲突产生可见冲突条目", charResult.conflicts.some((conflict) => conflict.entity === "character" && conflict.name === "夏闻" && conflict.field === "line" && conflict.message.includes("保留作者版本")), JSON.stringify(charResult.conflicts));
const seedChar = charResult.items.find((item) => item.id === "c-seed");
check("非空且未被作者手改的字段也不会被 Agent 覆盖（仅补空/新增）", seedChar.role === "配角" && seedChar.line === "原有一句话。", JSON.stringify(seedChar));
check("Agent 可新增缺失人物条目", charResult.added.length === 1 && charResult.added[0].name === "新角色" && charResult.added[0].authorEdited === false, JSON.stringify(charResult.added));

// 2. Storyline status author ownership & blank node/characters fill.
const existingStories = [
  {
    id: "sl-author",
    name: "父亲失踪线",
    status: "done",
    characters: [],
    nodes: [],
    authorEdited: true,
    authorFields: ["name", "status"],
  },
];
const storyResult = merge.mergeAgentStorylines(existingStories, [
  { name: "父亲失踪线", status: "active", characters: ["c-author"], nodes: [4, 1, 1] },
  { name: "新的伏笔线", status: "pending", characters: ["c-author"], nodes: [2, 0] },
]);
const updatedStory = storyResult.items.find((item) => item.id === "sl-author");
check("作者手改故事线状态不被 Agent 覆盖且产生冲突", updatedStory.status === "done" && storyResult.conflicts.some((conflict) => conflict.entity === "storyline" && conflict.field === "status"), JSON.stringify(storyResult.conflicts));
check("故事线空白字段（关联人物/节点）可由 Agent 补全并按章节号排序", JSON.stringify(updatedStory.characters) === JSON.stringify(["c-author"]) && JSON.stringify(updatedStory.nodes) === JSON.stringify([1, 4]), JSON.stringify(updatedStory));
check("Agent 可新增缺失故事线并规范节点顺序", storyResult.added.length === 1 && JSON.stringify(storyResult.added[0].nodes) === JSON.stringify([0, 2]), JSON.stringify(storyResult.added));

// 3. Adapter from StoryAnalysis: null/empty never fabricates extraction; real output maps.
check("没有 Agent/StoryAnalysis 结果时不伪造人物抽取", merge.characterCandidatesFromStoryAnalysis(null).length === 0 && merge.characterCandidatesFromStoryAnalysis({ characters: [] }).length === 0);
const mapped = merge.characterCandidatesFromStoryAnalysis({
  characters: [{ name: "夏闻", role: "主角", state: "回到旧商场" }, { name: "  " }],
});
check("StoryAnalysis 人物输出可适配为候选条目", mapped.length === 1 && mapped[0].name === "夏闻" && mapped[0].line === "回到旧商场");

// 4. authorFields accumulation.
const accumulated = merge.applyAuthorFields({ authorEdited: true, authorFields: ["name"] }, { authorEdited: false, authorFields: [] }, ["role", "name"]);
check("作者字段累积记录并保留 authorEdited", accumulated.authorEdited === true && JSON.stringify(accumulated.authorFields) === JSON.stringify(["name", "role"]));

console.log(`\n${results.length - failed}/${results.length} merge checks passed.`);
if (failed) process.exitCode = 1;
