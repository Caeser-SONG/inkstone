#!/usr/bin/env node
/*
 * 墨舟 · 纯白版最终实现稿（round4-final.html）离线自动验证
 * 运行：node design/round4-final-qa/check.cjs
 * 使用本机 Google Chrome headless + DevTools Protocol，通过 file:// 离线打开单文件。
 * 产物：check.log、results.json、01–12 截图。
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");

const QA_DIR = __dirname;
const ROOT = path.resolve(QA_DIR, "..", "..");
const HTML = path.join(ROOT, "design", "round4-final.html");
const URL = pathToFileURL(HTML).href;
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9471;

const logLines = [];
const results = [];
let failed = 0;
function log(line) {
  logLines.push(line);
  console.log(line);
}
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failed++;
  results.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let data = ""; res.on("data", (c) => (data += c)); res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } }); }).on("error", reject);
  });
}
function waitHttp(url, tries = 120) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => http.get(url, (res) => { res.resume(); resolve(); }).on("error", () => { if (++n > tries) reject(new Error("timeout " + url)); else setTimeout(tick, 150); });
    tick();
  });
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-final-qa-"));
  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--window-size=1440,900",
    "--force-device-scale-factor=1",
    "--lang=zh-CN",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "about:blank",
  ], { stdio: "ignore" });

  let ws;
  try {
    await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);
    const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const target = targets.find((t) => t.type === "page");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    const errors = [];
    const external = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      } else if (msg.method === "Network.requestWillBeSent") {
        const u = msg.params.request.url;
        if (/^https?:\/\//.test(u)) external.push(u);
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    const ev = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const waitFor = async (expression, timeout = 4000, label = expression) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        try { if (await ev(expression)) return; } catch {}
        await wait(60);
      }
      throw new Error("waitFor timeout: " + label);
    };
    const screenshot = async (name) => {
      await wait(160);
      const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
      fs.writeFileSync(path.join(QA_DIR, name), Buffer.from(shot.data, "base64"));
      log("SHOT  " + name);
    };
    const setViewport = async (width, height) => {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await wait(450);
    };
    const key = async (key, code, vk, modifiers = 0) => {
      const params = { key, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: modifiers === 0 && key.length === 1 ? key : undefined };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
    };
    const combo = async (meta, alt, shift, keyName, code, vk) => {
      const modifiers = (meta ? 4 : 0) | (alt ? 1 : 0) | (shift ? 8 : 0);
      const params = { key: keyName, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
    };
    const clickAt = async (x, y) => {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    };
    const setInput = async (selector, value) => {
      await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await wait(120);
    };
    const setRange = async (selector, value) => {
      await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await wait(140);
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Network.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await send("Page.navigate", { url: URL });
    await waitFor(`Boolean(document.querySelector("#writer") && window.__final)`, 6000, "final app boot");
    await send("Page.bringToFront");
    await wait(250);

    // ------------------------------------------------------------------
    // 1. First screen: pure white tokens, sheet, capsule, Aa, pill, no review residue
    // ------------------------------------------------------------------
    const first = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const styles = getComputedStyle(root);
      const sheet = document.querySelector("#sheet");
      const sr = sheet.getBoundingClientRect();
      const sheetStyle = getComputedStyle(sheet);
      const writer = document.querySelector("#writer");
      const wr = writer.getBoundingClientRect();
      const ws = getComputedStyle(writer);
      const tools = document.querySelector("#tools");
      const tr = tools.getBoundingClientRect();
      const seg = document.querySelector("#new-work-seg");
      const sep = document.querySelector("#tools-sep");
      const a = document.querySelector("#type-anchor");
      const ar = a.getBoundingClientRect();
      const pill = document.querySelector("#add-chapter-pill");
      const pr = pill.getBoundingClientRect();
      const sepAdd = document.querySelector(".add-chapter-sep");
      const sepAddR = sepAdd.getBoundingClientRect();
      return {
        canvas: styles.getPropertyValue("--canvas").trim(),
        ink: styles.getPropertyValue("--ink").trim(),
        accent: styles.getPropertyValue("--accent").trim(),
        rootBg: styles.backgroundColor,
        sheetBg: sheetStyle.backgroundColor,
        sheetW: sr.width, writerW: wr.width,
        sheetRadius: sheetStyle.borderRadius,
        sheetPadding: sheetStyle.padding,
        sheetMinHeight: sheetStyle.minHeight,
        sheetShadow: sheetStyle.boxShadow,
        writerFont: ws.fontSize, writerLine: ws.lineHeight, writerCaret: ws.caretColor,
        title: document.querySelector("#chapter-name").textContent,
        count: document.querySelector("#chapter-count").textContent,
        tools: { w: tr.width, h: tr.height, padding: getComputedStyle(tools).padding, radius: getComputedStyle(tools).borderRadius, gap: getComputedStyle(tools).gap, children: Array.from(tools.children).map((el) => el.id || el.className) },
        seg: { w: seg.getBoundingClientRect().width, h: seg.getBoundingClientRect().height, text: seg.textContent.trim(), bg: getComputedStyle(seg).backgroundColor },
        sep: { w: sep.getBoundingClientRect().width, h: sep.getBoundingClientRect().height, bg: getComputedStyle(sep).backgroundColor },
        toolsCount: tools.querySelectorAll(".tool").length,
        toolSizes: Array.from(tools.querySelectorAll(".tool")).map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
        aa: { w: ar.width, h: ar.height, left: ar.left, top: ar.top, centerX: ar.left + ar.width / 2, sheetRight: sr.right, radius: getComputedStyle(a).borderRadius, bg: getComputedStyle(a).backgroundColor, color: getComputedStyle(a).color, text: a.textContent.trim() },
        pill: { h: pr.height, text: pill.textContent.trim(), label: pill.getAttribute("aria-label"), title: pill.getAttribute("title"), radius: getComputedStyle(pill).borderRadius, sepW: sepAddR.width, sepH: sepAddR.height },
        reviewEls: document.querySelectorAll(".review-bar, .review-annotations, .review-toggle, [data-compare], [data-scheme], #new-work-pill-b, #add-chapter-legacy").length,
        reviewWords: /评审|现状|新方案|方案 B|标注/.test(document.body.innerText),
        dataTheme: document.querySelectorAll("[data-theme]").length,
        externalRefs: document.querySelectorAll("script[src], link[href], img[src], iframe[src]").length,
        resourceEntries: performance.getEntriesByType("resource").length,
        overflow: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
    check("首屏纯白 token 与纸页：白底、圆角 28、padding 52/64/96、最小高 702、inset 描边+双层投影、纸页 824/正文列 696", first.canvas === "#ffffff" && first.ink === "#1d1d1f" && first.accent === "#0066cc" && first.rootBg === "rgb(255, 255, 255)" && first.sheetBg === "rgb(255, 255, 255)" && Math.abs(first.sheetW - 824) <= 1 && Math.abs(first.writerW - 696) <= 1 && first.sheetRadius === "28px" && first.sheetPadding === "52px 64px 96px" && first.sheetMinHeight === "702px" && first.sheetShadow.includes("inset") && first.sheetShadow.includes("36px") && first.title === "最后一班电梯" && first.count !== "0 字" && first.writerFont === "18px" && first.writerLine === "33.12px" && first.writerCaret === "rgba(0, 0, 0, 0)" && first.overflow, JSON.stringify(first));
    check("锁定方案 A 主操作胶囊：＋新建作品｜分隔线｜搜索/批注/专注，无评审条/方案 B/现状对照残留", Math.abs(first.tools.h - 52) < 0.5 && first.tools.padding === "6px" && first.tools.gap === "4px" && first.tools.radius === "26px" && first.tools.children.join(",") === "new-work-seg,tools-sep,search-btn,notes-btn,focus-btn" && first.seg.h >= 38.5 && first.seg.text === "新建作品" && first.sep.w === 1 && first.sep.h === 20 && first.toolsCount === 3 && first.toolSizes.every((s) => s[0] === 39 && s[1] === 39) && Math.abs(first.tools.w - 292) <= 2 && first.reviewEls === 0 && !first.reviewWords && first.dataTheme === 0, JSON.stringify({ tools: first.tools, seg: first.seg, sep: first.sep, toolSizes: first.toolSizes, reviewEls: first.reviewEls, reviewWords: first.reviewWords }));
    check("Aa 浮钮骑纸页右缘 + 底栏「＋新章」胶囊与 1px×16px 分隔线", Math.abs(first.aa.w - 36) < 0.5 && Math.abs(first.aa.h - 36) < 0.5 && first.aa.radius === "50%" && first.aa.bg === "rgb(255, 255, 255)" && first.aa.color === "rgb(86, 86, 92)" && first.aa.text === "Aa" && Math.abs(first.aa.centerX - first.aa.sheetRight) <= 1 && Math.abs(first.aa.top - (900 * 0.38 - 18)) <= 1 && Math.abs(first.pill.h - 30) < 0.5 && first.pill.text === "新章" && first.pill.label === "新建下一章" && first.pill.title.includes("⌘⇧N") && first.pill.radius === "999px" && Math.abs(first.pill.sepW - 1) < 0.1 && Math.abs(first.pill.sepH - 16) < 0.5, JSON.stringify({ aa: first.aa, pill: first.pill }));
    check("离线单文件：无外部静态依赖、无资源请求", first.externalRefs === 0 && first.resourceEntries === 0, JSON.stringify({ externalRefs: first.externalRefs, resourceEntries: first.resourceEntries }));
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(28, 28); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(160);
    await screenshot("01-first-screen-1440.png");

    // ------------------------------------------------------------------
    // 2. New work popover: validation, create + focus editor, shortcut, import link
    // ------------------------------------------------------------------
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2500, "new work popover open");
    await wait(220);
    const nwOpen = await ev(`(() => {
      const pop = document.querySelector("#new-work-popover");
      const r = pop.getBoundingClientRect();
      const tools = document.querySelector("#tools").getBoundingClientRect();
      const s = getComputedStyle(pop);
      const input = document.querySelector("#nw-input");
      return { w: r.width, left: r.left, right: r.right, top: r.top, toolsRight: tools.right, toolsBottom: tools.bottom, radius: s.borderRadius, padding: s.padding, bg: s.backgroundColor, border: s.borderTopWidth, modal: pop.getAttribute("aria-modal"), focus: document.activeElement === input, placeholder: input.placeholder, title: pop.querySelector("#nw-title").textContent, submit: pop.querySelector("#nw-submit").textContent.trim(), importText: pop.querySelector("#nw-import").textContent.trim(), hint: pop.querySelector(".nw-hint").textContent, expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") };
    })()`);
    await screenshot("02-new-work-popover.png");
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(100);
    const nwEmpty = await ev(`(() => { const err = document.querySelector("#nw-error"); const i = document.querySelector("#nw-input"); return { error: err.textContent, hidden: err.hidden, role: err.getAttribute("role"), invalid: i.getAttribute("aria-invalid"), focus: document.activeElement === i, open: !document.querySelector("#new-work-popover").hidden }; })()`);
    await setInput("#nw-input", "最后一班电梯");
    const nwCleared = await ev(`document.querySelector("#nw-error").hidden && !document.querySelector("#nw-input").hasAttribute("aria-invalid")`);
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(100);
    const nwDup = await ev(`({ error: document.querySelector("#nw-error").textContent, open: !document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "nw-input" })`);
    await setInput("#nw-input", "最终实现稿测试作品");
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(350);
    const nwCreated = await ev(`(() => {
      const e = document.querySelector("#writer");
      const caret = document.querySelector("#writer-caret");
      return { popoverHidden: document.querySelector("#new-work-popover").hidden, work: document.querySelector("#work-name").textContent, title: document.querySelector("#chapter-name").textContent, headingVisible: !document.querySelector("#chapter-name").hidden, titleInputHidden: document.querySelector("#chapter-title-input").hidden, meta: document.querySelector("#chapter-label").textContent, writer: e.value, count: document.querySelector("#chapter-count").textContent, focusEditor: document.activeElement === e, sel: [e.selectionStart, e.selectionEnd], caretVisible: !caret.hidden, toast: document.querySelector("#toast").textContent, toastHidden: document.querySelector("#toast").hidden, projectCount: window.__final.state.projects.length, activeProject: window.__final.state.activeProjectId };
    })()`);
    await screenshot("03-new-work-created.png");
    check("新建作品浮层：324px 右对齐胶囊下方、自动聚焦、非模态；空名/重名内联报错并聚焦输入框", nwOpen.w === 324 && Math.abs(nwOpen.right - nwOpen.toolsRight) <= 1 && Math.abs(nwOpen.top - (nwOpen.toolsBottom + 10)) <= 1 && nwOpen.radius === "22px" && nwOpen.padding.startsWith("16px") && nwOpen.bg === "rgb(255, 255, 255)" && nwOpen.modal === "false" && nwOpen.focus && nwOpen.placeholder === "给新作品起个名字" && nwOpen.title === "新建作品" && nwOpen.submit.includes("创建并开始写作") && nwOpen.importText.includes("从文件导入…") && nwOpen.hint.includes("新作品保存在本机，可随时在左上角切换") && nwOpen.expanded === "true" && nwEmpty.error === "请填写作品名。" && !nwEmpty.hidden && nwEmpty.role === "alert" && nwEmpty.invalid === "true" && nwEmpty.focus && nwEmpty.open && nwCleared && nwDup.error === "已有同名作品，请换一个名字。" && nwDup.open && nwDup.focus, JSON.stringify({ nwOpen, nwEmpty, nwDup }));
    check("创建作品成功：关闭浮层、切到第 1 章「未命名章节」、聚焦正文选区 0,0（不进标题编辑）、toast、自绘光标显示", nwCreated.popoverHidden && nwCreated.work === "最终实现稿测试作品" && nwCreated.title === "未命名章节" && nwCreated.headingVisible && nwCreated.titleInputHidden && nwCreated.meta === "第 1 章" && nwCreated.writer === "" && nwCreated.count === "0 字" && nwCreated.focusEditor && nwCreated.sel[0] === 0 && nwCreated.sel[1] === 0 && nwCreated.caretVisible && !nwCreated.toastHidden && nwCreated.toast.includes("已新建作品《最终实现稿测试作品》") && nwCreated.projectCount === 3, JSON.stringify(nwCreated));
    // ⌘⌥N shortcut + Esc focus restore
    await combo(true, true, false, "n", "KeyN", 78);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "⌘⌥N opens new work");
    await wait(120);
    const nwShortcut = await ev(`({ open: !document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "nw-input" })`);
    await key("Escape", "Escape", 27);
    await wait(140);
    const nwEsc = await ev(`({ closed: document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "new-work-seg", expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") })`);
    check("⌘⌥N 打开新建作品浮层并聚焦输入框；Esc 关闭并把焦点还给「＋ 新建作品」", nwShortcut.open && nwShortcut.focus && nwEsc.closed && nwEsc.focus && nwEsc.expanded === "false", JSON.stringify({ nwShortcut, nwEsc }));
    // 从文件导入… → works panel focused import area
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work reopen for import");
    await wait(120);
    await ev(`document.querySelector("#nw-import").click()`);
    await wait(180);
    const importFromNew = await ev(`(() => ({ popoverHidden: document.querySelector("#new-work-popover").hidden, worksOpen: !document.querySelector("#works-panel").hidden, importFocus: document.querySelector("#import-box").classList.contains("is-focus"), active: document.activeElement?.id, rows: document.querySelectorAll("#works-list .work-row").length }))()`);
    check("新建作品浮层「从文件导入…」：关闭浮层、打开作品面板并定位高亮导入区", importFromNew.popoverHidden && importFromNew.worksOpen && importFromNew.importFocus && importFromNew.active === "import-drop" && importFromNew.rows === 3, JSON.stringify(importFromNew));
    // sample import flow
    await ev(`document.querySelector('[data-ux="import-sample"]').click()`);
    await waitFor(`Boolean(document.querySelector('[data-ux="import-open"]'))`, 4000, "sample import success");
    const importSuccess = await ev(`({ text: document.querySelector("#import-box").innerText.replace(/\\s+/g, " "), openBtn: Boolean(document.querySelector('[data-ux="import-open"]')), rows: document.querySelectorAll("#works-list .work-row").length, activeWork: document.querySelector("#work-name").textContent })`);
    await screenshot("11-works-panel.png");
    check("作品面板导入：示例稿件解析中→成功态、新增作品但不自动切换", importSuccess.text.includes("已导入《雨夜归舟》") && importSuccess.text.includes("共 3 章") && importSuccess.openBtn && importSuccess.rows === 4 && importSuccess.activeWork === "最终实现稿测试作品", JSON.stringify(importSuccess));
    // works panel inline new work + export row menu + switch back to elevator
    await ev(`document.querySelector("#new-work-toggle").click()`);
    await waitFor(`Boolean(document.querySelector("#new-work-title"))`, 1500, "works inline new work");
    await ev(`document.querySelector("#new-work-form button[type=submit]").click()`);
    await wait(100);
    const worksEmpty = await ev(`document.querySelector("#new-work-form .feedback.err")?.textContent`);
    await setInput("#new-work-title", "面板新作");
    await ev(`document.querySelector("#new-work-form button[type=submit]").click()`);
    await wait(160);
    const worksCreated = await ev(`({ notice: document.querySelector(".works-foot + .feedback.ok, .works-body .feedback.ok")?.textContent, rows: document.querySelectorAll("#works-list .work-row").length, active: document.querySelector("#work-name").textContent })`);
    await ev(`document.querySelector('[data-work-more="elevator"]').click()`);
    await wait(100);
    const rowMenu = await ev(`({ open: Boolean(document.querySelector(".row-menu")), text: document.querySelector(".row-menu")?.textContent.trim() })`);
    await ev(`document.querySelector("[data-work-export]").click()`);
    await wait(100);
    const exportNotice = await ev(`document.querySelector("#notice").textContent`);
    await ev(`document.querySelector('[data-work="elevator"]').click()`);
    await waitFor(`document.querySelector("#work-name").textContent === "最后一班电梯"`, 2000, "switch back elevator");
    await wait(160);
    check("作品面板保留行内新建（空名校验/创建）、行内导出菜单与切换作品", worksEmpty === "请填写作品名。" && worksCreated.notice?.includes("已新建《面板新作》") && worksCreated.rows === 5 && worksCreated.active === "最终实现稿测试作品" && rowMenu.open && rowMenu.text.includes("导出 Markdown…") && exportNotice.includes("已导出《最后一班电梯》.md") && (await ev(`!!window.__final && document.querySelector("#work-name").textContent === "最后一班电梯"`)), JSON.stringify({ worksEmpty, worksCreated, rowMenu, exportNotice }));

    await wait(2300);
    // ------------------------------------------------------------------
    // 3. Aa popover: sliders, scroll pickers, real mouse linkage, reset, Esc focus
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(200);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2500, "type popover open");
    await wait(220);
    const typoOpen = await ev(`(() => {
      const pop = document.querySelector("#type-popover");
      const pr = pop.getBoundingClientRect();
      const ps = getComputedStyle(pop);
      const a = document.querySelector("#type-anchor");
      const ar = a.getBoundingClientRect();
      const wr = document.querySelector("#writer").getBoundingClientRect();
      return {
        width: pr.width, left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom, side: pop.dataset.side,
        anchor: { left: ar.left, right: ar.right, top: ar.top, bottom: ar.bottom }, writerRight: wr.right,
        radius: ps.borderRadius, padding: ps.padding, bg: ps.backgroundColor, border: ps.borderTopWidth,
        expanded: a.getAttribute("aria-expanded"), aaColor: getComputedStyle(a).color,
        focus: document.activeElement?.id === "chars-minus",
        chars: { min: document.querySelector("#chars-range").min, max: document.querySelector("#chars-range").max, step: document.querySelector("#chars-range").step, value: document.querySelector("#chars-range").value, label: document.querySelector("#chars-range").getAttribute("aria-label"), valuetext: document.querySelector("#chars-range").getAttribute("aria-valuetext") },
        size: { min: document.querySelector("#size-range").min, max: document.querySelector("#size-range").max, step: document.querySelector("#size-range").step, value: document.querySelector("#size-range").value, label: document.querySelector("#size-range").getAttribute("aria-label"), valuetext: document.querySelector("#size-range").getAttribute("aria-valuetext") },
        displays: [document.querySelector("#chars-value").textContent, document.querySelector("#size-value").textContent],
        ticks: Array.from(document.querySelectorAll(".type-ticks")).map((el) => el.textContent.trim()),
        stepSizes: Array.from(document.querySelectorAll(".type-step")).map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
        hasDone: pop.innerText.includes("完成"),
        reset: document.querySelector("#type-reset").textContent.trim(),
        saved: pop.querySelector(".type-saved").textContent,
        lineHeights: Array.from(document.querySelectorAll("#lh-pick .type-pick-item")).map((el) => ({ key: el.dataset.lh, checked: el.getAttribute("aria-checked"), tab: el.tabIndex, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height })),
        fonts: Array.from(document.querySelectorAll("#font-pick .type-pick-item")).map((el) => ({ key: el.dataset.font, checked: el.getAttribute("aria-checked"), tab: el.tabIndex, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height, glyph: el.querySelector(".pick-glyph").textContent, glyphSize: getComputedStyle(el.querySelector(".pick-glyph")).fontSize, glyphFont: getComputedStyle(el.querySelector(".pick-glyph")).fontFamily })),
        pickStyles: { lhSnap: getComputedStyle(document.querySelector("#lh-pick")).scrollSnapType, lhOverflow: getComputedStyle(document.querySelector("#lh-pick")).overflowX, lhScrollbar: getComputedStyle(document.querySelector("#lh-pick")).scrollbarWidth, fontSnap: getComputedStyle(document.querySelector("#font-pick")).scrollSnapType, fontScrollbar: getComputedStyle(document.querySelector("#font-pick")).scrollbarWidth, fontScrollW: document.querySelector("#font-pick").scrollWidth, fontClientW: document.querySelector("#font-pick").clientWidth },
      };
    })()`);
    await screenshot("04-typography-popover.png");
    check("Aa 浮层 320px 默认落纸页右侧留白、不遮正文列与 Aa，初始焦点进入首个步进器，无「完成」按钮", typoOpen.width === 320 && typoOpen.left >= typoOpen.writerRight && typoOpen.top >= typoOpen.anchor.bottom && typoOpen.right <= 1428 && typoOpen.bottom <= 880 && typoOpen.radius === "22px" && typoOpen.padding.startsWith("16px") && typoOpen.bg === "rgb(255, 255, 255)" && typoOpen.border === "1px" && typoOpen.expanded === "true" && typoOpen.aaColor === "rgb(59, 59, 64)" && typoOpen.focus && !typoOpen.hasDone && typoOpen.reset === "恢复默认" && typoOpen.saved === "随作品保存", JSON.stringify(typoOpen));
    check("每行字数/字号滑块范围与 ARIA 默认值齐全，−/＋ 32px，行距/字体选择器卡片尺寸与滚动样式正确", typoOpen.chars.min === "30" && typoOpen.chars.max === "80" && typoOpen.chars.step === "1" && typoOpen.chars.value === "38" && typoOpen.chars.label === "每行字数" && typoOpen.chars.valuetext === "38 字" && typoOpen.size.min === "15" && typoOpen.size.max === "20" && typoOpen.size.step === "1" && typoOpen.size.value === "18" && typoOpen.size.label === "字号" && typoOpen.size.valuetext === "18 像素" && typoOpen.displays.join(",") === "38 字,18 px" && typoOpen.ticks.join(",") === "3080,1520" && typoOpen.stepSizes.every((s) => s[0] === 32 && s[1] === 32) && typoOpen.lineHeights.length === 3 && typoOpen.lineHeights.every((i) => Math.abs(i.w - 88) < 0.5 && Math.abs(i.h - 46) < 0.5) && typoOpen.lineHeights.filter((i) => i.tab === 0).length === 1 && typoOpen.fonts.length === 4 && typoOpen.fonts.every((i) => Math.abs(i.w - 72) < 0.5 && Math.abs(i.h - 62) < 0.5 && i.glyph === "墨" && i.glyphSize === "22px") && typoOpen.fonts.filter((i) => i.tab === 0).length === 1 && typoOpen.pickStyles.lhSnap.includes("x mandatory") && typoOpen.pickStyles.lhOverflow === "auto" && typoOpen.pickStyles.lhScrollbar === "none" && typoOpen.pickStyles.fontSnap.includes("x mandatory") && typoOpen.pickStyles.fontScrollbar === "none" && typoOpen.pickStyles.fontScrollW > typoOpen.pickStyles.fontClientW, JSON.stringify({ chars: typoOpen.chars, size: typoOpen.size, displays: typoOpen.displays, ticks: typoOpen.ticks, pickStyles: typoOpen.pickStyles, lineHeights: typoOpen.lineHeights, fonts: typoOpen.fonts.map((f) => ({ ...f, glyphFont: f.glyphFont.slice(0, 24) })) }));
    // real mouse click on chars slider
    const rangeRect = await ev(`(() => { const r = document.querySelector("#chars-range").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await clickAt(rangeRect.x + rangeRect.w * 0.72, rangeRect.y + rangeRect.h / 2);
    await wait(200);
    const afterMouse = await ev(`(() => { const sheet = document.querySelector("#sheet").getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); const wr = document.querySelector("#writer").getBoundingClientRect(); return { chars: Number(document.querySelector("#chars-range").value), display: document.querySelector("#chars-value").textContent, valuetext: document.querySelector("#chars-range").getAttribute("aria-valuetext"), sheetW: sheet.width, writerW: wr.width, aaCenter: a.left + a.width / 2, sheetRight: sheet.right, fontSize: getComputedStyle(document.querySelector("#writer")).fontSize }; })()`);
    check("真实鼠标点击每行字数滑块：即时更新 --manuscript-width、纸页宽、正文列与 Aa 位置", afterMouse.chars > 50 && afterMouse.display === `${afterMouse.chars} 字` && afterMouse.valuetext === `${afterMouse.chars} 字` && Math.abs(afterMouse.sheetW - (afterMouse.writerW + 128)) < 1.5 && Math.abs(afterMouse.aaCenter - afterMouse.sheetRight) <= 1 && afterMouse.fontSize === "18px", JSON.stringify(afterMouse));
    // reset and test keyboard/steppers/boundaries + size
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(150);
    await setRange("#chars-range", 45);
    const sizeBefore = await ev(`(() => { const w = getComputedStyle(document.querySelector("#writer")); const sh = document.querySelector("#sheet").getBoundingClientRect(); const wr = document.querySelector("#writer").getBoundingClientRect(); return { chars: document.querySelector("#chars-range").value, width: wr.width, sheet: sh.width, font: w.fontSize, line: w.lineHeight }; })()`);
    await ev(`document.querySelector("#chars-minus").click()`);
    await wait(100);
    const stepMinus = await ev(`({ value: document.querySelector("#chars-range").value, display: document.querySelector("#chars-value").textContent })`);
    await ev(`document.querySelector("#chars-plus").click()`);
    await wait(100);
    const stepPlus = await ev(`({ value: document.querySelector("#chars-range").value, display: document.querySelector("#chars-value").textContent })`);
    await setRange("#chars-range", 30);
    const lowBoundary = await ev(`({ minus: document.querySelector("#chars-minus").disabled, plus: document.querySelector("#chars-plus").disabled })`);
    await setRange("#chars-range", 80);
    const highBoundary = await ev(`({ minus: document.querySelector("#chars-minus").disabled, plus: document.querySelector("#chars-plus").disabled })`);
    await ev(`document.querySelector("#chars-range").focus()`);
    await key("Home", "Home", 36);
    await wait(100);
    const keyHome = await ev(`document.querySelector("#chars-range").value`);
    await key("End", "End", 35);
    await wait(100);
    const keyEnd = await ev(`document.querySelector("#chars-range").value`);
    await setRange("#chars-range", 45);
    await setRange("#size-range", 20);
    const size20 = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { fontSize: s.fontSize, lineHeight: s.lineHeight, display: document.querySelector("#size-value").textContent, valuetext: document.querySelector("#size-range").getAttribute("aria-valuetext"), chars: document.querySelector("#chars-range").value }; })()`);
    await setRange("#size-range", 15);
    const size15 = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { fontSize: s.fontSize, lineHeight: s.lineHeight, display: document.querySelector("#size-value").textContent }; })()`);
    await setRange("#size-range", 18);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(120);
    check("每行字数/字号 −＋、键盘 Home/End、边界禁用与字号 20/15 即时联动且不改每行字数", Math.abs(sizeBefore.width - Math.ceil(45 * 18 * 1.017)) < 1.5 && Math.abs(sizeBefore.sheet - (sizeBefore.width + 128)) < 1.5 && stepMinus.value === "44" && stepMinus.display === "44 字" && stepPlus.value === "45" && stepPlus.display === "45 字" && lowBoundary.minus && !lowBoundary.plus && !highBoundary.minus && highBoundary.plus && keyHome === "30" && keyEnd === "80" && size20.fontSize === "20px" && Math.abs(parseFloat(size20.lineHeight) - 36.8) < 0.05 && size20.display === "20 px" && size20.valuetext === "20 像素" && size20.chars === "45" && size15.fontSize === "15px" && Math.abs(parseFloat(size15.lineHeight) - 27.6) < 0.05 && size15.display === "15 px", JSON.stringify({ sizeBefore, stepMinus, stepPlus, lowBoundary, highBoundary, keyHome, keyEnd, size20, size15 }));
    // line height & font pickers click + keyboard + wheel
    await ev(`document.querySelector('[data-lh="compact"]').click()`);
    await wait(120);
    const lhCompact = await ev(`({ checked: document.querySelector('[data-lh="compact"]').getAttribute("aria-checked"), lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await ev(`document.querySelector('[data-lh="compact"]').focus()`);
    await key("ArrowRight", "ArrowRight", 39);
    await wait(120);
    const lhKey = await ev(`({ body: document.querySelector('[data-lh="body"]').getAttribute("aria-checked"), active: document.activeElement?.dataset?.lh, lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await key("End", "End", 35);
    await wait(100);
    const lhEnd = await ev(`({ relaxed: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await key("Home", "Home", 36);
    await wait(100);
    const lhHome = await ev(`({ compact: document.querySelector('[data-lh="compact"]').getAttribute("aria-checked"), lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await ev(`document.querySelector('[data-lh="body"]').click()`);
    await wait(120);
    const fontScrollBefore = await ev(`document.querySelector("#font-pick").scrollLeft`);
    await ev(`(() => { const picker = document.querySelector("#font-pick"); picker.dispatchEvent(new WheelEvent("wheel", { deltaY: 90, bubbles: true, cancelable: true })); })()`);
    await wait(100);
    const fontScrollAfter = await ev(`document.querySelector("#font-pick").scrollLeft`);
    await ev(`document.querySelector('[data-font="songti"]').click()`);
    await wait(260);
    const fontSongti = await ev(`({ checked: document.querySelector('[data-font="songti"]').getAttribute("aria-checked"), font: getComputedStyle(document.querySelector("#writer")).fontFamily, bg: getComputedStyle(document.querySelector('[data-font="songti"]')).backgroundColor, color: getComputedStyle(document.querySelector('[data-font="songti"]')).color })`);
    await screenshot("05-typography-scroll-picker.png");
    await ev(`document.querySelector('[data-font="songti"]').focus()`);
    await key("End", "End", 35);
    await wait(120);
    const fontKeyEnd = await ev(`({ kaiti: document.querySelector('[data-font="kaiti"]').getAttribute("aria-checked"), active: document.activeElement?.dataset?.font, font: getComputedStyle(document.querySelector("#writer")).fontFamily, tabs: Array.from(document.querySelectorAll("#font-pick .type-pick-item")).map((el) => el.tabIndex) })`);
    await key("Home", "Home", 36);
    await wait(100);
    const fontKeyHome = await ev(`document.querySelector('[data-font="system"]').getAttribute("aria-checked")`);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(120);
    const resetAfter = await ev(`({ chars: document.querySelector("#chars-range").value, size: document.querySelector("#size-range").value, lh: document.querySelector('[data-lh="body"]').getAttribute("aria-checked"), font: document.querySelector('[data-font="system"]').getAttribute("aria-checked"), open: !document.querySelector("#type-popover").hidden })`);
    check("行距三档/字体四档横向 scroll-snap 选择器：点击与键盘切换、滚轮横滚、选中 tint+accent、恢复默认保持打开", lhCompact.checked === "true" && Math.abs(parseFloat(lhCompact.lineHeight) - 28.8) < 0.05 && lhKey.body === "true" && lhKey.active === "body" && Math.abs(parseFloat(lhKey.lineHeight) - 33.12) < 0.05 && lhEnd.relaxed === "true" && Math.abs(parseFloat(lhEnd.lineHeight) - 36.9) < 0.05 && lhHome.compact === "true" && Math.abs(parseFloat(lhHome.lineHeight) - 28.8) < 0.05 && fontScrollAfter > fontScrollBefore && fontSongti.checked === "true" && fontSongti.font.includes("Songti SC") && fontSongti.bg === "rgb(237, 237, 240)" && fontSongti.color === "rgb(0, 102, 204)" && fontKeyEnd.kaiti === "true" && fontKeyEnd.active === "kaiti" && fontKeyEnd.font.includes("Kaiti SC") && fontKeyEnd.tabs.join(",") === "-1,-1,-1,0" && fontKeyHome === "true" && resetAfter.chars === "38" && resetAfter.size === "18" && resetAfter.lh === "true" && resetAfter.font === "true" && resetAfter.open, JSON.stringify({ lhCompact, lhKey, lhEnd, lhHome, fontScrollBefore, fontScrollAfter, fontSongti, fontKeyEnd, fontKeyHome, resetAfter }));
    // Esc returns focus to Aa
    await key("Escape", "Escape", 27);
    await wait(160);
    check("Esc 关闭 Aa 浮层并把焦点还给 Aa 按钮", await ev(`document.querySelector("#type-popover").hidden && document.activeElement?.id === "type-anchor" && document.querySelector("#type-anchor").getAttribute("aria-expanded") === "false"`));
    // ⌘⇧P toggle + search/notes mutex
    await combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "⌘⇧P opens");
    await ev(`document.querySelector("#search-btn").click()`);
    await waitFor(`!document.querySelector("#search-panel").hidden`, 2000, "search over type");
    const mutexSearch = await ev(`({ typeOpen: !document.querySelector("#type-popover").hidden, searchOpen: !document.querySelector("#search-panel").hidden, inputFocus: document.activeElement?.id === "search-input" })`);
    await setInput("#search-input", "林晚");
    await wait(140);
    const searchCount = await ev(`document.querySelectorAll("#search-results .search-result").length`);
    await ev(`document.querySelector("#search-results .search-result")?.click()`);
    await wait(220);
    const searchJump = await ev(`(() => { const e = document.querySelector("#writer"); return { panelClosed: document.querySelector("#search-panel").hidden, selected: e.value.slice(e.selectionStart, e.selectionEnd), focusEditor: document.activeElement === e }; })()`);
    check("Aa 与搜索互斥；搜索浮层可检索并点击结果跳转选中原文；点外/ Esc 逻辑正常", !mutexSearch.typeOpen && mutexSearch.searchOpen && mutexSearch.inputFocus && searchCount >= 1 && searchJump.panelClosed && searchJump.selected.length > 0 && searchJump.focusEditor, JSON.stringify({ mutexSearch, searchCount, searchJump }));
    // Notes panel + outside click restore focus for Aa
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type reopen for outside click");
    await ev(`document.querySelector("#notes-btn").click()`);
    await waitFor(`!document.querySelector("#notes-panel").hidden`, 2000, "notes over type");
    const notesInfo = await ev(`({ typeOpen: !document.querySelector("#type-popover").hidden, notesOpen: !document.querySelector("#notes-panel").hidden, notes: document.querySelectorAll("#notes-body .note-item").length, text: document.querySelector("#notes-body").innerText })`);
    await key("Escape", "Escape", 27);
    await wait(120);
    check("批注浮层与 Aa 互斥，保留本章 2 条作者手记列表", !notesInfo.typeOpen && notesInfo.notesOpen && notesInfo.notes === 2 && notesInfo.text.includes("十三层") && (await ev(`document.querySelector("#notes-panel").hidden && document.activeElement?.id === "notes-btn"`)), JSON.stringify(notesInfo));

    // ------------------------------------------------------------------
    // 4. 1280×800 Aa flips left of Aa and covers part of text column; outside click closes and restores focus
    // ------------------------------------------------------------------
    await setViewport(1280, 800);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "1280 type popover");
    await wait(220);
    const flip1280 = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); const w = document.querySelector("#writer").getBoundingClientRect(); const sheet = document.querySelector("#sheet").getBoundingClientRect(); return { side: pop.dataset.side, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, anchorLeft: a.left, anchorCenter: a.left + a.width / 2, anchorRight: a.right, sheetRight: sheet.right, writerRight: w.right, fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, coversWriter: r.left < w.right, overflow: document.documentElement.scrollWidth <= innerWidth }; })()`);
    await screenshot("07-aa-flip-1280x800.png");
    await clickAt(24, 420);
    await wait(180);
    const outsideClose = await ev(`({ hidden: document.querySelector("#type-popover").hidden, focus: document.activeElement?.id === "type-anchor", expanded: document.querySelector("#type-anchor").getAttribute("aria-expanded") })`);
    check("1280×800 默认 38 字：Aa 浮层向右空间不足时向左翻转、可临时盖住部分正文但不遮 Aa、不出视口", flip1280.side === "left" && flip1280.right <= flip1280.anchorLeft - 4 && flip1280.fits && flip1280.coversWriter && flip1280.width === 320 && Math.abs(flip1280.anchorCenter - flip1280.sheetRight) <= 1 && flip1280.overflow, JSON.stringify(flip1280));
    check("点击空白画布关闭 Aa 浮层并把焦点还给 Aa", outsideClose.hidden && outsideClose.focus && outsideClose.expanded === "false", JSON.stringify(outsideClose));

    // ------------------------------------------------------------------
    // 5. 900×640 narrow: sheet + Aa right 10px + popover flips left, no overflow
    // ------------------------------------------------------------------
    await setViewport(900, 640);
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await wait(150);
    const narrow = await ev(`(() => {
      const sheet = document.querySelector("#sheet"); const sr = sheet.getBoundingClientRect();
      const wr = document.querySelector("#writer").getBoundingClientRect();
      const a = document.querySelector("#type-anchor").getBoundingClientRect();
      const tools = document.querySelector("#tools").getBoundingClientRect();
      const work = document.querySelector("#work-btn").getBoundingClientRect();
      const pill = document.querySelector(".add-chapter-pill"); const pr = pill.getBoundingClientRect();
      return { sheetW: sr.width, writerW: wr.width, radius: getComputedStyle(sheet).borderRadius, padding: getComputedStyle(sheet).padding, aaRight: a.right, aaTop: a.top, toolsRight: tools.right, toolsLeft: tools.left, workRight: work.right, pillH: pr.height, pillLabel: getComputedStyle(pill.querySelector(".add-chapter-label")).display, overflow: document.documentElement.scrollWidth <= innerWidth };
    })()`);
    await screenshot("06-narrow-900x640.png");
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "900 popover");
    await wait(220);
    const narrowPop = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); return { side: pop.dataset.side, width: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, anchorLeft: a.left, anchorRight: a.right, fits: r.left >= 12 && r.top >= 70 && r.right <= innerWidth && r.bottom <= innerHeight, leftOfAnchor: r.right <= a.left - 4 }; })()`);
    await screenshot("12-narrow-aa-popover-900x640.png");
    await key("Escape", "Escape", 27);
    await wait(150);
    check("900×640：纸页 752/正文列 696、圆角 22、padding 36/28/92、Aa 贴视口右 10px、胶囊不挤压不溢出", Math.abs(narrow.sheetW - 752) <= 1.5 && Math.abs(narrow.writerW - 696) <= 2 && narrow.radius === "22px" && narrow.padding === "36px 28px 92px" && Math.abs(narrow.aaRight - (900 - 10)) <= 1 && Math.abs(narrow.aaTop - (640 * 0.38 - 18)) <= 1 && narrow.toolsRight <= 900 - 20 && narrow.workRight < narrow.toolsLeft && Math.abs(narrow.pillH - 30) < 0.5 && narrow.pillLabel !== "none" && narrow.overflow, JSON.stringify(narrow));
    check("900×640 下 Aa 浮层宽 320 翻转到按钮左侧且在视口内、不遮 Aa", narrowPop.width === 320 && narrowPop.side === "left" && narrowPop.leftOfAnchor && narrowPop.fits, JSON.stringify(narrowPop));
    await setViewport(1440, 900);

    // ------------------------------------------------------------------
    // 6. Sheet focus-within + caret overlay: 15/18/20 sizes, hide/show, solid, reduced motion
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(200);
    await ev(`document.querySelector("#writer").blur()`);
    await wait(340);
    const blurShadow = await ev(`getComputedStyle(document.querySelector("#sheet")).boxShadow`);
    await ev(`document.querySelector("#writer").focus()`);
    await wait(340);
    const focusShadow = await ev(`(() => { const sheet = document.querySelector("#sheet"); const s = getComputedStyle(sheet); return { shadow: s.boxShadow, focusWithin: sheet.matches(":focus-within"), blue: s.boxShadow.includes("0, 102, 204") }; })()`);
    check("纸页 focus-within 只加深投影不换蓝边", blurShadow.includes("inset") && blurShadow.includes("36px") && focusShadow.shadow.includes("44px") && focusShadow.shadow.includes("rgba(0, 0, 0, 0.06)") && focusShadow.focusWithin && !focusShadow.blue, JSON.stringify({ blurShadow, focusShadow }));
    const caretAt = async () => ev(`(() => {
      const e = document.querySelector("#writer"); const c = document.querySelector("#writer-caret"); const cs = getComputedStyle(e);
      e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange"));
      const focusState = { hidden: c.hidden };
      if (c.hidden) return { hidden: true };
      const cc = getComputedStyle(c); const cr = c.getBoundingClientRect(); const er = e.getBoundingClientRect();
      const mirror = document.createElement("div"); const marker = document.createElement("span");
      Object.assign(mirror.style, { position: "fixed", left: "0", top: "0", visibility: "hidden", width: e.clientWidth + "px", whiteSpace: "pre-wrap", overflowWrap: "break-word", fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, padding: "0", border: "0", boxSizing: "border-box" });
      Object.assign(marker.style, { display: "inline-block", width: "0", height: cs.lineHeight, verticalAlign: "top" });
      const off = e.selectionStart;
      mirror.append(document.createTextNode(e.value.slice(0, off)), marker, document.createTextNode(e.value.slice(off)));
      document.body.append(mirror);
      const mr = marker.getBoundingClientRect(); mirror.remove();
      const expectedLeft = er.left + mr.left; const expectedTop = er.top + mr.top + (parseFloat(cs.lineHeight) - 1.2 * parseFloat(cs.fontSize)) / 2;
      return { hidden: false, width: cr.width, height: cr.height, radius: cc.borderRadius, bg: cc.backgroundColor, pointer: cc.pointerEvents, dx: Math.abs(cr.left - expectedLeft), dy: Math.abs(cr.top - expectedTop), writerCaret: cs.caretColor, fontSize: parseFloat(cs.fontSize), lineHeight: parseFloat(cs.lineHeight) };
    })()`);
    const caret18 = await caretAt();
    const setType = async (size, lh) => {
      await ev(`document.querySelector("#type-anchor").click()`);
      await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type open for caret");
      await wait(100);
      await setRange("#size-range", size);
      if (lh) { await ev(`document.querySelector('[data-lh="${lh}"]').click()`); await wait(100); }
      await key("Escape", "Escape", 27);
      await wait(140);
    };
    await setType(20);
    const caret20 = await caretAt();
    await setType(15);
    const caret15 = await caretAt();
    await setType(18, "compact");
    const caretCompact = await caretAt();
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type open reset caret");
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(100);
    await key("Escape", "Escape", 27);
    await wait(140);
    check("自绘光标尺寸：18px→2×21.6px、20px→2×24px、15px→2×18px，圆角 1px accent，镜像误差 <0.5px；行距 1.60@18→顶偏 3.6px", !caret18.hidden && Math.abs(caret18.width - 2) < 0.1 && Math.abs(caret18.height - 21.6) < 0.1 && caret18.radius === "1px" && caret18.bg === "rgb(0, 102, 204)" && caret18.pointer === "none" && caret18.dx < 0.5 && caret18.dy < 0.5 && caret18.writerCaret === "rgba(0, 0, 0, 0)" && caret20 && !caret20.hidden && Math.abs(caret20.height - 24) < 0.1 && caret15 && !caret15.hidden && Math.abs(caret15.height - 18) < 0.1 && caretCompact && !caretCompact.hidden && Math.abs(caretCompact.height - 21.6) < 0.1 && Math.abs((caretCompact.lineHeight - caretCompact.height) / 2 - 3.6) < 0.2, JSON.stringify({ caret18, caret20, caret15, caretCompact }));
    // caret solid 600ms -> blink, hide on selection/blur/compose
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); })()`);
    await wait(50);
    const solidNow = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { hidden: c.hidden, solid: c.classList.contains("is-solid"), anim: s.animationName, opacity: s.opacity }; })()`);
    await wait(680);
    const after600 = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { solid: c.classList.contains("is-solid"), anim: s.animationName, dur: s.animationDuration }; })()`);
    await ev(`(() => { const e = document.querySelector("#writer"); e.setSelectionRange(4, 10); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(100);
    const selHidden = await ev(`document.querySelector("#writer-caret").hidden`);
    await ev(`(() => { const e = document.querySelector("#writer"); e.setSelectionRange(5, 5); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(120);
    const selShown = await ev(`!document.querySelector("#writer-caret").hidden`);
    await ev(`document.querySelector("#writer").blur()`);
    await wait(100);
    const blurHidden = await ev(`document.querySelector("#writer-caret").hidden`);
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); })()`);
    await wait(100);
    const compHidden = await ev(`document.querySelector("#writer-caret").hidden`);
    await ev(`document.querySelector("#writer").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))`);
    await wait(120);
    const compShown = await ev(`!document.querySelector("#writer-caret").hidden`);
    check("自绘光标：输入/方向键后 600ms 常亮（is-solid/animation none），随后 caret-blink 1.06s；选区/失焦/组合期隐藏并恢复", !solidNow.hidden && solidNow.solid && solidNow.anim === "none" && solidNow.opacity === "1" && !after600.solid && after600.anim === "caret-blink" && after600.dur === "1.06s" && selHidden && selShown && blurHidden && compHidden && compShown, JSON.stringify({ solidNow, after600, selHidden, selShown, blurHidden, compHidden, compShown }));
    // title caret
    await ev(`document.querySelector("#chapter-name").click()`);
    await wait(120);
    const titleCaretSelected = await ev(`({ input: !document.querySelector("#chapter-title-input").hidden, selected: document.querySelector("#chapter-title-input").selectionStart === 0 && document.querySelector("#chapter-title-input").selectionEnd === document.querySelector("#chapter-title-input").value.length, caretHidden: document.querySelector("#title-caret").hidden, caretColor: getComputedStyle(document.querySelector("#chapter-title-input")).caretColor, focus: document.activeElement?.id === "chapter-title-input" })`);
    await ev(`(() => { const i = document.querySelector("#chapter-title-input"); i.focus(); i.setSelectionRange(2, 2); i.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(140);
    const titleCaret = await ev(`(() => { const c = document.querySelector("#title-caret"); const cs = getComputedStyle(c); const cr = c.getBoundingClientRect(); const i = document.querySelector("#chapter-title-input").getBoundingClientRect(); return { hidden: c.hidden, width: cr.width, height: cr.height, radius: cs.borderRadius, bg: cs.backgroundColor, topOffset: cr.top - i.top }; })()`);
    await key("Escape", "Escape", 27);
    await wait(140);
    check("标题编辑自绘光标：全选隐藏；折叠后 3px × 1.08em、圆角 1.5px、accent，输入框原生光标透明", titleCaretSelected.input && titleCaretSelected.selected && titleCaretSelected.caretHidden && titleCaretSelected.caretColor === "rgba(0, 0, 0, 0)" && titleCaretSelected.focus && !titleCaret.hidden && Math.abs(titleCaret.width - 3) < 0.1 && Math.abs(titleCaret.height - 1.08 * 72) < 0.2 && titleCaret.radius === "1.5px" && titleCaret.bg === "rgb(0, 102, 204)", JSON.stringify({ titleCaretSelected, titleCaret }));
    // reduced motion
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(700);
    const rmStyle = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { hidden: c.hidden, anim: s.animationName, opacity: s.opacity, solid: c.classList.contains("is-solid") }; })()`);
    await wait(250);
    const rmStyle2 = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { anim: s.animationName, opacity: s.opacity }; })()`);
    check("prefers-reduced-motion: reduce 下自绘光标不闪烁、持续常亮", !rmStyle.hidden && rmStyle.anim === "none" && rmStyle.opacity === "1" && !rmStyle.solid && rmStyle2.anim === "none" && rmStyle2.opacity === "1", JSON.stringify({ rmStyle, rmStyle2 }));
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });

    // ------------------------------------------------------------------
    // 7. New chapter via pill / ⌘⇧N: auto title edit, Enter/Esc, undo, undo refusal, directory label
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(160);
    await ev(`document.querySelector("#add-chapter-pill").click()`);
    await wait(220);
    const newChapterEdit = await ev(`(() => {
      const input = document.querySelector("#chapter-title-input");
      return { inputVisible: !input.hidden, headingHidden: document.querySelector("#chapter-name").hidden, focus: document.activeElement === input, value: input.value, sel: [input.selectionStart, input.selectionEnd], placeholder: input.placeholder, segments: document.querySelectorAll(".segment").length, current: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "), meta: document.querySelector("#chapter-label").textContent, count: document.querySelector("#chapter-count").textContent, toastText: document.querySelector("#toast-text").textContent, toastActionHidden: document.querySelector("#toast-action").hidden, toastAction: document.querySelector("#toast-action").textContent, titleCaretHidden: document.querySelector("#title-caret").hidden };
    })()`);
    await screenshot("08-new-chapter-title-edit.png");
    check("＋新章胶囊创建第 7 章并自动进入标题编辑：输入框聚焦全选「新章节」、h1 隐藏、0 字、toast 可撤销", newChapterEdit.inputVisible && newChapterEdit.headingHidden && newChapterEdit.focus && newChapterEdit.value === "新章节" && newChapterEdit.sel[0] === 0 && newChapterEdit.sel[1] === 3 && newChapterEdit.placeholder === "新章节" && newChapterEdit.segments === 7 && newChapterEdit.current.includes("07") && newChapterEdit.meta === "第 7 章" && newChapterEdit.count === "0 字" && newChapterEdit.toastText.includes("已新建章节") && !newChapterEdit.toastActionHidden && newChapterEdit.toastAction === "撤销" && newChapterEdit.titleCaretHidden, JSON.stringify(newChapterEdit));
    await key("Enter", "Enter", 13);
    await wait(160);
    const enterCommit = await ev(`({ heading: document.querySelector("#chapter-name").textContent, inputHidden: document.querySelector("#chapter-title-input").hidden, focusEditor: document.activeElement?.id === "writer" })`);
    await ev(`document.querySelector("#chapters-btn").click()`);
    await waitFor(`!document.querySelector("#chapters-panel").hidden`, 1500, "chapters panel after add");
    const chapterDir = await ev(`({ rows: document.querySelectorAll("#chapters-body .result").length, addRow: document.querySelector("#add-chapter-row")?.textContent.trim(), hasOld: document.body.innerText.includes("添加章节") })`);
    await key("Escape", "Escape", 27);
    await wait(120);
    await ev(`document.querySelector("#toast-action").click()`);
    await wait(220);
    const undoBack = await ev(`({ segments: document.querySelectorAll(".segment").length, chapter: document.querySelector("#chapter-name").textContent, focusEditor: document.activeElement?.id === "writer", toastHidden: document.querySelector("#toast").hidden, notice: document.querySelector("#notice").textContent })`);
    check("章节目录底部为「新建下一章」且全页无「添加章节」；标题编辑 Enter 提交并聚焦正文；撤销回原章", chapterDir.rows === 7 && chapterDir.addRow === "新建下一章" && !chapterDir.hasOld && enterCommit.heading === "新章节" && enterCommit.inputHidden && enterCommit.focusEditor && undoBack.segments === 6 && undoBack.chapter === "最后一班电梯" && undoBack.focusEditor && undoBack.toastHidden && undoBack.notice.includes("已撤销新建章节"), JSON.stringify({ chapterDir, enterCommit, undoBack }));
    // ⌘⇧N + Esc keeps 未命名章节, then undo
    await combo(true, false, true, "n", "KeyN", 78);
    await wait(220);
    const shortcutCreate = await ev(`({ editing: !document.querySelector("#chapter-title-input").hidden, focus: document.activeElement?.id === "chapter-title-input", value: document.querySelector("#chapter-title-input").value, selected: document.querySelector("#chapter-title-input").selectionStart === 0 && document.querySelector("#chapter-title-input").selectionEnd === 3, segments: document.querySelectorAll(".segment").length })`);
    await key("Escape", "Escape", 27);
    await wait(180);
    const escKeeps = await ev(`({ inputHidden: document.querySelector("#chapter-title-input").hidden, heading: document.querySelector("#chapter-name").textContent, focusEditor: document.activeElement?.id === "writer", toastShown: !document.querySelector("#toast").hidden })`);
    await ev(`document.querySelector("#toast-action").click()`);
    await wait(220);
    const undoEsc = await ev(`({ segments: document.querySelectorAll(".segment").length, chapter: document.querySelector("#chapter-name").textContent })`);
    check("⌘⇧N 新建下一章并自动进入标题编辑；Esc 保留「未命名章节」并回正文，撤销仍可用", shortcutCreate.editing && shortcutCreate.focus && shortcutCreate.value === "新章节" && shortcutCreate.selected && shortcutCreate.segments === 7 && escKeeps.inputHidden && escKeeps.heading === "未命名章节" && escKeeps.focusEditor && escKeeps.toastShown && undoEsc.segments === 6 && undoEsc.chapter === "最后一班电梯", JSON.stringify({ shortcutCreate, escKeeps, undoEsc }));
    // write body -> undo refused
    await ev(`document.querySelector("#add-chapter-pill").click()`);
    await wait(200);
    await key("Escape", "Escape", 27);
    await wait(140);
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; setter.call(e, "　　新章正文内容。"); e.dispatchEvent(new Event("input", { bubbles: true })); e.setSelectionRange(e.value.length, e.value.length); e.dispatchEvent(new Event("select", { bubbles: true })); })()`);
    await wait(160);
    await ev(`document.querySelector("#toast-action").click()`);
    await wait(160);
    const undoRefused = await ev(`({ notice: document.querySelector("#notice").textContent, noticeShown: !document.querySelector("#notice").hidden, segments: document.querySelectorAll(".segment").length, body: document.querySelector("#writer").value })`);
    check("新章写入正文后撤销被拒绝并提示，章节保留", undoRefused.notice.includes("新章已有内容，无法撤销新建章节") && undoRefused.noticeShown && undoRefused.segments === 7 && undoRefused.body.includes("新章正文内容"), JSON.stringify(undoRefused));
    // switch back to chapter 1
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(200);
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(28, 28); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);

    await wait(2300);
    // ------------------------------------------------------------------
    // 8. More menu: 7 items, no typography/new-work, keyboard, Esc focus
    // ------------------------------------------------------------------
    await ev(`document.querySelector("#more-btn").click()`);
    await waitFor(`!document.querySelector("#more-menu").hidden`, 2000, "more menu");
    await wait(200);
    const more = await ev(`({ groups: Array.from(document.querySelectorAll("#more-menu .menu-group-label")).map((el) => el.textContent), items: Array.from(document.querySelectorAll("#more-menu .menu-item")).map((el) => ({ text: el.innerText.replace(/\\n/g, " | "), ux: el.dataset.ux, action: el.dataset.action })), focused: document.activeElement?.classList.contains("menu-item"), hasOldText: /排版|新建作品/.test(document.querySelector("#more-menu").innerText) })`);
    await screenshot("09-more-menu.png");
    await key("End", "End", 35);
    const moreEnd = await ev(`document.activeElement?.dataset?.ux === "menu-settings"`);
    await key("Home", "Home", 36);
    const moreHome = await ev(`document.activeElement?.dataset?.ux === "menu-export"`);
    await key("ArrowDown", "ArrowDown", 40);
    const moreDown = await ev(`document.activeElement?.dataset?.ux === "menu-import"`);
    await key("Escape", "Escape", 27);
    await wait(140);
    const moreEsc = await ev(`({ hidden: document.querySelector("#more-menu").hidden, focus: document.activeElement?.id === "more-btn" })`);
    await ev(`document.querySelector("#more-btn").click()`);
    await waitFor(`!document.querySelector("#more-menu").hidden`, 1500, "more reopen outside");
    await clickAt(700, 300);
    await wait(140);
    const moreOutside = await ev(`document.querySelector("#more-menu").hidden`);
    check("更多菜单 7 项（无排版/新建作品），三组顺序与快捷键正确，键盘循环与 Esc/点外关闭还焦点", more.groups.join(",") === "作品,工作台,设置" && more.items.length === 7 && more.items.map((i) => i.text).join("|").includes("导出 Markdown… | ⌘⇧X") && more.items[1].text.includes("导入作品… | ⌘⇧O") && more.items[2].text.includes("版本历史 | ⌘⇧H") && more.items[3].text.includes("码字会话 | ⌘⇧T") && more.items[4].text.includes("人物 | ⌘⇧C") && more.items[5].text.includes("故事线 | ⌘⇧L") && more.items[6].text.includes("设置… | ⌘,") && more.items.every((i) => i.ux !== "menu-typography" && i.ux !== "menu-new-work") && !more.hasOldText && more.focused && moreEnd && moreHome && moreDown && moreEsc.hidden && moreEsc.focus && moreOutside, JSON.stringify({ more, moreEnd, moreHome, moreDown, moreEsc, moreOutside }));

    // ------------------------------------------------------------------
    // 9. Focus mode hides sheet border/shadow + peripheral controls, Esc restores
    // ------------------------------------------------------------------
    await combo(true, false, true, "e", "KeyE", 69);
    await wait(240);
    const focus = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const sheet = document.querySelector("#sheet");
      const shown = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).display !== "none" : false; };
      return {
        focus: root.classList.contains("focus"),
        sheetShadow: getComputedStyle(sheet).boxShadow,
        aa: shown("#type-anchor"), typePopover: shown("#type-popover"), newWorkSeg: shown("#new-work-seg"), toolsSep: shown("#tools-sep"),
        workLead: shown(".top-lead"), search: shown("#search-btn"), notes: shown("#notes-btn"), focusBtn: shown("#focus-btn"), deck: shown("#deck"), more: shown("#more-wrap"), sheetBg: getComputedStyle(sheet).backgroundColor,
      };
    })()`);
    await screenshot("10-focus-mode.png");
    await key("Escape", "Escape", 27);
    await wait(240);
    const focusExit = await ev(`(() => { const root = document.querySelector(".white-app"); const sheet = document.querySelector("#sheet"); const vis = (sel) => getComputedStyle(document.querySelector(sel)).display !== "none"; return { focus: root.classList.contains("focus"), shadow: getComputedStyle(sheet).boxShadow, aa: vis("#type-anchor"), newWork: vis("#new-work-seg"), // noop
      work: vis("#work-btn"), deck: vis("#deck") }; })()`);
    check("专注态隐藏纸页描边投影与作品入口/新建作品/Aa/搜索/批注/底栏/更多，保留专注键；退出恢复", focus.focus && focus.sheetShadow === "none" && !focus.aa && !focus.typePopover && !focus.newWorkSeg && !focus.toolsSep && !focus.workLead && !focus.search && !focus.notes && focus.focusBtn && !focus.deck && !focus.more && focus.sheetBg === "rgb(255, 255, 255)" && !focusExit.focus && focusExit.shadow.includes("inset") && focusExit.aa && focusExit.newWork && focusExit.work && focusExit.deck, JSON.stringify({ focus, focusExit }));

    // ------------------------------------------------------------------
    // 10. Runtime errors / network sanity
    // ------------------------------------------------------------------
    const unexpected = errors.filter((e) => !/favicon/i.test(e));
    check("全流程 0 页面异常 / 0 console.error / 0 外部网络请求", unexpected.length === 0 && external.length === 0, JSON.stringify({ errors: unexpected.slice(0, 4), external: external.slice(0, 4) }));
  } finally {
    try { ws?.close(); } catch {}
    chrome.kill("SIGKILL");
    await wait(160);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  const passed = results.length - failed;
  log(`\n${passed}/${results.length} checks passed.`);
  fs.writeFileSync(path.join(QA_DIR, "check.log"), logLines.join("\n") + "\n");
  fs.writeFileSync(path.join(QA_DIR, "results.json"), JSON.stringify({ passed, failed, total: results.length, results }, null, 2));
  if (failed) process.exitCode = 1;
})().catch((error) => {
  console.error(error);
  fs.writeFileSync(path.join(QA_DIR, "check.log"), logLines.join("\n") + "\n" + String(error?.stack || error) + "\n");
  process.exit(1);
});
