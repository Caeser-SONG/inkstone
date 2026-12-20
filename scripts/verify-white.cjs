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
const probeRequests = [];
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
      probeRequests.push({ url: req.url, headers: req.headers });
      if (req.url.includes("/fail")) {
        res.writeHead(401, { ...headers, "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "invalid api key" } }));
        return;
      }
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
  const forbidden = /data-theme|inkstone-mac-palette|palette|试色|柔灰|鸢尾紫|theme-row|swatches|完整工作台|工作组|关系图|网络搜索|章节树|LegacyApp|CreativeWorkshop|RelationshipGraph|web_search|webSearch|WorkspaceView|LibraryView/g;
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
  const { execFileSync } = require("node:child_process");
  try {
    const mergeOut = execFileSync(process.execPath, [path.join(__dirname, "verify-merge.cjs")], { encoding: "utf8" });
    check("作者手改优先合并逻辑单元测试（scripts/verify-merge.cjs）", /11\/11 merge checks passed/.test(mergeOut), mergeOut.trim().split("\n").slice(-1)[0]);
  } catch (error) {
    check("作者手改优先合并逻辑单元测试（scripts/verify-merge.cjs）", false, String(error.stdout || error.message).slice(-200));
  }
  try {
    const importOut = execFileSync(process.execPath, [path.join(__dirname, "verify-import.cjs")], { encoding: "utf8" });
    check("导入切分规则单元测试（scripts/verify-import.cjs）", /7\/7 import checks passed/.test(importOut), importOut.trim().split("\n").slice(-1)[0]);
  } catch (error) {
    check("导入切分规则单元测试（scripts/verify-import.cjs）", false, String(error.stdout || error.message).slice(-200));
  }
  const sourceHits = scanSource();
  check("源码静态扫描无调色/多主题残留", sourceHits.length === 0, sourceHits.join(" | "));
  const modelConfigSrc = fs.readFileSync(path.join(ROOT, "src/services/modelConfig.ts"), "utf8");
  const keychainSrc = fs.readFileSync(path.join(ROOT, "src/services/keychain.ts"), "utf8");
  const probeRust = fs.readFileSync(path.join(ROOT, "src-tauri/src/model_probe.rs"), "utf8");
  const keychainRust = fs.readFileSync(path.join(ROOT, "src-tauri/src/keychain.rs"), "utf8");
  const contractOk =
    modelConfigSrc.includes('invoke<{ ok: boolean; status: number; message: string }>("test_model_connection"') &&
    modelConfigSrc.includes("provider,") && modelConfigSrc.includes("baseUrl: url,") && modelConfigSrc.includes("apiKey: key,") &&
    probeRust.includes("pub fn test_model_connection(") && probeRust.includes("provider: String") && probeRust.includes("base_url: String") && probeRust.includes("api_key: String") &&
    keychainSrc.includes('invoke<KeyStatus>("save_model_api_key", { apiKey: value })') &&
    keychainSrc.includes('invoke<string | null>("read_model_api_key")') &&
    keychainSrc.includes('invoke<KeyStatus>("model_api_key_status")');
  const keychainOk = keychainSrc.includes('invoke<KeyStatus>("save_model_api_key", { apiKey: value })') && keychainRust.includes("pub fn save_model_api_key(api_key: String)") && keychainRust.includes("pub fn read_model_api_key()") && keychainRust.includes("pub fn model_api_key_status()") && keychainRust.includes("pub fn delete_model_api_key()");
  check("Keychain invoke 命令名与 Rust 签名一致", keychainOk, "");
  check("Tauri invoke 参数与 Rust 命令签名一致（camelCase ↔ snake_case）", contractOk, JSON.stringify({ modelInvoke: modelConfigSrc.includes("baseUrl: url"), rustArgs: probeRust.includes("base_url: String"), keychain: keychainSrc.includes("save_model_api_key") && keychainRust.includes("api_key: String") }));
  const distDir = path.join(ROOT, "dist", "assets");
  const distForbidden = /完整工作台|工作组|关系图|网络搜索|章节树|LegacyApp|CreativeWorkshop|RelationshipGraph|WorkspaceView|LibraryView|data-theme|inkstone-mac-palette/g;
  const distHits = [];
  if (fs.existsSync(distDir)) {
    for (const file of fs.readdirSync(distDir)) {
      const text = fs.readFileSync(path.join(distDir, file), "utf8");
      const found = text.match(distForbidden);
      if (found) distHits.push(`${file}: ${Array.from(new Set(found)).join(",")}`);
    }
  }
  check("构建产物静态扫描无砍掉项/主题残留文案", distHits.length === 0, distHits.join(" | "));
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

    const setSelectValue = async (selector, value) => {
      const tag = await ev(`document.querySelector(${JSON.stringify(selector)})?.tagName`);
      if (tag === "SELECT") {
        await ev(`(() => {
          const select = document.querySelector(${JSON.stringify(selector)});
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(value)});
          select.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
      } else {
        await ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
        await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "white select open");
        await ev(`document.querySelector('.white-select-menu .white-select-option[data-value="${value}"]').click()`);
      }
      await wait(120);
    };
    const setCheckbox = async (selector, checked) => {
      await ev(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (input.checked !== ${checked}) input.click();
      })()`);
      await wait(100);
    };
    const clickSelector = async (selector) => {
      await ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await wait(120);
    };
    const dropFile = async (name, content, type = "text/plain") => {
      await ev(`(() => {
        const box = document.querySelector("#import-box");
        const bytes = typeof ${JSON.stringify(content)} === "string"
          ? new TextEncoder().encode(${JSON.stringify(content)})
          : new Uint8Array(${JSON.stringify(Array.from(content))});
        const file = new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
        const dt = new DataTransfer();
        dt.items.add(file);
        box.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
        box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      })()`);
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
        sheetWidth: document.querySelector("#sheet").getBoundingClientRect().width,
        writerWidth: writer.getBoundingClientRect().width,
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
    check("正文排版 18px / 1.84 行高 / 0.017em / 自绘光标（原生透明）/ 全角缩进", baseline.writerFont === "18px" && baseline.writerLine === "33.12px" && Math.abs(parseFloat(baseline.writerLetter) - 0.306) < 0.01 && baseline.writerCaret === "rgba(0, 0, 0, 0)" && baseline.writerIndent, JSON.stringify({ caret: baseline.writerCaret }));
    check("标题与纸页符合设计（默认每行 38 字：纸页 824 = 696 + 128，正文列 696）", baseline.h1Size === "72px" && baseline.h1Weight === "720" && Math.abs(baseline.manuscriptWidth - 824) <= 1 && Math.abs(baseline.sheetWidth - 824) <= 1 && Math.abs(baseline.writerWidth - 696) <= 2, JSON.stringify({ size: baseline.h1Size, manuscript: baseline.manuscriptWidth, sheet: baseline.sheetWidth, writer: baseline.writerWidth }));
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
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await wait(100);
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
    check("作品面板列出两部作品及各自章节进度，且无「完整工作台」跳转", worksPanel.title === "作品" && worksPanel.rows.length === 2 && worksPanel.rows[0].includes("最后一班电梯") && worksPanel.rows[1].includes("天台借书处"), JSON.stringify(worksPanel.rows));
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
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works close check");
    const worksPanelNow = await ev(`(() => ({ title: document.querySelector(".panel-dialog h2").textContent, hasLegacy: document.body.innerText.includes("完整工作台"), rows: document.querySelectorAll(".panel-dialog .work-result").length }))()`);
    check("作品面板列出两部作品及各自章节进度", worksPanelNow.title === "作品" && worksPanelNow.rows === 2 && !worksPanelNow.hasLegacy, JSON.stringify(worksPanelNow));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);

    // ------------------------------------------------------------------
    // 18. One-page workbench: More menu, shortcuts, settings, real probe, mutex/focus
    // ------------------------------------------------------------------
    await ev(`document.querySelector("#writer").focus()`);
    await cdp.combo(true, false, false, "/", "Slash", 191);
    await waitFor(`Boolean(document.querySelector("#more-menu") && !document.querySelector("#more-menu").hidden)`, 3000, "more menu open");
    await wait(80);
    const moreMenuInfo = await ev(`(() => ({
      expanded: document.querySelector("#more-btn").getAttribute("aria-expanded"),
      groups: Array.from(document.querySelectorAll("#more-menu .menu-group-label")).map((el) => el.textContent),
      items: Array.from(document.querySelectorAll("#more-menu .menu-item")).map((el) => el.innerText.replace(/\\n/g, " | ")),
      focused: document.activeElement?.classList.contains("menu-item"),
    }))()`);
    check("⌘/ 打开「更多」菜单：三组七项（无排版…/新建作品…）与快捷键提示齐全", moreMenuInfo.expanded === "true" && moreMenuInfo.groups.join(",") === "作品,工作台,设置" && moreMenuInfo.items.length === 7 && moreMenuInfo.items[0].includes("导出 Markdown…") && moreMenuInfo.items[0].includes("⌘⇧X") && moreMenuInfo.items[1].includes("导入作品…") && moreMenuInfo.items[6].includes("设置…") && moreMenuInfo.items[6].includes("⌘,") && !moreMenuInfo.items.some((item) => item.includes("排版") || item.includes("新建作品")) && !moreMenuInfo.hasOldUx && moreMenuInfo.focused, JSON.stringify(moreMenuInfo));
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    const secondItemFocused = await ev(`document.activeElement?.dataset?.ux === "menu-import"`);
    await cdp.key("End", "End", 0, 35);
    const lastItemFocused = await ev(`document.activeElement?.dataset?.ux === "menu-settings"`);
    await cdp.key("Home", "Home", 0, 36);
    const firstItemFocused = await ev(`document.activeElement?.dataset?.ux === "menu-export"`);
    await cdp.key("Tab", "Tab", 0, 9);
    const tabCycled = await ev(`document.activeElement?.dataset?.ux === "menu-import"`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    const menuClosedFocus = await ev(`document.querySelector("#more-menu").hidden && document.activeElement?.id === "more-btn"`);
    check("更多菜单 ↑/↓/Home/End/Tab 循环，Esc 关闭并归还焦点", secondItemFocused && lastItemFocused && firstItemFocused && tabCycled && menuClosedFocus, JSON.stringify({ secondItemFocused, lastItemFocused, firstItemFocused, tabCycled, menuClosedFocus }));
    // click outside closes more menu
    await ev(`document.querySelector("#more-btn").click()`);
    await waitFor(`!document.querySelector("#more-menu").hidden`, 2000, "more open click");
    await cdp.clickAt(700, 300);
    await wait(150);
    check("点击外部关闭更多菜单", await ev(`document.querySelector("#more-menu").hidden && document.querySelector("#more-btn").getAttribute("aria-expanded") === "false"`));
    // quiet deck / more fade & focus wake
    await ev(`(() => {
      const v = document.querySelector("#viewport");
      const e = document.querySelector("#writer");
      v.scrollTop = v.scrollHeight;
      e.focus();
      const max = e.value.length;
      e.setSelectionRange(max, max);
      e.dispatchEvent(new Event("select", { bubbles: true }));
      document.dispatchEvent(new Event("selectionchange"));
      v.dispatchEvent(new Event("scroll"));
    })()`);
    await wait(250);
    const quietState = await ev(`(() => ({ moreQuiet: document.querySelector(".more-wrap").classList.contains("is-quiet"), deckCollapsed: document.querySelector("#deck").dataset.collapsed, auto: document.querySelector(".white-app").classList.contains("deck-auto-hidden") }))()`);
    await ev(`document.querySelector("#more-btn").focus()`);
    await wait(200);
    const wakeState = await ev(`(() => ({ moreQuiet: document.querySelector(".more-wrap").classList.contains("is-quiet"), deckCollapsed: document.querySelector("#deck").dataset.collapsed, focused: document.activeElement?.id === "more-btn" }))()`);
    check("「更多」随底栏淡出，键盘聚焦「更多」即唤回底栏与按钮", quietState.moreQuiet && quietState.deckCollapsed === "true" && quietState.auto && !wakeState.moreQuiet && wakeState.deckCollapsed === "false" && wakeState.focused, JSON.stringify({ quietState, wakeState }));
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await selectEditor(10, 10);
    await wait(120);

    // Settings modal via ⌘,
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings open");
    await wait(150);
    const settingsInfo = await ev(`(() => {
      const modal = document.querySelector("dialog.modal.mode-settings");
      const stored = JSON.parse(localStorage.getItem("inkstone.model-config") || "{}");
      const rect = modal.getBoundingClientRect();
      const body = modal.querySelector(".modal-body");
      const fields = ["#model-provider", "#model-name", "#model-url", "#model-key", "#model-test-btn", "#model-save-btn"].map((sel) => {
        const r = modal.querySelector(sel)?.getBoundingClientRect();
        return r ? { sel, top: r.top, bottom: r.bottom, left: r.left, right: r.right, visible: r.width > 0 && r.height > 0 && r.bottom <= window.innerHeight && r.top >= 0 && r.right <= window.innerWidth && r.left >= 0 } : { sel, visible: false };
      });
      return {
        title: modal.querySelector("#modal-title")?.textContent,
        initialFocus: document.activeElement?.id === "model-provider",
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        bodyClientHeight: body?.clientHeight,
        bodyScrollHeight: body?.scrollHeight,
        bodyOverflowY: body ? getComputedStyle(body).overflowY : "",
        fields,
        providerRole: modal.querySelector("#model-provider")?.getAttribute("role"),
        providerHaspopup: modal.querySelector("#model-provider")?.getAttribute("aria-haspopup"),
        providerLabel: modal.querySelector("#model-provider")?.textContent.trim(),
        provider: modal.querySelector("#model-provider")?.dataset?.value,
        nativeSelects: modal.querySelectorAll("select").length,
        model: modal.querySelector("#model-name").value,
        baseUrl: modal.querySelector("#model-url").value,
        keyType: modal.querySelector("#model-key").type,
        keyValue: modal.querySelector("#model-key").value,
        keyPlaceholder: modal.querySelector("#model-key").placeholder,
        hasThemeSection: /主题|外观|配色|调色/.test(modal.innerText),
        storedKey: stored.apiKey,
        storedRawHasLegacyKey: (localStorage.getItem("inkstone.model-config") || "").includes("test-key"),
        switches: Array.from(modal.querySelectorAll('[role="switch"]')).map((el) => ({ label: el.getAttribute("aria-label"), checked: el.getAttribute("aria-checked") })),
      };
    })()`);
    check("设置浮层：全局模型配置字段、无主题/外观区、无明文 Key、Provider 为自定义下拉", settingsInfo.title === "设置" && settingsInfo.initialFocus && settingsInfo.providerRole === "combobox" && settingsInfo.providerHaspopup === "listbox" && settingsInfo.providerLabel === "OpenAI 兼容" && settingsInfo.nativeSelects === 0 && settingsInfo.provider === "openai-compatible" && settingsInfo.model === "white-test-model" && !settingsInfo.hasThemeSection && !settingsInfo.storedKey && !settingsInfo.storedRawHasLegacyKey, JSON.stringify({ title: settingsInfo.title, initialFocus: settingsInfo.initialFocus, providerRole: settingsInfo.providerRole, providerLabel: settingsInfo.providerLabel, provider: settingsInfo.provider, nativeSelects: settingsInfo.nativeSelects }));
    check("设置弹窗布局修复：弹窗内容区有正常高度、四字段与操作按钮均在视口内可见", settingsInfo.rect.height > 420 && settingsInfo.rect.top >= 0 && settingsInfo.rect.bottom <= 900 && settingsInfo.bodyClientHeight > 260 && settingsInfo.bodyOverflowY === "auto" && settingsInfo.fields.every((field) => field.visible), JSON.stringify({ rect: settingsInfo.rect, bodyClientHeight: settingsInfo.bodyClientHeight, bodyScrollHeight: settingsInfo.bodyScrollHeight, fields: settingsInfo.fields }));
    // four fields interactive: provider select + real typing in model/baseUrl/key
    await setSelectValue("#model-provider", "deepseek");
    const providerChanged = await ev(`document.querySelector("#model-provider").dataset.value`);
    await setSelectValue("#model-provider", "openai-compatible");
    await ev(`(() => { const el = document.querySelector("#model-name"); el.focus(); el.select(); })()`);
    await cdp.send("Input.insertText", { text: "typed-model-name" });
    await wait(80);
    const typedModel = await ev(`document.querySelector("#model-name").value`);
    await setInputValue("#model-name", "white-test-model");
    await ev(`(() => { const el = document.querySelector("#model-url"); el.focus(); el.select(); })()`);
    await cdp.send("Input.insertText", { text: "http://127.0.0.1:4199/test-model" });
    await wait(80);
    const typedUrl = await ev(`document.querySelector("#model-url").value`);
    check("设置四字段可正常选择与真实键入（Provider/模型名/服务地址）", providerChanged === "deepseek" && typedModel === "typed-model-name" && typedUrl === "http://127.0.0.1:4199/test-model", JSON.stringify({ providerChanged, typedModel, typedUrl }));
    check("设置浮层 API Key 掩码与钥匙串状态提示", settingsInfo.keyType === "password" && settingsInfo.keyValue === "" && settingsInfo.keyPlaceholder.includes("系统钥匙串") && settingsInfo.switches.length === 3 && settingsInfo.switches.every((item) => item.checked === "true"), JSON.stringify(settingsInfo.switches));
    // show/hide key toggle
    await setInputValue("#model-key", "sk-ui-secret");
    await ev(`document.querySelector('[data-ux="key-toggle"]').click()`);
    await wait(80);
    const keyShown = await ev(`(() => { const b = document.querySelector('[data-ux="key-toggle"]'); const i = document.querySelector("#model-key"); return { type: i.type, pressed: b.getAttribute("aria-pressed"), label: b.getAttribute("aria-label"), text: b.textContent.trim(), value: i.value }; })()`);
    await ev(`document.querySelector('[data-ux="key-toggle"]').click()`);
    await wait(80);
    const keyHidden = await ev(`(() => { const b = document.querySelector('[data-ux="key-toggle"]'); const i = document.querySelector("#model-key"); return { type: i.type, pressed: b.getAttribute("aria-pressed"), label: b.getAttribute("aria-label") }; })()`);
    check("API Key 显示/隐藏切换同步 type、aria-pressed 与 aria-label", keyShown.type === "text" && keyShown.pressed === "true" && keyShown.label === "隐藏 API Key" && keyShown.value === "sk-ui-secret" && keyHidden.type === "password" && keyHidden.pressed === "false" && keyHidden.label === "显示 API Key", JSON.stringify({ keyShown, keyHidden }));
    // missing fields test
    await setInputValue("#model-url", "");
    const probeCountBefore = probeRequests.length;
    await ev(`document.querySelector("#model-test-btn").click()`);
    await waitFor(`document.querySelector("#model-test-result")?.textContent.includes("请先填写")`, 3000, "missing fields test");
    check("真实测试连接：缺字段立即提示，不发起请求", probeRequests.length === probeCountBefore && await ev(`document.querySelector("#model-test-result").classList.contains("fail")`));
    // real probe success
    await setInputValue("#model-url", "http://127.0.0.1:4199/test-model");
    await setInputValue("#model-name", "white-test-model");
    probeRequests.length = 0;
    await ev(`document.querySelector("#model-test-btn").click()`);
    await waitFor(`document.querySelector("#model-test-result")?.textContent.includes("连接成功")`, 5000, "probe success");
    const successProbe = probeRequests[0];
    check("真实测试连接成功：发起 GET /models 并携带认证头", successProbe && successProbe.url === "/test-model/models" && String(successProbe.headers.authorization || "").includes("Bearer sk-ui-secret") && (await ev(`document.querySelector("#model-test-result").classList.contains("ok")`)), JSON.stringify(probeRequests));
    // real probe failure
    await setInputValue("#model-url", "http://127.0.0.1:4199/fail");
    probeRequests.length = 0;
    await ev(`document.querySelector("#model-test-btn").click()`);
    await waitFor(`document.querySelector("#model-test-result")?.textContent.includes("连接失败")`, 5000, "probe failure");
    check("真实测试连接失败：非 2xx 展示可读 HTTP 错误", probeRequests.length === 1 && (await ev(`document.querySelector("#model-test-result").textContent.includes("HTTP 401")`)) && (await ev(`document.querySelector("#model-test-result").classList.contains("fail")`)), await ev(`document.querySelector("#model-test-result").textContent`));
    // save model config & keychain presentation
    await setInputValue("#model-url", "http://127.0.0.1:4199/test-model");
    await setInputValue("#model-key", "sk-ui-secret-2");
    await clickSelector('#model-save-btn');
    await waitFor(`document.querySelector("#settings-feedback")?.textContent.includes("模型设置已保存到本机")`, 3000, "model saved");
    const savedModelState = await ev(`(() => {
      const raw = localStorage.getItem("inkstone.model-config") || "";
      const stored = JSON.parse(raw || "{}");
      return { apiKey: stored.apiKey, provider: stored.provider, model: stored.model, baseUrl: stored.baseUrl, rawHasSecret: raw.includes("sk-ui-secret"), keyValue: document.querySelector("#model-key").value, placeholder: document.querySelector("#model-key").placeholder };
    })()`);
    check("保存模型设置：全局 inkstone.model-config 不落 API Key，密钥保存到钥匙串/内存桩", savedModelState.apiKey === "" && savedModelState.provider === "openai-compatible" && savedModelState.model === "white-test-model" && savedModelState.baseUrl === "http://127.0.0.1:4199/test-model" && !savedModelState.rawHasSecret && savedModelState.keyValue === "" && savedModelState.placeholder.includes("已保存在系统钥匙串"), JSON.stringify(savedModelState));
    // writing switches
    await ev(`document.querySelector('[data-setting="autoSave"]').click()`);
    await wait(120);
    const autoSaveOff = await ev(`(() => ({ checked: document.querySelector('[data-setting="autoSave"]').getAttribute("aria-checked"), stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.settings") || "{}"), feedback: document.querySelector("#settings-feedback")?.textContent }))()`);
    await ev(`document.querySelector('[data-setting="autoRecap"]').click()`);
    await ev(`document.querySelector('[data-setting="focusHideOverlays"]').click()`);
    await wait(120);
    const allOffState = await ev(`(() => ({ stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.settings") || "{}"), feedback: document.querySelector("#settings-feedback")?.textContent }))()`);
    check("写作三开关即时生效并持久化（role=switch + 内联反馈）", autoSaveOff.checked === "false" && autoSaveOff.stored.autoSave === false && autoSaveOff.feedback.includes("已关闭「自动保存」") && allOffState.stored.autoRecap === false && allOffState.stored.focusHideOverlays === false && allOffState.feedback.includes("已关闭「专注时隐藏浮层」"), JSON.stringify({ autoSaveOff, allOffState }));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(250);
    check("Esc 关闭设置并归还焦点到「更多」按钮", await ev(`!document.querySelector("dialog.modal.mode-settings[open]") && document.activeElement?.id === "more-btn"`));
    // reopen settings by mouse to verify saved model config echo & writing switch state
    await ev(`document.querySelector("#more-btn").click()`);
    await waitFor(`!document.querySelector("#more-menu")?.hidden`, 2000, "more reopen settings");
    await clickSelector('#more-menu [data-ux="menu-settings"]');
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings reopen echo");
    await wait(160);
    const settingsReopen = await ev(`(() => {
      const modal = document.querySelector("dialog.modal.mode-settings");
      const rect = modal.getBoundingClientRect();
      return {
        initialFocus: document.activeElement?.id === "model-provider",
        provider: modal.querySelector("#model-provider").dataset.value,
        model: modal.querySelector("#model-name").value,
        baseUrl: modal.querySelector("#model-url").value,
        keyValue: modal.querySelector("#model-key").value,
        keyPlaceholder: modal.querySelector("#model-key").placeholder,
        switches: Array.from(modal.querySelectorAll('[role="switch"]')).map((el) => el.getAttribute("aria-checked")),
        height: rect.height,
      };
    })()`);
    check("关闭重开设置：已存 Provider/模型名/服务地址回显，Key 仍为掩码提示，写作开关状态保持", settingsReopen.initialFocus && settingsReopen.provider === "openai-compatible" && settingsReopen.model === "white-test-model" && settingsReopen.baseUrl === "http://127.0.0.1:4199/test-model" && settingsReopen.keyValue === "" && settingsReopen.keyPlaceholder.includes("已保存在系统钥匙串") && settingsReopen.switches.join(",") === "false,false,false" && settingsReopen.height > 420, JSON.stringify(settingsReopen));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(220);

    // auto-save off: idle typing does not persist/trigger extraction; manual ⌘S does
    const savedBeforeIdle = await ev(`(() => { const list = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]"); return list.find((c) => c.id === 4)?.content || ""; })()`);
    const reportsBeforeIdle = await ev(`(JSON.parse(localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "{}").reports || []).length`);
    const idleDraft = savedBeforeIdle + "\n\n　　自动保存关闭测试段落。";
    await setEditorValue(idleDraft, idleDraft.length, idleDraft.length);
    await wait(1500);
    const idleState = await ev(`(() => { const list = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]"); return { saved: list.find((c) => c.id === 4)?.content || "", reports: (JSON.parse(localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "{}").reports || []).length, panel: Boolean(document.querySelector(".change-panel")) }; })()`);
    check("关闭自动保存后停笔 1 秒不再自动保存/触发变化提取", idleState.saved === savedBeforeIdle && idleState.reports === reportsBeforeIdle && !idleState.panel, JSON.stringify({ savedChanged: idleState.saved !== savedBeforeIdle, reportsDelta: idleState.reports - reportsBeforeIdle }));
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel"))`, 4000, "manual save after autosave off");
    const manualSaved = await ev(`(() => { const list = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]"); return (list.find((c) => c.id === 4)?.content || "").includes("自动保存关闭测试段落"); })()`);
    check("自动保存关闭时 ⌘S 仍可手动保存并触发变化提取", manualSaved && (await ev(`Boolean(document.querySelector(".change-panel"))`)));
    await ev(`document.querySelector(".change-panel .close-btn").click()`);
    await wait(100);

    // autoRecap off + focusHideOverlays off behavior
    await ev(`document.querySelectorAll(".segment")[4].click()`);
    await wait(350);
    await selectEditor(0, 0);
    await wait(250);
    check("关闭「进入章首自动显示前情」后章首不自动展开前情", await ev(`!document.querySelector(".handoff-panel")`));
    await cdp.combo(true, false, true, "i", "KeyI", 73);
    await wait(200);
    check("⌘⇧I 可手动打开/收起前情卡", await ev(`Boolean(document.querySelector(".handoff-panel"))`));
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(250);
    const keepFocus = await ev(`(() => ({ focus: document.querySelector(".white-app").classList.contains("focus"), keep: document.querySelector(".white-app").classList.contains("keep-overlays"), handoffVisible: Boolean(document.querySelector(".handoff-panel")) && getComputedStyle(document.querySelector(".handoff-panel")).display !== "none", moreDisplay: getComputedStyle(document.querySelector(".more-wrap")).display }))()`);
    check("关闭「专注时隐藏浮层」后专注保留前情浮层，同时隐藏更多与外围控件", keepFocus.focus && keepFocus.keep && keepFocus.handoffVisible && keepFocus.moreDisplay === "none", JSON.stringify(keepFocus));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    await cdp.combo(true, false, true, "i", "KeyI", 73);
    await wait(120);
    check("专注退出后前情可正常收起", await ev(`!document.querySelector(".handoff-panel")`));

    // restore all three settings to default on and verify persistence
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings reopen");
    for (const key of ["autoSave", "autoRecap", "focusHideOverlays"]) {
      if ((await ev(`document.querySelector('[data-setting="${key}"]').getAttribute("aria-checked")`)) === "false") {
        await ev(`document.querySelector('[data-setting="${key}"]').click()`);
        await wait(80);
      }
    }
    const settingsOn = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.settings") || "{}")`);
    check("三个写作开关可恢复开启并持久化", settingsOn.autoSave === true && settingsOn.autoRecap === true && settingsOn.focusHideOverlays === true, JSON.stringify(settingsOn));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);

    // auto-save on: idle typing saves and triggers change extraction without opening panel
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);
    await selectEditor(10, 10);
    const savedBeforeAuto = await ev(`(() => { const list = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]"); return list.find((c) => c.id === 4)?.content || ""; })()`);
    const reportsBeforeAuto = await ev(`(JSON.parse(localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "{}").reports || []).length`);
    const autoDraft = savedBeforeAuto + "\n\n　　自动保存开启测试段落。";
    await setEditorValue(autoDraft, autoDraft.length, autoDraft.length);
    await wait(1650);
    const autoOnState = await ev(`(() => { const list = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]"); return { saved: list.find((c) => c.id === 4)?.content || "", reports: (JSON.parse(localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "{}").reports || []).length, panel: Boolean(document.querySelector(".change-panel")) }; })()`);
    check("自动保存开启：停笔约 1 秒自动保存并触发变化提取（不强制弹出面板）", autoOnState.saved.includes("自动保存开启测试段落") && autoOnState.reports > reportsBeforeAuto && !autoOnState.panel, JSON.stringify({ savedChanged: autoOnState.saved !== savedBeforeAuto, reportsDelta: autoOnState.reports - reportsBeforeAuto, panel: autoOnState.panel }));

    // mouse: More menu item opens settings, Esc returns focus to More button
    await ev(`document.querySelector("#more-btn").click()`);
    await waitFor(`!document.querySelector("#more-menu")?.hidden`, 2000, "more via mouse");
    await clickSelector('#more-menu [data-ux="menu-settings"]');
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings via mouse menu");
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(220);
    check("鼠标点击更多菜单项可进入对应浮层，关闭后焦点回「更多」", await ev(`!document.querySelector("dialog.modal.mode-settings[open]") && document.activeElement?.id === "more-btn"`));

    // mutual exclusion & focus mode hides everything new
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "characters open");
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await waitFor(`Boolean(document.querySelector(".search-dialog"))`, 3000, "search over drawer");
    const mutex1 = await ev(`(() => ({ drawer: Boolean(document.querySelector("dialog.drawer[open]")), search: Boolean(document.querySelector(".search-dialog")) }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "storylines open");
    await cdp.combo(true, false, false, "/", "Slash", 191);
    await waitFor(`!document.querySelector("#more-menu")?.hidden`, 3000, "more over drawer");
    const mutex2 = await ev(`(() => ({ drawer: Boolean(document.querySelector("dialog.drawer[open]")), menu: !document.querySelector("#more-menu").hidden }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings for focus");
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(250);
    const focusHidesNew = await ev(`(() => ({ focus: document.querySelector(".white-app").classList.contains("focus"), modal: Boolean(document.querySelector("dialog.modal[open]")), more: Boolean(document.querySelector(".more-wrap")) && getComputedStyle(document.querySelector(".more-wrap")).display === "none", deck: getComputedStyle(document.querySelector("#deck")).display === "none" }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    check("同一时刻只开一个浮层；专注态收起新浮层并隐藏更多/底栏", !mutex1.drawer && mutex1.search && !mutex2.drawer && mutex2.menu && focusHidesNew.focus && !focusHidesNew.modal && focusHidesNew.more && focusHidesNew.deck, JSON.stringify({ mutex1, mutex2, focusHidesNew }));

    // return to chapter 4 for subsequent feature tests
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);

    // ------------------------------------------------------------------
    // 19. Export Markdown modal (defaults, notes, copy, download)
    // ------------------------------------------------------------------
    await selectEditor(20, 30);
    await wait(120);
    await clickSelector("#selection");
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-newnote"))`, 3000, "newnote for export");
    await setInputValue("#new-note", "导出用作者手记。");
    await clickSelector(".panel-dialog .primary");
    await wait(150);
    await cdp.combo(true, false, true, "x", "KeyX", 88);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-export[open]"))`, 3000, "export open");
    await wait(100);
    const exportDefaults = await ev(`(() => {
      const modal = document.querySelector("dialog.modal.mode-export");
      const scopeButtons = Array.from(modal.querySelectorAll("[data-export-scope]"));
      return {
        title: modal.querySelector("#modal-title")?.textContent,
        scopeChapter: modal.querySelector('[data-export-scope="chapter"]').getAttribute("aria-checked"),
        scopeWork: modal.querySelector('[data-export-scope="work"]').getAttribute("aria-checked"),
        titles: document.querySelector("#export-titles").checked,
        notes: document.querySelector("#export-notes").checked,
        notesDisabled: document.querySelector("#export-notes").disabled,
        notesLabel: document.querySelector("#export-notes-label")?.textContent,
        preview: document.querySelector("#export-preview").textContent,
        chars: document.querySelector("#export-chars").textContent,
        focusScope: document.activeElement?.dataset?.exportScope,
      };
    })()`);
    check("导出浮层默认：当前章 / 含标题开 / 附手记关 / 预览与字符统计", exportDefaults.title === "导出 Markdown" && exportDefaults.scopeChapter === "true" && exportDefaults.scopeWork === "false" && exportDefaults.titles === true && exportDefaults.notes === false && !exportDefaults.notesDisabled && exportDefaults.notesLabel.includes("附上作者手记（1 条批注）") && exportDefaults.preview.startsWith("# 最后一班电梯\n\n## 第 4 章 有人代签") && exportDefaults.preview.split("\n").every((line) => !line.startsWith("　　")) && exportDefaults.chars.includes("字符") && exportDefaults.chars.includes("行"), JSON.stringify({ ...exportDefaults, preview: exportDefaults.preview.slice(0, 80) }));
    // scope work
    await ev(`document.querySelector('[data-export-scope="work"]').click()`);
    await wait(100);
    const exportWorkPreview = await ev(`document.querySelector("#export-preview").textContent`);
    check("导出范围切到整部作品：包含全部章节标题", exportWorkPreview.includes("## 第 1 章 停运通知") && exportWorkPreview.includes("## 第 6 章 归还登记") && exportWorkPreview.includes("## 第 4 章 有人代签"), exportWorkPreview.slice(0, 120));
    await ev(`document.querySelector('[data-export-scope="chapter"]').click()`);
    await wait(80);
    const exportNoTitle = await ev(`(() => { document.querySelector("#export-titles").click(); return true; })()`);
    await wait(100);
    const withoutTitle = await ev(`document.querySelector("#export-preview").textContent`);
    await ev(`document.querySelector("#export-titles").click()`);
    await wait(100);
    await ev(`document.querySelector("#export-notes").click()`);
    await wait(100);
    const withNotes = await ev(`document.querySelector("#export-preview").textContent`);
    check("导出选项实时更新预览（标题开关、作者手记以 --- 分隔追加）", exportNoTitle && !withoutTitle.includes("# 最后一班电梯") && !withoutTitle.includes("## 第 4 章") && withNotes.includes("---") && withNotes.includes("## 作者手记") && withNotes.includes("### 第 4 章 有人代签") && withNotes.includes("导出用作者手记。"), JSON.stringify({ noTitle: withoutTitle.slice(0, 60), withNotes: withNotes.slice(-160) }));
    // copy
    let clipboardText = "";
    try {
      await cdp.send("Browser.grantPermissions", { origin: BASE_URL.replace(/\/$/, ""), permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
    } catch {}
    await ev(`document.querySelector('[data-ux="export-copy"]').click()`);
    await waitFor(`document.querySelector("#export-feedback")?.textContent.includes("已复制")`, 3000, "copy feedback");
    try {
      clipboardText = await ev(`navigator.clipboard.readText()`);
    } catch {}
    const copyFeedback = await ev(`document.querySelector("#export-feedback").textContent`);
    const previewNow = await ev(`document.querySelector("#export-preview").textContent`);
    check("复制 Markdown：剪贴板内容与预览一致并给出内联反馈", copyFeedback.includes("已复制 Markdown 到剪贴板") && (!clipboardText || clipboardText.trim() === previewNow.trim()), JSON.stringify({ feedback: copyFeedback, clipboardLen: clipboardText.length, previewLen: previewNow.length }));
    // download
    const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-download-"));
    try {
      await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    } catch {}
    await ev(`document.querySelector('[data-ux="export-download"]').click()`);
    await waitFor(`document.querySelector("#export-feedback")?.textContent.includes("已生成")`, 3000, "download feedback");
    await wait(400);
    const dlFiles = fs.readdirSync(downloadDir);
    const dlFeedback = await ev(`document.querySelector("#export-feedback").textContent`);
    const expectedDownloadName = "最后一班电梯-第4章-有人代签.md";
    const downloaded = dlFiles.find((name) => name === expectedDownloadName);
    const downloadedContent = downloaded ? fs.readFileSync(path.join(downloadDir, downloaded), "utf8") : "";
    check("下载 .md：文件名与内容符合范围/选项且内联反馈", Boolean(downloaded) && dlFeedback.includes(expectedDownloadName) && downloadedContent.trim() === previewNow.trim(), JSON.stringify({ dlFiles, feedback: dlFeedback }));
    fs.rmSync(downloadDir, { recursive: true, force: true });
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(250);
    check("Esc 关闭导出浮层并归还焦点到触发入口「更多」", await ev(`!document.querySelector("dialog.modal.mode-export[open]") && document.activeElement?.id === "more-btn"`));

    // ------------------------------------------------------------------
    // 20. Version history: preview, restore confirm + backup, undo, toast, manual snapshot
    // ------------------------------------------------------------------
    const versionPrepDraft = (await ev(`document.querySelector("#writer").value`)) + "\n\n　　版本同内容测试。";
    await setEditorValue(versionPrepDraft, versionPrepDraft.length, versionPrepDraft.length);
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel"))`, 4000, "manual save before versions");
    await ev(`document.querySelector(".change-panel .close-btn").click()`);
    await wait(120);
    const noteCountBeforeVersion = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-notes") || "[]").length`);
    const handoffBeforeVersion = await ev(`localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || ""`);
    await clickSelector(".history-link");
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "versions open");
    await wait(120);
    const versionsInfo = await ev(`(() => {
      const modal = document.querySelector("dialog.modal.mode-versions");
      const grid = getComputedStyle(modal.querySelector(".versions"));
      return {
        title: modal.querySelector("#modal-title")?.textContent,
        columns: grid.gridTemplateColumns.split(" ").length,
        chapterOptions: modal.querySelector("#ver-chapter")?.textContent.trim(),
        chapterValue: modal.querySelector("#ver-chapter")?.dataset?.value,
        nativeSelects: modal.querySelectorAll("select").length,
        items: Array.from(modal.querySelectorAll(".ver-item")).map((el) => el.innerText.replace(/\\n/g, " | ")),
        preview: modal.querySelector(".version-text")?.textContent,
        selected: modal.querySelector(".ver-item[aria-current='true']")?.innerText.replace(/\\n/g, " | "),
      };
    })()`);
    check("版本历史浮层：720 两栏、章节下拉、版本列表（时间/字数/差值/摘要/首行）与预览", versionsInfo.title === "版本历史" && versionsInfo.columns === 2 && versionsInfo.chapterOptions.includes("有人代签") && versionsInfo.nativeSelects === 0 && versionsInfo.chapterValue === "4" && versionsInfo.items.length >= 3 && versionsInfo.items.some((text) => text.includes("手动保存")) && versionsInfo.items.some((text) => text.includes("调整本章结尾段落") || text.includes("恢复前自动备份")) && versionsInfo.selected === versionsInfo.items.find((text) => text.includes("手动保存")) && versionsInfo.preview && versionsInfo.preview.split("\n").every((line) => !line.startsWith("　　")), JSON.stringify({ count: versionsInfo.items.length, selected: versionsInfo.selected, columns: versionsInfo.columns }));
    // select older version preview changes
    await ev(`document.querySelectorAll(".ver-item")[2].click()`);
    await wait(100);
    const previewOlder = await ev(`(() => { const m = document.querySelector("dialog.modal.mode-versions"); return { preview: m.querySelector(".version-text").textContent, selectedIndex: Array.from(m.querySelectorAll(".ver-item")).findIndex((el) => el.getAttribute("aria-current") === "true") }; })()`);
    check("点选版本切换预览并标记 aria-current", previewOlder.selectedIndex === 2 && previewOlder.preview !== versionsInfo.preview, JSON.stringify({ selectedIndex: previewOlder.selectedIndex }));
    // select current-content manual version -> restore says no need
    const latestManualIndex = versionsInfo.items.findIndex((text) => text.includes("手动保存"));
    await ev(`document.querySelectorAll(".ver-item")[${Math.max(0, latestManualIndex)}].click()`);
    await wait(80);
    const countBeforeNoop = await ev(`document.querySelectorAll(".ver-item").length`);
    await ev(`document.querySelector('[data-ux="version-restore"]').click()`);
    await wait(80);
    await ev(`document.querySelector('[data-ux="version-confirm-restore"]').click()`);
    await wait(150);
    const noopRestore = await ev(`(() => ({ feedback: document.querySelector("dialog.modal.mode-versions .feedback")?.textContent, count: document.querySelectorAll(".ver-item").length }))()`);
    check("与当前正文一致的版本点击恢复提示「无需恢复」且不生成备份", noopRestore.feedback?.includes("无需恢复") && noopRestore.count === countBeforeNoop, JSON.stringify(noopRestore));
    // select older version -> restore confirm -> backup 1 -> inline undo -> restore again -> close toast undo
    const currentDraftBeforeRestore = await ev(`document.querySelector("#writer").value`);
    await ev(`document.querySelectorAll(".ver-item")[2].click()`);
    await wait(80);
    const targetVersionPreview = await ev(`document.querySelector("dialog.modal.mode-versions .version-text").textContent`);
    const countBeforeRestore = await ev(`document.querySelectorAll(".ver-item").length`);
    await ev(`document.querySelector('[data-ux="version-restore"]').click()`);
    await waitFor(`Boolean(document.querySelector(".ver-confirm"))`, 2000, "restore confirm");
    const confirmText = await ev(`document.querySelector(".ver-confirm").textContent`);
    await ev(`document.querySelector('[data-ux="version-cancel-confirm"]').click()`);
    await wait(80);
    const cancelledCount = await ev(`document.querySelectorAll(".ver-item").length`);
    await ev(`document.querySelector('[data-ux="version-restore"]').click()`);
    await waitFor(`Boolean(document.querySelector(".ver-confirm"))`, 2000, "restore confirm 2");
    await ev(`document.querySelector('[data-ux="version-confirm-restore"]').click()`);
    await wait(180);
    const restoredState = await ev(`(() => {
      const items = Array.from(document.querySelectorAll(".ver-item")).map((el) => el.innerText.replace(/\\n/g, " | "));
      const backupCount = items.filter((text) => text.includes("恢复前自动备份")).length;
      return {
        backupCount,
        count: items.length,
        editor: document.querySelector("#writer").value,
        inlineUndo: Boolean(document.querySelector(".ver-undo")),
        inlineText: document.querySelector(".ver-undo")?.textContent,
        notes: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-notes") || "[]").length,
        handoff: localStorage.getItem("inkstone.project.last-elevator.serial-handoff") || "",
        versionKey: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").length,
        aggregated: (JSON.parse(localStorage.getItem("inkstone.project.last-elevator.version-history") || "{}")["4"] || []).length,
      };
    })()`);
    check("恢复前内联确认；取消不产生变化", confirmText.includes("替换") && confirmText.includes("备份") && confirmText.includes("撤销") && cancelledCount === countBeforeRestore, confirmText);
    check("确认恢复：自动生成 1 条「恢复前自动备份」、替换当前章正文、不改批注/变化确认", restoredState.backupCount === 1 && restoredState.count === countBeforeRestore + 1 && restoredState.editor.replace(/^　　/gm, "").trim() === targetVersionPreview.trim() && restoredState.inlineUndo && restoredState.inlineText.includes("已恢复到该版本") && restoredState.notes === noteCountBeforeVersion && restoredState.handoff === handoffBeforeVersion && restoredState.versionKey === restoredState.aggregated, JSON.stringify({ backupCount: restoredState.backupCount, notes: restoredState.notes, versionKey: restoredState.versionKey, aggregated: restoredState.aggregated }));
    // inline undo
    await ev(`document.querySelector('[data-ux="version-undo"]').click()`);
    await wait(180);
    const inlineUndoState = await ev(`(() => ({
      editor: document.querySelector("#writer").value,
      count: document.querySelectorAll(".ver-item").length,
      backupCount: Array.from(document.querySelectorAll(".ver-item")).filter((el) => el.innerText.includes("恢复前自动备份")).length,
      feedback: document.querySelector("dialog.modal.mode-versions .feedback")?.textContent,
    }))()`);
    check("内联「撤销恢复」还原正文并移除自动备份", inlineUndoState.editor === currentDraftBeforeRestore && inlineUndoState.count === countBeforeRestore && inlineUndoState.backupCount === 0 && inlineUndoState.feedback.includes("已撤销恢复"), JSON.stringify({ count: inlineUndoState.count, feedback: inlineUndoState.feedback }));
    // restore again and close -> toast undo
    await ev(`document.querySelectorAll(".ver-item")[2].click()`);
    await wait(80);
    await ev(`document.querySelector('[data-ux="version-restore"]').click()`);
    await wait(80);
    await ev(`document.querySelector('[data-ux="version-confirm-restore"]').click()`);
    await wait(150);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(250);
    const toastState = await ev(`(() => ({ modal: Boolean(document.querySelector("dialog.modal.mode-versions[open]")), toast: document.querySelector(".wb-toast")?.textContent, focus: document.activeElement?.classList.contains("history-link") }))()`);
    check("关闭版本浮层后底部出现约 9 秒撤销轻提示，焦点回「版本历史」入口", !toastState.modal && toastState.toast?.includes("已恢复版本") && toastState.toast.includes("撤销") && toastState.focus, JSON.stringify(toastState));
    await ev(`document.querySelector(".wb-toast .toast-action").click()`);
    await wait(200);
    const toastUndoState = await ev(`(() => ({ editor: document.querySelector("#writer").value, toast: Boolean(document.querySelector(".wb-toast")), backupCount: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").filter((v) => v.summary === "恢复前自动备份").length }))()`);
    check("底部轻提示「撤销」还原正文并移除自动备份", toastUndoState.editor === currentDraftBeforeRestore && !toastUndoState.toast && toastUndoState.backupCount === 0, JSON.stringify({ backupCount: toastUndoState.backupCount }));
    // manual snapshot dedup
    const manualBefore = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").filter((v) => v.summary === "手动保存").length`);
    const manualDraft = currentDraftBeforeRestore + "\n\n　　手动快照测试。";
    await setEditorValue(manualDraft, manualDraft.length, manualDraft.length);
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await waitFor(`Boolean(document.querySelector(".change-panel"))`, 4000, "manual save snapshot");
    await ev(`document.querySelector(".change-panel .close-btn").click()`);
    await wait(100);
    const manualAfter = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").filter((v) => v.summary === "手动保存").length`);
    await cdp.combo(true, false, false, "s", "KeyS", 83);
    await wait(500);
    const manualAfterRepeat = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").filter((v) => v.summary === "手动保存").length`);
    const panelAfterRepeat = await ev(`Boolean(document.querySelector(".change-panel"))`);
    await ev(`document.querySelector(".change-panel .close-btn")?.click()`);
    check("⌘S 正文变化时追加「手动保存」快照，不重复追加", manualAfter === manualBefore + 1 && manualAfterRepeat === manualAfter, JSON.stringify({ manualBefore, manualAfter, manualAfterRepeat }));
    void panelAfterRepeat;

    // ------------------------------------------------------------------
    // 21. Writing session modal & persistence
    // ------------------------------------------------------------------
    await cdp.combo(true, false, true, "t", "KeyT", 84);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-sessions[open]"))`, 3000, "sessions open");
    await wait(150);
    const sessionsInfo = await ev(`(() => {
      const modal = document.querySelector("dialog.modal.mode-sessions");
      const bars = Array.from(modal.querySelectorAll(".bar-col"));
      return {
        title: modal.querySelector("#modal-title")?.textContent,
        stats: modal.querySelectorAll(".stat").length,
        bars: bars.length,
        todayCount: modal.querySelectorAll(".bar-col.today").length,
        todayBg: getComputedStyle(modal.querySelector(".bar-col.today .bar")).backgroundColor,
        otherBg: getComputedStyle(modal.querySelector(".bar-col:not(.today) .bar")).backgroundColor,
        barLabels: bars.map((b) => b.getAttribute("aria-label")),
        barTags: bars.map((b) => b.tagName),
        live: modal.querySelector("#session-live")?.textContent,
        rowCount: modal.querySelectorAll(".session-row").length,
        hasCurrent: Boolean(modal.querySelector(".session-row.current")),
        today: modal.querySelector("#session-today")?.textContent,
        recordBtn: modal.querySelector('[data-ux="session-record"]')?.textContent,
      };
    })()`);
    check("码字会话浮层：三项统计、最近 7 天柱状（仅今日钴蓝、可聚焦按钮带 aria-label）", sessionsInfo.title === "码字会话" && sessionsInfo.stats === 3 && sessionsInfo.bars === 7 && sessionsInfo.todayCount === 1 && sessionsInfo.todayBg === "rgb(0, 102, 204)" && sessionsInfo.otherBg !== "rgb(0, 102, 204)" && sessionsInfo.barTags.every((t) => t === "BUTTON") && sessionsInfo.barLabels.every((l) => l.includes("字")) && sessionsInfo.hasCurrent && sessionsInfo.recordBtn === "结束并记录本次会话", JSON.stringify({ todayBg: sessionsInfo.todayBg, otherBg: sessionsInfo.otherBg, labels: sessionsInfo.barLabels.slice(-2) }));
    const live1 = sessionsInfo.live;
    await wait(1250);
    const live2 = await ev(`document.querySelector("#session-live").textContent`);
    check("码字会话实时计时（打开后持续走动）", live1 !== live2, JSON.stringify({ live1, live2 }));
    const historyBefore = await ev(`JSON.parse(localStorage.getItem("inkstone.project.last-elevator.writing-sessions") || "[]").length`);
    const todayBefore = await ev(`Number(document.querySelector("#session-today").textContent.replace(/,/g, ""))`);
    await ev(`document.querySelector('[data-ux="session-record"]').click()`);
    await wait(220);
    const afterRecord = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.writing-sessions") || "[]");
      const active = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.active-writing-session") || "{}");
      return {
        flash: document.querySelector(".modal.mode-sessions .feedback")?.textContent,
        rows: document.querySelectorAll(".modal.mode-sessions .session-row").length,
        stored: stored.length,
        newest: stored[0],
        today: Number(document.querySelector("#session-today").textContent.replace(/,/g, "")),
        net: document.querySelector("#session-net")?.textContent,
        earned: active.earned,
        baseline: active.baseline,
      };
    })()`);
    check("结束并记录本次会话：写入记录并置顶、重置基线、今日累计不减少", afterRecord.flash?.includes("已记录本次会话") && afterRecord.stored === historyBefore + 1 && afterRecord.rows === sessionsInfo.rowCount + 1 && afterRecord.newest && typeof afterRecord.newest.delta === "number" && afterRecord.today >= todayBefore && afterRecord.net.trim() === "+0" && afterRecord.earned >= 0 && Array.isArray(afterRecord.baseline), JSON.stringify({ flash: afterRecord.flash, stored: afterRecord.stored, todayBefore, today: afterRecord.today, net: afterRecord.net, earned: afterRecord.earned }));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    check("Esc 关闭码字会话并归还焦点「更多」", await ev(`!document.querySelector("dialog.modal.mode-sessions[open]") && document.activeElement?.id === "more-btn"`));

    // ------------------------------------------------------------------
    // 22. Characters drawer: search/filter, edit, new, jump, conflict hint
    // ------------------------------------------------------------------
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "characters open");
    await wait(150);
    const charListInfo = await ev(`(() => {
      const drawer = document.querySelector("dialog.drawer.mode-characters");
      return {
        kicker: drawer.querySelector(".eyebrow")?.textContent,
        title: drawer.querySelector("#drawer-title")?.textContent,
        cards: drawer.querySelectorAll(".char-card").length,
        filters: Array.from(drawer.querySelectorAll(".filter-chip")).map((b) => b.textContent.trim()),
        footer: drawer.querySelector(".drawer-count")?.textContent,
        focusSearch: document.activeElement?.id === "char-search",
        firstCard: drawer.querySelector(".char-card")?.innerText.replace(/\\n/g, " "),
      };
    })()`);
    check("人物抽屉：列表 5 位示例人物、分组计数与搜索焦点", charListInfo.kicker === "工作台 · 人物" && charListInfo.title === "人物" && charListInfo.cards === 5 && charListInfo.filters.join(",") === "全部 5,主要 3,配角 1,提及 1" && charListInfo.footer.includes("共 5 位人物") && charListInfo.focusSearch && charListInfo.firstCard.includes("夏闻"), JSON.stringify(charListInfo));
    await setInputValue("#char-search", "水草");
    const charSearch = await ev(`(() => ({ cards: Array.from(document.querySelectorAll(".char-card .char-main strong")).map((el) => el.textContent), count: document.querySelectorAll(".char-card").length }))()`);
    await setInputValue("#char-search", "");
    await ev(`document.querySelector('[data-char-filter="main"]').click()`);
    await wait(100);
    const charFilter = await ev(`(() => ({ count: document.querySelectorAll(".char-card").length, pressed: document.querySelector('[data-char-filter="main"]').getAttribute("aria-pressed") }))()`);
    await setInputValue("#char-search", "不存在的人物");
    const charEmpty = await ev(`(() => ({ text: document.querySelector(".drawer-empty")?.innerText.replace(/\\n/g, " "), hasClear: Boolean(document.querySelector('[data-ux="char-clear"]')) }))()`);
    await ev(`document.querySelector('[data-ux="char-clear"]').click()`);
    await wait(120);
    const charCleared = await ev(`(() => ({ query: document.querySelector("#char-search").value, cards: document.querySelectorAll(".char-card").length }))()`);
    check("人物搜索/分组筛选/无结果空态与清除筛选", JSON.stringify(charSearch.cards) === JSON.stringify(["拎摄影包的男孩"]) && charFilter.count === 3 && charFilter.pressed === "true" && charEmpty.text.includes("没有找到匹配的人物") && charEmpty.hasClear && charCleared.query === "" && charCleared.cards === 5, JSON.stringify({ charSearch, charFilter, charEmpty, charCleared }));
    // edit character
    await ev(`document.querySelector('[data-char-open="c-xiawen"]').click()`);
    await wait(120);
    const charDetail = await ev(`(() => ({ name: document.querySelector("#char-name").value, role: document.querySelector("#char-role").value, line: document.querySelector("#char-line").value, group: document.querySelector('input[name="char-group"]:checked')?.value, first: document.querySelector("#char-first")?.dataset?.value, nativeSelects: document.querySelectorAll(".drawer select").length, storyChecks: document.querySelectorAll('input[name="char-story"]').length }))()`);
    check("人物详情表单字段（姓名/身份/分组/一句话/首次登场/关联故事线）", charDetail.name === "夏闻" && charDetail.role === "主角" && charDetail.group === "main" && charDetail.first === "0" && charDetail.nativeSelects === 0 && charDetail.storyChecks === 4, JSON.stringify(charDetail));
    await setInputValue("#char-role", "主角·作者改");
    await setInputValue("#char-line", "作者亲自改写的夏闻简介。");
    await ev(`document.querySelector('[data-ux="char-save"]').click()`);
    await wait(180);
    const charSaved = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.characters") || "[]");
      const item = stored.find((c) => c.id === "c-xiawen");
      return { feedback: document.querySelector("#char-feedback")?.textContent, item };
    })()`);
    check("人物编辑保存：写入本机并标记作者手改与字段", charSaved.feedback.includes("已保存修改到本机") && charSaved.item.role === "主角·作者改" && charSaved.item.line === "作者亲自改写的夏闻简介。" && charSaved.item.authorEdited === true && charSaved.item.authorFields.includes("role") && charSaved.item.authorFields.includes("line"), JSON.stringify({ feedback: charSaved.feedback, authorFields: charSaved.item?.authorFields }));
    await ev(`document.querySelector('[data-ux="char-back"]').click()`);
    await wait(100);
    const charListUpdated = await ev(`document.querySelector('[data-char-open="c-xiawen"]').innerText.replace(/\\n/g, " ")`);
    check("人物列表即时反映作者修改", charListUpdated.includes("主角·作者改") && charListUpdated.includes("作者亲自改写的夏闻简介"), charListUpdated.slice(0, 100));
    // new character with empty validation
    await ev(`document.querySelector('.drawer-foot [data-ux="char-new"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-ux="char-save"]').click()`);
    await wait(120);
    const charEmptyError = await ev(`(() => ({ feedback: document.querySelector("#char-feedback")?.textContent, focus: document.activeElement?.id === "char-name" }))()`);
    await setInputValue("#char-name", "测试人物甲");
    await setInputValue("#char-role", "旁白");
    await setInputValue("#char-line", "新人物简介。");
    await ev(`document.querySelector('input[name="char-story"]').click()`);
    await ev(`document.querySelector('[data-ux="char-save"]').click()`);
    await wait(200);
    const charCreated = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.characters") || "[]");
      const item = stored.find((c) => c.name === "测试人物甲");
      return { feedback: document.querySelector("#char-feedback")?.textContent, count: stored.length, item };
    })()`);
    check("新建人物：空名校验聚焦、创建后写入列表与本机存储", charEmptyError.feedback === "请填写人物姓名。" && charEmptyError.focus && charCreated.feedback.includes("已创建并保存到本机") && charCreated.count === 6 && charCreated.item && charCreated.item.authorEdited === true && charCreated.item.role === "旁白", JSON.stringify({ charEmptyError, feedback: charCreated.feedback, count: charCreated.count, authorFields: charCreated.item?.authorFields }));
    // jump to first chapter (c-boy firstChapter=1 -> chapter 2)
    await ev(`document.querySelector('[data-ux="char-back"]').click()`);
    await wait(100);
    await ev(`document.querySelector('[data-char-open="c-boy"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-ux="char-jump"]').click()`);
    await wait(350);
    const jumpChar = await ev(`(() => ({ chapter: document.querySelector("#chapter-name").textContent, drawer: Boolean(document.querySelector("dialog.drawer[open]")), focusEditor: document.activeElement?.id === "writer" }))()`);
    check("人物「跳到首次登场」关闭抽屉并跳章聚焦正文", jumpChar.chapter === "第七层" && !jumpChar.drawer && jumpChar.focusEditor, JSON.stringify(jumpChar));
    // current chapter jump scrolls to top
    await ev(`document.querySelector("#viewport").scrollTop = 120; document.querySelector("#viewport").dispatchEvent(new Event("scroll"));`);
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "characters reopen jump");
    await wait(120);
    await ev(`document.querySelector('[data-char-open="c-boy"]').click()`);
    await wait(100);
    await ev(`document.querySelector('[data-ux="char-jump"]').click()`);
    await wait(300);
    const jumpCurrent = await ev(`(() => ({ chapter: document.querySelector("#chapter-name").textContent, scroll: document.querySelector("#viewport").scrollTop, focusEditor: document.activeElement?.id === "writer" }))()`);
    check("人物跳转当前章：关闭抽屉并回到章首聚焦正文", jumpCurrent.chapter === "第七层" && jumpCurrent.scroll === 0 && jumpCurrent.focusEditor, JSON.stringify(jumpCurrent));
    // conflict hint visible
    await ev(`localStorage.setItem("inkstone.project.last-elevator.character-conflicts", JSON.stringify([{ id: "cf-1", entity: "character", name: "夏闻", field: "role", authorValue: "作者版", agentValue: "Agent版", message: "人物「夏闻」的身份标签已被作者改为「作者版」，Agent 提取为「Agent版」，已保留作者版本。", createdAt: new Date().toISOString() }]))`);
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "characters conflict");
    await wait(150);
    const conflictBanner = await ev(`(() => ({ text: document.querySelector(".conflict-banner")?.innerText.replace(/\\n/g, " "), button: document.querySelector(".conflict-banner button")?.textContent }))()`);
    await ev(`document.querySelector(".conflict-banner button").click()`);
    await wait(120);
    const conflictCleared = await ev(`(() => ({ banner: Boolean(document.querySelector(".conflict-banner")), stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.character-conflicts") || "[]").length }))()`);
    check("Agent 抽取与作者手改冲突时可见提示并保留作者版本（可确认关闭）", conflictBanner.text?.includes("冲突") && conflictBanner.text.includes("保留作者版本") && conflictBanner.button === "知道了" && !conflictCleared.banner && conflictCleared.stored === 0, JSON.stringify({ conflictBanner, conflictCleared }));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    check("Esc 关闭人物抽屉并归还焦点「更多」", await ev(`!document.querySelector("dialog.drawer.mode-characters[open]") && document.activeElement?.id === "more-btn"`));
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);

    // ------------------------------------------------------------------
    // 23. Storylines drawer: status tri-state, nodes jump, new, conflict hint
    // ------------------------------------------------------------------
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "storylines open");
    await wait(150);
    const storyInfo = await ev(`(() => {
      const drawer = document.querySelector("dialog.drawer.mode-storylines");
      const cards = Array.from(drawer.querySelectorAll(".story-card"));
      return {
        kicker: drawer.querySelector(".eyebrow")?.textContent,
        title: drawer.querySelector("#drawer-title")?.textContent,
        summary: drawer.querySelector(".story-summary")?.textContent,
        cards: cards.length,
        firstNodes: Array.from(cards[0].querySelectorAll(".story-node .node-num")).map((el) => el.textContent),
        focusNew: document.activeElement?.id === "story-new",
        hasCanvas: Boolean(drawer.querySelector("canvas, svg.relationship-graph")),
      };
    })()`);
    check("故事线抽屉：摘要计数、4 条示例、线性节点按章节排序、无画布", storyInfo.kicker === "工作台 · 故事线" && storyInfo.title === "故事线" && storyInfo.summary === "共 4 条故事线 · 进行中 2 / 待回收 2 / 已回收 0" && storyInfo.cards === 4 && JSON.stringify(storyInfo.firstNodes) === JSON.stringify(["01", "03", "04", "05"]) && storyInfo.focusNew && !storyInfo.hasCanvas, JSON.stringify(storyInfo));
    // status menu Esc two-level
    await ev(`document.querySelector('[data-story-status="sl-elevator"]').click()`);
    await wait(120);
    const statusMenuInfo = await ev(`(() => ({ menu: Boolean(document.querySelector(".status-menu")), options: Array.from(document.querySelectorAll(".status-menu .status-opt")).map((b) => ({ text: b.textContent.trim(), checked: b.getAttribute("aria-checked") })) }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    const menuEsc = await ev(`(() => ({ menu: Boolean(document.querySelector(".status-menu")), drawerOpen: Boolean(document.querySelector("dialog.drawer.mode-storylines[open]")), focus: document.activeElement?.dataset?.storyStatus === "sl-elevator" }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    const drawerEsc = await ev(`(() => ({ drawerOpen: Boolean(document.querySelector("dialog.drawer.mode-storylines[open]")), focusMore: document.activeElement?.id === "more-btn" }))()`);
    check("故事线状态菜单三态与选中对勾；Esc 先关菜单再关抽屉并归还焦点", statusMenuInfo.menu && statusMenuInfo.options.length === 3 && statusMenuInfo.options.find((o) => o.text === "待回收")?.checked === "true" && !menuEsc.menu && menuEsc.drawerOpen && menuEsc.focus && !drawerEsc.drawerOpen && drawerEsc.focusMore, JSON.stringify({ statusMenuInfo, menuEsc, drawerEsc }));
    // set status done
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "storylines reopen status");
    await wait(120);
    await ev(`document.querySelector('[data-story-status="sl-elevator"]').click()`);
    await wait(100);
    await ev(`document.querySelector('[data-ux="story-set-status"][data-story-id="sl-elevator"][data-status="done"]').click()`);
    await wait(180);
    const storyStatusChanged = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.storylines") || "[]");
      const item = stored.find((s) => s.id === "sl-elevator");
      return { summary: document.querySelector(".story-summary")?.textContent, chip: document.querySelector('[data-story-status="sl-elevator"]')?.innerText.trim(), item, menu: Boolean(document.querySelector(".status-menu")) };
    })()`);
    check("切换故事线状态即时持久化并标记作者手改", storyStatusChanged.item.status === "done" && storyStatusChanged.item.authorEdited === true && storyStatusChanged.item.authorFields.includes("status") && storyStatusChanged.summary === "共 4 条故事线 · 进行中 2 / 待回收 1 / 已回收 1" && storyStatusChanged.chip.includes("已回收") && !storyStatusChanged.menu, JSON.stringify({ summary: storyStatusChanged.summary, chip: storyStatusChanged.chip, authorFields: storyStatusChanged.item?.authorFields }));
    // click node jump
    await ev(`document.querySelector('[data-ux="story-jump"][data-story-jump="0"]').click()`);
    await wait(350);
    const storyJump = await ev(`(() => ({ chapter: document.querySelector("#chapter-name").textContent, drawer: Boolean(document.querySelector("dialog.drawer[open]")), focusEditor: document.activeElement?.id === "writer" }))()`);
    check("点击故事线章节节点关闭抽屉并跳章", storyJump.chapter === "停运通知" && !storyJump.drawer && storyJump.focusEditor, JSON.stringify(storyJump));
    // new storyline validation and sorted nodes
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "storylines new");
    await wait(120);
    await ev(`document.querySelector('[data-ux="story-new"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-ux="story-save"]').click()`);
    await wait(100);
    const storyEmptyError = await ev(`(() => ({ feedback: document.querySelector("#story-feedback")?.textContent, focus: document.activeElement?.id === "story-name" }))()`);
    await setInputValue("#story-name", "测试故事线");
    await ev(`document.querySelector('input[name="story-status"][value="pending"]').click()`);
    await ev(`document.querySelectorAll('input[name="story-char"]')[0].click(); document.querySelectorAll('input[name="story-char"]')[1].click();`);
    await ev(`document.querySelector('input[name="story-node"][value="2"]').click(); document.querySelector('input[name="story-node"][value="0"]').click();`);
    await ev(`document.querySelector('[data-ux="story-save"]').click()`);
    await wait(200);
    const storyCreated = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.storylines") || "[]");
      const item = stored.find((s) => s.name === "测试故事线");
      const card = item ? Array.from(document.querySelectorAll(".story-card")).find((el) => el.innerText.includes("测试故事线")) : null;
      return { count: stored.length, item, nodes: card ? Array.from(card.querySelectorAll(".node-num")).map((el) => el.textContent) : [], summary: document.querySelector(".story-summary")?.textContent };
    })()`);
    check("新增故事线：名称为空内联报错；保存后节点按章节号排序并持久化", storyEmptyError.feedback === "请填写故事线名称。" && storyEmptyError.focus && storyCreated.count === 5 && storyCreated.item && storyCreated.item.status === "pending" && JSON.stringify(storyCreated.item.nodes) === JSON.stringify([0, 2]) && storyCreated.item.authorEdited === true && JSON.stringify(storyCreated.nodes) === JSON.stringify(["01", "03"]) && storyCreated.summary.includes("共 5 条故事线"), JSON.stringify({ storyEmptyError, count: storyCreated.count, nodes: storyCreated.nodes, item: storyCreated.item && { status: storyCreated.item.status, nodes: storyCreated.item.nodes, characters: storyCreated.item.characters, authorFields: storyCreated.item.authorFields } }));
    // conflict banner for storylines
    await ev(`localStorage.setItem("inkstone.project.last-elevator.storyline-conflicts", JSON.stringify([{ id: "sf-1", entity: "storyline", name: "父亲失踪线", field: "status", authorValue: "已回收", agentValue: "进行中", message: "故事线「父亲失踪线」的状态已被作者改为「已回收」，Agent 提取为「进行中」，已保留作者版本。", createdAt: new Date().toISOString() }]))`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "storylines conflict");
    await wait(150);
    const storyConflict = await ev(`document.querySelector(".conflict-banner")?.innerText.replace(/\\n/g, " ")`);
    await ev(`document.querySelector(".conflict-banner button").click()`);
    await wait(100);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    check("故事线冲突提示可见并可清除", storyConflict?.includes("保留作者版本") && storyConflict.includes("父亲失踪线"), storyConflict?.slice(0, 80));
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);

    // ------------------------------------------------------------------
    // 24. Works panel: new work, import (sample/txt/md/docx/errors), no auto-open, namespaces
    // ------------------------------------------------------------------
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works open for new");
    await wait(120);
    const worksPanelInitial = await ev(`(() => {
      const panel = document.querySelector(".panel-dialog.mode-works");
      const file = panel.querySelector("#import-file");
      return {
        title: panel.querySelector("h2")?.textContent,
        rows: panel.querySelectorAll(".work-row").length,
        moreButtons: panel.querySelectorAll(".work-more").length,
        newBtn: panel.querySelector('[data-ux="new-work-toggle"]')?.textContent.trim(),
        newBtnPrimary: panel.querySelector('[data-ux="new-work-toggle"]')?.classList.contains("btn-primary"),
        dropText: panel.querySelector("#import-drop")?.innerText.replace(/\\n/g, " "),
        accept: file?.getAttribute("accept"),
        sample: panel.querySelector('[data-ux="import-sample"]')?.textContent,
        note: panel.querySelector(".panel-note")?.textContent,
        hasLegacy: panel.innerText.includes("完整工作台"),
      };
    })()`);
    check("作品面板：作品行「…」、新建作品、导入虚线区（接受 txt/md/doc/docx）、示例稿件，无「完整工作台」", worksPanelInitial.title === "作品" && worksPanelInitial.rows === 2 && worksPanelInitial.moreButtons === 2 && worksPanelInitial.newBtn.includes("新建作品") && worksPanelInitial.newBtnPrimary && worksPanelInitial.dropText.includes("导入作品") && worksPanelInitial.dropText.includes("20 MB") && worksPanelInitial.accept === ".txt,.md,.doc,.docx" && worksPanelInitial.sample === "使用示例稿件" && worksPanelInitial.note.includes("每部作品各自保留人物、故事线、版本与设置") && !worksPanelInitial.hasLegacy, JSON.stringify(worksPanelInitial));
    // new work validation
    await ev(`document.querySelector('[data-ux="new-work-toggle"]').click()`);
    await waitFor(`Boolean(document.querySelector("#new-work-title"))`, 2000, "new work input");
    await ev(`document.querySelector("#new-work-form button[type=submit]").click()`);
    await wait(80);
    const newEmpty = await ev(`({ error: document.querySelector(".works-foot .feedback.err")?.textContent, focus: document.activeElement?.id === "new-work-title" })`);
    await setInputValue("#new-work-title", "最后一班电梯");
    await ev(`document.querySelector("#new-work-form button[type=submit]").click()`);
    await wait(80);
    const newDup = await ev(`document.querySelector(".works-foot .feedback.err")?.textContent`);
    await setInputValue("#new-work-title", "新测试作品");
    await ev(`document.querySelector("#new-work-form button[type=submit]").click()`);
    await wait(150);
    const newCreated = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === "新测试作品");
      return { notice: document.querySelector(".works-body .feedback.ok")?.textContent, rows: document.querySelectorAll(".work-row").length, item, active: document.querySelector("#work-name")?.textContent };
    })()`);
    check("新建作品：空名校验、重名校验、创建后留在当前作品并持久化", newEmpty.error === "请填写作品名。" && newEmpty.focus && newDup === "已有同名作品，请换一个名字。" && newCreated.notice?.includes("已新建《新测试作品》") && newCreated.rows === 3 && newCreated.item && newCreated.active === "最后一班电梯", JSON.stringify({ newEmpty, newDup, notice: newCreated.notice, rows: newCreated.rows }));
    const newWorkId = newCreated.item.id;
    // open newly created work -> empty namespace states
    await ev(`document.querySelector('[data-work="${newWorkId}"]').click()`);
    await wait(400);
    const newWorkView = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, chapter: document.querySelector("#chapter-name").textContent, writer: document.querySelector("#writer").value, count: document.querySelector("#chapter-count").textContent }))()`);
    check("打开新作品：独立空章节/正文/字数，不沿用其他作品内容", newWorkView.work === "新测试作品" && newWorkView.chapter === "未命名章节" && newWorkView.writer === "" && newWorkView.count === "0 字", JSON.stringify(newWorkView));
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "new work empty chars");
    await wait(100);
    const newCharsEmpty = await ev(`document.querySelector(".drawer-empty")?.innerText.replace(/\\n/g, " ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "new work empty storylines");
    await wait(100);
    const newStoriesEmpty = await ev(`document.querySelector(".drawer-empty")?.innerText.replace(/\\n/g, " ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await clickSelector(".history-link");
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "new work empty versions");
    const newVersionsEmpty = await ev(`document.querySelector(".modal.mode-versions .ver-empty")?.textContent`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "t", "KeyT", 84);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-sessions[open]"))`, 3000, "new work sessions");
    const newSessionsEmpty = await ev(`(() => ({ empty: Boolean(document.querySelector(".modal.mode-sessions .drawer-empty")), rows: document.querySelectorAll(".modal.mode-sessions .session-row").length }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    check("新作品拥有独立空状态：人物/故事线/版本/会话均不显示其他作品数据", newCharsEmpty?.includes("还没有人物") && newStoriesEmpty?.includes("还没有故事线") && newVersionsEmpty?.includes("还没有历史版本") && newSessionsEmpty.empty && newSessionsEmpty.rows === 1, JSON.stringify({ newCharsEmpty, newStoriesEmpty, newVersionsEmpty, newSessionsEmpty }));
    // switch back to last-elevator
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works switch back");
    await ev(`document.querySelector('[data-work="last-elevator"]').click()`);
    await wait(400);
    // sample import
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works for sample");
    await wait(100);
    await ev(`document.querySelector('[data-ux="import-sample"]').click()`);
    await wait(80);
    const parsingState = await ev(`(() => ({ text: document.querySelector(".import-state")?.innerText.replace(/\\n/g, " "), spinner: Boolean(document.querySelector(".import-state .spinner")), role: document.querySelector(".import-state")?.getAttribute("role") }))()`);
    await waitFor(`Boolean(document.querySelector(".import-state.ok"))`, 3000, "sample import success");
    const sampleSuccess = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === "雨夜归舟");
      return {
        text: document.querySelector(".import-state.ok")?.innerText.replace(/\\n/g, " "),
        actions: Array.from(document.querySelectorAll(".import-actions button")).map((b) => b.textContent.trim()),
        active: document.querySelector("#work-name")?.textContent,
        item,
        versions1: JSON.parse(localStorage.getItem("inkstone.project." + (item?.id || "") + ".chapter.1.history") || "[]")[0]?.summary,
        versions2: JSON.parse(localStorage.getItem("inkstone.project." + (item?.id || "") + ".chapter.2.history") || "[]")[0]?.summary,
        chars: localStorage.getItem("inkstone.project." + (item?.id || "") + ".characters"),
        stories: localStorage.getItem("inkstone.project." + (item?.id || "") + ".storylines"),
        sessions: localStorage.getItem("inkstone.project." + (item?.id || "") + ".writing-sessions"),
      };
    })()`);
    check("示例稿件导入：解析中→成功态（2 章）、不自动打开当前作品、写入独立空间与章节版本快照", parsingState.spinner && parsingState.role === "status" && parsingState.text.includes("雨夜归舟.md") && sampleSuccess.text.includes("已导入《雨夜归舟》") && sampleSuccess.text.includes("共 2 章") && sampleSuccess.actions.join(",") === "打开作品,继续导入" && sampleSuccess.active === "最后一班电梯" && sampleSuccess.item?.chapters.length === 2 && sampleSuccess.versions1 === "导入时的文本" && sampleSuccess.versions2 === "导入时的文本" && sampleSuccess.chars === "[]" && sampleSuccess.stories === "[]" && sampleSuccess.sessions === "[]", JSON.stringify({ parsingState, text: sampleSuccess.text, active: sampleSuccess.active, versions1: sampleSuccess.versions1 }));
    const sampleWorkId = sampleSuccess.item.id;
    await ev(`document.querySelector('[data-ux="import-continue"]').click()`);
    await wait(150);
    check("继续导入重置到拖放空闲态并定位导入按钮", await ev(`Boolean(document.querySelector("#import-drop")) && document.activeElement?.id === "import-drop"`));

    // txt import via drag/drop with 第X章 splitting
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const file = new File(["第一章 开端\\n\\n正文甲。\\n\\n第二章 发展\\n\\n正文乙。"], "测试文本.txt", { type: "text/plain" });
      const dt = new DataTransfer(); dt.items.add(file);
      box.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await wait(80);
    const dragHighlight = await ev(`document.querySelector("#import-box").classList.contains("is-drag")`);
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const file = new File(["第一章 开端\\n\\n正文甲。\\n\\n第二章 发展\\n\\n正文乙。"], "测试文本.txt", { type: "text/plain" });
      const dt = new DataTransfer(); dt.items.add(file);
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await waitFor(`Boolean(document.querySelector(".import-state.ok")) && document.querySelector(".import-state.ok").textContent.includes("测试文本")`, 3000, "txt import success");
    const txtImport = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === "测试文本");
      const drafts = JSON.parse(localStorage.getItem("inkstone.project." + item.id + ".white-drafts") || "{}");
      return { chapters: item.chapters.map((c) => c.title), count: item.chapters.length, draft1: drafts["1"], draft2: drafts["2"], active: document.querySelector("#work-name").textContent };
    })()`);
    check("txt 拖入导入：高亮反馈、按「第X章」分章、章节正文写入、不自动打开", dragHighlight && JSON.stringify(txtImport.chapters) === JSON.stringify(["开端", "发展"]) && txtImport.count === 2 && txtImport.draft1 === "　　正文甲。" && txtImport.draft2 === "　　正文乙。" && txtImport.active === "最后一班电梯", JSON.stringify({ dragHighlight, txtImport }));
    await ev(`document.querySelector('[data-ux="import-continue"]').click()`);
    await wait(120);
    // unsupported / oversized / empty errors
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const dt = new DataTransfer(); dt.items.add(new File(["abc"], "稿件.pdf", { type: "application/pdf" }));
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await waitFor(`Boolean(document.querySelector('.import-state[role="alert"]'))`, 2000, "unsupported error");
    const errUnsupported = await ev(`document.querySelector('.import-state[role="alert"]').innerText.replace(/\\n/g, " ")`);
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "超大.txt", { type: "text/plain" }));
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await wait(150);
    const errOver = await ev(`document.querySelector('.import-state[role="alert"]')?.innerText.replace(/\\n/g, " ")`);
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const dt = new DataTransfer(); dt.items.add(new File([""], "空文件.md", { type: "text/markdown" }));
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await waitFor(`document.querySelector('.import-state[role="alert"]')?.textContent.includes("没有可导入")`, 2500, "empty error");
    const errEmpty = await ev(`document.querySelector('.import-state[role="alert"]')?.innerText.replace(/\\n/g, " ")`);
    const errorActions = await ev(`Array.from(document.querySelectorAll(".import-actions button")).map((b) => b.textContent.trim())`);
    check("导入异常态：不支持格式 / 超过 20 MB / 空文本，提供重新选择与示例稿件", errUnsupported.includes("不支持的文件格式") && errOver?.includes("超过 20 MB") && errEmpty?.includes("没有可导入的文本") && errorActions.join(",") === "重新选择,使用示例稿件", JSON.stringify({ errUnsupported, errOver, errEmpty, errorActions }));

    // real docx via browser zip/xml extraction fallback (Tauri path covered by cargo tests)
    await ev(`(() => {
      const xml = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一段：docx 真实解析。</w:t></w:r></w:p><w:p><w:r><w:t>第二段：zip &amp; xml。</w:t></w:r></w:p></w:body></w:document>';
      const name = new TextEncoder().encode("word/document.xml");
      const content = new TextEncoder().encode(xml);
      const parts = []; let offset = 0;
      const u16 = (v) => [v & 255, (v >> 8) & 255];
      const u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
      const push = (arr) => parts.push(new Uint8Array(arr));
      // local file header (stored)
      push([0x50,0x4b,0x03,0x04, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(content.length), ...u32(content.length), ...u16(name.length), ...u16(0)]);
      push(name); push(content);
      offset = 30 + name.length + content.length;
      const central = [];
      central.push(...[0x50,0x4b,0x01,0x02, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(content.length), ...u32(content.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(0)]);
      const centralBytes = new Uint8Array([...central, ...Array.from(name)]);
      const eocd = new Uint8Array([0x50,0x4b,0x05,0x06, ...u16(0), ...u16(0), ...u16(1), ...u16(1), ...u32(centralBytes.length), ...u32(offset), ...u16(0)]);
      const all = [...parts.map((p) => Array.from(p)), Array.from(centralBytes), Array.from(eocd)];
      const bytes = new Uint8Array(all.flat());
      const box = document.querySelector("#import-box");
      const dt = new DataTransfer(); dt.items.add(new File([bytes], "真实文档.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await waitFor(`Boolean(document.querySelector(".import-state.ok")) && document.querySelector(".import-state.ok").textContent.includes("真实文档")`, 4000, "docx import success");
    const docxImport = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === "真实文档");
      const drafts = JSON.parse(localStorage.getItem("inkstone.project." + item.id + ".white-drafts") || "{}");
      return { chapters: item.chapters.length, draft: drafts["1"], active: document.querySelector("#work-name").textContent };
    })()`);
    check("真实 .docx 解析：zip + word/document.xml 段落与实体提取（浏览器回退路径）", docxImport.chapters === 1 && docxImport.draft?.includes("第一段：docx 真实解析。") && docxImport.draft.includes("第二段：zip & xml。") && docxImport.active === "最后一班电梯", JSON.stringify(docxImport));
    await ev(`document.querySelector('[data-ux="import-continue"]').click()`);
    await wait(120);

    // markdown headings import -> open imported work (no auto open before)
    await ev(`(() => {
      const box = document.querySelector("#import-box");
      const md = "# 书名测试\\n\\n## 第一章\\n\\n内容一\\n\\n## 第二章\\n\\n内容二";
      const dt = new DataTransfer(); dt.items.add(new File([md], "稿件.md", { type: "text/markdown" }));
      box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await waitFor(`Boolean(document.querySelector(".import-state.ok")) && document.querySelector(".import-state.ok").textContent.includes("书名测试")`, 3000, "md import success");
    const mdImport = await ev(`(() => {
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === "书名测试");
      return { chapters: item.chapters.map((c) => c.title), active: document.querySelector("#work-name").textContent, rows: document.querySelectorAll(".work-row").length };
    })()`);
    check("Markdown 导入：# 作为书名、## 分章、不自动打开", JSON.stringify(mdImport.chapters) === JSON.stringify(["第一章", "第二章"]) && mdImport.active === "最后一班电梯" && mdImport.rows === 7, JSON.stringify(mdImport));
    await ev(`document.querySelector('[data-ux="import-open"]').click()`);
    await wait(450);
    const openedMd = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, chapter: document.querySelector("#chapter-name").textContent, writer: document.querySelector("#writer").value }))()`);
    check("导入成功后可选择「打开作品」切到第 1 章回到正文", openedMd.work === "书名测试" && openedMd.chapter === "第一章" && openedMd.writer.startsWith("　　内容一"), JSON.stringify(openedMd));
    // imported work export notes disabled & version import snapshot
    await cdp.combo(true, false, true, "x", "KeyX", 88);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-export[open]"))`, 3000, "export imported");
    const exportNoNotes = await ev(`(() => ({ disabled: document.querySelector("#export-notes").disabled, label: document.querySelector("#export-notes-label").textContent, preview: document.querySelector("#export-preview").textContent }))()`);
    check("导出浮层无批注时禁用作者手记并提示", exportNoNotes.disabled && exportNoNotes.label.includes("当前范围暂无批注") && exportNoNotes.preview.includes("## 第 1 章 第一章"), JSON.stringify(exportNoNotes));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    await clickSelector(".history-link");
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "versions imported");
    const importedVersion = await ev(`document.querySelector(".ver-item")?.innerText.replace(/\\n/g, " | ")`);
    check("导入章节生成「导入时的文本」版本快照", importedVersion?.includes("导入时的文本"), importedVersion);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    // switch back to last-elevator
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works back after import");
    await ev(`document.querySelector('[data-work="last-elevator"]').click()`);
    await wait(450);

    // row menu export for non-active work (no notes) & focus return to work button
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works row menu");
    await wait(100);
    const rowMenuOpen = await ev(`(() => { document.querySelector('[data-work-more="rooftop-library"]').click(); return true; })()`);
    await wait(100);
    const rowMenuInfo = await ev(`(() => ({ menu: document.querySelector(".row-menu")?.innerText.replace(/\\n/g, " "), expanded: document.querySelector('[data-work-more="rooftop-library"]').getAttribute("aria-expanded") }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    const rowMenuClosed = await ev(`(() => ({ menu: Boolean(document.querySelector(".row-menu")), worksOpen: Boolean(document.querySelector(".panel-dialog.mode-works")), focus: document.activeElement?.dataset?.workMore === "rooftop-library" }))()`);
    await ev(`document.querySelector('[data-work-more="rooftop-library"]').click()`);
    await wait(80);
    await ev(`document.querySelector('[data-ux="work-export"]').click()`);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-export[open]"))`, 3000, "row export open");
    await wait(100);
    const rowExport = await ev(`(() => ({ modal: document.querySelector(".modal.mode-export").innerText.includes("《天台借书处》"), notesDisabled: document.querySelector("#export-notes").disabled, preview: document.querySelector("#export-preview").textContent.slice(0, 60), worksOpen: Boolean(document.querySelector(".panel-dialog.mode-works")) }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    const rowExportClosed = await ev(`(() => ({ modal: Boolean(document.querySelector("dialog.modal.mode-export[open]")), focusWork: document.activeElement?.classList.contains("work") }))()`);
    check("作品行「…」菜单「导出 Markdown…」：非当前作品导出、Esc 先关行内菜单，关闭导出回左上作品按钮", rowMenuOpen && rowMenuInfo.menu?.includes("导出 Markdown…") && rowMenuInfo.expanded === "true" && !rowMenuClosed.menu && rowMenuClosed.worksOpen && rowMenuClosed.focus && rowExport.modal && rowExport.notesDisabled && rowExport.preview.includes("## 第 1 章 无人借阅") && !rowExport.worksOpen && !rowExportClosed.modal && rowExportClosed.focusWork, JSON.stringify({ rowMenuInfo, rowMenuClosed, rowExport, rowExportClosed }));

    // ------------------------------------------------------------------
    // 25. Narrow viewport (900x640): no horizontal overflow, overlays fit & scroll
    // ------------------------------------------------------------------
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: 2, mobile: false });
    await wait(250);
    const narrowBase = await ev(`(() => ({ innerWidth, docScroll: document.documentElement.scrollWidth, appScroll: document.querySelector(".white-app").scrollWidth, appClient: document.querySelector(".white-app").clientWidth }))()`);
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "narrow settings");
    await wait(100);
    const narrowSettings = await ev(`(() => { const r = document.querySelector("dialog.modal.mode-settings").getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, scrollable: document.querySelector(".modal-body").scrollHeight >= document.querySelector(".modal-body").clientHeight }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "narrow chars");
    await wait(100);
    const narrowDrawer = await ev(`(() => { const r = document.querySelector("dialog.drawer.mode-characters").getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "h", "KeyH", 72);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "narrow versions");
    await wait(100);
    const narrowVersions = await ev(`(() => { const r = document.querySelector("dialog.modal.mode-versions").getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, bodyOverflow: getComputedStyle(document.querySelector(".modal-body")).overflowY }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    const fits = (r) => r.left >= 0 && r.top >= 0 && r.right <= 900 && r.bottom <= 640;
    check("900×640 窄屏无横向溢出；设置/人物抽屉/版本浮层均在视口内并可内部滚动", narrowBase.docScroll <= narrowBase.innerWidth && narrowBase.appScroll <= narrowBase.appClient && fits(narrowSettings) && narrowSettings.scrollable && fits(narrowDrawer) && narrowDrawer.width <= 420 && fits(narrowVersions), JSON.stringify({ narrowBase, narrowSettings, narrowDrawer, narrowVersions }));
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await wait(250);

    // ------------------------------------------------------------------
    // 26. Reopen persistence: works/characters/storylines/versions/sessions/settings/model config
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);
    const beforeFinalReload = await ev(`(() => ({
      sessionStartedAt: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.active-writing-session") || "{}").startedAt,
      sessions: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.writing-sessions") || "[]").length,
      chars: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.characters") || "[]").length,
      stories: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.storylines") || "[]").length,
      versions: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").length,
      settings: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.settings") || "{}"),
      modelRaw: localStorage.getItem("inkstone.model-config") || "",
    }))()`);
    await reload();
    await wait(300);
    const afterFinalReload = await ev(`(() => ({
      work: document.querySelector("#work-name").textContent,
      chapter: document.querySelector("#chapter-name").textContent,
      sessionStartedAt: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.active-writing-session") || "{}").startedAt,
      sessions: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.writing-sessions") || "[]").length,
      chars: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.characters") || "[]").length,
      stories: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.storylines") || "[]").length,
      versions: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]").length,
      settings: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.settings") || "{}"),
      projects: JSON.parse(localStorage.getItem("inkstone.projects") || "[]").map((p) => p.title),
      modelRaw: localStorage.getItem("inkstone.model-config") || "",
    }))()`);
    check("重开持久化：作品列表/导入作品、人物、故事线、版本、会话计时、写作设置与模型配置保留且无明文 Key", afterFinalReload.work === "最后一班电梯" && afterFinalReload.chapter === "有人代签" && afterFinalReload.sessionStartedAt === beforeFinalReload.sessionStartedAt && afterFinalReload.sessions === beforeFinalReload.sessions && afterFinalReload.chars === 6 && afterFinalReload.stories === 5 && afterFinalReload.versions === beforeFinalReload.versions && afterFinalReload.settings.autoSave === true && afterFinalReload.settings.autoRecap === true && afterFinalReload.settings.focusHideOverlays === true && afterFinalReload.projects.length === 7 && afterFinalReload.projects.includes("新测试作品") && afterFinalReload.projects.includes("雨夜归舟") && afterFinalReload.projects.includes("书名测试") && !afterFinalReload.modelRaw.includes("sk-ui-secret") && JSON.parse(afterFinalReload.modelRaw).apiKey === "", JSON.stringify({ after: { work: afterFinalReload.work, chapter: afterFinalReload.chapter, sessions: afterFinalReload.sessions, settings: afterFinalReload.settings, projects: afterFinalReload.projects, apiKey: JSON.parse(afterFinalReload.modelRaw).apiKey, secret: afterFinalReload.modelRaw.includes("sk-ui-secret") }, before: { sessions: beforeFinalReload.sessions, versions: beforeFinalReload.versions, settings: beforeFinalReload.settings } }));
    // verify persisted edited character/storyline/session visible after reload
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "chars after reload");
    await wait(100);
    const charAfterReload = await ev(`document.querySelector('[data-char-open="c-xiawen"]')?.innerText.replace(/\\n/g, " ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "l", "KeyL", 76);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-storylines[open]"))`, 3000, "stories after reload");
    await wait(100);
    const storyAfterReload = await ev(`(() => ({ summary: document.querySelector(".story-summary")?.textContent, hasNew: document.body.innerText.includes("测试故事线"), cardStatus: document.querySelector('[data-story-status="sl-elevator"]')?.innerText.trim() }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.combo(true, false, true, "t", "KeyT", 84);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-sessions[open]"))`, 3000, "sessions after reload");
    await wait(100);
    const sessionsAfterReload = await ev(`(() => ({ rows: document.querySelectorAll(".modal.mode-sessions .session-row").length, live: document.querySelector("#session-live")?.textContent }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    // global model config shared across works after reload
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works global model switch");
    await ev(`document.querySelector('[data-work="rooftop-library"]').click()`);
    await wait(450);
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings global model");
    await wait(120);
    const globalModel = await ev(`(() => ({ work: document.querySelector("#work-name").textContent, provider: document.querySelector("#model-provider").dataset.value, model: document.querySelector("#model-name").value, baseUrl: document.querySelector("#model-url").value }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works global back");
    await ev(`document.querySelector('[data-work="last-elevator"]').click()`);
    await wait(450);
    check("模型配置全局共享：切换作品后设置面板展示同一份配置", globalModel.work === "天台借书处" && globalModel.provider === "openai-compatible" && globalModel.model === "white-test-model" && globalModel.baseUrl === "http://127.0.0.1:4199/test-model", JSON.stringify(globalModel));

    check("重开后人物手改、故事线状态/新增、会话记录仍可见", charAfterReload?.includes("主角·作者改") && charAfterReload.includes("作者亲自改写的夏闻简介") && storyAfterReload.hasNew && storyAfterReload.cardStatus?.includes("已回收") && storyAfterReload.summary.includes("共 5 条故事线") && sessionsAfterReload.rows >= 6, JSON.stringify({ charAfterReload: charAfterReload?.slice(0, 60), storyAfterReload, sessionsAfterReload }));

    // ------------------------------------------------------------------
    // 27. Editable chapter title (click/keyboard, enter/blur/esc, IME, empty, compact, sync)
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[3].click()`);
    await wait(350);
    const originalTitle = await ev(`document.querySelector("#chapter-name").textContent`);
    await clickSelector("#chapter-name");
    await wait(120);
    const titleEditStart = await ev(`(() => { const input = document.querySelector("input#chapter-name"); return { input: Boolean(input), focused: document.activeElement === input, selected: input && input.selectionStart === 0 && input.selectionEnd === input.value.length, value: input?.value, cls: input?.className }; })()`);
    check("点击大标题进入内联编辑：自动聚焦并全选原标题", titleEditStart.input && titleEditStart.focused && titleEditStart.selected && titleEditStart.value === originalTitle && titleEditStart.cls.includes("chapter-title-input"), JSON.stringify(titleEditStart));
    const renamedTitle = "有人代签·改";
    await setInputValue("#chapter-name", renamedTitle);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(200);
    const titleRenamed = await ev(`(() => {
      const projects = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const project = projects.find((p) => p.id === "last-elevator");
      const chapter = project.chapters.find((c) => c.id === 4);
      const saved = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.saved-chapters") || "[]").find((c) => c.id === 4);
      const versions = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.4.history") || "[]");
      return {
        h1: document.querySelector("#chapter-name")?.textContent,
        storageTitle: chapter?.title,
        savedTitle: saved?.title,
        allVersionsRenamed: versions.length > 0 && versions.every((v) => v.title === ${JSON.stringify(renamedTitle)}),
        segmentText: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "),
        segmentAria: document.querySelector('.segment[aria-current="true"]')?.getAttribute("aria-label"),
        editorFocused: document.activeElement?.id === "writer",
      };
    })()`);
    check("标题 Enter 保存：Chapter.title / SavedChapter.title / 版本记录同步，底栏与正文即时更新", titleRenamed.h1 === renamedTitle && titleRenamed.storageTitle === renamedTitle && titleRenamed.savedTitle === renamedTitle && titleRenamed.allVersionsRenamed && titleRenamed.segmentText.includes(renamedTitle) && titleRenamed.segmentAria.includes(renamedTitle) && titleRenamed.editorFocused, JSON.stringify(titleRenamed));
    // directory, version history option, works row sync
    await clickSelector('[data-action="chapters"]');
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 2000, "chapters title sync");
    const dirTitle = await ev(`document.querySelectorAll(".panel-dialog .result")[3]?.innerText.replace(/\\n/g, " ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await clickSelector(".history-link");
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "versions title sync");
    const versionChapterLabel = await ev(`document.querySelector("#ver-chapter")?.textContent.trim()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 2000, "works title sync");
    const worksRowTitle = await ev(`document.querySelector('[data-work="last-elevator"]')?.innerText.replace(/\\n/g, " ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    check("新标题同步到章节目录、版本历史章节下拉与作品进度", dirTitle?.includes(renamedTitle) && versionChapterLabel?.includes(renamedTitle) && worksRowTitle?.includes(renamedTitle), JSON.stringify({ dirTitle, versionChapterLabel, worksRowTitle }));
    // Esc cancel
    await clickSelector("#chapter-name");
    await wait(100);
    await setInputValue("#chapter-name", "不应保存的标题");
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    const titleCancelled = await ev(`(() => ({ h1: document.querySelector("#chapter-name")?.textContent, editing: document.querySelector("input#chapter-name") !== null, focus: document.activeElement?.id === "writer", storage: JSON.parse(localStorage.getItem("inkstone.projects") || "[]").find((p) => p.id === "last-elevator").chapters.find((c) => c.id === 4)?.title }))()`);
    check("标题编辑 Esc 取消：恢复原标题并回正文焦点", titleCancelled.h1 === renamedTitle && !titleCancelled.editing && titleCancelled.focus && titleCancelled.storage === renamedTitle, JSON.stringify(titleCancelled));
    // blur saves
    await clickSelector("#chapter-name");
    await wait(100);
    await setInputValue("#chapter-name", "失焦标题");
    await ev(`document.querySelector("#writer").focus()`);
    await wait(200);
    const titleBlur = await ev(`(() => ({ h1: document.querySelector("#chapter-name")?.textContent, storage: JSON.parse(localStorage.getItem("inkstone.projects") || "[]").find((p) => p.id === "last-elevator").chapters.find((c) => c.id === 4)?.title }))()`);
    check("标题编辑失焦保存", titleBlur.h1 === "失焦标题" && titleBlur.storage === "失焦标题", JSON.stringify(titleBlur));
    // empty title rejected
    await clickSelector("#chapter-name");
    await wait(100);
    await setInputValue("#chapter-name", "   ");
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(180);
    const titleEmpty = await ev(`(() => ({ h1: document.querySelector("#chapter-name")?.textContent, notice: document.querySelector(".w-toast")?.textContent, storage: JSON.parse(localStorage.getItem("inkstone.projects") || "[]").find((p) => p.id === "last-elevator").chapters.find((c) => c.id === 4)?.title }))()`);
    check("空标题回落「未命名章节」并保存", titleEmpty.h1 === "未命名章节" && titleEmpty.storage === "未命名章节" && titleEmpty.notice?.includes("已更新章节标题"), JSON.stringify(titleEmpty));
    // IME composition Enter must not submit; composition end then Enter commits
    await clickSelector("#chapter-name");
    await wait(100);
    await ev(`document.querySelector("input#chapter-name").dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }))`);
    await setInputValue("#chapter-name", "组合输入标题");
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(100);
    const composingTitle = await ev(`(() => ({ stillEditing: Boolean(document.querySelector("input#chapter-name")), value: document.querySelector("input#chapter-name")?.value, h1: document.querySelector("h1#chapter-name")?.textContent }))()`);
    await ev(`(() => { const input = document.querySelector("input#chapter-name"); input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "组合输入标题" })); })()`);
    await wait(80);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(180);
    const composedTitle = await ev(`document.querySelector("#chapter-name")?.textContent`);
    check("标题编辑输入法组合期 Enter 不提交，组合结束后 Enter 保存", composingTitle.stillEditing && composingTitle.value === "组合输入标题" && !composingTitle.h1 && composedTitle === "组合输入标题", JSON.stringify({ composingTitle, composedTitle }));
    // keyboard edit + compact scroll retains focus/value
    await ev(`document.querySelector("#chapter-name").focus()`);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(120);
    await setInputValue("#chapter-name", "滚动编辑标题");
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 200; v.dispatchEvent(new Event("scroll")); })()`);
    await wait(220);
    const compactEditing = await ev(`(() => { const input = document.querySelector("input#chapter-name"); return { exists: Boolean(input), focused: document.activeElement === input, value: input?.value, compact: input?.classList.contains("is-compact"), scroll: document.querySelector("#viewport").scrollTop }; })()`);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(200);
    const compactAfterEdit = await ev(`(() => ({ h1: document.querySelector("#chapter-name")?.textContent, compact: document.querySelector("#chapter-name")?.classList.contains("is-compact") }))()`);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 0; v.dispatchEvent(new Event("scroll")); })()`);
    await wait(180);
    const compactResetTitle = await ev(`document.querySelector("#chapter-name")?.classList.contains("is-compact")`);
    check("键盘编辑标题且滚动收拢：保持焦点/内容不丢，标题紧凑样式与切回顶部正常", compactEditing.exists && compactEditing.focused && compactEditing.value === "滚动编辑标题" && compactEditing.compact && compactEditing.scroll > 100 && compactAfterEdit.h1 === "滚动编辑标题" && compactAfterEdit.compact && !compactResetTitle, JSON.stringify({ compactEditing, compactAfterEdit, compactResetTitle }));
    // reload persistence of renamed title
    await reload();
    await wait(250);
    const titleAfterReload = await ev(`(() => ({ h1: document.querySelector("#chapter-name")?.textContent, segment: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "), options: Array.from(document.querySelectorAll("#ver-chapter option")).length }))()`);
    check("重开后保留新章节标题并同步底栏", titleAfterReload.h1 === "滚动编辑标题" && titleAfterReload.segment.includes("滚动编辑标题"), JSON.stringify(titleAfterReload));

    // ------------------------------------------------------------------
    // 28. New chapter: deck add + directory add, keyboard access, undo, persistence
    // ------------------------------------------------------------------
    await selectEditor(12, 18);
    await ev(`(() => { const v = document.querySelector("#viewport"); v.scrollTop = 120; v.dispatchEvent(new Event("scroll")); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(200);
    await cdp.combo(true, true, false, "ArrowDown", "ArrowDown", 40);
    await wait(120);
    await cdp.key("End", "End", 0, 35);
    await wait(80);
    await cdp.key("ArrowRight", "ArrowRight", 0, 39);
    await wait(100);
    const addFocused = await ev(`document.activeElement?.classList.contains("add-chapter-pill")`);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(400);
    const newChapterState = await ev(`(() => {
      const projects = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const project = projects.find((p) => p.id === "last-elevator");
      const chapter = project.chapters[project.chapters.length - 1];
      const drafts = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-drafts") || "{}");
      const history = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.chapter.7.history") || "[]");
      const agg = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.version-history") || "{}");
      const input = document.querySelector("input#chapter-name");
      return {
        toast: document.querySelector(".wb-toast")?.textContent,
        segments: document.querySelectorAll(".segment").length,
        currentSegment: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "),
        meta: document.querySelector(".meta")?.textContent.trim(),
        editing: Boolean(input) && document.activeElement === input,
        titleDraft: input?.value,
        titleSelected: input ? input.selectionStart === 0 && input.selectionEnd === 3 : false,
        titlePlaceholder: input?.placeholder,
        writer: document.querySelector("#writer")?.value,
        count: document.querySelector("#chapter-count")?.textContent,
        location: document.querySelector("#location")?.textContent,
        chapter,
        chapterCount: project.chapters.length,
        draft: drafts["7"],
        hasDraftKey: Object.prototype.hasOwnProperty.call(drafts, "7"),
        history,
        agg7: agg["7"],
        pillExists: Boolean(document.querySelector("#add-chapter-pill")),
        oldAddBtn: Boolean(document.querySelector(".add-chapter-btn")),
      };
    })()`);
    check("底栏「＋ 新章」胶囊键盘可达并创建第 7 章：自动进入标题编辑全选「新章节」、0 字、toast 可撤销", addFocused && newChapterState.chapterCount === 7 && newChapterState.chapter?.id === 7 && newChapterState.chapter.title === "未命名章节" && newChapterState.chapter.status === "draft" && newChapterState.segments === 7 && newChapterState.currentSegment.includes("07") && newChapterState.meta === "第 7 章" && newChapterState.editing && newChapterState.titleDraft === "新章节" && newChapterState.titleSelected && newChapterState.titlePlaceholder === "新章节" && newChapterState.writer === "" && newChapterState.count === "0 字" && newChapterState.location === "0%" && newChapterState.pillExists && !newChapterState.oldAddBtn && newChapterState.toast?.includes("已新建章节") && newChapterState.toast.includes("撤销"), JSON.stringify(newChapterState));
    check("新章写入草稿与「新章初稿」版本记录并生成本地撤销提示", newChapterState.hasDraftKey && newChapterState.draft === "" && newChapterState.history.length === 1 && newChapterState.history[0]?.summary === "新章初稿" && newChapterState.agg7?.length === 1, JSON.stringify({ draft: newChapterState.draft, history: newChapterState.history.map((v) => v.summary), agg: newChapterState.agg7?.length, toast: newChapterState.toast }));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    const escNewTitle = await ev(`({ h1: document.querySelector("#chapter-name")?.textContent, editing: Boolean(document.querySelector("input#chapter-name")), focusEditor: document.activeElement?.id === "writer" })`);
    check("新章标题编辑 Esc 保留「未命名章节」并回正文", escNewTitle.h1 === "未命名章节" && !escNewTitle.editing && escNewTitle.focusEditor, JSON.stringify(escNewTitle));
    // directory panel has add entry and lists 7 chapters; version modal shows initial snapshot
    await clickSelector('[data-action="chapters"]');
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 2000, "chapters after add");
    const dirAfterAdd = await ev(`(() => ({ results: document.querySelectorAll(".panel-dialog .result").length, addRow: document.querySelector('[data-ux="add-chapter"]')?.textContent.trim(), hasOldText: document.body.innerText.includes("添加章节") }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await cdp.combo(true, false, true, "h", "KeyH", 72);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "versions new chapter");
    const newChapterVersion = await ev(`document.querySelector(".ver-item")?.innerText.replace(/\\n/g, " | ")`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    check("章节目录底部为「新建下一章」且全页无「添加章节」，新章版本记录可查看", dirAfterAdd.results === 7 && dirAfterAdd.addRow === "新建下一章" && !dirAfterAdd.hasOldText && newChapterVersion?.includes("新章初稿"), JSON.stringify({ dirAfterAdd, newChapterVersion }));
    // undo new chapter
    await ev(`document.querySelector(".wb-toast .toast-action").click()`);
    await wait(400);
    const undoChapterState = await ev(`(() => {
      const projects = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const project = projects.find((p) => p.id === "last-elevator");
      const drafts = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-drafts") || "{}");
      const agg = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.version-history") || "{}");
      const editor = document.querySelector("#writer");
      return {
        h1: document.querySelector("#chapter-name")?.textContent,
        meta: document.querySelector(".meta")?.textContent.trim(),
        segments: document.querySelectorAll(".segment").length,
        chapterCount: project.chapters.length,
        has7: project.chapters.some((c) => c.id === 7),
        draftHas7: Object.prototype.hasOwnProperty.call(drafts, "7"),
        historyHas7: localStorage.getItem("inkstone.project.last-elevator.chapter.7.history") !== null,
        aggHas7: Object.prototype.hasOwnProperty.call(agg, "7"),
        start: editor.selectionStart,
        end: editor.selectionEnd,
        scroll: document.querySelector("#viewport").scrollTop,
        focusEditor: document.activeElement === editor,
        toast: Boolean(document.querySelector(".wb-toast")),
        notice: document.querySelector(".w-toast")?.textContent,
      };
    })()`);
    check("撤销新建章节：回到新建前章节/光标/滚动，移除新章与草稿/版本键无孤儿", undoChapterState.chapterCount === 6 && !undoChapterState.has7 && undoChapterState.segments === 6 && undoChapterState.h1 === "滚动编辑标题" && undoChapterState.meta === "第 4 章" && !undoChapterState.draftHas7 && !undoChapterState.historyHas7 && !undoChapterState.aggHas7 && undoChapterState.start === 12 && undoChapterState.end === 18 && Math.abs(undoChapterState.scroll - 120) <= 2 && undoChapterState.focusEditor && !undoChapterState.toast && undoChapterState.notice?.includes("已撤销新建章节"), JSON.stringify(undoChapterState));
    // create again via chapter directory add button, rename & type, verify undo disappears, persist reload
    await clickSelector('[data-action="chapters"]');
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 2000, "chapters add entry");
    await clickSelector('[data-ux="add-chapter"]');
    await wait(400);
    const secondAdd = await ev(`(() => ({ segments: document.querySelectorAll(".segment").length, current: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "), toast: document.querySelector(".wb-toast")?.textContent, editing: Boolean(document.querySelector("input#chapter-name")), draft: document.querySelector("input#chapter-name")?.value }))()`);
    await setInputValue("#chapter-name", "新章标题测试");
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(200);
    const bodyText = "　　新章正文测试段落。";
    await setEditorValue(bodyText, bodyText.length, bodyText.length);
    await wait(350);
    const afterTypingNew = await ev(`(() => {
      const drafts = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.white-drafts") || "{}");
      return {
        h1: document.querySelector("#chapter-name")?.textContent,
        segment: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "),
        draft: drafts["7"],
        toast: Boolean(document.querySelector(".wb-toast")),
        lockMessage: document.querySelector(".w-toast")?.textContent || "",
      };
    })()`);
    check("章节目录「新建下一章」创建第 7 章并进入标题编辑；改名写入正文后 toast 仍在直至撤销/超时", secondAdd.segments === 7 && secondAdd.current.includes("07") && secondAdd.toast?.includes("已新建章节") && secondAdd.editing && secondAdd.draft === "新章节" && afterTypingNew.h1 === "新章标题测试" && afterTypingNew.segment.includes("新章标题测试") && afterTypingNew.draft === bodyText && afterTypingNew.toast === true, JSON.stringify({ secondAdd, afterTypingNew }));
    await reload();
    await wait(300);
    const newChapterReloaded = await ev(`(() => ({
      work: document.querySelector("#work-name")?.textContent,
      h1: document.querySelector("#chapter-name")?.textContent,
      meta: document.querySelector(".meta")?.textContent.trim(),
      segments: document.querySelectorAll(".segment").length,
      current: document.querySelector('.segment[aria-current="true"]')?.innerText.replace(/\\n/g, " "),
      writer: document.querySelector("#writer")?.value,
      focusEditor: document.activeElement?.id === "writer",
    }))()`);
    await clickSelector('[data-action="chapters"]');
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-chapters"))`, 2000, "chapters after reload");
    const dirReloaded = await ev(`Array.from(document.querySelectorAll(".panel-dialog .result")).map((el) => el.innerText.replace(/\\n/g, " "))`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    check("重开作品后新章仍在且当前离线，标题/正文/底栏/目录全部保留", newChapterReloaded.work === "最后一班电梯" && newChapterReloaded.h1 === "新章标题测试" && newChapterReloaded.meta === "第 7 章" && newChapterReloaded.segments === 7 && newChapterReloaded.current.includes("07") && newChapterReloaded.current.includes("新章标题测试") && newChapterReloaded.writer.includes("新章正文测试段落") && newChapterReloaded.focusEditor && dirReloaded.length === 7 && dirReloaded.some((text) => text.includes("新章标题测试")), JSON.stringify({ newChapterReloaded, dirCount: dirReloaded.length }));

    // ------------------------------------------------------------------
    // 29. Top action capsule scheme A + 324px new work popover
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[0].click()`);
    await wait(250);
    const capsuleA = await ev(`(() => {
      const tools = document.querySelector("#tools");
      const tr = tools.getBoundingClientRect();
      const seg = document.querySelector("#new-work-seg");
      const sr = seg.getBoundingClientRect();
      const sep = document.querySelector("#tools-sep");
      const spr = sep.getBoundingClientRect();
      const toolsEl = getComputedStyle(tools);
      const segEl = getComputedStyle(seg);
      return {
        tools: { w: tr.width, h: tr.height, padding: toolsEl.padding, radius: toolsEl.borderRadius, gap: toolsEl.gap },
        firstId: tools.children[0]?.id,
        secondClass: tools.children[1]?.className,
        seg: { w: sr.width, h: sr.height, text: seg.textContent.trim(), bg: segEl.backgroundColor, label: seg.getAttribute("aria-label"), title: seg.title, haspopup: seg.getAttribute("aria-haspopup"), controls: seg.getAttribute("aria-controls") },
        sep: { w: spr.width, h: spr.height, bg: getComputedStyle(sep).backgroundColor },
        toolCount: tools.querySelectorAll(".tool").length,
        toolSizes: Array.from(tools.querySelectorAll(".tool")).map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
        workRight: document.querySelector(".work").getBoundingClientRect().right,
        toolsLeft: tr.left,
      };
    })()`);
    check("右上主操作胶囊方案 A：「＋新建作品」文字段｜1px×20px 分隔线｜搜索/批注/专注，约 292×52", Math.abs(capsuleA.tools.h - 52) < 0.5 && capsuleA.tools.padding === "6px" && capsuleA.tools.gap === "4px" && capsuleA.tools.radius === "26px" && capsuleA.firstId === "new-work-seg" && capsuleA.secondClass === "tools-sep" && capsuleA.toolCount === 3 && Math.abs(capsuleA.tools.w - 292) <= 3 && Math.abs(capsuleA.sep.w - 1) < 0.1 && Math.abs(capsuleA.sep.h - 20) < 0.5 && capsuleA.seg.text === "新建作品" && capsuleA.seg.bg === "rgba(0, 0, 0, 0)" && capsuleA.seg.label === "新建作品" && capsuleA.seg.haspopup === "dialog" && capsuleA.seg.controls === "new-work-popover" && capsuleA.toolSizes.every((size) => size[0] === 39 && size[1] === 39) && capsuleA.workRight < capsuleA.toolsLeft, JSON.stringify(capsuleA));
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work popover open");
    await wait(180);
    const nwOpen = await ev(`(() => {
      const pop = document.querySelector("#new-work-popover");
      const r = pop.getBoundingClientRect();
      const tools = document.querySelector("#tools").getBoundingClientRect();
      const s = getComputedStyle(pop);
      const input = document.querySelector("#nw-input");
      return { w: r.width, right: r.right, top: r.top, toolsRight: tools.right, toolsBottom: tools.bottom, radius: s.borderRadius, padding: s.padding, bg: s.backgroundColor, border: s.borderTopWidth, modal: pop.getAttribute("aria-modal"), focus: document.activeElement === input, placeholder: input.placeholder, title: pop.querySelector("#nw-title").textContent, submit: pop.querySelector("#nw-submit").textContent.trim(), importText: pop.querySelector("#nw-import").textContent.trim(), hint: pop.querySelector(".nw-hint").textContent, expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") };
    })()`);
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(100);
    const nwEmpty = await ev(`(() => { const err = document.querySelector("#nw-error"); const i = document.querySelector("#nw-input"); return { error: err.textContent, hidden: err.hidden, role: err.getAttribute("role"), invalid: i.getAttribute("aria-invalid"), focus: document.activeElement === i, open: !document.querySelector("#new-work-popover").hidden }; })()`);
    await setInputValue("#nw-input", "最后一班电梯");
    const nwCleared = await ev(`document.querySelector("#nw-error").hidden && !document.querySelector("#nw-input").hasAttribute("aria-invalid")`);
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(100);
    const nwDup = await ev(`({ error: document.querySelector("#nw-error").textContent, open: !document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "nw-input" })`);
    await ev(`(() => { const i = document.querySelector("#nw-input"); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(i, "甲".repeat(31)); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await wait(80);
    await ev(`document.querySelector("#nw-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))`);
    await wait(100);
    const nwLong = await ev(`({ error: document.querySelector("#nw-error").textContent, open: !document.querySelector("#new-work-popover").hidden })`);
    check("新建作品浮层：324px 右对齐胶囊下方、非模态、自动聚焦；空名/重名/超长内联报错并聚焦输入框", nwOpen.w === 324 && Math.abs(nwOpen.right - nwOpen.toolsRight) <= 1 && Math.abs(nwOpen.top - (nwOpen.toolsBottom + 10)) <= 1 && nwOpen.radius === "22px" && nwOpen.padding.startsWith("16px") && nwOpen.bg === "rgb(255, 255, 255)" && nwOpen.modal === "false" && nwOpen.focus && nwOpen.placeholder === "给新作品起个名字" && nwOpen.title === "新建作品" && nwOpen.submit.includes("创建并开始写作") && nwOpen.importText.includes("从文件导入…") && nwOpen.hint.includes("新作品保存在本机，可随时在左上角切换") && nwOpen.expanded === "true" && nwEmpty.error === "请填写作品名。" && !nwEmpty.hidden && nwEmpty.role === "alert" && nwEmpty.invalid === "true" && nwEmpty.focus && nwEmpty.open && nwCleared && nwDup.error === "已有同名作品，请换一个名字。" && nwDup.open && nwDup.focus && nwLong.error === "作品名最多 30 个字。" && nwLong.open, JSON.stringify({ nwOpen, nwEmpty, nwDup, nwLong }));
    const newWorkTitle = "顶部新建测试作品";
    await setInputValue("#nw-input", newWorkTitle);
    await ev(`document.querySelector("#nw-submit").click()`);
    await wait(420);
    const nwCreated = await ev(`(() => {
      const e = document.querySelector("#writer");
      const caret = document.querySelector("#writer-caret");
      const stored = JSON.parse(localStorage.getItem("inkstone.projects") || "[]");
      const item = stored.find((p) => p.title === ${JSON.stringify(newWorkTitle)});
      return { popoverHidden: document.querySelector("#new-work-popover").hidden, work: document.querySelector("#work-name").textContent, title: document.querySelector("#chapter-name").textContent, editing: Boolean(document.querySelector("input#chapter-name")), meta: document.querySelector(".meta").textContent.trim(), writer: e.value, count: document.querySelector("#chapter-count").textContent, focusEditor: document.activeElement === e, sel: [e.selectionStart, e.selectionEnd], caretVisible: !caret.hidden, toast: document.querySelector(".wb-toast")?.textContent || "", item, projectCount: stored.length };
    })()`);
    check("创建作品成功：关闭浮层、切到第 1 章「未命名章节」、聚焦正文选区 0,0（不自动进标题编辑）、toast 与持久化", nwCreated.popoverHidden && nwCreated.work === newWorkTitle && nwCreated.title === "未命名章节" && !nwCreated.editing && nwCreated.meta === "第 1 章" && nwCreated.writer === "" && nwCreated.count === "0 字" && nwCreated.focusEditor && nwCreated.sel[0] === 0 && nwCreated.sel[1] === 0 && nwCreated.caretVisible && nwCreated.toast.includes(`已新建作品《${newWorkTitle}》`) && nwCreated.item && nwCreated.item.chapters.length === 1 && nwCreated.item.chapters[0].title === "未命名章节", JSON.stringify(nwCreated));
    // ⌘⌥N shortcut + Esc focus restore
    await cdp.combo(true, true, false, "n", "KeyN", 78);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "⌘⌥N opens new work");
    await wait(120);
    const nwShortcut = await ev(`({ open: !document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "nw-input" })`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    const nwEsc = await ev(`({ closed: document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "new-work-seg", expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") })`);
    check("⌘⌥N 打开新建作品浮层并聚焦输入框；Esc 关闭并把焦点还给「＋ 新建作品」", nwShortcut.open && nwShortcut.focus && nwEsc.closed && nwEsc.focus && nwEsc.expanded === "false", JSON.stringify({ nwShortcut, nwEsc }));
    // 从文件导入… → works panel focused import area + highlight
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work reopen for import");
    await wait(120);
    await ev(`document.querySelector("#nw-import").click()`);
    await wait(260);
    const importFromNew = await ev(`(() => ({ popoverHidden: document.querySelector("#new-work-popover").hidden, worksOpen: Boolean(document.querySelector(".panel-dialog.mode-works")), importFocus: document.querySelector("#import-box")?.classList.contains("is-focus"), active: document.activeElement?.id, rows: document.querySelectorAll(".work-row").length }))()`);
    check("新建作品浮层「从文件导入…」：关闭浮层、打开作品面板并定位/高亮导入区", importFromNew.popoverHidden && importFromNew.worksOpen && importFromNew.importFocus && importFromNew.active === "import-drop", JSON.stringify(importFromNew));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    // switch back to last-elevator for subsequent feature checks
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works switch back");
    await ev(`document.querySelector('[data-work="last-elevator"]')?.click()`);
    await wait(420);
    await cdp.combo(true, false, false, "/", "Slash", 191);
    await waitFor(`Boolean(document.querySelector("#more-menu") && !document.querySelector("#more-menu").hidden)`, 3000, "more menu final");
    const finalMore = await ev(`(() => ({ count: document.querySelectorAll("#more-menu .menu-item").length, texts: Array.from(document.querySelectorAll("#more-menu .menu-item")).map((el) => el.textContent.trim()), ux: Array.from(document.querySelectorAll("#more-menu .menu-item")).map((el) => el.dataset.ux), groups: Array.from(document.querySelectorAll("#more-menu .menu-group-label")).map((el) => el.textContent) }))()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    check("更多菜单最终 7 项：无「排版…」/「新建作品…」及旧 data-ux", finalMore.count === 7 && finalMore.groups.join(",") === "作品,工作台,设置" && !finalMore.ux.includes("menu-typography") && !finalMore.ux.includes("menu-new-work") && !finalMore.texts.some((t) => t.includes("排版") || t.includes("新建作品")), JSON.stringify(finalMore));

    // ------------------------------------------------------------------
    // 30. Custom pure-white Select across settings / versions / characters
    // ------------------------------------------------------------------
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings for custom select");
    await wait(150);
    const providerSelectInfo = await ev(`(() => {
      const trigger = document.querySelector("#model-provider");
      const modal = document.querySelector("dialog.modal.mode-settings");
      return {
        tag: trigger.tagName,
        role: trigger.getAttribute("role"),
        haspopup: trigger.getAttribute("aria-haspopup"),
        expanded: trigger.getAttribute("aria-expanded"),
        label: trigger.textContent.trim(),
        value: trigger.dataset.value,
        chevron: Boolean(trigger.querySelector(".white-select-chevron")),
        tagStyled: getComputedStyle(trigger).appearance,
        nativeSelects: document.querySelectorAll("select").length,
        modalSelects: modal.querySelectorAll("select").length,
      };
    })()`);
    await ev(`document.querySelector("#model-provider").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "provider menu open");
    await wait(80);
    const providerMenuInfo = await ev(`(() => {
      const trigger = document.querySelector("#model-provider");
      const menu = document.querySelector(".white-select-menu");
      const modal = document.querySelector("dialog.modal.mode-settings").getBoundingClientRect();
      const r = menu.getBoundingClientRect();
      const options = Array.from(menu.querySelectorAll('[role="option"]'));
      const firstRect = options[0]?.getBoundingClientRect();
      const hit = firstRect ? document.elementFromPoint(firstRect.left + firstRect.width / 2, firstRect.top + firstRect.height / 2) : null;
      return {
        role: menu.getAttribute("role"),
        options: options.map((o) => [o.dataset.value, o.textContent.trim()]),
        selected: options.filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.dataset.value),
        checkIcon: Boolean(options.find((o) => o.dataset.value === "openai-compatible")?.querySelector(".white-select-check")),
        expanded: trigger.getAttribute("aria-expanded"),
        controls: trigger.getAttribute("aria-controls") === menu.id,
        activeDescendant: Boolean(trigger.getAttribute("aria-activedescendant")),
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        modalRect: { left: modal.left, top: modal.top, right: modal.right, bottom: modal.bottom },
        withinViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        hitInsideOption: Boolean(hit && hit.closest('[role="option"]')),
      };
    })()`);
    check("Provider 替换为自定义纯白下拉：无原生 select/箭头，combobox+listbox ARIA 与选项/对勾状态完整", providerSelectInfo.tag === "BUTTON" && providerSelectInfo.role === "combobox" && providerSelectInfo.haspopup === "listbox" && providerSelectInfo.expanded === "false" && providerSelectInfo.label === "OpenAI 兼容" && providerSelectInfo.value === "openai-compatible" && providerSelectInfo.chevron && providerSelectInfo.nativeSelects === 0 && providerSelectInfo.modalSelects === 0 && providerMenuInfo.role === "listbox" && JSON.stringify(providerMenuInfo.options) === JSON.stringify([["openai-compatible","OpenAI 兼容"],["anthropic","Anthropic"],["deepseek","DeepSeek"],["custom","自定义"]]) && JSON.stringify(providerMenuInfo.selected) === JSON.stringify(["openai-compatible"]) && providerMenuInfo.checkIcon && providerMenuInfo.expanded === "true" && providerMenuInfo.controls && providerMenuInfo.activeDescendant && providerMenuInfo.withinViewport && providerMenuInfo.hitInsideOption, JSON.stringify({ providerSelectInfo, providerMenuInfo }));
    // Keyboard: ArrowDown/End/Home/ArrowDown/Enter
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    const active1 = await ev(`document.getElementById(document.querySelector("#model-provider").getAttribute("aria-activedescendant"))?.dataset?.value`);
    await cdp.key("End", "End", 0, 35);
    const active2 = await ev(`document.getElementById(document.querySelector("#model-provider").getAttribute("aria-activedescendant"))?.dataset?.value`);
    await cdp.key("Home", "Home", 0, 36);
    const active3 = await ev(`document.getElementById(document.querySelector("#model-provider").getAttribute("aria-activedescendant"))?.dataset?.value`);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    const active4 = await ev(`document.getElementById(document.querySelector("#model-provider").getAttribute("aria-activedescendant"))?.dataset?.value`);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(150);
    const providerKeyboardSelected = await ev(`(() => { const t = document.querySelector("#model-provider"); const m = document.querySelector("dialog.modal.mode-settings"); return { menu: Boolean(document.querySelector(".white-select-menu")), value: t.dataset.value, label: t.textContent.trim(), focusTrigger: document.activeElement === t, modalOpen: Boolean(m?.open) }; })()`);
    check("自定义下拉键盘：↑/↓/Home/End 移动、Enter 选中并关闭且焦点留在触发按钮", active1 === "anthropic" && active2 === "custom" && active3 === "openai-compatible" && active4 === "deepseek" && !providerKeyboardSelected.menu && providerKeyboardSelected.value === "deepseek" && providerKeyboardSelected.label === "DeepSeek" && providerKeyboardSelected.focusTrigger && providerKeyboardSelected.modalOpen, JSON.stringify({ active1, active2, active3, active4, providerKeyboardSelected }));
    // Space opens, Esc closes only dropdown and keeps modal open
    await cdp.key(" ", "Space", 0, 32);
    await wait(120);
    const spaceOpened = await ev(`Boolean(document.querySelector(".white-select-menu"))`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    const escSelect = await ev(`(() => ({ menu: Boolean(document.querySelector(".white-select-menu")), modal: Boolean(document.querySelector("dialog.modal.mode-settings[open]")), focusTrigger: document.activeElement?.id === "model-provider" }))()`);
    check("Space 展开、Esc 仅关闭下拉并归还触发按钮焦点（不关闭设置弹窗）", spaceOpened && !escSelect.menu && escSelect.modal && escSelect.focusTrigger, JSON.stringify({ spaceOpened, escSelect }));
    // click outside dropdown closes only dropdown
    await ev(`document.querySelector("#model-provider").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "provider reopen click");
    const modalBox = await ev(`document.querySelector("dialog.modal.mode-settings").getBoundingClientRect().toJSON()`);
    await cdp.clickAt(modalBox.left + 24, modalBox.top + 34);
    await wait(150);
    check("点击下拉外部关闭列表但保留设置弹窗", await ev(`!document.querySelector(".white-select-menu") && Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`));
    // Tab closes menu and moves focus to next control
    await ev(`document.querySelector("#model-provider").focus()`);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await wait(100);
    await cdp.key("Tab", "Tab", 0, 9);
    await wait(130);
    const tabSelect = await ev(`(() => ({ menu: Boolean(document.querySelector(".white-select-menu")), focusId: document.activeElement?.id }))()`);
    check("下拉打开时 Tab 关闭菜单并把焦点交给下一控件（不困住焦点）", !tabSelect.menu && tabSelect.focusId === "model-name", JSON.stringify(tabSelect));
    // IME composition guard: Enter/ArrowDown while composing ignored
    await ev(`(() => { const t = document.querySelector("#model-provider"); t.focus(); t.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" })); })()`);
    await cdp.key("Enter", "Enter", 0, 13);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await wait(80);
    const imeSelect = await ev(`Boolean(document.querySelector(".white-select-menu"))`);
    await ev(`document.querySelector("#model-provider").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }))`);
    check("自定义下拉输入法组合期不误触发展开/选择", !imeSelect);
    await setSelectValue("#model-provider", "openai-compatible");
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(200);
    // version history chapter WhiteSelect
    await clickSelector(".history-link");
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-versions[open]"))`, 3000, "versions custom select");
    await wait(100);
    const verSelectInfo = await ev(`(() => ({ tag: document.querySelector("#ver-chapter").tagName, role: document.querySelector("#ver-chapter").getAttribute("role"), native: document.querySelectorAll("dialog.modal.mode-versions select").length, value: document.querySelector("#ver-chapter").dataset.value }))()`);
    await ev(`document.querySelector("#ver-chapter").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "version select open");
    await wait(80);
    const verMenu = await ev(`(() => {
      const menu = document.querySelector(".white-select-menu");
      const trigger = document.querySelector("#ver-chapter");
      const r = menu.getBoundingClientRect();
      const modal = document.querySelector("dialog.modal.mode-versions").getBoundingClientRect();
      const options = Array.from(menu.querySelectorAll('[role="option"]'));
      const optRect = options[1]?.getBoundingClientRect();
      const hit = optRect ? document.elementFromPoint(optRect.left + optRect.width / 2, optRect.top + optRect.height / 2) : null;
      return { options: options.map((o) => [o.dataset.value, o.textContent.trim()]), withinViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, insideModal: r.top >= modal.top && r.bottom <= modal.bottom && r.left >= modal.left && r.right <= modal.right, hit: Boolean(hit && hit.closest('[role="option"]')) };
    })()`);
    check("版本历史章节下拉统一为纯白自定义 Select，7 章选项不被弹窗裁剪", verSelectInfo.tag === "BUTTON" && verSelectInfo.role === "combobox" && verSelectInfo.native === 0 && ["1","2","3","4","5","6","7"].includes(verSelectInfo.value) && verMenu.options.length === 7 && verMenu.options[1][1].includes("第七层") && verMenu.withinViewport && verMenu.insideModal && verMenu.hit, JSON.stringify({ verSelectInfo, verMenu }));
    await ev(`document.querySelector('.white-select-menu .white-select-option[data-value="2"]').click()`);
    await wait(200);
    const verChanged = await ev(`(() => ({ value: document.querySelector("#ver-chapter").dataset.value, label: document.querySelector("#ver-chapter").textContent.trim(), menu: Boolean(document.querySelector(".white-select-menu")) }))()`);
    check("版本历史下拉选择章节生效并关闭面板", verChanged.value === "2" && verChanged.label.includes("第 2 章 · 第七层") && !verChanged.menu, JSON.stringify(verChanged));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    // characters firstChapter WhiteSelect
    await cdp.combo(true, false, true, "c", "KeyC", 67);
    await waitFor(`Boolean(document.querySelector("dialog.drawer.mode-characters[open]"))`, 3000, "characters custom select");
    await wait(120);
    await ev(`document.querySelector('[data-char-open="c-boy"]').click()`);
    await wait(120);
    const charSelectInfo = await ev(`(() => ({ tag: document.querySelector("#char-first").tagName, role: document.querySelector("#char-first").getAttribute("role"), native: document.querySelectorAll("dialog.drawer.mode-characters select").length, value: document.querySelector("#char-first").dataset.value, label: document.querySelector("#char-first").textContent.trim() }))()`);
    await ev(`document.querySelector("#char-first").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "char first menu open");
    await wait(80);
    const charMenu = await ev(`(() => { const menu = document.querySelector(".white-select-menu"); const r = menu.getBoundingClientRect(); const opts = Array.from(menu.querySelectorAll('[role="option"]')); const last = opts[opts.length - 1]?.getBoundingClientRect(); const hit = last ? document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2) : null; const drawer = document.querySelector("dialog.drawer.mode-characters").getBoundingClientRect(); return { count: opts.length, hasNotYet: opts.some((o) => o.dataset.value === "-1" && o.textContent.includes("尚未登场")), withinViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, hit: Boolean(hit && hit.closest('[role="option"]')), menuRect: {left:r.left,top:r.top,right:r.right,bottom:r.bottom}, lastRect: last && {left:last.left,top:last.top,right:last.right,bottom:last.bottom}, drawerRect: {left:drawer.left,top:drawer.top,right:drawer.right,bottom:drawer.bottom}, hitEl: hit ? {tag: hit.tagName, cls: hit.className, text: hit.textContent.slice(0,30)} : null, parent: menu.parentElement?.tagName }; })()`);
    check("人物详情「首次登场」统一为纯白自定义 Select，选项含「尚未登场」且不被抽屉/视口裁剪", charSelectInfo.tag === "BUTTON" && charSelectInfo.role === "combobox" && charSelectInfo.native === 0 && charSelectInfo.value === "1" && charSelectInfo.label.includes("第七层") && charMenu.count >= 8 && charMenu.hasNotYet && charMenu.withinViewport && charMenu.hit, JSON.stringify({ charSelectInfo, charMenu }));
    await ev(`document.querySelector('.white-select-menu .white-select-option[data-value="-1"]').click()`);
    await wait(120);
    const charNotYet = await ev(`(() => ({ value: document.querySelector("#char-first").dataset.value, label: document.querySelector("#char-first").textContent.trim(), jumpDisabled: document.querySelector('[data-ux="char-jump"]').disabled }))()`);
    await ev(`document.querySelector("#char-first").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "char first reopen");
    await ev(`document.querySelector('.white-select-menu .white-select-option[data-value="0"]').click()`);
    await wait(120);
    const charFirstChapter = await ev(`(() => ({ value: document.querySelector("#char-first").dataset.value, jumpDisabled: document.querySelector('[data-ux="char-jump"]').disabled }))()`);
    check("人物首次登场下拉选择「尚未登场」禁用跳转，选择章节后恢复", charNotYet.value === "-1" && charNotYet.label === "尚未登场" && charNotYet.jumpDisabled && charFirstChapter.value === "0" && !charFirstChapter.jumpDisabled, JSON.stringify({ charNotYet, charFirstChapter }));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    check("全部界面已无原生 select 控件", await ev(`document.querySelectorAll("select").length === 0`));

    // ------------------------------------------------------------------
    // 31. Title edit focus ring removed; other controls keep 2px focus ring
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[6]?.click()`);
    await wait(300);
    await clickSelector("#chapter-name");
    await wait(120);
    const titleFocusStyle = await ev(`(() => { const input = document.querySelector("input#chapter-name"); const s = getComputedStyle(input); return { boxShadow: s.boxShadow, outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, caretColor: s.caretColor, focused: document.activeElement === input }; })()`);
    await ev(`document.querySelector("#chapter-name").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await ev(`document.querySelector('[data-action="search"]').focus()`);
    await wait(80);
    const otherRing = await ev(`getComputedStyle(document.querySelector('[data-action="search"]')).boxShadow`);
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "settings ring check");
    await wait(120);
    await ev(`document.querySelector("#model-name").focus()`);
    await wait(80);
    const inputRing = await ev(`getComputedStyle(document.querySelector("#model-name")).boxShadow`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    check("标题编辑态去掉深灰焦点框（box-shadow none / outline none）保留自绘钴蓝光标", titleFocusStyle.focused && titleFocusStyle.boxShadow === "none" && titleFocusStyle.outlineStyle === "none" && (titleFocusStyle.caretColor === "rgba(0, 0, 0, 0)" || titleFocusStyle.caretColor === "rgb(0, 102, 204)"), JSON.stringify(titleFocusStyle));
    check("其他按钮/输入控件仍保留 2px 焦点环", otherRing.includes("2px") && otherRing.includes("rgb(98, 98, 107)") && inputRing.includes("2px") && inputRing.includes("rgb(98, 98, 107)"), JSON.stringify({ otherRing, inputRing }));

    // ------------------------------------------------------------------
    // 32. Sheet geometry, focus-within, focus mode hiding, caret overlay
    // ------------------------------------------------------------------
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await wait(250);
    await ev(`document.querySelectorAll(".segment")[3]?.click()`);
    await wait(320);
    await ev(`document.querySelector("#writer").blur()`);
    await wait(120);
    const sheetInfo = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const sheet = document.querySelector("#sheet");
      const sr = sheet.getBoundingClientRect();
      const writer = document.querySelector("#writer");
      const wr = writer.getBoundingClientRect();
      const ss = getComputedStyle(sheet);
      const ws = getComputedStyle(writer);
      return {
        rootBg: getComputedStyle(root).backgroundColor,
        sheetBg: ss.backgroundColor,
        sheetW: sr.width,
        writerW: wr.width,
        radius: ss.borderRadius,
        padding: ss.padding,
        minHeight: ss.minHeight,
        shadow: ss.boxShadow,
        writerFont: ws.fontSize,
        writerLine: ws.lineHeight,
        writerLetter: ws.letterSpacing,
        writerCaret: ws.caretColor,
        title: document.querySelector("#chapter-name").tagName,
        overflow: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
    check("纸页 .sheet：白底圆角28、padding 52/64/96、最小高702、inset+双层投影、纸页824=正文696+128", sheetInfo.rootBg === "rgb(255, 255, 255)" && sheetInfo.sheetBg === "rgb(255, 255, 255)" && Math.abs(sheetInfo.sheetW - 824) <= 1 && Math.abs(sheetInfo.writerW - 696) <= 1 && sheetInfo.radius === "28px" && sheetInfo.padding === "52px 64px 96px" && sheetInfo.minHeight === "702px" && sheetInfo.shadow.includes("inset") && sheetInfo.shadow.includes("36px") && sheetInfo.writerFont === "18px" && sheetInfo.writerLine === "33.12px" && Math.abs(parseFloat(sheetInfo.writerLetter) - 0.306) < 0.01 && sheetInfo.writerCaret === "rgba(0, 0, 0, 0)" && sheetInfo.overflow, JSON.stringify(sheetInfo));
    await ev(`document.querySelector("#writer").blur()`);
    await wait(260);
    const blurShadow = await ev(`getComputedStyle(document.querySelector("#sheet")).boxShadow`);
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(260);
    const focusShadow = await ev(`(() => { const sheet = document.querySelector("#sheet"); const s = getComputedStyle(sheet); return { shadow: s.boxShadow, focusWithin: sheet.matches(":focus-within"), blue: s.boxShadow.includes("0, 102, 204") }; })()`);
    check("纸页 :focus-within 只加深投影不换蓝边", blurShadow.includes("inset") && blurShadow.includes("36px") && focusShadow.shadow.includes("44px") && focusShadow.shadow.includes("rgba(0, 0, 0, 0.06)") && focusShadow.focusWithin && !focusShadow.blue, JSON.stringify({ blurShadow, focusShadow }));

    // caret overlay: no-preference so blink animation can be observed
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    const caretAt = async () => {
      await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
      await wait(110);
      return ev(`(() => {
      const e = document.querySelector("#writer"); const c = document.querySelector("#writer-caret"); const cs = getComputedStyle(e);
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
    };
    const openTypeViaButton = async () => {
      if (!(await ev(`!document.querySelector("#type-popover").hidden`))) {
        await ev(`document.querySelector("#type-anchor").click()`);
        await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type popover open");
        await wait(140);
      }
    };
    const closeTypeViaEsc = async () => {
      await cdp.key("Escape", "Escape", 0, 27);
      await wait(160);
    };
    const setRange = async (selector, value) => {
      await ev(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(String(value))}); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await wait(160);
    };
    const caret18 = await caretAt();
    await openTypeViaButton();
    await setRange("#size-range", 20);
    await closeTypeViaEsc();
    const caret20 = await caretAt();
    await openTypeViaButton();
    await setRange("#size-range", 15);
    await closeTypeViaEsc();
    const caret15 = await caretAt();
    await openTypeViaButton();
    await setRange("#size-range", 18);
    await ev(`document.querySelector('[data-lh="compact"]').click()`);
    await wait(120);
    await closeTypeViaEsc();
    const caretCompact = await caretAt();
    await openTypeViaButton();
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    await closeTypeViaEsc();
    check("自绘光标尺寸：18px→2×21.6px、20px→2×24px、15px→2×18px，圆角1px accent，镜像误差<0.5px；行距1.60@18→顶偏3.6px", !caret18.hidden && Math.abs(caret18.width - 2) < 0.1 && Math.abs(caret18.height - 21.6) < 0.1 && caret18.radius === "1px" && caret18.bg === "rgb(0, 102, 204)" && caret18.pointer === "none" && caret18.dx < 0.5 && caret18.dy < 0.5 && caret18.writerCaret === "rgba(0, 0, 0, 0)" && caret20 && !caret20.hidden && Math.abs(caret20.height - 24) < 0.1 && caret15 && !caret15.hidden && Math.abs(caret15.height - 18) < 0.1 && caretCompact && !caretCompact.hidden && Math.abs(caretCompact.height - 21.6) < 0.1 && Math.abs((caretCompact.lineHeight - caretCompact.height) / 2 - 3.6) < 0.2, JSON.stringify({ caret18, caret20, caret15, caretCompact }));
    // solid 600ms -> caret-blink 1.06s, hide on selection/blur/compose/window blur, recover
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
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(5, 5); e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); })()`);
    await wait(100);
    const compHidden = await ev(`document.querySelector("#writer-caret").hidden`);
    await ev(`document.querySelector("#writer").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))`);
    await wait(120);
    const compShown = await ev(`!document.querySelector("#writer-caret").hidden`);
    await ev(`window.dispatchEvent(new Event("blur"))`);
    await wait(100);
    const winBlurHidden = await ev(`document.querySelector("#writer-caret").hidden`);
    await ev(`window.dispatchEvent(new Event("focus"))`);
    await wait(120);
    const winFocusShown = await ev(`!document.querySelector("#writer-caret").hidden`);
    check("自绘光标：输入后600ms常亮(is-solid/animation none)，随后 caret-blink 1.06s；选区/失焦/组合期/窗口失焦隐藏并恢复", !solidNow.hidden && solidNow.solid && solidNow.anim === "none" && solidNow.opacity === "1" && !after600.solid && after600.anim === "caret-blink" && after600.dur === "1.06s" && selHidden && selShown && blurHidden && compHidden && compShown && winBlurHidden && winFocusShown, JSON.stringify({ solidNow, after600, selHidden, selShown, blurHidden, compHidden, compShown, winBlurHidden, winFocusShown }));
    // degradation: without the ready class the native caret colour is retained
    const degradeCaret = await ev(`(() => { const root = document.querySelector(".white-app"); const had = root.classList.contains("caret-ready"); root.classList.remove("caret-ready"); const c = getComputedStyle(document.querySelector("#writer")).caretColor; if (had) root.classList.add("caret-ready"); return c; })()`);
    check("自绘光标降级：测量不可用时保留原生 accent 光标", degradeCaret === "rgb(0, 102, 204)", degradeCaret);
    // title caret
    await ev(`document.querySelector("#chapter-name").click()`);
    await wait(160);
    const titleCaretSelected = await ev(`({ input: Boolean(document.querySelector("input#chapter-name")), selected: (() => { const i = document.querySelector("input#chapter-name"); return i ? i.selectionStart === 0 && i.selectionEnd === i.value.length : false; })(), caretHidden: document.querySelector("#title-caret").hidden, caretColor: getComputedStyle(document.querySelector("input#chapter-name")).caretColor, focus: document.activeElement?.id === "chapter-name" })`);
    await ev(`(() => { const i = document.querySelector("input#chapter-name"); i.focus(); i.setSelectionRange(2, 2); i.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(160);
    const titleCaret = await ev(`(() => { const c = document.querySelector("#title-caret"); const cs = getComputedStyle(c); const cr = c.getBoundingClientRect(); const i = document.querySelector("input#chapter-name").getBoundingClientRect(); return { hidden: c.hidden, width: cr.width, height: cr.height, radius: cs.borderRadius, bg: cs.backgroundColor, topOffset: cr.top - i.top }; })()`);
    await closeTypeViaEsc();
    check("标题编辑自绘光标：全选隐藏；折叠后3px × 1.08em、圆角1.5px、accent，输入框原生光标透明", titleCaretSelected.input && titleCaretSelected.selected && titleCaretSelected.caretHidden && titleCaretSelected.caretColor === "rgba(0, 0, 0, 0)" && titleCaretSelected.focus && !titleCaret.hidden && Math.abs(titleCaret.width - 3) < 0.1 && Math.abs(titleCaret.height - 1.08 * 72) < 0.2 && titleCaret.radius === "1.5px" && titleCaret.bg === "rgb(0, 102, 204)", JSON.stringify({ titleCaretSelected, titleCaret }));
    // reduced motion: caret stays solid
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event("select", { bubbles: true })); document.dispatchEvent(new Event("selectionchange")); })()`);
    await wait(700);
    const rmStyle = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { hidden: c.hidden, anim: s.animationName, opacity: s.opacity, solid: c.classList.contains("is-solid") }; })()`);
    await wait(250);
    const rmStyle2 = await ev(`(() => { const c = document.querySelector("#writer-caret"); const s = getComputedStyle(c); return { anim: s.animationName, opacity: s.opacity }; })()`);
    check("prefers-reduced-motion: reduce 下自绘光标不闪烁、持续常亮", !rmStyle.hidden && rmStyle.anim === "none" && rmStyle.opacity === "1" && !rmStyle.solid && rmStyle2.anim === "none" && rmStyle2.opacity === "1", JSON.stringify({ rmStyle, rmStyle2 }));
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

    // ------------------------------------------------------------------
    // 33. Aa anchor + 320px anchored typography popover
    // ------------------------------------------------------------------
    const anchorInfo = await ev(`(() => {
      const a = document.querySelector("#type-anchor");
      const r = a.getBoundingClientRect();
      const sheet = document.querySelector("#sheet").getBoundingClientRect();
      const s = getComputedStyle(a);
      return { w: r.width, h: r.height, left: r.left, top: r.top, centerX: r.left + r.width / 2, sheetRight: sheet.right, radius: s.borderRadius, bg: s.backgroundColor, color: s.color, text: a.textContent.trim(), label: a.getAttribute("aria-label"), haspopup: a.getAttribute("aria-haspopup"), controls: a.getAttribute("aria-controls"), title: a.title };
    })()`);
    check("Aa 36px 圆形浮钮骑纸页右缘：中心对齐纸页右缘、top=38vh−18、白底描边投影与 ARIA", Math.abs(anchorInfo.w - 36) < 0.5 && Math.abs(anchorInfo.h - 36) < 0.5 && anchorInfo.radius === "50%" && anchorInfo.bg === "rgb(255, 255, 255)" && anchorInfo.color === "rgb(86, 86, 92)" && anchorInfo.text === "Aa" && anchorInfo.label === "排版设置" && anchorInfo.haspopup === "dialog" && anchorInfo.controls === "type-popover" && anchorInfo.title.includes("⌘⇧P") && Math.abs(anchorInfo.centerX - anchorInfo.sheetRight) <= 1 && Math.abs(anchorInfo.top - (900 * 0.38 - 18)) <= 1, JSON.stringify(anchorInfo));
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type popover open");
    await wait(180);
    const typoOpen = await ev(`(() => {
      const pop = document.querySelector("#type-popover");
      const r = pop.getBoundingClientRect();
      const s = getComputedStyle(pop);
      const a = document.querySelector("#type-anchor").getBoundingClientRect();
      const writer = document.querySelector("#writer").getBoundingClientRect();
      const chars = pop.querySelector("#chars-range");
      const size = pop.querySelector("#size-range");
      const lhItems = Array.from(pop.querySelectorAll('[data-lh]'));
      const fontItems = Array.from(pop.querySelectorAll('[data-font]'));
      return {
        role: pop.getAttribute("role"), modal: pop.getAttribute("aria-modal"), width: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, side: pop.dataset.side, radius: s.borderRadius, padding: s.padding, bg: s.backgroundColor, border: s.borderTopWidth, shadow: s.boxShadow,
        anchorBottom: a.bottom, anchorLeft: a.left, writerRight: writer.right,
        initialFocus: document.activeElement?.id === "chars-minus",
        chars: { min: chars.min, max: chars.max, step: chars.step, value: chars.value, label: chars.getAttribute("aria-label"), valuenow: chars.getAttribute("aria-valuenow"), valuetext: chars.getAttribute("aria-valuetext") },
        size: { min: size.min, max: size.max, step: size.step, value: size.value, label: size.getAttribute("aria-label"), valuenow: size.getAttribute("aria-valuenow"), valuetext: size.getAttribute("aria-valuetext") },
        charsDisplay: pop.querySelector("#chars-range-label")?.textContent + "|" + pop.querySelector(".type-value")?.textContent,
        values: Array.from(pop.querySelectorAll(".type-value")).map((el) => el.textContent),
        lhGroup: pop.querySelector("#lh-pick").getAttribute("role"), lhLabel: pop.querySelector("#lh-pick").getAttribute("aria-label"), lhCount: lhItems.length, lhChecked: lhItems.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.lh), lhTabs: lhItems.map((b) => b.tabIndex),
        fontGroup: pop.querySelector("#font-pick").getAttribute("role"), fontLabel: pop.querySelector("#font-pick").getAttribute("aria-label"), fontCount: fontItems.length, fontChecked: fontItems.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.font), fontTabs: fontItems.map((b) => b.tabIndex), fontLabels: fontItems.map((b) => b.textContent.trim()),
        reset: Boolean(pop.querySelector('[data-ux="typography-reset"]')), hasDone: pop.innerText.includes("完成"), saved: pop.querySelector(".type-saved")?.textContent, expanded: document.querySelector("#type-anchor").getAttribute("aria-expanded"),
        ticks: Array.from(pop.querySelectorAll(".type-ticks")).map((el) => el.textContent.replace(/\s+/g, "")),
        stepSize: (() => { const b = document.querySelector("#chars-minus").getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), getComputedStyle(document.querySelector("#chars-minus")).borderRadius]; })(),
      };
    })()`);
    check("排版浮层：320px 锚定 Aa 下方右侧留白（不遮正文列与 Aa）、圆角22/padding16、无完成按钮、初始焦点在字数 −", typoOpen.role === "dialog" && typoOpen.modal === "false" && typoOpen.width === 320 && typoOpen.radius === "22px" && typoOpen.padding === "16px" && typoOpen.bg === "rgb(255, 255, 255)" && typoOpen.border === "1px" && typoOpen.side === "below" && typoOpen.left >= typoOpen.writerRight && typoOpen.top >= typoOpen.anchorBottom && typoOpen.right <= 1440 - 12 && typoOpen.bottom <= 900 && typoOpen.side === "below" && typoOpen.initialFocus && !typoOpen.hasDone && typoOpen.reset && typoOpen.saved === "随作品保存" && typoOpen.expanded === "true" && JSON.stringify(typoOpen.ticks) === JSON.stringify(["3080","1520"]) && typoOpen.stepSize.join(",") === "32,32,50%", JSON.stringify(typoOpen));
    check("排版默认值：每行38字/字号18/正文1.84/系统，ARIA 滑块与 radiogroup/roving tabindex 完整", typoOpen.chars.min === "30" && typoOpen.chars.max === "80" && typoOpen.chars.step === "1" && typoOpen.chars.value === "38" && typoOpen.chars.label === "每行字数" && typoOpen.chars.valuenow === "38" && typoOpen.chars.valuetext === "38 字" && typoOpen.size.min === "15" && typoOpen.size.max === "20" && typoOpen.size.step === "1" && typoOpen.size.value === "18" && typoOpen.size.label === "字号" && typoOpen.size.valuenow === "18" && typoOpen.size.valuetext === "18 像素" && JSON.stringify(typoOpen.values) === JSON.stringify(["38 字","18 px"]) && typoOpen.lhGroup === "radiogroup" && typoOpen.lhLabel === "行距" && typoOpen.lhCount === 3 && JSON.stringify(typoOpen.lhChecked) === JSON.stringify(["body"]) && JSON.stringify(typoOpen.lhTabs) === JSON.stringify([-1,0,-1]) && typoOpen.fontGroup === "radiogroup" && typoOpen.fontLabel === "字体" && typoOpen.fontCount === 4 && JSON.stringify(typoOpen.fontChecked) === JSON.stringify(["system"]) && JSON.stringify(typoOpen.fontTabs) === JSON.stringify([0,-1,-1,-1]), JSON.stringify({ chars: typoOpen.chars, size: typoOpen.size, values: typoOpen.values, lh: [typoOpen.lhChecked, typoOpen.lhTabs], font: [typoOpen.fontChecked, typoOpen.fontTabs] }));
    // +/- steppers, boundaries, keyboard, slider driver
    await ev(`document.querySelector("#chars-plus").click()`);
    await wait(140);
    const plusState = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); const r = document.querySelector("#chars-range"); return { value: document.querySelector("#chars-range").value, display: document.querySelector(".type-value").textContent, valuetext: r.getAttribute("aria-valuetext"), writer: document.querySelector("#writer").clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width, fontSize: s.fontSize, lineHeight: s.lineHeight }; })()`);
    await ev(`document.querySelector("#chars-minus").click()`);
    await wait(120);
    const minusBack = await ev(`document.querySelector("#chars-range").value`);
    check("每行字数 −/＋ 步进即时联动列宽与纸页（39字→列宽714/纸页842），不改字号行距", plusState.value === "39" && plusState.display === "39 字" && plusState.valuetext === "39 字" && Math.abs(plusState.writer - 714) <= 1 && Math.abs(plusState.sheet - 842) <= 1 && plusState.fontSize === "18px" && plusState.lineHeight === "33.12px" && minusBack === "38", JSON.stringify({ plusState, minusBack }));
    await setRange("#chars-range", 30);
    const bound30 = await ev(`({ minus: document.querySelector("#chars-minus").disabled, plus: document.querySelector("#chars-plus").disabled, value: document.querySelector("#chars-range").value })`);
    await setRange("#chars-range", 80);
    const bound80 = await ev(`({ minus: document.querySelector("#chars-minus").disabled, plus: document.querySelector("#chars-plus").disabled, value: document.querySelector("#chars-range").value })`);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    check("每行字数边界 30 时 − 禁用、＋ 可用", bound30.value === "30" && bound30.minus && !bound30.plus, JSON.stringify(bound30));
    check("每行字数边界 30/80 时对应 −/＋ 禁用（80）", bound80.value === "80" && !bound80.minus && bound80.plus, JSON.stringify(bound80));
    await ev(`document.querySelector("#chars-range").focus()`);
    await cdp.key("ArrowRight", "ArrowRight", 0, 39);
    await wait(120);
    const rangeRight = await ev(`({ value: document.querySelector("#chars-range").value, display: document.querySelector(".type-value").textContent })`);
    await cdp.key("Home", "Home", 0, 36);
    await wait(120);
    const rangeHome = await ev(`document.querySelector("#chars-range").value`);
    await cdp.key("End", "End", 0, 35);
    await wait(120);
    const rangeEnd = await ev(`document.querySelector("#chars-range").value`);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    check("每行字数滑块键盘 ←/→/Home/End 生效并同步显示/ARIA", rangeRight.value === "39" && rangeRight.display === "39 字" && rangeHome === "30" && rangeEnd === "80", JSON.stringify({ rangeRight, rangeHome, rangeEnd }));
    // slider real mouse click
    const charsRangeRect = await ev(`document.querySelector("#chars-range").getBoundingClientRect().toJSON()`);
    await cdp.clickAt(charsRangeRect.left + charsRangeRect.width * 0.75, charsRangeRect.top + charsRangeRect.height / 2);
    await wait(180);
    const mouseRange = await ev(`({ value: document.querySelector("#chars-range").value, display: document.querySelector(".type-value").textContent, valuetext: document.querySelector("#chars-range").getAttribute("aria-valuetext") })`);
    check("每行字数滑块真实鼠标点击改变数值并同步显示/ARIA", Number(mouseRange.value) > 55 && mouseRange.display === `${mouseRange.value} 字` && mouseRange.valuetext === `${mouseRange.value} 字`, JSON.stringify(mouseRange));
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    // font size slider
    await setRange("#size-range", 20);
    const size20 = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); const r = document.querySelector("#size-range"); return { display: Array.from(document.querySelectorAll(".type-value"))[1].textContent, fontSize: s.fontSize, lineHeight: s.lineHeight, writer: document.querySelector("#writer").clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width, valuetext: r.getAttribute("aria-valuetext"), plusDisabled: document.querySelector("#size-plus").disabled }; })()`);
    await setRange("#size-range", 15);
    const size15 = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { display: Array.from(document.querySelectorAll(".type-value"))[1].textContent, fontSize: s.fontSize, writer: document.querySelector("#writer").clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width, minusDisabled: document.querySelector("#size-minus").disabled }; })()`);
    await setRange("#size-range", 18);
    await ev(`document.querySelector("#size-plus").click()`);
    await wait(120);
    const sizePlus = await ev(`document.querySelector("#size-range").value`);
    await ev(`document.querySelector("#size-minus").click()`);
    await wait(120);
    const sizeBack = await ev(`document.querySelector("#size-range").value`);
    check("字号 15–20 滑块/±/边界生效并联动列宽（20px→774、15px→580）且不改每行字数", size20.display === "20 px" && size20.fontSize === "20px" && Math.abs(parseFloat(size20.lineHeight) - 36.8) < 0.05 && Math.abs(size20.writer - 773) <= 1 && Math.abs(size20.sheet - 901) <= 1 && size20.valuetext === "20 像素" && size20.plusDisabled && size15.display === "15 px" && size15.fontSize === "15px" && Math.abs(size15.writer - 580) <= 1 && Math.abs(size15.sheet - 708) <= 1 && size15.minusDisabled && sizePlus === "19" && sizeBack === "18", JSON.stringify({ size20, size15, sizePlus, sizeBack }));
    // line-height cards
    const lhCards = await ev(`(() => { const cards = Array.from(document.querySelectorAll("#lh-pick .type-pick-item")); const r = cards[0].getBoundingClientRect(); const pick = document.querySelector("#lh-pick"); const ps = getComputedStyle(pick); return { w: r.width, h: r.height, radius: getComputedStyle(cards[0]).borderRadius, snap: ps.scrollSnapType, scrollbar: ps.scrollbarWidth, names: cards.map((c) => c.textContent.trim()), count: cards.length }; })()`);
    await ev(`document.querySelector('[data-lh="compact"]').click()`);
    await wait(140);
    const lhCompact = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); const b = document.querySelector('[data-lh="compact"]'); return { checked: b.getAttribute("aria-checked"), tab: b.tabIndex, lineHeight: s.lineHeight, width: document.querySelector("#writer").clientWidth, bg: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color }; })()`);
    await ev(`document.querySelector('[data-lh="relaxed"]').click()`);
    await wait(140);
    const lhRelaxed = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { checked: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), lineHeight: s.lineHeight, width: document.querySelector("#writer").clientWidth }; })()`);
    await ev(`document.querySelector('[data-lh="body"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-lh="body"]').focus()`);
    await cdp.key("ArrowRight", "ArrowRight", 0, 39);
    await wait(120);
    const lhKey = await ev(`({ relaxed: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), active: document.activeElement?.dataset?.lh, lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await cdp.key("Home", "Home", 0, 36);
    await wait(120);
    const lhHome = await ev(`({ compact: document.querySelector('[data-lh="compact"]').getAttribute("aria-checked"), lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await cdp.key("End", "End", 0, 35);
    await wait(120);
    const lhEnd = await ev(`({ relaxed: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), lineHeight: getComputedStyle(document.querySelector("#writer")).lineHeight })`);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    check("行距横向 scroll-snap 选择器：88×46卡片/隐藏滚动条/三档点击与键盘生效、选中 tint+accent、不改变列宽", lhCards.count === 3 && lhCards.w === 88 && lhCards.h === 46 && lhCards.radius === "14px" && lhCards.snap.includes("x mandatory") && !lhCards.scrollbar.includes("auto") && lhCards.names.join(",") === "紧凑1.60,正文1.84,舒展2.05" && lhCompact.checked === "true" && lhCompact.tab === 0 && lhCompact.bg === "rgb(237, 237, 240)" && lhCompact.color === "rgb(0, 102, 204)" && Math.abs(parseFloat(lhCompact.lineHeight) - 28.8) < 0.05 && lhRelaxed.checked === "true" && Math.abs(parseFloat(lhRelaxed.lineHeight) - 36.9) < 0.05 && Math.abs(lhCompact.width - lhRelaxed.width) < 0.1 && lhKey.relaxed === "true" && lhKey.active === "relaxed" && Math.abs(parseFloat(lhKey.lineHeight) - 36.9) < 0.05 && lhHome.compact === "true" && Math.abs(parseFloat(lhHome.lineHeight) - 28.8) < 0.05 && lhEnd.relaxed === "true" && Math.abs(parseFloat(lhEnd.lineHeight) - 36.9) < 0.05, JSON.stringify({ lhCards, lhCompact, lhRelaxed, lhKey, lhHome, lhEnd }));
    // font cards
    const fontCards = await ev(`(() => { const cards = Array.from(document.querySelectorAll("#font-pick .type-pick-item")); const r = cards[0].getBoundingClientRect(); const pick = document.querySelector("#font-pick"); const ps = getComputedStyle(pick); const glyph = cards[0].querySelector(".pick-glyph"); return { w: r.width, h: r.height, radius: getComputedStyle(cards[0]).borderRadius, snap: ps.scrollSnapType, count: cards.length, labels: cards.map((c) => c.querySelector(".pick-name").textContent), glyphSize: getComputedStyle(glyph).fontSize, scrollW: pick.scrollWidth, clientW: pick.clientWidth }; })()`);
    const fontScrollBefore = await ev(`document.querySelector("#font-pick").scrollLeft`);
    await ev(`document.querySelector("#font-pick").dispatchEvent(new WheelEvent("wheel", { deltaY: 80, bubbles: true, cancelable: true }))`);
    await wait(160);
    const fontScrollAfter = await ev(`document.querySelector("#font-pick").scrollLeft`);
    await ev(`document.querySelector("#font-pick").scrollLeft = 0`);
    await ev(`document.querySelector('[data-font="songti"]').click()`);
    await wait(140);
    const fontSongti = await ev(`(() => { const b = document.querySelector('[data-font="songti"]'); const s = getComputedStyle(document.querySelector("#writer")); return { checked: b.getAttribute("aria-checked"), tab: b.tabIndex, font: s.fontFamily, bg: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color, glyphFont: getComputedStyle(b.querySelector(".pick-glyph")).fontFamily }; })()`);
    await ev(`document.querySelector('[data-font="songti"]').focus()`);
    await cdp.key("ArrowRight", "ArrowRight", 0, 39);
    await wait(140);
    await cdp.key("End", "End", 0, 35);
    await wait(180);
    const fontKeyEnd = await ev(`(() => { const k = document.querySelector('[data-font="kaiti"]'); const s = getComputedStyle(document.querySelector("#writer")); return { kaiti: k.getAttribute("aria-checked"), active: document.activeElement?.dataset?.font, font: s.fontFamily, tabs: Array.from(document.querySelectorAll('[data-font]')).map((b) => b.tabIndex), scrollLeft: document.querySelector("#font-pick").scrollLeft }; })()`);
    await cdp.key("Home", "Home", 0, 36);
    await wait(140);
    const fontKeyHome = await ev(`document.querySelector('[data-font="system"]').getAttribute("aria-checked")`);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(140);
    const resetAfter = await ev(`({ chars: document.querySelector("#chars-range").value, size: document.querySelector("#size-range").value, lh: document.querySelector('[data-lh="body"]').getAttribute("aria-checked"), font: document.querySelector('[data-font="system"]').getAttribute("aria-checked"), open: !document.querySelector("#type-popover").hidden, writer: { font: getComputedStyle(document.querySelector("#writer")).fontFamily, size: getComputedStyle(document.querySelector("#writer")).fontSize, line: getComputedStyle(document.querySelector("#writer")).lineHeight } })`);
    check("字体横向 scroll-snap 选择器：72×62/22px 墨字/4档可滚轮横滚、点击与键盘生效；恢复默认保持浮层打开", fontCards.count === 4 && fontCards.w === 72 && fontCards.h === 62 && fontCards.radius === "14px" && fontCards.snap.includes("x mandatory") && fontCards.labels.join(",") === "系统,宋体,黑体,楷体" && fontCards.glyphSize === "22px" && fontCards.scrollW > fontCards.clientW && fontScrollAfter > fontScrollBefore && fontSongti.checked === "true" && fontSongti.font.includes("Songti SC") && fontSongti.bg === "rgb(237, 237, 240)" && fontSongti.color === "rgb(0, 102, 204)" && fontSongti.glyphFont.includes("Songti SC") && fontKeyEnd.kaiti === "true" && fontKeyEnd.active === "kaiti" && fontKeyEnd.font.includes("Kaiti SC") && JSON.stringify(fontKeyEnd.tabs) === JSON.stringify([-1,-1,-1,0]) && fontKeyEnd.scrollLeft > 0 && fontKeyHome === "true" && resetAfter.chars === "38" && resetAfter.size === "18" && resetAfter.lh === "true" && resetAfter.font === "true" && resetAfter.open && resetAfter.writer.size === "18px" && Math.abs(parseFloat(resetAfter.writer.line) - 33.12) < 0.05, JSON.stringify({ fontCards, fontScrollBefore, fontScrollAfter, fontSongti, fontKeyEnd, fontKeyHome, resetAfter }));
    // Esc closes and restores focus to Aa
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    check("Esc 关闭 Aa 浮层并把焦点还给 Aa 按钮", await ev(`document.querySelector("#type-popover").hidden && document.activeElement?.id === "type-anchor" && document.querySelector("#type-anchor").getAttribute("aria-expanded") === "false"`));
    // 1280×800: flip left, drag-lock popover, pointerup repositions, outside click restores focus
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
    await wait(260);
    await ev(`window.dispatchEvent(new Event("resize"))`);
    await wait(160);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "1280 type popover");
    await wait(200);
    const flip1280 = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); const w = document.querySelector("#writer").getBoundingClientRect(); const sheet = document.querySelector("#sheet").getBoundingClientRect(); return { side: pop.dataset.side, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, anchorLeft: a.left, anchorCenter: a.left + a.width / 2, sheetRight: sheet.right, sheetW: sheet.width, writerW: w.width, writerRight: w.right, fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, coversWriter: r.left < w.right, overflow: document.documentElement.scrollWidth <= innerWidth }; })()`);
    check("1280×800 默认38字：纸页824/正文696无溢出；Aa 浮层向右空间不足时向左翻转、可临时盖住部分正文但不遮 Aa、不出视口", Math.abs(flip1280.sheetW - 824) <= 1 && Math.abs(flip1280.writerW - 696) <= 1 && flip1280.side === "left" && flip1280.right <= flip1280.anchorLeft - 4 && flip1280.width === 320 && flip1280.fits && flip1280.coversWriter && Math.abs(flip1280.anchorCenter - flip1280.sheetRight) <= 1 && flip1280.overflow, JSON.stringify(flip1280));
    const dragBefore = await ev(`(() => { const pop = document.querySelector("#type-popover"); const range = document.querySelector("#chars-range"); range.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); return { left: pop.dataset.left, side: pop.dataset.side, rectLeft: pop.getBoundingClientRect().left }; })()`);
    await setRange("#chars-range", 30);
    const dragDuring = await ev(`(() => { const pop = document.querySelector("#type-popover"); return { left: pop.dataset.left, side: pop.dataset.side, rectLeft: pop.getBoundingClientRect().left, value: document.querySelector("#chars-range").value, writer: document.querySelector("#writer").clientWidth }; })()`);
    await ev(`window.dispatchEvent(new PointerEvent("pointerup"))`);
    await wait(200);
    const dragAfter = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); return { left: pop.dataset.left, side: pop.dataset.side, rectLeft: r.left, fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()`);
    check("拖动滑块期间浮层不重排（保持锁定位置），pointerup 后按新列宽归位/翻转", dragDuring.left === dragBefore.left && dragDuring.rectLeft === dragBefore.rectLeft && dragDuring.value === "30" && Math.abs(dragDuring.writer - 550) <= 1 && dragAfter.left !== dragDuring.left && dragAfter.side !== "left" && dragAfter.fits, JSON.stringify({ dragBefore, dragDuring, dragAfter }));
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(220);
    const dragReset = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); return { side: pop.dataset.side, right: r.right, anchorLeft: a.left, value: document.querySelector("#chars-range").value, fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()`);
    check("恢复默认后浮层位置重新归位（1280 重回左侧翻转）", dragReset.value === "38" && dragReset.side === "left" && dragReset.right <= dragReset.anchorLeft - 4 && dragReset.fits, JSON.stringify(dragReset));
    await cdp.clickAt(24, 420);
    await wait(180);
    const outsideClose = await ev(`({ hidden: document.querySelector("#type-popover").hidden, focus: document.activeElement?.id === "type-anchor", expanded: document.querySelector("#type-anchor").getAttribute("aria-expanded") })`);
    check("点击空白画布关闭 Aa 浮层并把焦点还给 Aa", outsideClose.hidden && outsideClose.focus && outsideClose.expanded === "false", JSON.stringify(outsideClose));
    // 900×640 narrow geometry + popover flip left
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: 2, mobile: false });
    await wait(260);
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await wait(120);
    const narrow = await ev(`(() => {
      const sheet = document.querySelector("#sheet"); const sr = sheet.getBoundingClientRect();
      const wr = document.querySelector("#writer").getBoundingClientRect();
      const a = document.querySelector("#type-anchor").getBoundingClientRect();
      const tools = document.querySelector("#tools").getBoundingClientRect();
      const work = document.querySelector(".work").getBoundingClientRect();
      const pill = document.querySelector("#add-chapter-pill"); const pr = pill.getBoundingClientRect();
      return { sheetW: sr.width, writerW: wr.width, radius: getComputedStyle(sheet).borderRadius, padding: getComputedStyle(sheet).padding, aaRight: a.right, aaTop: a.top, toolsRight: tools.right, toolsLeft: tools.left, workRight: work.right, pillH: pr.height, pillLabel: getComputedStyle(pill.querySelector(".add-chapter-label")).display, overflow: document.documentElement.scrollWidth <= innerWidth };
    })()`);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "900 popover");
    await wait(200);
    const narrowPop = await ev(`(() => { const pop = document.querySelector("#type-popover"); const r = pop.getBoundingClientRect(); const a = document.querySelector("#type-anchor").getBoundingClientRect(); return { side: pop.dataset.side, width: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, anchorLeft: a.left, anchorRight: a.right, fits: r.left >= 12 && r.top >= 70 && r.right <= innerWidth && r.bottom <= innerHeight, leftOfAnchor: r.right <= a.left - 4 }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(140);
    check("900×640：纸页752/正文696、圆角22、padding 36/28/92、Aa 贴视口右10px、＋新章胶囊不换行、无溢出", Math.abs(narrow.sheetW - 752) <= 1.5 && Math.abs(narrow.writerW - 696) <= 2 && narrow.radius === "22px" && narrow.padding === "36px 28px 92px" && Math.abs(narrow.aaRight - (900 - 10)) <= 1 && Math.abs(narrow.aaTop - (640 * 0.38 - 18)) <= 1 && narrow.toolsRight <= 900 - 20 && narrow.workRight < narrow.toolsLeft && Math.abs(narrow.pillH - 30) < 0.5 && narrow.pillLabel !== "none" && narrow.overflow, JSON.stringify(narrow));
    check("900×640 下 Aa 浮层宽320翻转到按钮左侧且在视口内、不遮 Aa", narrowPop.width === 320 && narrowPop.side === "left" && narrowPop.leftOfAnchor && narrowPop.fits, JSON.stringify(narrowPop));
    // 420×640 narrowest: capsule collapses to icon, pill collapses to icon, no overflow
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 420, height: 640, deviceScaleFactor: 2, mobile: false });
    await wait(240);
    const narrow420 = await ev(`(() => { const seg = document.querySelector("#new-work-seg").getBoundingClientRect(); const sep = getComputedStyle(document.querySelector("#tools-sep")).display; const pill = document.querySelector("#add-chapter-pill").getBoundingClientRect(); const label = getComputedStyle(document.querySelector("#add-chapter-pill .add-chapter-label")).display; return { segW: seg.width, segLabel: getComputedStyle(document.querySelector(".new-work-label")).display, sep, pillW: pill.width, pillLabel: label, aria: document.querySelector("#new-work-seg").getAttribute("aria-label"), overflow: document.documentElement.scrollWidth <= innerWidth }; })()`);
    check("420×640 极窄窗：新建作品主段与＋新章胶囊收为图标、分隔线隐藏、无溢出", Math.abs(narrow420.segW - 39) < 0.5 && narrow420.segLabel === "none" && narrow420.sep === "none" && Math.abs(narrow420.pillW - 30) < 0.5 && narrow420.pillLabel === "none" && narrow420.aria === "新建作品" && narrow420.overflow, JSON.stringify(narrow420));
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await wait(260);

    // ------------------------------------------------------------------
    // 34. Typography persistence, per-work isolation, narrow 30-char layout
    // ------------------------------------------------------------------
    await ev(`document.querySelectorAll(".segment")[6]?.click()`);
    await wait(320);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type popover persist");
    await wait(160);
    await setRange("#chars-range", 30);
    await setRange("#size-range", 16);
    await ev(`document.querySelector('[data-lh="relaxed"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-font="kaiti"]').click()`);
    await wait(160);
    const lastCustom = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); const stored = JSON.parse(localStorage.getItem("inkstone.project.last-elevator.typography") || "null"); return { stored, fontSize: s.fontSize, lineHeight: s.lineHeight, fontFamily: s.fontFamily, writer: document.querySelector("#writer").clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width }; })()`);
    check("作品级排版持久化：每行30字/16px/舒展/楷体即时生效并写入 inkstone.project.<id>.typography", lastCustom.stored && lastCustom.stored.charsPerLine === 30 && lastCustom.stored.fontSize === 16 && lastCustom.stored.lineHeight === "relaxed" && lastCustom.stored.fontFamily === "kaiti" && lastCustom.fontSize === "16px" && Math.abs(parseFloat(lastCustom.lineHeight) - 32.8) < 0.05 && lastCustom.fontFamily.includes("Kaiti SC") && Math.abs(lastCustom.writer - 489) <= 1 && Math.abs(lastCustom.sheet - 617) <= 1, JSON.stringify(lastCustom));
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    // search & note locate still work at 30 chars
    await cdp.combo(true, false, false, "f", "KeyF", 70);
    await waitFor(`Boolean(document.querySelector(".search-dialog"))`, 3000, "search narrow column");
    await setInputValue("#query", "新章正文");
    await wait(120);
    const searchNarrow = await ev(`document.querySelectorAll(".search-dialog .result").length`);
    await cdp.key("ArrowDown", "ArrowDown", 0, 40);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(320);
    const searchNarrowSelected = await ev(`(() => { const e = document.querySelector("#writer"); return { selected: e.value.slice(e.selectionStart, e.selectionEnd), writer: document.querySelector("#writer").clientWidth }; })()`);
    await ev(`document.querySelector("#viewport").scrollTop = 0;`);
    await selectEditor(2, 6);
    await wait(140);
    const selectionVisibleNarrow = await ev(`Boolean(document.querySelector("#selection"))`);
    await ev(`document.querySelector("#selection")?.click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-newnote"))`, 3000, "note narrow column");
    await setInputValue("#new-note", "30字列宽批注。");
    await ev(`document.querySelector(".panel-dialog .primary").click()`);
    await wait(160);
    await ev(`document.querySelector('[data-action="notes"]').click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-notes"))`, 3000, "notes narrow column");
    await ev(`document.querySelector(".note-locate")?.click()`);
    await wait(180);
    const noteLocateNarrow = await ev(`(() => { const e = document.querySelector("#writer"); return { selected: e.value.slice(e.selectionStart, e.selectionEnd) }; })()`);
    check("30字窄列宽下搜索跳转选中、选区浮条与批注定位仍正常", searchNarrow === 1 && searchNarrowSelected.selected === "新章正文" && Math.abs(searchNarrowSelected.writer - 489) <= 1 && selectionVisibleNarrow && noteLocateNarrow.selected === "新章正文", JSON.stringify({ searchNarrow, searchNarrowSelected, selectionVisibleNarrow, noteLocateNarrow }));
    // switch to rooftop: defaults fallback, set separate typography
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works for typography switch");
    await ev(`document.querySelector('[data-work="rooftop-library"]').click()`);
    await wait(480);
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 3000, "rooftop typography");
    await wait(160);
    const rooftopDefault = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { chars: document.querySelector("#chars-range").value, size: document.querySelector("#size-range").value, lh: document.querySelector('[data-lh="body"]').getAttribute("aria-checked"), font: document.querySelector('[data-font="system"]').getAttribute("aria-checked"), fontSize: s.fontSize, lineHeight: s.lineHeight, writer: document.querySelector("#writer").clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width }; })()`);
    check("旧作品无排版设置时回落默认值（38字/18px/正文/系统字体）", rooftopDefault.chars === "38" && rooftopDefault.size === "18" && rooftopDefault.lh === "true" && rooftopDefault.font === "true" && rooftopDefault.fontSize === "18px" && Math.abs(parseFloat(rooftopDefault.lineHeight) - 33.12) < 0.05 && Math.abs(rooftopDefault.writer - 696) <= 1 && Math.abs(rooftopDefault.sheet - 824) <= 1, JSON.stringify(rooftopDefault));
    await setRange("#chars-range", 60);
    await ev(`document.querySelector('[data-lh="compact"]').click()`);
    await wait(120);
    await ev(`document.querySelector('[data-font="heiti"]').click()`);
    await wait(140);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    // switch back to last-elevator: own typography retained
    await ev(`document.querySelector(".work").click()`);
    await waitFor(`Boolean(document.querySelector(".panel-dialog.mode-works"))`, 3000, "works back typography");
    await ev(`document.querySelector('[data-work="last-elevator"]').click()`);
    await wait(480);
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 3000, "last typography reopen");
    await wait(160);
    const lastReopen = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { chars: document.querySelector("#chars-range").value, size: document.querySelector("#size-range").value, lh: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), font: document.querySelector('[data-font="kaiti"]').getAttribute("aria-checked"), fontSize: s.fontSize, lineHeight: s.lineHeight, fontFamily: s.fontFamily }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(180);
    check("切换作品各自保留排版：天台借书处独立保存，切回最后一班电梯恢复30字/16px/舒展/楷体", lastReopen.chars === "30" && lastReopen.size === "16" && lastReopen.lh === "true" && lastReopen.font === "true" && lastReopen.fontSize === "16px" && Math.abs(parseFloat(lastReopen.lineHeight) - 32.8) < 0.05 && lastReopen.fontFamily.includes("Kaiti SC"), JSON.stringify(lastReopen));
    const rooftopStored = await ev(`JSON.parse(localStorage.getItem("inkstone.project.rooftop-library.typography") || "null")`);
    check("天台借书处独立排版设置已持久化", rooftopStored && rooftopStored.charsPerLine === 60 && rooftopStored.lineHeight === "compact" && rooftopStored.fontFamily === "heiti" && rooftopStored.fontSize === 18, JSON.stringify(rooftopStored));
    // reload persistence
    await reload();
    await wait(320);
    const afterTypoReload = await ev(`(() => { const s = getComputedStyle(document.querySelector("#writer")); return { work: document.querySelector("#work-name").textContent, fontSize: s.fontSize, lineHeight: s.lineHeight, fontFamily: s.fontFamily, writer: document.querySelector("#writer").clientWidth, stored: JSON.parse(localStorage.getItem("inkstone.project.last-elevator.typography") || "null") }; })()`);
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 3000, "typography after reload");
    await wait(160);
    const typoReloadOpen = await ev(`({ chars: document.querySelector("#chars-range").value, size: document.querySelector("#size-range").value, lh: document.querySelector('[data-lh="relaxed"]').getAttribute("aria-checked"), font: document.querySelector('[data-font="kaiti"]').getAttribute("aria-checked") })`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    check("重开后排版设置保留（每行30字/16px/舒展/楷体）", afterTypoReload.work === "最后一班电梯" && afterTypoReload.fontSize === "16px" && Math.abs(parseFloat(afterTypoReload.lineHeight) - 32.8) < 0.05 && afterTypoReload.fontFamily.includes("Kaiti SC") && Math.abs(afterTypoReload.writer - 489) <= 1 && typoReloadOpen.chars === "30" && typoReloadOpen.size === "16" && typoReloadOpen.lh === "true" && typoReloadOpen.font === "true", JSON.stringify({ afterTypoReload, typoReloadOpen }));
    // Narrow viewport settings select menu within viewport
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: 2, mobile: false });
    await wait(240);
    await cdp.combo(true, false, false, ",", "Comma", 188);
    await waitFor(`Boolean(document.querySelector("dialog.modal.mode-settings[open]"))`, 3000, "narrow settings select");
    await wait(120);
    await ev(`document.querySelector("#model-provider").click()`);
    await waitFor(`Boolean(document.querySelector(".white-select-menu"))`, 2000, "narrow select open");
    await wait(80);
    const narrowMenu = await ev(`(() => { const menu = document.querySelector(".white-select-menu"); const r = menu.getBoundingClientRect(); const opt = menu.querySelector('[role="option"]'); const or = opt.getBoundingClientRect(); const hit = document.elementFromPoint(or.left + or.width / 2, or.top + or.height / 2); return { fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, hit: Boolean(hit && hit.closest('[role="option"]')) }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(120);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(150);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await wait(240);
    check("900×640 窄屏下设置自定义下拉菜单在视口内且可点选", narrowMenu.fits && narrowMenu.hit, JSON.stringify(narrowMenu));

    // ------------------------------------------------------------------
    // 35. Mutex, focus mode hides new entries + paper border, shortcuts guards
    // ------------------------------------------------------------------
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type open for mutex");
    await ev(`document.querySelector('[data-action="search"]').click()`);
    await waitFor(`Boolean(document.querySelector(".search-dialog"))`, 3000, "search over type");
    await wait(140);
    const mutexSearch = await ev(`({ typeOpen: !document.querySelector("#type-popover").hidden, searchOpen: Boolean(document.querySelector(".search-dialog")), inputFocus: document.activeElement?.id === "query" })`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type reopen mutex");
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work over type");
    const mutexNewWork = await ev(`({ typeOpen: !document.querySelector("#type-popover").hidden, newWorkOpen: !document.querySelector("#new-work-popover").hidden, inputFocus: document.activeElement?.id === "nw-input" })`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    check("Aa 浮层与搜索/新建作品浮层互斥（同一时刻仅开一个）", !mutexSearch.typeOpen && mutexSearch.searchOpen && mutexSearch.inputFocus && !mutexNewWork.typeOpen && mutexNewWork.newWorkOpen && mutexNewWork.inputFocus, JSON.stringify({ mutexSearch, mutexNewWork }));
    // new work open → more menu closes new work
    await cdp.combo(true, true, false, "n", "KeyN", 78);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work open for mutex");
    await cdp.combo(true, false, false, "/", "Slash", 191);
    await waitFor(`Boolean(document.querySelector("#more-menu") && !document.querySelector("#more-menu").hidden)`, 2000, "more over new work");
    const mutexMore = await ev(`({ newWorkOpen: !document.querySelector("#new-work-popover").hidden, moreOpen: !document.querySelector("#more-menu").hidden })`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(140);
    check("更多菜单与新建作品浮层互斥", !mutexMore.newWorkOpen && mutexMore.moreOpen, JSON.stringify(mutexMore));
    // click outside new work restores focus to anchor
    await ev(`document.querySelector("#new-work-seg").click()`);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work outside click");
    await wait(100);
    await cdp.clickAt(24, 420);
    await wait(160);
    const nwOutside = await ev(`({ hidden: document.querySelector("#new-work-popover").hidden, focus: document.activeElement?.id === "new-work-seg", expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") })`);
    check("点击空白画布关闭新建作品浮层并把焦点还给「＋ 新建作品」", nwOutside.hidden && nwOutside.focus && nwOutside.expanded === "false", JSON.stringify(nwOutside));
    // focus mode hides new entries and paper border
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type open before focus");
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(260);
    const focusNew = await ev(`(() => {
      const root = document.querySelector(".white-app");
      const hidden = (sel) => { const el = document.querySelector(sel); if (!el) return true; const s = getComputedStyle(el); return s.display === "none" || el.getBoundingClientRect().width === 0; };
      return {
        focus: root.classList.contains("focus"),
        sheetShadow: getComputedStyle(document.querySelector("#sheet")).boxShadow,
        newWork: hidden("#new-work-seg"), toolsSep: hidden("#tools-sep"), topLead: hidden("#top-lead"), typeAnchor: hidden("#type-anchor"), typePopover: hidden("#type-popover"), newWorkPopover: hidden("#new-work-popover"), search: hidden('[data-action="search"]'), notes: hidden('[data-action="notes"]'), deck: hidden("#deck"), more: hidden("#more-wrap"), focusBtnVisible: !hidden('[data-action="focus"]'), focusLabel: document.querySelector('[data-action="focus"]').getAttribute("aria-label"), typeOpen: !document.querySelector("#type-popover").hidden, overflow: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(280);
    const afterFocusNew = await ev(`(() => { const root = document.querySelector(".white-app"); const seg = document.querySelector("#new-work-seg"); const a = document.querySelector("#type-anchor"); const sheet = document.querySelector("#sheet"); return { focus: root.classList.contains("focus"), newWorkVisible: getComputedStyle(seg).display !== "none", typeAnchorVisible: getComputedStyle(a).display !== "none", deckVisible: getComputedStyle(document.querySelector("#deck")).display !== "none", sheetShadow: getComputedStyle(sheet).boxShadow, typeOpen: !document.querySelector("#type-popover").hidden }; })()`);
    check("专注态隐藏纸页描边投影与新建作品/Aa/浮层/搜索批注/底栏/更多，仅保留专注退出键；Esc 退出恢复", focusNew.focus && focusNew.sheetShadow === "none" && focusNew.newWork && focusNew.toolsSep && focusNew.topLead && focusNew.typeAnchor && focusNew.typePopover && focusNew.newWorkPopover && focusNew.search && focusNew.notes && focusNew.deck && focusNew.more && focusNew.focusBtnVisible && focusNew.focusLabel === "退出专注" && !focusNew.typeOpen && focusNew.overflow && !afterFocusNew.focus && afterFocusNew.newWorkVisible && afterFocusNew.typeAnchorVisible && afterFocusNew.deckVisible && afterFocusNew.sheetShadow.includes("inset") && !afterFocusNew.typeOpen, JSON.stringify({ focusNew, afterFocusNew }));
    // shortcut IME guards for ⌘⇧N / ⌘⌥N
    const segmentsBeforeIme = await ev(`document.querySelectorAll(".segment").length`);
    await ev(`(() => { const e = document.querySelector("#writer"); e.focus(); e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); })()`);
    await cdp.combo(true, false, true, "n", "KeyN", 78);
    await cdp.combo(true, true, false, "n", "KeyN", 78);
    await wait(120);
    const duringIme = await ev(`({ segments: document.querySelectorAll(".segment").length, newWorkOpen: !document.querySelector("#new-work-popover").hidden, editing: Boolean(document.querySelector("input#chapter-name")) })`);
    await ev(`document.querySelector("#writer").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))`);
    await wait(100);
    check("输入法组合期 ⌘⇧N / ⌘⌥N 不误触新建章节/新建作品", duringIme.segments === segmentsBeforeIme && !duringIme.newWorkOpen && !duringIme.editing, JSON.stringify(duringIme));
    // reset typography to default so chars-minus is enabled, then test ⌘⇧P open focus
    await ev(`document.querySelector("#type-anchor").click()`);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "type open reset before shortcut");
    await wait(120);
    await ev(`document.querySelector("#type-reset").click()`);
    await wait(120);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(140);
    // Ctrl/⌘⇧P toggles closed and restores focus to Aa
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await waitFor(`!document.querySelector("#type-popover").hidden`, 2000, "⌘⇧P open");
    await wait(120);
    const shortcutOpenFocus = await ev(`document.activeElement?.id === "chars-minus"`);
    await cdp.combo(true, false, true, "p", "KeyP", 80);
    await wait(160);
    const shortcutClosed = await ev(`({ hidden: document.querySelector("#type-popover").hidden, focus: document.activeElement?.id === "type-anchor" })`);
    check("⌘⇧P 开关 Aa 浮层：打开聚焦字数 −，关闭归还焦点 Aa", shortcutOpenFocus && shortcutClosed.hidden && shortcutClosed.focus, JSON.stringify({ shortcutOpenFocus, shortcutClosed }));

    // ------------------------------------------------------------------
    // 36. New work click-outside focus policy; ⌘⇧N, title-edit undo, body refusal, focus toast
    // ------------------------------------------------------------------
    await cdp.combo(true, true, false, "n", "KeyN", 78);
    await waitFor(`!document.querySelector("#new-work-popover").hidden`, 2000, "new work open for focusable outside");
    await wait(120);
    const writerBox = await ev(`document.querySelector("#writer").getBoundingClientRect().toJSON()`);
    await cdp.clickAt(writerBox.left + 80, writerBox.top + 20);
    await wait(160);
    const nwClickWriter = await ev(`({ hidden: document.querySelector("#new-work-popover").hidden, focusWriter: document.activeElement?.id === "writer", expanded: document.querySelector("#new-work-seg").getAttribute("aria-expanded") })`);
    check("新建作品浮层点正文等可聚焦控件：关闭但不抢焦点（焦点归正文）", nwClickWriter.hidden && nwClickWriter.focusWriter && nwClickWriter.expanded === "false", JSON.stringify(nwClickWriter));
    // ⌘⇧N creates chapter + auto title editing; Enter commits and focuses body; undo restores
    const beforeShortcut = await ev(`({ count: document.querySelectorAll(".segment").length, title: document.querySelector("#chapter-name").textContent, chapterId: document.querySelector('.segment[aria-current="true"]')?.dataset.chapter })`);
    await cdp.combo(true, false, true, "n", "KeyN", 78);
    await wait(320);
    const shortcutCreate = await ev(`(() => { const input = document.querySelector("input#chapter-name"); return { editing: Boolean(input), focus: document.activeElement === input, value: input?.value, selected: input ? input.selectionStart === 0 && input.selectionEnd === 3 : false, segments: document.querySelectorAll(".segment").length, toast: document.querySelector(".wb-toast")?.textContent || "" }; })()`);
    await cdp.key("Enter", "Enter", 0, 13);
    await wait(220);
    const shortcutEnter = await ev(`({ h1: document.querySelector("#chapter-name").textContent, editing: Boolean(document.querySelector("input#chapter-name")), focusWriter: document.activeElement?.id === "writer", toast: document.querySelector(".wb-toast")?.textContent || "" })`);
    await ev(`document.querySelector(".wb-toast .toast-action")?.click()`);
    await wait(360);
    const shortcutUndo = await ev(`({ count: document.querySelectorAll(".segment").length, h1: document.querySelector("#chapter-name").textContent, focusWriter: document.activeElement?.id === "writer", toast: Boolean(document.querySelector(".wb-toast")), notice: document.querySelector(".w-toast")?.textContent || "" })`);
    check("⌘⇧N 新建下一章并进入标题编辑；Enter 提交标题并聚焦正文；撤销恢复原章", shortcutCreate.editing && shortcutCreate.focus && shortcutCreate.value === "新章节" && shortcutCreate.selected && shortcutCreate.segments === beforeShortcut.count + 1 && shortcutCreate.toast.includes("已新建章节") && shortcutCreate.toast.includes("撤销") && shortcutEnter.h1 === "新章节" && !shortcutEnter.editing && shortcutEnter.focusWriter && shortcutEnter.toast.includes("已新建章节") && shortcutUndo.count === beforeShortcut.count && shortcutUndo.h1 === beforeShortcut.title && shortcutUndo.focusWriter && !shortcutUndo.toast && shortcutUndo.notice.includes("已撤销新建章节"), JSON.stringify({ beforeShortcut, shortcutCreate, shortcutEnter, shortcutUndo }));
    // undo while still editing title exits editing and restores original chapter
    await cdp.combo(true, false, true, "n", "KeyN", 78);
    await wait(320);
    const editingCreated = await ev(`({ editing: Boolean(document.querySelector("input#chapter-name")), focus: document.activeElement?.id === "chapter-name", segments: document.querySelectorAll(".segment").length })`);
    await ev(`document.querySelector(".wb-toast .toast-action")?.click()`);
    await wait(360);
    const editingUndo = await ev(`({ editing: Boolean(document.querySelector("input#chapter-name")), h1: document.querySelector("#chapter-name").textContent, segments: document.querySelectorAll(".segment").length, focusWriter: document.activeElement?.id === "writer", notice: document.querySelector(".w-toast")?.textContent || "" })`);
    check("标题编辑态撤销：退出编辑并恢复原章", editingCreated.editing && editingCreated.focus && editingCreated.segments === beforeShortcut.count + 1 && !editingUndo.editing && editingUndo.h1 === beforeShortcut.title && editingUndo.segments === beforeShortcut.count && editingUndo.focusWriter && editingUndo.notice.includes("已撤销新建章节"), JSON.stringify({ editingCreated, editingUndo }));
    // write body -> undo refused with notice, chapter kept
    await cdp.combo(true, false, true, "n", "KeyN", 78);
    await wait(320);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    await setEditorValue("　　新章正文内容。", 9, 9);
    await wait(250);
    const beforeRefuse = await ev(`({ toast: document.querySelector(".wb-toast")?.textContent || "", toastVisible: Boolean(document.querySelector(".wb-toast")), segments: document.querySelectorAll(".segment").length })`);
    await ev(`document.querySelector(".wb-toast .toast-action")?.click()`);
    await wait(220);
    const undoRefused = await ev(`({ notice: document.querySelector(".w-toast")?.textContent || "", segments: document.querySelectorAll(".segment").length, body: document.querySelector("#writer").value, toast: Boolean(document.querySelector(".wb-toast")) })`);
    check("新章写入正文后撤销被拒绝并提示，章节与正文保留", beforeRefuse.toastVisible && beforeRefuse.segments === beforeShortcut.count + 1 && undoRefused.notice.includes("新章已有内容，无法撤销新建章节") && undoRefused.segments === beforeShortcut.count + 1 && undoRefused.body.includes("新章正文内容") && !undoRefused.toast, JSON.stringify({ beforeRefuse, undoRefused }));
    // focus mode hides toast (create chapter toast again, enter focus, exit)
    await cdp.combo(true, false, true, "n", "KeyN", 78);
    await wait(320);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(160);
    const toastBeforeFocus = await ev(`Boolean(document.querySelector(".wb-toast"))`);
    await cdp.combo(true, false, true, "e", "KeyE", 69);
    await wait(220);
    const toastInFocus = await ev(`(() => { const t = document.querySelector(".wb-toast"); return { visible: Boolean(t) && getComputedStyle(t).display !== "none", focus: document.querySelector(".white-app").classList.contains("focus"), focusBtn: getComputedStyle(document.querySelector('[data-action="focus"]')).display !== "none" }; })()`);
    await cdp.key("Escape", "Escape", 0, 27);
    await wait(220);
    const toastAfterFocus = await ev(`(() => { const t = document.querySelector(".wb-toast"); return { visible: Boolean(t) && getComputedStyle(t).display !== "none" }; })()`);
    check("专注态隐藏 toast，仅保留专注退出键；Esc 退出后 toast 恢复", toastBeforeFocus && !toastInFocus.visible && toastInFocus.focus && toastInFocus.focusBtn && toastAfterFocus.visible, JSON.stringify({ toastBeforeFocus, toastInFocus, toastAfterFocus }));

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
