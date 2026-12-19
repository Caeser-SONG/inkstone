#!/usr/bin/env node
/*
 * 墨舟 · 纯白单主题自动验证脚本（无第三方依赖）
 *
 * 运行：
 *   npm run build
 *   node scripts/verify-white.cjs
 *   或 npm run verify:white
 *
 * 使用本机 Google Chrome headless + DevTools Protocol：
 *   1440×900 @2x、zh-CN、prefers-reduced-motion: reduce、独立 user-data-dir。
 * 会启动 `vite preview`、临时本地模型桩服务与 Chrome，结束后自动清理。
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.resolve(__dirname, "..");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PREVIEW_PORT = 4173;
const CDP_PORT = 9333;
const MODEL_PORT = 4199;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;

const results = [];
let failed = 0;
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failed++;
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function waitHttp(url, tries = 200) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => {
          if (++n >= tries) reject(new Error(`timeout waiting for ${url}`));
          else setTimeout(tick, 150);
        });
    };
    tick();
  });
}
function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

// A tiny OpenAI-compatible SSE stub used to verify that only confirmed changes reach the AI prompt.
const modelRequests = [];
function startModelStub() {
  const server = http.createServer((req, res) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, headers);
      res.end();
      return;
    }
    if (req.url.endsWith("/models")) {
      res.writeHead(200, { ...headers, "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "white-test-model" }] }));
      return;
    }
    if (req.url.endsWith("/chat/completions")) {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        let parsedBody = null;
        try {
          parsedBody = JSON.parse(body);
        } catch {}
        modelRequests.push(parsedBody || { raw: body });
        const messages = parsedBody?.messages || [];
        const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
        let content = "新的潮声从楼梯间传来。";
        if (system.includes("比较同一小说章节")) {
          let previous = null;
          let current = "";
          try {
            const textOf = (content) =>
              typeof content === "string"
                ? content
                : Array.isArray(content)
                  ? content.map((part) => part.text || "").join("")
                  : "";
            const userText = messages.filter((m) => m.role === "user").map((m) => textOf(m.content)).join("\n");
            const user = JSON.parse(userText.slice(userText.indexOf("{")));
            previous = user.previous;
            current = user.current || "";
          } catch {}
          const excerpt = current.includes("模型提取测试") || body.includes("模型提取测试")
            ? "模型提取测试"
            : current.slice(-8);
          content = JSON.stringify({
            changes: [
              {
                kind: "state-changed",
                memoryKind: "timeline",
                subject: "模型变化：测试",
                detail: "模型提取的待确认变化",
                ...(previous && previous.includes(excerpt) ? { before: excerpt } : {}),
                after: excerpt,
              },
            ],
          });
        }
        const chunk = (delta, finish) => ({
          id: "white-test",
          object: "chat.completion.chunk",
          created: 1,
          model: "white-test-model",
          choices: [{ index: 0, delta, finish_reason: finish }],
        });
        res.writeHead(200, { ...headers, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        res.write(`data: ${JSON.stringify(chunk({ role: "assistant", content }, null))}\n\n`);
        res.write(`data: ${JSON.stringify(chunk({}, "stop"))}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      });
      return;
    }
    res.writeHead(404, headers);
    res.end();
  });
  return new Promise((resolve) => server.listen(MODEL_PORT, "127.0.0.1", () => resolve(server)));
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        this.errors.push(details.exception?.description || details.text);
      } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        this.errors.push(
          "console.error: " +
            message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "),
        );
      }
    };
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  }
  async waitFor(expression, timeout = 6000, label = expression) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const value = await this.evaluate(expression);
        if (value) return value;
      } catch {
        /* page may be navigating */
      }
      await wait(80);
    }
    throw new Error(`waitFor timeout: ${label}`);
  }
  async key(key, code, modifiers = 0, vk = 0) {
    const params = {
      key,
      code,
      modifiers,
      windowsVirtualKeyCode: vk || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
      nativeVirtualKeyCode: vk || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
      text: modifiers === 0 && key.length === 1 ? key : undefined,
    };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  }
  async combo(meta, alt, shift, key, code, vk) {
    let modifiers = 0;
    if (alt) modifiers |= 1;
    if (meta) modifiers |= 4;
    if (shift) modifiers |= 8;
    const params = {
      key,
      code,
      modifiers,
      windowsVirtualKeyCode: vk || key.toUpperCase().charCodeAt(0),
      nativeVirtualKeyCode: vk || key.toUpperCase().charCodeAt(0),
    };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  }
  async mouseMove(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
  }
  async mouseDown(x, y) {
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
  }
  async mouseUp(x, y) {
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
  }
  async clickAt(x, y) {
    await this.mouseMove(x, y);
    await this.mouseDown(x, y);
    await this.mouseUp(x, y);
  }
}

function scanSource() {
  const forbidden = /data-theme|inkstone-mac-palette|palette|试色|柔灰|鸢尾紫|theme-row|swatches/g;
  const hits = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|css|html)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        const found = text.match(forbidden);
        if (found) hits.push(`${path.relative(ROOT, full)}: ${Array.from(new Set(found)).join(",")}`);
      }
    }
  };
  walk(path.join(ROOT, "src"));
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  if (forbidden.test(html)) hits.push("index.html");
  return hits;
}

async function main() {
  const sourceHits = scanSource();
  check("源码静态扫描无调色/多主题残留", sourceHits.length === 0, sourceHits.join(" | "));
  if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    throw new Error("缺少 dist/index.html，请先运行 npm run build");
  }
  const modelServer = await startModelStub();
  const preview = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(PREVIEW_PORT), "--strictPort"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  let previewErr = "";
  preview.stderr.on("data", (data) => (previewErr += data.toString()));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-white-verify-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--window-size=1440,900",
      "--force-device-scale-factor=2",
      "--lang=zh-CN",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore"] },
  );

  let cdp;
  try {
    await waitHttp(BASE_URL);
    await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);
    const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const target = targets.find((item) => item.type === "page");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await cdp.send("Page.navigate", { url: BASE_URL });
    await cdp.waitFor(`Boolean(document.querySelector("#writer"))`, 8000, "app boot");

    const ev = (expression) => cdp.evaluate(expression);
    const waitFor = (expression, timeout, label) => cdp.waitFor(expression, timeout, label);
    const reload = async () => {
      await cdp.send("Page.reload", { ignoreCache: true });
      await wait(500);
      await waitFor(`Boolean(document.querySelector("#writer") && document.querySelector("#work-name"))`, 8000, "reload");
      await wait(150);
    };
    const setEditorValue = async (value, start, end) => {
      await ev(`(() => {
        const editor = document.querySelector("#writer");
        editor.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
        setter.call(editor, ${JSON.stringify(value)});
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        editor.setSelectionRange(${start ?? "editor.value.length"}, ${end ?? start ?? "editor.value.length"});
        editor.dispatchEvent(new Event("select", { bubbles: true }));
        document.dispatchEvent(new Event("selectionchange"));
      })()`);
      await wait(120);
    };
    const selectEditor = async (start, end) => {
      await ev(`(() => {
        const editor = document.querySelector("#writer");
        editor.focus();
        editor.setSelectionRange(${start}, ${end});
        editor.dispatchEvent(new Event("select", { bubbles: true }));
        document.dispatchEvent(new Event("selectionchange"));
      })()`);
      await wait(120);
    };
    const setInputValue = async (selector, value) => {
      await ev(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await wait(120);
    };

    // ------------------------------------------------------------------
    // 1. Pure white tokens, structure, no theme/palette entry
    // ------------------------------------------------------------------
    const baseline = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const styles = getComputedStyle(root);
      const h1 = document.querySelector("#chapter-name");
      const writer = document.querySelector("#writer");
      const ws = getComputedStyle(writer);
      const deck = document.querySelector("#deck");
      return {
        dataThemeCount: document.querySelectorAll("[data-theme]").length,
        canvas: styles.getPropertyValue("--canvas").trim(),
        ink: styles.getPropertyValue("--ink").trim(),
        accent: styles.getPropertyValue("--accent").trim(),
        bodyBg: getComputedStyle(root).backgroundColor,
        bg: styles.backgroundImage,
        workName: document.querySelector("#work-name").textContent,
        chapterMeta: document.querySelector(".meta").textContent.trim(),
        h1: h1.textContent,
        h1Size: getComputedStyle(h1).fontSize,
        h1Weight: getComputedStyle(h1).fontWeight,
        h1Letter: getComputedStyle(h1).letterSpacing,
        count: document.querySelector("#chapter-count").textContent,
        saved: document.querySelector(".saved").textContent.trim(),
        location: document.querySelector("#location").textContent,
        writerFont: ws.fontSize,
        writerLine: ws.lineHeight,
        writerLetter: ws.letterSpacing,
        writerCaret: ws.caretColor,
        writerIndent: writer.value.startsWith("　　"),
        manuscriptWidth: document.querySelector(".manuscript").getBoundingClientRect().width,
        tools: Array.from(document.querySelectorAll(".tools .tool")).map((b) => b.getAttribute("aria-label")),
        paletteButtons: document.querySelectorAll("[data-action=palette], .theme-row, .swatches").length,
        bodyHasThemeCopy: /试色|柔灰|鸢尾紫|主题切换|界面配色/.test(document.body.innerText),
        savedKey: localStorage.getItem("inkstone.active-project"),
        historyButton: Boolean(document.querySelector(".history-link")),
        historyText: document.querySelector(".history-link")?.textContent.trim(),
        reducedMotionTransition: getComputedStyle(deck).transitionDuration,
        versions: Object.keys(localStorage).filter((k) => k.startsWith("inkstone.swiss")).length,
      };
    })()`);
    check("默认即纯白 token", baseline.canvas === "#ffffff" && baseline.ink === "#1d1d1f" && baseline.accent === "#0066cc" && baseline.bodyBg === "rgb(255, 255, 255)", JSON.stringify({ canvas: baseline.canvas, ink: baseline.ink, accent: baseline.accent }));
    check("无 data-theme / 无调色入口 / 无主题残留文案", baseline.dataThemeCount === 0 && baseline.paletteButtons === 0 && !baseline.bodyHasThemeCopy && baseline.tools.length === 3 && baseline.tools.join(",") === "搜索全文,本章批注,专注", JSON.stringify(baseline.tools));
    check("首屏基线：第 4 章「有人代签」468 字 53%", baseline.workName === "最后一班电梯" && baseline.chapterMeta === "第 4 章" && baseline.h1 === "有人代签" && baseline.count === "468 字" && baseline.location === "53%");
    check("正文排版 18px / 1.84 行高 / 0.017em / 钴蓝光标 / 全角缩进", baseline.writerFont === "18px" && baseline.writerLine === "33.12px" && Math.abs(parseFloat(baseline.writerLetter) - 0.306) < 0.01 && baseline.writerCaret === "rgb(0, 102, 204)" && baseline.writerIndent);
    check("标题与内容列符合设计", baseline.h1Size === "72px" && baseline.h1Weight === "720" && baseline.manuscriptWidth === 704, JSON.stringify({ size: baseline.h1Size, width: baseline.manuscriptWidth }));
    check("保存状态与版本历史入口（P1）", baseline.saved === "已保存到本机" && baseline.historyButton && baseline.historyText.includes("版本历史"));
    check("prefers-reduced-motion 关闭过渡", baseline.reducedMotionTransition === "0s", baseline.reducedMotionTransition);

    // ------------------------------------------------------------------
    // 2. Legacy palette preference ignored
    // ------------------------------------------------------------------
    await ev(`(() => {
      localStorage.setItem("inkstone-mac-palette", "iris");
      localStorage.setItem("inkstone.theme", "mist");
    })()`);
    await reload();
    const afterPalette = await ev(`(() => ({
      bg: getComputedStyle(document.querySelector(".white-app")).backgroundColor,
      dataTheme: document.querySelectorAll("[data-theme]").length,
      palette: localStorage.getItem("inkstone-mac-palette"),
      h1: document.querySelector("#chapter-name").textContent,
    }))()`);
    check("旧主题偏好（iris/mist）被忽略且回落纯白", afterPalette.bg === "rgb(255, 255, 255)" && afterPalette.dataTheme === 0 && afterPalette.h1 === "有人代签" && afterPalette.palette === "iris");

    // ------------------------------------------------------------------
    // 3. Search: Cmd+F, IME friendly, highlight, keyboard nav, max 35, backdrop no close
    // ------------------------------------------------------------------
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await waitFor(`Boolean(document.querySelector(".search-dialog"))`, 3000, "search open");
    check("⌘F 打开搜索弹窗并聚焦输入框", await ev(`document.activeElement?.id === "query" && document.querySelector(".search-dialog").getAttribute("aria-modal") === "true"`));
    // Backdrop click must not close modal search
    await cdp.clickAt(6, 6);
    await wait(150);
    check("点击搜索遮罩不关闭弹窗", await ev(`Boolean(document.querySelector(".search-dialog"))`));
    await ev(`document.querySelector("#query").focus()`);
    await setInputValue("#query", "水草");
    await wait(150);
    const search1 = await ev(`(() => ({
      count: document.querySelectorAll(".search-dialog .result").length,
      mark: document.querySelector(".search-dialog mark")?.textContent,
      chapter: document.querySelector(".search-dialog .result b")?.textContent,
      title: document.querySelector(".search-dialog .result span")?.textContent,
    }))()`);
    check("搜索「水草」命中 1 条并高亮", search1.count === 1 && search1.mark === "水草" && search1.chapter === "02", JSON.stringify(search1));
    // IME composition in search: intermediate input does not refresh results until compositionend
    await ev(`(() => {
      const input = document.querySelector("#query");
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    })()`);
    await setInputValue("#query", "电梯");
    const composingCount = await ev(`document.querySelectorAll(".search-dialog .result").length`);
    await ev(`(() => {
      const input = document.querySelector("#query");
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "电梯" }));
    })()`);
    await wait(150);
    const afterComposition = await ev(`document.querySelectorAll(".search-dialog .result").length`);
    check("搜索输入法组合期不刷新，组合结束后刷新结果", composingCount === 1 && afterComposition > 1, JSON.stringify({ composingCount, afterComposition }));
    // Max 35 cap
    await setInputValue("#query", "的");
    await wait(150);
    const maxCount = await ev(`document.querySelectorAll(".search-dialog .result").length`);
    check("搜索结果最多 35 条", maxCount === 35, String(maxCount));
    // ArrowDown focuses first result, ArrowUp/Down cycle, Enter jumps
    await setInputValue("#query", "水草");
    await wait(120);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await wait(80);
    const focusedResult = await ev(`document.activeElement?.classList.contains("result")`);
    check("↓ 从搜索框进入结果列表", focusedResult);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await wait(40);
    await cdp.key("ArrowUp", "ArrowUp", 0, 38);
    await wait(40);
    check("结果列表 ↑/↓ 循环焦点", await ev(`document.activeElement?.classList.contains("result")`));
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(350);
    const jumped = await ev(`(() => {
      const editor = document.querySelector("#writer");
      return {
        dialog: Boolean(document.querySelector(".search-dialog")),
        chapter: document.querySelector("#chapter-name").textContent,
        selected: editor.value.slice(editor.selectionStart, editor.selectionEnd),
        index: document.querySelector("#chapter-name").textContent,
      };
    })()`);
    check("Enter 跳转到命中章节并选中命中文本", !jumped.dialog && jumped.chapter === "第七层" && jumped.selected === "水草", JSON.stringify(jumped));
    // Search Esc restores focus to editor / origin
    await ev(`document.querySelector("#writer").focus()`);
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await waitFor(`Boolean(document.querySelector(".search-dialog"))`, 3000, "search reopen");
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    check("Esc 关闭搜索并将焦点还给原位置（正文）", await ev(`!document.querySelector(".search-dialog") && document.activeElement?.id === "writer"`));

    // ------------------------------------------------------------------
    // 4. Return to chapter 4 via chapter directory panel
    // ------------------------------------------------------------------
    const chaptersBtn = await ev(`(() => { const b = document.querySelector('[data-action="chapters"]'); const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`);
    await cdp.clickAt(chaptersBtn.x, chaptersBtn.y);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 3000, "chapters panel");
    const chaptersPanel = await ev(`(() => ({
      title: document.querySelector(".panel-dialog h2").textContent,
      count: document.querySelectorAll(".panel-dialog .result").length,
      first: document.querySelector(".panel-dialog .result")?.innerText.replace(/\\n/g, " | "),
      currentCheck: Boolean(document.querySelector('.panel-dialog .result .i')),
      hint: document.querySelector(".panel-dialog .empty")?.textContent,
    }))()`);
    check("章节目录浮层列出全部章节与字数", chaptersPanel.title === "章节目录" && chaptersPanel.count === 6 && chaptersPanel.hint?.includes("按住圆点"), JSON.stringify(chaptersPanel));
    await ev(`document.querySelectorAll(".panel-dialog .result")[3].click()`);
    await wait(300);
    check("章节目录点击跳转第 4 章", await ev(`document.querySelector("#chapter-name").textContent === "有人代签"`));
    // Outside click closes non-modal panel & restores focus to trigger
    await cdp.clickAt(chaptersBtn.x, chaptersBtn.y);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 3000, "chapters reopen");
    await cdp.clickAt(30, 500);
    await wait(120);
    check("点击外部关闭非模态浮层并归还触发器焦点", await ev(`!document.querySelector(".panel-dialog") && document.activeElement?.dataset?.action === "chapters"`));

    // ------------------------------------------------------------------
    // 5. P0 #1: bottom deck never covers last line + auto-collapse/hover/focus restore
    // ------------------------------------------------------------------
    await ev(`(() => {
      const viewport = document.querySelector("#viewport");
      const editor = document.querySelector("#writer");
      editor.focus();
      viewport.scrollTop = viewport.scrollHeight;
      const max = editor.value.length;
      editor.setSelectionRange(max, max);
      editor.dispatchEvent(new Event("select", { bubbles: true }));
      document.dispatchEvent(new Event("selectionchange"));
      editor.dispatchEvent(new Event("keyup"));
    })()`);
    await wait(250);
    const bottomState = await ev(`(() => {
      const viewport = document.querySelector("#viewport");
      const editor = document.querySelector("#writer");
      const deck = document.querySelector("#deck");
      const root = document.querySelector(".white-app");
      const er = editor.getBoundingClientRect();
      const dr = deck.getBoundingClientRect();
      const vr = viewport.getBoundingClientRect();
      return {
        scrollBottom: Math.abs(viewport.scrollTop + viewport.clientHeight - viewport.scrollHeight) <= 1,
        editorBottom: er.bottom,
        deckTop: dr.top,
        viewportBottom: vr.bottom,
        viewportHeight: vr.height,
        collapsed: deck.dataset.collapsed,
        autoHiddenClass: root.classList.contains("deck-auto-hidden"),
        deckOpacity: getComputedStyle(deck).opacity,
        deckPointer: getComputedStyle(deck).pointerEvents,
      };
    })()`);
    check("滚动到底时正文底部留白充足，最后一行区域高于底部导航", bottomState.scrollBottom && bottomState.editorBottom < bottomState.deckTop - 20, JSON.stringify({ editorBottom: bottomState.editorBottom, deckTop: bottomState.deckTop }));
    check("光标位于正文底部/末尾输入时导航自动收起（data-collapsed / deck-auto-hidden）", bottomState.collapsed === "true" && bottomState.autoHiddenClass && bottomState.deckOpacity === "0" && bottomState.deckPointer === "none", JSON.stringify(bottomState));

    // Pointer hover to deck zone restores it
    await cdp.mouseMove(720, 850);
    await wait(200);
    const hoverState = await ev(`(() => { const d = document.querySelector("#deck"); const r = d.getBoundingClientRect(); return { collapsed: d.dataset.collapsed, opacity: getComputedStyle(d).opacity, pointer: getComputedStyle(d).pointerEvents, top: r.top }; })()`);
    check("指针移到导航区域时自动收起的导航恢复可用", hoverState.collapsed === "false" && hoverState.opacity === "1" && hoverState.pointer !== "none", JSON.stringify(hoverState));
    // Move pointer away -> collapse again while caret remains at bottom
    await cdp.mouseMove(300, 300);
    await wait(250);
    const awayState = await ev(`document.querySelector("#deck").dataset.collapsed`);
    check("指针离开后（光标仍在底部）导航再次自动收起", awayState === "true", String(awayState));
    // Keyboard focus restores deck
    await ev(`document.querySelector('.segment[aria-current="true"]').focus()`);
    await wait(200);
    const focusState = await ev(`(() => ({ collapsed: document.querySelector("#deck").dataset.collapsed, opacity: getComputedStyle(document.querySelector("#deck")).opacity }))()`);
    check("键盘聚焦导航时自动收起的导航恢复可用", focusState.collapsed === "false" && focusState.opacity === "1", JSON.stringify(focusState));
    // Caret leaves bottom -> deck visible again
    await selectEditor(30, 30);
    await ev(`document.querySelector("#viewport").scrollTop = 0; document.dispatchEvent(new Event("selectionchange"));`);
    await wait(250);
    const restoredDeck = await ev(`(() => ({ collapsed: document.querySelector("#deck").dataset.collapsed, auto: document.querySelector(".white-app").classList.contains("deck-auto-hidden") }))()`);
    check("光标离开底部后导航恢复显示", restoredDeck.collapsed === "false" && !restoredDeck.auto, JSON.stringify(restoredDeck));
    // Deck click target at bottom is clickable when collapsed? hover shows and pointer can click. Check last line can be selected: select last 6 chars at scroll bottom
    const lastSelect = await ev(`(() => {
      const editor = document.querySelector("#writer");
      const viewport = document.querySelector("#viewport");
      editor.focus();
      viewport.scrollTop = viewport.scrollHeight;
      const end = editor.value.length;
      editor.setSelectionRange(end - 6, end);
      editor.dispatchEvent(new Event("select", { bubbles: true }));
      document.dispatchEvent(new Event("selectionchange"));
      const sel = document.querySelector("#selection");
      const sr = sel?.getBoundingClientRect();
      return { selected: editor.value.slice(end - 6, end), selectionVisible: Boolean(sel), selectionTop: sr?.top };
    })()`);
    await wait(150);
    const lastSelectionVisible = await ev(`Boolean(document.querySelector("#selection"))`);
    check("滚动到底时正文末尾仍可选择并出现添加批注浮条", lastSelect.selected.length === 6 && lastSelectionVisible, JSON.stringify({ ...lastSelect, lastSelectionVisible }));

    // ------------------------------------------------------------------
    // 6. Selection floating bar, new note, notes list, locate, orphan, delete
    // ------------------------------------------------------------------
    // close selection first by clicking editor collapsed then select a known passage
    await selectEditor(20, 30);
    await wait(120);
    const selectionBar = await ev(`(() => { const s = document.querySelector("#selection"); return s ? { text: s.textContent.trim(), keys: s.getAttribute("aria-keyshortcuts"), visible: !s.hidden } : null; })()`);
    check("拖选正文出现深色「添加批注」浮条（⌘⌥A）", selectionBar && selectionBar.text === "添加批注" && selectionBar.keys === "Meta+Alt+A", JSON.stringify(selectionBar));
    const quote = await ev(`document.querySelector("#writer").value.slice(20, 30)`);
    await ev(`document.querySelector("#selection").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-newnote"))`, 3000, "newnote panel");
    check("新建批注浮层显示引用原文与输入框", await ev(`document.querySelector(".panel-dialog blockquote")?.textContent === ${JSON.stringify(quote)} && document.activeElement?.id === "new-note"`));
    await setInputValue("#new-note", "这里埋下伏笔，之后要回收。");
    await ev(`document.querySelector(".panel-dialog .primary").click()`);
    await wait(200);
    const noteSaved = await ev(`(() => ({
      badge: document.querySelector("#note-count")?.textContent,
      label: document.querySelector('[data-action="notes"]').getAttribute("aria-label"),
      panelClosed: !document.querySelector(".panel-dialog"),
      focusEditor: document.activeElement?.id === "writer",
      stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-notes") || "[]").length,
    }))()`);
    check("保存批注后关闭浮层、更新计数徽标并持久化", noteSaved.badge === "1" && noteSaved.label.includes("1 条") && noteSaved.panelClosed && noteSaved.focusEditor && noteSaved.stored === 1, JSON.stringify(noteSaved));
    // notes list panel anchored right
    await ev(`document.querySelector('[data-action="notes"]').click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-notes"))`, 3000, "notes panel");
    const notesPanel = await ev(`(() => ({
      title: document.querySelector(".panel-dialog h2").textContent,
      quote: document.querySelector(".note-entry blockquote")?.textContent,
      body: document.querySelector(".note-entry p")?.textContent,
      locate: document.querySelector(".note-locate")?.textContent,
      del: document.querySelector(".delete")?.textContent,
    }))()`);
    check("本章批注列表显示引用、批注正文、定位原文与删除批注", notesPanel.title === "本章批注" && notesPanel.quote === quote && notesPanel.body.includes("伏笔") && notesPanel.locate.includes("定位原文") && notesPanel.del === "删除批注", JSON.stringify(notesPanel));
    await ev(`document.querySelector(".note-locate").click()`);
    await wait(200);
    check("定位原文恢复原文选区", await ev(`(() => { const e = document.querySelector("#writer"); return e.selectionStart === 20 && e.selectionEnd === 30 && document.activeElement === e; })()`));
    // Edit text inside note quote to mark orphan
    const orphanText = await ev(`(() => { const e = document.querySelector("#writer"); const v = e.value; return v.slice(0, 24) + "改" + v.slice(24); })()`);
    await setEditorValue(orphanText, 20, 20);
    await ev(`document.querySelector('[data-action="notes"]').click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-notes"))`, 3000, "notes orphan panel");
    const orphan = await ev(`(() => ({
      quote: document.querySelector(".note-entry blockquote")?.textContent,
      locate: Boolean(document.querySelector(".note-locate")),
    }))()`);
    check("原文被编辑破坏后批注标记「原文已修改」并隐藏定位", orphan.quote.includes("原文已修改") && !orphan.locate, JSON.stringify(orphan));
    // Delete note
    await ev(`document.querySelector(".note-entry .delete").click()`);
    await wait(150);
    const deletedNote = await ev(`(() => ({
      badge: Boolean(document.querySelector("#note-count")),
      empty: document.querySelector(".panel-dialog .empty")?.textContent,
      stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-notes") || "[]").length,
    }))()`);
    check("删除批注后列表、徽标即时刷新", !deletedNote.badge && deletedNote.empty?.includes("选中一段正文") && deletedNote.stored === 0, JSON.stringify(deletedNote));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    check("Esc 关闭非模态批注浮层并还焦点到触发按钮", await ev(`!document.querySelector(".panel-dialog") && document.activeElement?.dataset?.action === "notes"`));

    // ------------------------------------------------------------------
    // 7. Cmd+Opt+A shortcut opens note panel; composition guard blocks shortcuts
    // ------------------------------------------------------------------
    await selectEditor(40, 48);
    await cdp.combo(true, true, false, "a", "KeyA", 65);
    await wait(200);
    check("⌘⌥A 打开新建批注浮层", await ev(`Boolean(document.querySelector(".panel-dialog.mode-newnote"))`));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    // IME composition on editor blocks shortcuts
    await ev(`(() => {
      const editor = document.querySelector("#writer");
      editor.focus();
      editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    })()`);
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(150);
    const duringComposition = await ev(`(() => ({ search: Boolean(document.querySelector(".search-dialog")), focus: document.querySelector(".white-app").classList.contains("focus") }))()`);
    check("输入法组合期不触发 ⌘F / ⌘⇧E 等快捷键", !duringComposition.search && !duringComposition.focus, JSON.stringify(duringComposition));
    await ev(`document.querySelector("#writer").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }))`);
    await wait(80);

    // ------------------------------------------------------------------
    // 8. Chapter deck preview: pointer hold / hover reveals peek, release no switch, keyboard
    // ------------------------------------------------------------------
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await wait(100);
    const segment5 = await ev(`(() => { const b = document.querySelectorAll(".segment")[4]; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await cdp.mouseMove(segment5.x, segment5.y);
    await wait(120);
    const hoverPeek = await ev(`(() => { const p = document.querySelector("#peek"); return p ? { title: p.querySelector("h2").textContent, kicker: p.querySelector(".peek-header span").textContent, hint: p.querySelector(".peek-header span:last-child").textContent, text: p.querySelector("p").textContent.slice(0, 30), probe: Boolean(document.querySelector("#probe")) } : null; })()`);
    check("悬停章节圆点显示蓝色探针与章末预览卡", hoverPeek && hoverPeek.title === "未领取失物" && hoverPeek.kicker === "第 5 章 · 章末预览" && hoverPeek.probe, JSON.stringify(hoverPeek));
    // hold pointer 300ms
    await cdp.mouseDown(segment5.x, segment5.y);
    await wait(420);
    const holdPeek = await ev(`(() => { const p = document.querySelector("#peek"); return p ? { title: p.querySelector("h2").textContent, hint: p.querySelector(".peek-header span:last-child").textContent } : null; })()`);
    check("按住圆点约 245ms 进入预览，提示松手回到正文", holdPeek && holdPeek.title === "未领取失物" && holdPeek.hint === "松手回到正文", JSON.stringify(holdPeek));
    await cdp.mouseUp(segment5.x, segment5.y);
    await wait(200);
    const afterHold = await ev(`(() => ({ peek: Boolean(document.querySelector("#peek")), chapter: document.querySelector("#chapter-name").textContent }))()`);
    check("松手关闭预览且不换章", !afterHold.peek && afterHold.chapter === "有人代签", JSON.stringify(afterHold));
    // tap segment navigates
    await cdp.clickAt(segment5.x, segment5.y);
    await wait(300);
    check("单击章节圆点跳转第 5 章", await ev(`document.querySelector("#chapter-name").textContent === "未领取失物"`));
    const backExists = await ev(`Boolean(document.querySelector(".return"))`);
    check("跳章后出现「返回写作位置」", backExists);
    // Cmd+Alt+ArrowDown focuses current nav; ArrowRight preview; Enter jump; Esc closes preview
    await cdp.combo(true, true, false, "ArrowDown", "ArrowDown", 40);
    await wait(120);
    const navFocused = await ev(`document.activeElement?.classList.contains("segment") && document.activeElement?.getAttribute("aria-current") === "true"`);
    check("⌘⌥↓ 聚焦当前章节导航", navFocused);
    await cdp.key("ArrowRight", "ArrowRight", 0, 39);
    await wait(150);
    const keyPeek = await ev(`(() => { const p = document.querySelector("#peek"); return p ? { title: p.querySelector("h2").textContent, hint: p.querySelector(".peek-header span:last-child").textContent, activeText: document.activeElement?.getAttribute("aria-label") } : null; })()`);
    check("方向键在章节间移动并显示探针预览（回车跳章提示）", keyPeek && keyPeek.title === "归还登记" && keyPeek.hint === "回车跳章 · Esc 关闭", JSON.stringify(keyPeek));
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(300);
    check("预览中按 Enter 跳转到预览章节", await ev(`document.querySelector("#chapter-name").textContent === "归还登记" && !document.querySelector("#peek")`));
    // Back to writing position
    await ev(`document.querySelector(".return").click()`);
    await wait(300);
    check("点击「返回写作位置」回到跳转前章节", await ev(`document.querySelector("#chapter-name").textContent === "未领取失物"`));

    // ------------------------------------------------------------------
    // 9. Focus mode: hides controls, restores caret/scroll, Esc exits
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(350);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 0; v.dispatchEvent(new Event("scroll")); })()`);
    await wait(150);
    await selectEditor(120, 120);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 120; v.dispatchEvent(new Event("scroll")); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(200);
    const focusScrollBefore = await ev(`document.querySelector("#viewport").scrollTop`);
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(250);
    const focusStateMode = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const work = document.querySelector(".work");
      const search = document.querySelector('[data-action="search"]');
      const notes = document.querySelector('[data-action="notes"]');
      const deck = document.querySelector("#deck");
      const button = document.querySelector('[data-action="focus"]');
      const editor = document.querySelector("#writer");
      const viewport = document.querySelector("#viewport");
      return {
        focus: root.classList.contains("focus"),
        workHidden: getComputedStyle(work).display === "none",
        searchHidden: getComputedStyle(search).display === "none",
        notesHidden: getComputedStyle(notes).display === "none",
        deckHidden: getComputedStyle(deck).display === "none",
        label: button.getAttribute("aria-label"),
        pressed: button.getAttribute("aria-pressed"),
        tip: button.dataset.tip,
        scroll: viewport.scrollTop,
        start: editor.selectionStart,
      };
    })()`);
    check("专注模式隐藏作品/搜索/批注/底部导航，保留专注按钮并同步状态", focusStateMode.focus && focusStateMode.workHidden && focusStateMode.searchHidden && focusStateMode.notesHidden && focusStateMode.deckHidden && focusStateMode.label === "退出专注" && focusStateMode.pressed === "true" && focusStateMode.tip.includes("退出专注"), JSON.stringify(focusStateMode));
    check("进入专注保留光标与滚动位置", focusStateMode.start === 120 && Math.abs(focusStateMode.scroll - focusScrollBefore) < 2 && focusScrollBefore > 20, JSON.stringify({ start: focusStateMode.start, scroll: focusStateMode.scroll, before: focusScrollBefore }));
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await wait(120);
    check("专注模式下 ⌘F 不触发搜索", await ev(`!document.querySelector(".search-dialog")`));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(250);
    const afterFocus = await ev(`(() => { const root = document.querySelector(".white-app"); const button = document.querySelector('[data-action="focus"]'); const editor = document.querySelector("#writer"); return { focus: root.classList.contains("focus"), label: button.getAttribute("aria-label"), pressed: button.getAttribute("aria-pressed"), start: editor.selectionStart, scroll: document.querySelector("#viewport").scrollTop }; })()`);
    check("Esc 退出专注并恢复光标与滚动", !afterFocus.focus && afterFocus.label === "专注" && afterFocus.pressed === "false" && afterFocus.start === 120 && Math.abs(afterFocus.scroll - focusScrollBefore) < 2, JSON.stringify({ ...afterFocus, before: focusScrollBefore }));

    // ------------------------------------------------------------------
    // 10. P1 compact title on scroll
    // ------------------------------------------------------------------
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 0; v.dispatchEvent(new Event("scroll")); })()`);
    await wait(200);
    const compactBefore = await ev(`(() => ({ cls: document.querySelector("#chapter-name").className, size: parseFloat(getComputedStyle(document.querySelector("#chapter-name")).fontSize) }))()`);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = Math.min(140, v.scrollHeight - v.clientHeight); v.dispatchEvent(new Event("scroll")); })()`);
    await wait(250);
    const compactAfter = await ev(`(() => ({ cls: document.querySelector("#chapter-name").className, size: parseFloat(getComputedStyle(document.querySelector("#chapter-name")).fontSize) }))()`);
    await ev(`document.querySelector("#viewport").scrollTop = 0; document.querySelector("#viewport").dispatchEvent(new Event("scroll"));`);
    await wait(150);
    const compactReset = await ev(`document.querySelector("#chapter-name").className`);
    check("滚动后章节大标题收拢为紧凑标题，回到顶部恢复", compactBefore.size > 60 && compactAfter.cls.includes("is-compact") && compactAfter.size < 40 && !compactReset.includes("is-compact"), JSON.stringify({ before: compactBefore, after: compactAfter }));

    // ------------------------------------------------------------------
    // 11. P0 #2: restore last writing position (chapter + caret/selection + scroll)
    // ------------------------------------------------------------------
    // Go to chapter 4 and set a known draft text, selection and scroll; save via keyboard.
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(250);
    // segment click via JS detail 0 triggers navigate (onClick detail===0); wait ensure chapter 4
    if (!(await ev(`document.querySelector("#chapter-name").textContent === "有人代签"`))) {
      await ev(`document.querySelectorAll(".segment")[3].click()`);
      await wait(250);
    }
    const baseDraft = await ev(`document.querySelector("#writer").value`);
    const updatedDraft = baseDraft.trimEnd() + "\\n\\n　　她把那句话写下来。";
    await setEditorValue(updatedDraft, updatedDraft.length - 8, updatedDraft.length - 8);
    await wait(150);
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel")) && !document.querySelector(".change-panel").textContent.includes("正在提取")`, 5000, "save complete");
    check("⌘S 保存后展示「本章变化待确认」非模态卡片", await ev(`(() => { const p = document.querySelector(".change-panel"); const r = p.getBoundingClientRect(); return p.getAttribute("aria-label") === "本章变化待确认" && r.width > 250 && getComputedStyle(p).position === "fixed"; })()`));
    const changeInfo = await ev(`(() => ({
      title: document.querySelector(".change-panel h2").textContent,
      cards: document.querySelectorAll(".change-card").length,
      pending: document.querySelector(".count-chip.pending")?.textContent,
      confirmed: document.querySelector(".count-chip.confirmed")?.textContent,
      ignored: document.querySelector(".count-chip.ignored")?.textContent,
      hasConfirm: Boolean(document.querySelector(".confirm-action")),
      hasIgnore: Boolean(document.querySelector(".ignore-action")),
      hasReturn: Boolean(document.querySelector(".change-card .link-action")),
      extractor: document.querySelector(".extractor-note")?.textContent,
    }))()`);
    check("变化卡片含回到原文/确认/忽略与待确认计数，并标注本地确定性示例提取", changeInfo.title === "本章变化待确认" && changeInfo.cards >= 1 && changeInfo.pending.includes(String(changeInfo.cards)) && changeInfo.hasConfirm && changeInfo.hasIgnore && changeInfo.hasReturn && changeInfo.extractor?.includes("本地确定性示例提取"), JSON.stringify(changeInfo));
    // return to original text selects evidence
    await ev(`document.querySelector(".change-card .link-action").click()`);
    await wait(150);
    const returnedSel = await ev(`(() => { const e = document.querySelector("#writer"); return { sel: e.value.slice(e.selectionStart, e.selectionEnd), focused: document.activeElement === e }; })()`);
    check("变化条目「回到原文」定位并选中对应原文", returnedSel.sel.length > 0 && returnedSel.focused, JSON.stringify(returnedSel));
    // Confirm first, ignore second if exists; if one card, add another save change for ignore.
    const cardCount = await ev(`document.querySelectorAll(".change-card").length`);
    await ev(`document.querySelectorAll(".change-card .confirm-action")[0].click()`);
    await wait(350);
    if (cardCount > 1) {
      await ev(`document.querySelectorAll(".change-card .ignore-action")[0].click()`);
      await wait(350);
    }
    const afterResolve = await ev(`(() => {
      const state = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "{}");
      const report = (state.reports || []).find((r) => r.chapterId === 4) || (state.reports || [])[0];
      return {
        cards: document.querySelectorAll(".change-card").length,
        pending: document.querySelector(".count-chip.pending")?.textContent,
        confirmed: document.querySelector(".count-chip.confirmed")?.textContent,
        ignored: document.querySelector(".count-chip.ignored")?.textContent,
        statuses: (report?.changes || []).map((c) => c.status),
        facts: (state.facts || []).map((f) => ({ title: f.title, detail: f.detail })),
        foot: document.querySelector(".change-foot")?.textContent,
      };
    })()`);
    check("逐条确认/忽略后状态与计数即时更新，仅确认写入已确认事实", afterResolve.statuses[0] === "confirmed" && afterResolve.facts.length === 1 && afterResolve.confirmed.includes("已确认 1") && afterResolve.pending.includes(`待确认 ${Math.max(0, cardCount - (cardCount > 1 ? 2 : 1))}`), JSON.stringify({ statuses: afterResolve.statuses, facts: afterResolve.facts, counts: [afterResolve.pending, afterResolve.confirmed, afterResolve.ignored] }));
    const confirmedFact = afterResolve.facts[0];
    check("变化确认语义与批注分离：确认写入已确认故事记忆", Boolean(confirmedFact && confirmedFact.title && confirmedFact.detail));
    // Change panel must not cover last line: scroll bottom with panel open & ensure panel is on the right outside content column / doesn't overlap editor text
    const panelOverlap = await ev(`(() => { const p = document.querySelector(".change-panel").getBoundingClientRect(); const editor = document.querySelector("#writer"); const v = document.querySelector("#viewport"); v.scrollTop = v.scrollHeight; const er = editor.getBoundingClientRect(); return { panelLeft: p.left, editorRight: er.right, panelBottom: p.bottom, viewportHeight: innerHeight, editorBottom: er.bottom, deckTop: document.querySelector("#deck").getBoundingClientRect().top }; })()`);
    check("变化面板不遮挡正文列最后一行与底部导航", panelOverlap.panelLeft >= panelOverlap.editorRight || panelOverlap.editorBottom < panelOverlap.deckTop, JSON.stringify(panelOverlap));

    // Closing change panel
    await ev(`document.querySelector(".change-panel .close-btn").click()`);
    await wait(120);
    check("变化面板可关闭（非模态）", await ev(`!document.querySelector(".change-panel")`));

    // ------------------------------------------------------------------
    // 12. P0 #2: handoff panel at chapter start (previous ending + <=3 jumpable recaps)
    // ------------------------------------------------------------------
    await ev(`(() => { const b = document.querySelectorAll(".segment")[4]; b.click(); })()`);
    await wait(400);
    const chapter5 = await ev(`document.querySelector("#chapter-name").textContent`);
    // ensure cursor at 0
    await selectEditor(0, 0);
    await wait(250);
    const handoffState = await ev(`(() => {
      const p = document.querySelector(".handoff-panel");
      if (!p) return null;
      const e = document.querySelector("#writer");
      return {
        chapter: document.querySelector("#chapter-name").textContent,
        title: p.querySelector("h2").textContent,
        previous: p.querySelector(".handoff-section blockquote")?.textContent,
        entries: Array.from(p.querySelectorAll(".handoff-list li")).map((li) => li.innerText.replace(/\\n/g, " | ")),
        entryButtons: p.querySelectorAll(".handoff-list .link-action").length,
        endingButton: p.querySelector(".handoff-section .link-action")?.textContent,
        continueButton: p.querySelector(".handoff-foot .primary")?.textContent,
        caret: e.selectionStart,
      };
    })()`);
    check("光标在章首按需展开「上一章结尾 + 前情」面板（非侧栏、最多 3 条）", chapter5 === "未领取失物" && handoffState && handoffState.title === "上一章结尾与前情" && handoffState.previous && handoffState.previous.length > 30 && handoffState.entries.length >= 1 && handoffState.entries.length <= 3 && handoffState.entryButtons === handoffState.entries.length && handoffState.endingButton.includes("上一章结尾"), JSON.stringify(handoffState));
    check("续写前情面板包含已确认变化（确认后的前情优先）", handoffState && handoffState.entries.some((entry) => entry.includes(confirmedFact.title)), JSON.stringify(handoffState?.entries?.[0]));
    // click a jumpable recap entry -> jumps to source text
    const firstEntryEvidenceChapter = await ev(`(() => { const p = document.querySelector(".handoff-panel"); const btn = p.querySelector(".handoff-list .link-action"); if (!btn) return null; btn.click(); return true; })()`);
    await wait(350);
    const jumpState = await ev(`(() => { const e = document.querySelector("#writer"); return { chapter: document.querySelector("#chapter-name").textContent, selected: e.value.slice(e.selectionStart, e.selectionEnd), back: Boolean(document.querySelector(".return")) }; })()`);
    check("点击前情条目跳到对应原文位置并选中原文", firstEntryEvidenceChapter && jumpState.selected.length > 0 && jumpState.back, JSON.stringify(jumpState));
    // Back to chapter 5 start, dismiss panel; typing moves cursor away and back restores
    await ev(`document.querySelector(".return").click()`);
    await wait(350);
    await selectEditor(0, 0);
    await wait(200);
    const handoffAgain = await ev(`Boolean(document.querySelector(".handoff-panel"))`);
    if (handoffAgain) {
      await ev(`document.querySelector(".handoff-panel .close-btn").click()`);
      await wait(120);
    }
    const dismissed = await ev(`!document.querySelector(".handoff-panel")`);
    await selectEditor(10, 10);
    await wait(150);
    const hiddenWhenTyping = await ev(`!document.querySelector(".handoff-panel")`);
    await selectEditor(0, 0);
    await wait(200);
    const reshown = await ev(`Boolean(document.querySelector(".handoff-panel"))`);
    check("前情面板仅在章首/空白章按需展开，可收起，光标离开后随状态退出并在回到章首时恢复", handoffAgain && dismissed && hiddenWhenTyping && reshown, JSON.stringify({ handoffAgain, dismissed, hiddenWhenTyping, reshown }));

    // ------------------------------------------------------------------
    // 13. P0 #3: confirmed changes enter AI continuation context; pending/ignored do not
    // ------------------------------------------------------------------
    // Add another change and leave it pending to prove it is filtered out.
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(300);
    // Ensure chapter 4 via chapter panel if needed (click may navigate; currently chapter 5 -> click segment 3 should navigate)
    if (!(await ev(`document.querySelector("#chapter-name").textContent === "有人代签"`))) {
      await ev(`document.querySelectorAll(".segment")[3].click()`);
      await wait(300);
    }
    const currentChapter4 = await ev(`document.querySelector("#writer").value`);
    const pendingDraft = currentChapter4.trimEnd() + "\\n\\n　　这是一条尚未确认的待确认变化。";
    await setEditorValue(pendingDraft, pendingDraft.length, pendingDraft.length);
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel")) && !document.querySelector(".change-panel").textContent.includes("正在提取")`, 5000, "second save");
    // leave second report pending (do not confirm); get pending fact text
    const pendingInfo = await ev(`(() => {
      const cards = Array.from(document.querySelectorAll(".change-card"));
      const pendingCard = cards.find((c) => c.querySelector(".confirm-action"));
      return pendingCard ? { subject: pendingCard.querySelector("b")?.textContent, detail: pendingCard.querySelector("p")?.textContent, status: pendingCard.querySelector(".change-status")?.textContent } : null;
    })()`);
    check("第二次保存出现新的待确认变化且保持待确认", Boolean(pendingInfo && pendingInfo.status === "待确认"), JSON.stringify(pendingInfo));
    // Close panel and navigate to chapter 5, set model config, trigger continuation via handoff panel.
    await ev(`document.querySelector(".change-panel .close-btn").click()`);
    await ev(`localStorage.setItem("inkstone.model-config", JSON.stringify({ provider: "OpenAI 兼容接口", model: "white-test-model", baseUrl: "http://127.0.0.1:${MODEL_PORT}/test-model", apiKey: "test-key", agentInterval: 15 }))`);
    await ev(`document.querySelectorAll(".segment")[4].click()`);
    await wait(350);
    await selectEditor(0, 0);
    await wait(250);
    // Ensure chapter 5 still has handoff panel and model configured
    const continueReady = await ev(`(() => { const p = document.querySelector(".handoff-panel"); return p ? { btn: p.querySelector(".handoff-foot .primary")?.textContent, disabled: p.querySelector(".handoff-foot .primary")?.disabled } : null; })()`);
    check("配置模型后前情面板提供真实续写入口", continueReady && continueReady.btn === "按已确认前情续写" && !continueReady.disabled, JSON.stringify(continueReady));
    modelRequests.length = 0;
    const draftBeforeContinue = await ev(`document.querySelector("#writer").value`);
    await ev(`document.querySelector(".handoff-panel .handoff-foot .primary").click()`);
    await waitFor(`document.querySelector("#writer").value.includes("新的潮声从楼梯间传来。")`, 8000, "continuation inserted");
    await wait(200);
    const continuation = await ev(`document.querySelector("#writer").value`);
    const promptText = JSON.stringify(modelRequests[0] || {});
    const systemPrompt = (modelRequests[0]?.messages || []).filter((m) => m.role === "system").map((m) => m.content).join("\n");
    check("续写通过真实 generateNovelContinuation / buildLayeredMemory 入口发送请求并插入正文", continuation.includes("新的潮声从楼梯间传来。") && continuation.startsWith(draftBeforeContinue) && modelRequests.length === 1);
    check("只有已确认变化进入下一章 AI 上下文（待确认/忽略不进入）", systemPrompt.includes(confirmedFact.title) && systemPrompt.includes(confirmedFact.detail) && (!pendingInfo || (!systemPrompt.includes(pendingInfo.detail) && !systemPrompt.includes(pendingInfo.subject))), JSON.stringify({ hasConfirmed: systemPrompt.includes(confirmedFact.title), hasPending: pendingInfo ? systemPrompt.includes(pendingInfo.subject) : null }));
    check("请求 system prompt 包含已确认故事记忆分层", systemPrompt.includes("作者确认的正式故事记忆"), systemPrompt.slice(0, 160));

    // ------------------------------------------------------------------
    // 14. Works switching: two works, independent progress, back stack reset
    // ------------------------------------------------------------------
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works panel");
    const worksPanel = await ev(`(() => ({
      title: document.querySelector(".panel-dialog h2").textContent,
      rows: Array.from(document.querySelectorAll(".panel-dialog .work-result")).map((b) => b.innerText.replace(/\\n/g, " | ")),
      footer: document.querySelector(".panel-footer")?.innerText,
    }))()`);
    check("作品切换浮层列出两部作品及各自章节进度", worksPanel.title === "切换作品" && worksPanel.rows.length === 2 && worksPanel.rows[0].includes("最后一班电梯") && worksPanel.rows[1].includes("天台借书处") && worksPanel.footer.includes("完整工作台"), JSON.stringify(worksPanel.rows));
    await ev(`document.querySelectorAll(".panel-dialog .work-result")[1].click()`);
    await wait(400);
    const work2 = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, chapter: document.querySelector("#chapter-name").textContent, count: document.querySelector("#chapter-count").textContent, location: document.querySelector("#location").textContent, returnBtn: Boolean(document.querySelector(".return")), writer: document.querySelector("#writer").value.slice(0, 20) }))()`);
    check("切换到「天台借书处」重置返回栈并加载独立进度", work2.work === "天台借书处" && work2.chapter === "无人借阅" && !work2.returnBtn && work2.writer.startsWith("　　"), JSON.stringify(work2));
    // Switch back to work 1 -> restores its chapter 4/5 position
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works reopen");
    await ev(`document.querySelectorAll(".panel-dialog .work-result")[0].click()`);
    await wait(450);
    const work1Back = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, chapter: document.querySelector("#chapter-name").textContent, progress: localStorage.getItem("inkstone.active-project") }))()`);
    check("切回「最后一班电梯」保留其独立章节进度", work1Back.work === "最后一班电梯" && work1Back.progress === "last-elevator", JSON.stringify(work1Back));

    // ------------------------------------------------------------------
    // 15. Persistence & reopen: last writing position, draft, notes, selection/scroll
    // ------------------------------------------------------------------
    // Configure chapter 4 with known caret, selection, scroll and a note; save; reload.
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);
    if (!(await ev(`document.querySelector("#chapter-name").textContent === "有人代签"`))) {
      await ev(`document.querySelectorAll(".segment")[3].click()`);
      await wait(350);
    }
    const baseBeforeReload = await ev(`document.querySelector("#writer").value`);
    const longDraft = baseBeforeReload.trimEnd() + "\n\n" + Array.from({ length: 12 }, (_, index) => `　　补充段落 ${index + 1}：她把那句话写下来，留在本机的稿纸上。`).join("\n\n");
    await setEditorValue(longDraft, 12, 12);
    await selectEditor(12, 18);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 140; v.dispatchEvent(new Event("scroll")); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(400);
    const beforeReloadDraft = await ev(`document.querySelector("#writer").value`);
    const beforeReload = await ev(`(() => ({ start: document.querySelector("#writer").selectionStart, end: document.querySelector("#writer").selectionEnd, scroll: document.querySelector("#viewport").scrollTop, chapter: document.querySelector("#chapter-name").textContent, draft: document.querySelector("#writer").value, position: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.writing-position") || "null") }))()`);
    check("输入时实时记录章节、选区、滚动位置与正文持久化", beforeReload.position && beforeReload.position.chapterId === 4 && beforeReload.position.cursorOffset === 12 && beforeReload.position.selectionEnd === 18 && beforeReload.position.scrollTop >= 130 && beforeReload.draft === beforeReloadDraft, JSON.stringify({ start: beforeReload.position?.cursorOffset, end: beforeReload.position?.selectionEnd, scroll: beforeReload.position?.scrollTop }));
    await reload();
    await wait(300);
    const afterReload = await ev(`(() => { const e = document.querySelector("#writer"); return { chapter: document.querySelector("#chapter-name").textContent, draft: e.value, start: e.selectionStart, end: e.selectionEnd, scroll: document.querySelector("#viewport").scrollTop, work: document.querySelector("#work-name").textContent, focused: document.activeElement === e, status: document.querySelector(".saved").textContent.trim() }; })()`);
    check("重开恢复上次作品、章节、正文、选区与滚动位置", afterReload.work === "最后一班电梯" && afterReload.chapter === "有人代签" && afterReload.draft === beforeReloadDraft && afterReload.start === 12 && afterReload.end === 18 && Math.abs(afterReload.scroll - beforeReload.scroll) <= 2 && afterReload.focused, JSON.stringify({ chapter: afterReload.chapter, start: afterReload.start, end: afterReload.end, scroll: afterReload.scroll }));

    // ------------------------------------------------------------------
    // 15b. Model-backed change extraction is wired through analyzeChapterChange
    // ------------------------------------------------------------------
    const modelBase = await ev(`document.querySelector("#writer").value`);
    const modelDraft = modelBase.trimEnd() + "\n\n　　模型提取测试：确认前先由作者裁决。";
    await setEditorValue(modelDraft, modelDraft.length, modelDraft.length);
    modelRequests.length = 0;
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel")) && document.querySelector(".change-panel .extractor-note")?.textContent.includes("已由已配置模型")`, 6000, "model extraction complete");
    const modelExtraction = await ev(`(() => ({
      cards: document.querySelectorAll(".change-card").length,
      subject: document.querySelector(".change-card b")?.textContent,
      extractor: document.querySelector(".change-panel .extractor-note")?.textContent,
      pending: document.querySelector(".change-card .change-status")?.textContent,
    }))()`);
    const extractorRequest = modelRequests.find((request) => {
      const system = (request.messages || []).filter((m) => m.role === "system").map((m) => m.content).join("\n");
      return system.includes("比较同一小说章节");
    });
    check(
      "配置模型后保存走真实 analyzeChapterChange 提取入口，生成待确认变化",
      modelExtraction.cards >= 1 && modelExtraction.subject === "模型变化：测试" && modelExtraction.pending === "待确认" && Boolean(extractorRequest) && JSON.stringify(extractorRequest).includes("模型提取测试"),
      JSON.stringify({ ...modelExtraction, requested: Boolean(extractorRequest) }),
    );
    await ev(`document.querySelector(".change-card .close-btn, .change-panel .close-btn").click()`);
    await wait(150);

    // ------------------------------------------------------------------
    // 16. Version history panel entry (P1) & legacy full workspace access
    // ------------------------------------------------------------------
    await ev(`document.querySelector(".history-link").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-history"))`, 3000, "history panel");
    const historyPanel = await ev(`(() => ({ title: document.querySelector(".panel-dialog h2").textContent, rows: document.querySelectorAll(".panel-dialog .result").length, text: document.querySelector(".panel-dialog .result")?.innerText.replace(/\\n/g, " | ") }))()`);
    check("保存状态旁的「版本历史」入口可用并列出历史版本", historyPanel.title === "版本历史" && historyPanel.rows >= 1, JSON.stringify(historyPanel));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    // Focus visible ring: keyboard-focus a tool button and inspect computed box-shadow
    await ev(`document.querySelector('[data-action="search"]').focus()`);
    await wait(80);
    const ring = await ev(`(() => { const s = getComputedStyle(document.querySelector('[data-action="search"]')); return { shadow: s.boxShadow, ring: getComputedStyle(document.querySelector(".white-app")).getPropertyValue("--ring").trim() }; })()`);
    check("焦点可见 2px 焦点环 token 生效", ring.ring === "0 0 0 2px #62626b" && ring.shadow.includes("2px"), JSON.stringify(ring));
    // Legacy workspace accessible
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works for legacy");
    await ev(`Array.from(document.querySelectorAll(".panel-footer .link-action"))[0].click()`);
    await waitFor(`Boolean(document.querySelector(".legacy-overlay .app-shell"))`, 6000, "legacy workspace");
    const legacy = await ev(`(() => ({ topbar: Boolean(document.querySelector(".legacy-overlay .topbar")), settings: Boolean(document.querySelector(".legacy-overlay .topbar-actions")), exit: Boolean(document.querySelector(".legacy-exit")) }))()`);
    check("现有完整工作台（设置/续写/故事线等后端入口）仍可从作品面板进入", legacy.topbar && legacy.settings && legacy.exit, JSON.stringify(legacy));
    await ev(`document.querySelector(".legacy-exit").click()`);
    await waitFor(`!document.querySelector(".legacy-overlay")`, 4000, "legacy closed");
    await waitFor(`Boolean(document.querySelector("#writer"))`, 4000, "white restored");

    // ------------------------------------------------------------------
    // 16b. Legacy project data under inkstone.* keys is preserved
    // ------------------------------------------------------------------
    await ev(`(() => {
      const oldProject = {
        id: "old-project",
        title: "旧稿",
        createdAt: "2025-01-01T00:00:00.000Z",
        chapters: [{ id: 1, title: "旧章", words: "7", status: "ready" }],
      };
      localStorage.setItem("inkstone.projects", JSON.stringify([oldProject]));
      localStorage.setItem("inkstone.active-project", "old-project");
      localStorage.setItem("inkstone.project.old-project.saved-chapters", JSON.stringify([{ id: 1, title: "旧章", content: "旧稿正文保留。", savedAt: "2025-01-01T00:00:00.000Z" }]));
    })()`);
    await reload();
    await wait(250);
    const legacyData = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, chapter: document.querySelector("#chapter-name").textContent, writer: document.querySelector("#writer").value }))()`);
    check("已有旧版本作品/稿件数据兼容保留（不被示例数据覆盖）", legacyData.work === "旧稿" && legacyData.chapter === "旧章" && legacyData.writer === "旧稿正文保留。", JSON.stringify(legacyData));

    // ------------------------------------------------------------------
    // 17. Runtime errors & network sanity
    // ------------------------------------------------------------------
    const unexpectedErrors = cdp.errors.filter((error) => !/favicon/i.test(error));
    check("全流程无页面异常 / console.error", unexpectedErrors.length === 0, unexpectedErrors.slice(0, 3).join(" | "));
  } finally {
    try {
      cdp?.ws.close();
    } catch {}
    chrome.kill("SIGKILL");
    preview.kill("SIGTERM");
    modelServer.close();
    await wait(150);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  if (previewErr.trim()) console.log("preview stderr:", previewErr.trim().slice(0, 500));
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
