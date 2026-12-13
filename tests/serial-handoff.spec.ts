import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import type { NovelProject, SavedChapter } from "../src/types/story";

const project = (id: string, title: string, count: number): NovelProject => ({
  id, title, createdAt: "2026-01-01T00:00:00.000Z",
  chapters: Array.from({ length: count }, (_, i) => ({
    id: i + 1, title: `潮汐 ${i + 1}`, words: "0", status: "ready",
  })),
});
const sea = project("sea", "海港", 30);
const hill = project("hill", "山城", 2);

function saved(id: number, content: string): SavedChapter {
  return { id, title: `潮汐 ${id}`, content, savedAt: "2026-01-01T00:00:00.000Z" };
}

async function openWorkbench(page: Page, chapters: SavedChapter[] = [], options: {
  otherChapters?: SavedChapter[];
  model?: boolean;
} = {}) {
  // Seed previously saved works once. Reloads exercise the application's own persistence.
  await page.addInitScript(({ sea, hill, chapters, options }) => {
    if (localStorage.getItem("inkstone.projects")) return;
    localStorage.setItem("inkstone.projects", JSON.stringify([sea, hill]));
    localStorage.setItem("inkstone.active-project", sea.id);
    localStorage.setItem("inkstone.project.sea.writing-position", JSON.stringify({
      chapterId: 99, cursorOffset: 0, scrollTop: 0,
    }));
    localStorage.setItem("inkstone.project.sea.saved-chapters", JSON.stringify(chapters));
    localStorage.setItem("inkstone.project.hill.saved-chapters", JSON.stringify(options.otherChapters ?? []));
    if (options.model) {
      localStorage.setItem("inkstone.model-config", JSON.stringify({
        apiKey: "test-key", baseUrl: `${location.origin}/test-model`, model: "test-model",
      }));
    }
  }, { sea, hill, chapters, options });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "作品章节" })).toBeVisible();
}

const editor = (page: Page) => page.getByRole("textbox", { name: "正文内容" });
const chapterButton = (page: Page, id: number) => page.getByRole("button", { name: `第${id}章 潮汐 ${id}`, exact: true });
const inbox = (page: Page) => page.locator("section.handoff-section").filter({
  has: page.getByRole("heading", { name: "变更收件箱" }),
});
const consoleBody = (page: Page) => page.locator(".chapter-console-body");

async function saveDraft(page: Page, text: string) {
  await editor(page).fill(text);
  await page.getByRole("button", { name: "保存", exact: true }).click();
}

async function expectEvidence(page: Page, scope: Locator, chapterId: number, excerpt: string) {
  await scope.getByRole("button", { name: new RegExp(`第${chapterId}章.*查看原文`) }).click();
  const dialog = page.getByRole("dialog", { name: `第${chapterId}章 · 潮汐 ${chapterId}` });
  await expect(dialog.locator("mark")).toHaveText(excerpt);
  await expect(dialog.getByText("此保存版本已不可查看。", { exact: false })).toHaveCount(0);
  await dialog.getByRole("button", { name: "关闭" }).click();
}

async function placeCursor(page: Page, offset: number, scrollTop: number, projectId: string, chapterId: number) {
  await editor(page).evaluate((element, { offset, scrollTop }) => {
    element.focus();
    const firstText = element.querySelector("p")?.firstChild;
    if (!firstText) throw new Error("Expected a saved paragraph");
    window.getSelection()?.collapse(firstText, offset);
    element.closest(".writing-viewport")!.scrollTop = scrollTop;
  }, { offset, scrollTop });
  await expectPosition(page, offset, scrollTop);
  await expect.poll(() => page.evaluate((id) =>
    JSON.parse(localStorage.getItem(`inkstone.project.${id}.writing-position`) ?? "null"), projectId))
    .toEqual({ chapterId, cursorOffset: offset, scrollTop });
}

async function expectPosition(page: Page, offset: number, scrollTop: number) {
  await expect.poll(() => editor(page).evaluate((element) => {
    const selection = window.getSelection();
    return {
      offset: selection?.anchorNode && element.contains(selection.anchorNode) ? selection.anchorOffset : null,
      scrollTop: element.closest(".writing-viewport")!.scrollTop,
    };
  })).toEqual({ offset, scrollTop });
}

test("confirms chapter deletion, preserves an unrelated draft and never reuses its ID", async ({ page }) => {
  await openWorkbench(page, [], { otherChapters: [saved(1, "保留正文。"), saved(2, "归档正文。")] });
  await page.getByRole("combobox", { name: "切换作品" }).selectOption(hill.id);
  const sidebar = page.locator(".sidebar");
  const first = sidebar.getByRole("button", { name: "第1章 潮汐 1", exact: true });
  const second = sidebar.getByRole("button", { name: "第2章 潮汐 2", exact: true });
  await first.click();
  await editor(page).fill("未保存的新稿。");

  async function openDelete(chapter: Locator) {
    await chapter.click({ button: "right" });
    await page.getByRole("menuitem", { name: "删除章节" }).click();
    return page.getByRole("dialog", { name: "删除章节" });
  }

  const dialog = await openDelete(second);
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(second).toBeVisible();
  await openDelete(second);
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(second).toHaveCount(0);
  await expect(editor(page)).toHaveText("未保存的新稿。");
  await saveDraft(page, "已保存的新稿。");
  await page.reload();
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);

  await openDelete(first);
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await page.getByRole("button", { name: "添加第一章" }).click();
  const create = page.getByRole("dialog", { name: "给章节取个名字" });
  await create.getByRole("textbox", { name: "名称" }).fill("新章");
  await create.getByRole("button", { name: "添加章节" }).click();
  await expect(sidebar.getByRole("button", { name: "第3章 新章", exact: true })).toBeVisible();
  await expect(editor(page)).toBeEmpty();
});

test("eases mouse-wheel scrolling and sizes the scrollbar to each chapter", async ({ page }) => {
  const longBody = Array.from({ length: 100 }, (_, index) => `第${index + 1}行，潮水拍过长长的堤岸。`).join("\n");
  await openWorkbench(page, [saved(1, longBody), saved(2, "短章。")]);
  const sidebar = page.locator(".sidebar");
  const viewport = page.locator(".writing-viewport");
  await sidebar.getByRole("button", { name: "第1章 潮汐 1", exact: true }).click();
  const longHeight = await viewport.evaluate((element) => element.scrollHeight);
  const samplesPromise = viewport.evaluate((element) => new Promise<number[]>((resolve) => {
    const samples: number[] = [];
    const record = () => samples.push(element.scrollTop);
    element.addEventListener("scroll", record);
    window.setTimeout(() => { element.removeEventListener("scroll", record); resolve(samples); }, 700);
  }));
  await viewport.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(600);
  const samples = await samplesPromise;
  expect(samples.filter((offset) => offset > 0 && offset < 600).length).toBeGreaterThan(2);

  await sidebar.getByRole("button", { name: "第2章 潮汐 2", exact: true }).click();
  expect(await viewport.evaluate((element) => element.scrollTop)).toBe(0);
  expect(await viewport.evaluate((element) => element.scrollHeight)).toBeLessThan(longHeight / 2);
  await sidebar.getByRole("button", { name: "第1章 潮汐 1", exact: true }).click();
  expect(await viewport.evaluate((element) => element.scrollTop)).toBe(600);

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await viewport.evaluate((element) => element.dispatchEvent(new WheelEvent("wheel", {
    deltaY: 50, cancelable: true,
  })))).toBe(true);
});

test("keeps the writing partner composer visible while chapter content scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openWorkbench(page, [saved(1, "旧稿。")]);
  await page.locator(".sidebar").getByRole("button", { name: "第1章 潮汐 1", exact: true }).click();
  const sidebar = page.getByRole("complementary", { name: "章节侧栏" });
  const composer = sidebar.getByRole("textbox", { name: "与写作搭档对话" });
  const transcript = sidebar.getByRole("log", { name: "对话记录" });
  await expect(composer).toBeInViewport({ ratio: 1 });
  await expect(transcript).toBeHidden();
  await expect(sidebar.locator(".summary-card")).toBeHidden();

  await sidebar.getByRole("button", { name: "本章驾驶舱" }).click();
  await sidebar.getByText("故事资料", { exact: true }).click();
  await expect(sidebar.locator(".summary-card")).toBeVisible();
  const originalBounds = await composer.boundingBox();
  const scrolled = await sidebar.getByRole("region", { name: "侧栏内容" }).evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect(await composer.boundingBox()).toEqual(originalBounds);

  await composer.fill("检查人物动机");
  await composer.press("Enter");
  await expect(transcript).toContainText("检查人物动机");
  await expect(transcript).toContainText("请先在模型设置中配置 API Key 并选择模型。");
  await sidebar.getByRole("button", { name: "关系图" }).click();
  await expect(composer).toBeInViewport({ ratio: 1 });
  await expect(transcript).toContainText("检查人物动机");
  await sidebar.getByRole("button", { name: "写作搭档" }).click();
  await expect(transcript).toBeHidden();
  await expect(composer).toBeInViewport({ ratio: 1 });
});

test("offers work and chapter actions without switching chapters on right-click", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openWorkbench(page);
  const workTrigger = page.getByRole("button", { name: "作品菜单：海港" });
  await workTrigger.click();
  const workMenu = page.getByRole("menu", { name: "海港" });
  await expect(workMenu.getByRole("menuitem", { name: "添加章节" })).toBeFocused();
  await workTrigger.click();
  await expect(workMenu).toHaveCount(0);
  await workTrigger.click();
  await page.keyboard.press("Escape");
  await expect(workTrigger).toBeFocused();

  const sidebar = page.locator(".sidebar");
  await sidebar.click({ button: "right", position: { x: 5, y: 5 } });
  await expect(workMenu.getByRole("menuitem", { name: "导出作品 Markdown" })).toBeVisible();
  await page.keyboard.press("Escape");
  await sidebar.getByRole("button", { name: "故事线" }).click({ button: "right" });
  await expect(workMenu.getByRole("menuitem", { name: "添加章节" })).toBeVisible();
  await page.keyboard.press("Escape");
  await sidebar.getByRole("button", { name: "第1章 潮汐 1", exact: true }).click();
  await editor(page).fill("保留当前草稿。");
  const otherChapter = sidebar.getByRole("button", { name: "第2章 潮汐 2", exact: true });
  await otherChapter.click({ button: "right" });
  const chapterMenu = page.getByRole("menu", { name: /第2章.*潮汐 2/ });
  await expect(chapterMenu.getByRole("menuitem", { name: "打开章节" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const history = page.getByRole("dialog", { name: "潮汐 2" });
  await expect(history).toBeVisible();
  await history.getByRole("button", { name: "关闭" }).click();
  await expect(editor(page)).toHaveText("保留当前草稿。");

  await otherChapter.focus();
  await page.keyboard.press("Shift+F10");
  await chapterMenu.getByRole("menuitem", { name: "复制章节标题" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("潮汐 2");
});

test("creates an empty work and continues into its first chapter", async ({ page }) => {
  await openWorkbench(page);
  const newWork = page.getByRole("button", { name: "新建作品" });
  await newWork.click();
  const newWorkDialog = page.getByRole("dialog", { name: "给作品取个名字" });
  await expect(newWorkDialog.getByRole("textbox", { name: "名称" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newWorkDialog).toHaveCount(0);
  await expect(newWork).toBeFocused();

  await newWork.click();
  await newWorkDialog.getByRole("textbox", { name: "名称" }).fill("长安夜航");
  await newWorkDialog.getByRole("button", { name: "创建作品" }).click();
  await expect(newWorkDialog).toHaveCount(0);
  const workSwitcher = page.getByRole("combobox", { name: "切换作品" });
  await expect(workSwitcher.locator("option:checked")).toHaveText("长安夜航");

  await page.getByRole("button", { name: "添加第一章" }).click();
  const newChapter = page.getByRole("dialog", { name: "给章节取个名字" });
  await newChapter.getByRole("textbox", { name: "名称" }).fill("旧信");
  await newChapter.getByRole("textbox", { name: "名称" }).press("Enter");
  await expect(newChapter).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "第1章 旧信" })).toBeVisible();
  await expect(page.getByText("第一卷 · 回城", { exact: true })).toHaveCount(0);
  await expect(page.locator(".sidebar-bottom").getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: "17", exact: true }).click();
  await page.getByRole("button", { name: "20 px", exact: true }).click();
  await page.getByRole("button", { name: "宋体", exact: true }).click();
  await page.getByRole("button", { name: "楷体", exact: true }).click();
  const placeholder = page.getByText("开始写作…", { exact: true });
  await expect(placeholder).toHaveCSS("font-size", "20px");
  await expect(placeholder).toHaveCSS("font-family", await editor(page).evaluate((element) => getComputedStyle(element).fontFamily));
  await expect(placeholder).toHaveCSS("line-height", await editor(page).evaluate((element) => getComputedStyle(element).lineHeight));
  await saveDraft(page, "开篇正文。");
  await expect(placeholder).toHaveCount(0);
  await page.reload();
  await expect(workSwitcher.locator("option:checked")).toHaveText("长安夜航");
  await expect(editor(page)).toHaveText("开篇正文。");
});

test("reopens each work at its own chapter, caret and scroll position", async ({ page }) => {
  const longBody = Array.from({ length: 100 }, (_, i) => `第${i + 1}行，潮水拍过长长的堤岸。`).join("\n");
  await openWorkbench(page, [saved(28, "灯火在旧堤尽头熄灭。"), saved(29, longBody)], {
    otherChapters: [saved(2, longBody)],
  });
  const switcher = page.getByRole("combobox", { name: "切换作品" });
  await chapterButton(page, 29).click();
  await page.getByRole("button", { name: "本章驾驶舱" }).click();
  await expectEvidence(page, consoleBody(page).locator(".handoff-evidence").filter({ hasText: "上一章结尾" }), 28, "灯火在旧堤尽头熄灭。");
  await page.getByLabel("本章目标").fill("找到失踪的船");
  await page.getByLabel("前情摘要").fill("潮水已经退去");
  await page.getByRole("button", { name: "保存前情摘要" }).click();
  await expect(page.getByText("本章前情摘要已保存。")).toBeVisible();
  await placeCursor(page, 4, 640, sea.id, 29);
  await switcher.selectOption(hill.id);
  await chapterButton(page, 2).click();
  await placeCursor(page, 7, 900, hill.id, 2);
  await switcher.selectOption(sea.id);
  await expect(page.getByRole("heading", { name: "第29章 潮汐 29" })).toBeVisible();
  await expectPosition(page, 4, 640);
  await page.reload();
  await expectPosition(page, 4, 640);
  await page.getByRole("button", { name: "本章驾驶舱" }).click();
  await expect(page.getByLabel("本章目标")).toHaveValue("找到失踪的船");
  await expect(page.getByLabel("前情摘要")).toHaveValue("潮水已经退去");
  await switcher.selectOption(hill.id);
  await expect(page.getByRole("heading", { name: "第2章 潮汐 2" })).toBeVisible();
  await expectPosition(page, 7, 900);
  await page.getByRole("button", { name: "本章驾驶舱" }).click();
  await expect(page.getByLabel("前情摘要")).toBeEmpty();
});

test("shows first save, added/deleted/modified text and unchanged saves without a model", async ({ page }) => {
  await openWorkbench(page);
  await chapterButton(page, 1).click();
  const before = "保留开场。\n删掉灯笼。\n保留中场。\n林舟仍不知情。\n保留结尾。";
  const after = "保留开场。\n保留中场。\n林舟已经知情。\n保留结尾。\n新增暗号。";
  const reports = inbox(page);
  await saveDraft(page, before);
  await expect(reports.getByRole("status")).toContainText("已跳过 AI 故事分析");
  await expect(reports.getByText("新增", { exact: true })).toHaveCount(1);
  await expect(reports.getByText("改动前原文")).toHaveCount(0);

  await saveDraft(page, after);
  await expect(reports.getByRole("option")).toHaveCount(2);
  for (const kind of ["新增", "删除", "修改"]) {
    await expect(reports.getByText(kind, { exact: true })).toHaveCount(1);
  }
  const modified = reports.locator("article").filter({ has: page.getByText("修改", { exact: true }) });
  await expectEvidence(page, modified.locator(".handoff-evidence").filter({ hasText: "改动前原文" }), 1, "仍不");
  await expectEvidence(page, modified.locator(".handoff-evidence").filter({ hasText: "改动后原文" }), 1, "已经");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(reports.getByText("本次保存的正文没有变化。")).toBeVisible();
  await reports.getByLabel("保存版本").selectOption({ index: 1 });
  await expect(reports.getByText("删除", { exact: true })).toBeVisible();
  await expect(editor(page)).toHaveText(after, { useInnerText: true });
});

async function fulfillModel(route: Route, content: string) {
  const chunk = (delta: object, finishReason: string | null) => ({
    id: "test-completion", object: "chat.completion.chunk", created: 1, model: "test-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  await route.fulfill({
    contentType: "text/event-stream",
    body: [
      JSON.stringify(chunk({ role: "assistant", content }, null)),
      JSON.stringify(chunk({}, "stop")),
      "[DONE]",
    ].map((data) => `data: ${data}\n\n`).join(""),
  });
}

type ModelMessage = { role: string; content: string | { text?: string }[] };

function messageText(messages: ModelMessage[], role: string) {
  const message = messages.find((item) => item.role === role);
  if (!message) throw new Error(`Missing ${role} message`);
  return typeof message.content === "string"
    ? message.content
    : message.content.map(({ text }) => text ?? "").join("");
}

test("keeps late analysis with its saved version and uses only confirmed changes in the next chapter", async ({ page }) => {
  const original = "林舟仍不知道卧底身份。";
  const intermediate = "林舟开始怀疑卧底身份。";
  const latest = "林舟已知道卧底身份。";
  const confirmed = "林舟确认了卧底的真实身份";
  const ignored = "林舟已经偷走名单";
  let releaseOlder!: () => void;
  const olderMayFinish = new Promise<void>((resolve) => { releaseOlder = resolve; });
  const seenPairs: { previous: string; current: string }[] = [];
  await page.route("**/test-model/chat/completions", async (route) => {
    const { messages } = route.request().postDataJSON();
    const system = messageText(messages, "system");
    if (!system.includes("比较同一小说章节")) {
      return fulfillModel(route, system.includes("只输出可直接插入的正文") ? "新的浪声传来。" : "{}");
    }
    const { previous, current } = JSON.parse(messageText(messages, "user"));
    seenPairs.push({ previous, current });
    if (current === intermediate) await olderMayFinish;
    const change = {
      kind: "state-changed", memoryKind: "character", subject: "林舟", before: previous, after: current,
      detail: current === intermediate ? "林舟对身份起疑" : "林舟知道了卧底身份",
    };
    await fulfillModel(route, JSON.stringify({
      changes: current === intermediate ? [change] : [change, { ...change, kind: "inference", detail: ignored }],
    }));
  });
  await openWorkbench(page, [saved(1, original), saved(2, "林舟走过海堤。")], { model: true });
  await chapterButton(page, 1).click();
  const reports = inbox(page);
  try {
    await saveDraft(page, intermediate);
    await expect.poll(() => seenPairs).toEqual([{ previous: original, current: intermediate }]);
    await saveDraft(page, latest);
    await expect(reports.getByText("林舟知道了卧底身份", { exact: true })).toBeVisible();
    expect(seenPairs).toEqual([{ previous: original, current: intermediate }, { previous: intermediate, current: latest }]);
  } finally {
    releaseOlder();
  }
  const versions = reports.getByLabel("保存版本");
  await versions.selectOption({ index: 1 });
  await expect(reports.getByText("林舟对身份起疑", { exact: true })).toBeVisible();
  await expect(reports.getByText("林舟知道了卧底身份", { exact: true })).toHaveCount(0);
  await versions.selectOption({ index: 0 });
  await expect(reports.getByText("林舟对身份起疑", { exact: true })).toHaveCount(0);
  const update = reports.locator("article").filter({ hasText: "状态变化 · 林舟" });
  await expectEvidence(page, update.locator(".handoff-evidence").filter({ hasText: "改动前原文" }), 1, intermediate);
  await expectEvidence(page, update.locator(".handoff-evidence").filter({ hasText: "改动后原文" }), 1, latest);
  await update.getByRole("button", { name: "修改这条变化" }).click();
  await update.getByLabel("变化说明").fill(confirmed);
  await update.getByRole("button", { name: "修改后确认" }).click();
  await expect(update.getByText("已确认", { exact: true })).toBeVisible();
  const inference = reports.locator("article").filter({ hasText: "待确认推断 · 林舟" });
  await inference.getByRole("button", { name: "忽略这条变化" }).click();
  await expect(inference.getByText("已忽略此变化")).toBeVisible();

  await chapterButton(page, 2).click();
  await page.getByRole("button", { name: "本章驾驶舱" }).click();
  await expect(consoleBody(page).getByText(confirmed, { exact: false })).toBeVisible();
  await expect(consoleBody(page).getByText(ignored, { exact: false })).toHaveCount(0);
  const request = page.waitForRequest((request) => request.url().endsWith("/test-model/chat/completions") &&
    request.postData()?.includes("只输出可直接插入的正文") === true);
  await page.getByRole("button", { name: "直接续写 800 字" }).click();
  const prompt = messageText((await request).postDataJSON().messages, "system");
  expect(prompt).toContain(`林舟：${confirmed}`);
  expect(prompt).not.toContain(ignored);
  expect(prompt).not.toContain("林舟对身份起疑");
  await expect(editor(page)).toContainText("新的浪声传来。");
});

test("delays a foreshadowing reminder and files it as resolved with payoff evidence", async ({ page }) => {
  const planted = "林舟把铜钥匙埋进旧堤。";
  const payoff = "林舟用铜钥匙打开暗门。";
  await openWorkbench(page, [saved(3, planted), saved(12, payoff)]);
  await chapterButton(page, 3).click();
  await page.getByRole("button", { name: "本章驾驶舱" }).click();
  const threads = page.locator("details.handoff-section").filter({ has: page.getByText("伏笔与兑现清单", { exact: true }) });
  const form = threads.locator("form");
  const thread = threads.locator("article").filter({ hasText: "铜钥匙" });
  await threads.getByText("伏笔与兑现清单", { exact: true }).click();
  await threads.getByRole("button", { name: "添加伏笔" }).click();
  await form.getByLabel("伏笔名称").fill("铜钥匙");
  await form.getByLabel("首次埋设原文（摘自本章已保存正文）").fill(planted);
  await form.getByLabel("起始章").selectOption("8");
  await form.getByLabel("结束章").selectOption("10");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await expect(thread).toContainText("第8章 · 潮汐 8 — 第10章 · 潮汐 10");

  await chapterButton(page, 8).click();
  await expect(consoleBody(page).getByText("本章待回收的伏笔")).toBeVisible();
  await expectEvidence(page, consoleBody(page).locator("article").filter({ hasText: "铜钥匙" }), 3, planted);
  await threads.getByText("伏笔与兑现清单", { exact: true }).click();
  await thread.getByRole("button", { name: "修改", exact: true }).click();
  await form.getByLabel("起始章").selectOption("12");
  await form.getByLabel("结束章").selectOption("14");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await expect(consoleBody(page).getByText("本章待回收的伏笔")).toHaveCount(0);

  await chapterButton(page, 12).click();
  await expect(consoleBody(page).getByText("本章待回收的伏笔")).toBeVisible();
  await threads.getByText("伏笔与兑现清单", { exact: true }).click();
  const filter = threads.locator(":scope > label").getByLabel("状态");
  await filter.selectOption("open");
  await thread.getByRole("button", { name: "修改", exact: true }).click();
  await form.getByLabel("状态").selectOption("resolved");
  await form.getByLabel("回收原文（摘自本章已保存正文）").fill(payoff);
  await form.getByRole("button", { name: "保存", exact: true }).click();
  await expect(thread).toHaveCount(0);
  await expect(consoleBody(page).getByText("本章待回收的伏笔")).toHaveCount(0);
  await filter.selectOption("resolved");
  await expect(thread.getByText("已回收", { exact: true })).toBeVisible();
  await expectEvidence(page, thread.locator(".handoff-evidence").filter({ has: page.getByText("回收原文", { exact: true }) }), 12, payoff);
});

test("opens cross-chapter evidence and reopens its revision task without changing either chapter", async ({ page }) => {
  const original = "林舟在正午受了伤。";
  const revised = "林舟在傍晚受了伤。";
  const later = "林舟午后扶着伤臂上船。";
  await openWorkbench(page, [saved(3, "林舟在码头等船。"), saved(5, later), saved(6, "货船彻夜无人。")]);
  await chapterButton(page, 4).click();
  await saveDraft(page, original);
  await expect(inbox(page).getByRole("option")).toHaveCount(1);
  await saveDraft(page, revised);
  await expect(inbox(page).getByRole("option")).toHaveCount(2);
  await editor(page).fill("尚未保存的草稿。");
  await page.getByRole("button", { name: "历史", exact: true }).click();
  await page.getByRole("button", { name: "对比最新保存版，预览跨章影响" }).click();
  const impacts = page.locator("details.handoff-section").filter({ has: page.getByText("跨章影响与修订待办", { exact: true }) });
  await impacts.getByLabel("涉及的人物、设定或关键词").fill("林舟");
  await impacts.getByRole("button", { name: "检查后续已保存章节" }).click();
  await expect(impacts.getByRole("heading", { name: "第5章 · 潮汐 5" })).toBeVisible();
  await expect(impacts.getByRole("button", { name: "加入修订待办" })).toHaveCount(1);
  const hit = impacts.locator("article").filter({ hasText: later });
  await expectEvidence(page, hit, 5, later);
  await hit.getByRole("button", { name: "加入修订待办" }).click();
  await expect(impacts.getByRole("heading", { name: "修订待办" })).toBeVisible();
  await expect(hit.getByText("待修订", { exact: true })).toBeVisible();
  await expect(editor(page)).toHaveText("尚未保存的草稿。");

  await page.reload();
  await expect(editor(page)).toHaveText(revised);
  await impacts.getByText("跨章影响与修订待办", { exact: true }).click();
  await expect(hit.getByText("待修订", { exact: true })).toBeVisible();
  await expectEvidence(page, hit, 5, later);
  await chapterButton(page, 5).click();
  await expect(editor(page)).toHaveText(later);
});
