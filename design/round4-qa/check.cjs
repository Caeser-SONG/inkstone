#!/usr/bin/env node
/*
 * 墨舟 · 纯白版第四轮设计稿离线验证脚本（无第三方依赖）
 * 运行：node design/round4-qa/check.cjs
 * 使用本机 Chrome headless + DevTools Protocol，通过 file:// 离线打开 design/round4.html。
 * 产物：check.log、results.json、01–13 截图（design/round4-qa/）。
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");

const QA_DIR = __dirname;
const ROOT = path.resolve(QA_DIR, "..", "..");
const HTML = path.join(ROOT, "design", "round4.html");
const URL = pathToFileURL(HTML).href;
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9461;

const logLines = [];
function log(line) {
  logLines.push(line);
  console.log(line);
}
let failed = 0;
const results = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failed++;
  results.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on("error", reject);
  });
}
function waitHttp(url, tries = 150) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => {
          if (++n >= tries) reject(new Error("timeout " + url));
          else setTimeout(tick, 120);
        });
    };
    tick();
  });
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.consoleErrors = [];
    this.requests = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params.exceptionDetails;
        this.errors.push(d.exception?.description || d.text);
      } else if (msg.method === "Runtime.consoleAPICalled") {
        if (msg.params.type === "error") {
          this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
        }
      } else if (msg.method === "Network.requestWillBeSent") {
        this.requests.push(msg.params.request.url);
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
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  }
  async waitFor(expression, timeout = 6000, label = expression) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await this.evaluate(expression)) return true;
      } catch {}
      await wait(60);
    }
    throw new Error("waitFor timeout: " + label);
  }
  async key(key, code, modifiers = 0, vk = 0) {
    const params = {
      key,
      code,
      modifiers,
      windowsVirtualKeyCode: vk || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
      nativeVirtualKeyCode: vk || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
    };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  }
  async combo({ meta = false, ctrl = false, shift = false, alt = false, key, code, vk }) {
    let modifiers = 0;
    if (alt) modifiers |= 1;
    if (ctrl) modifiers |= 2;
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
  async clickAt(x, y) {
    await this.mouseMove(x, y);
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }
  async drag(x1, y1, x2, y2, steps = 10) {
    await this.mouseMove(x1, y1);
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const x = x1 + ((x2 - x1) * i) / steps;
      const y = y1 + ((y2 - y1) * i) / steps;
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
      await wait(12);
    }
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
  }
  async wheel(x, y, deltaY, deltaX = 0) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX, deltaY });
  }
  async insertText(text) {
    await this.send("Input.insertText", { text });
  }
}

const SHOT_DIR = path.join(QA_DIR);
async function main() {
  if (!fs.existsSync(CHROME)) throw new Error("Chrome not found: " + CHROME);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-r4-"));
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
      "--hide-scrollbars",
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
    await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);
    await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const target = targets.find((t) => t.type === "page");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Log.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await cdp.send("Page.navigate", { url: URL });
    await cdp.waitFor(`Boolean(window.__round4 && document.querySelector("#writer") && document.querySelector("#new-work-seg") && document.querySelector("#type-popover"))`, 8000, "boot");
    await wait(250);

    const ev = (expr) => cdp.evaluate(expr);
    const key = (k, c, m, vk) => cdp.key(k, c, m, vk);
    const combo = (opts) => cdp.combo(opts);
    const setViewport = async (w, h) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await wait(200);
    };
    const setReducedMotion = async (value) => {
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
      await wait(90);
    };
    const reload = async () => {
      await cdp.send("Page.reload", { ignoreCache: true });
      await wait(320);
      await cdp.waitFor(`Boolean(window.__round4 && document.querySelector("#writer"))`, 8000, "reload");
      await wait(200);
    };
    const centerOf = async (selector) => {
      const r = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
      if (!r) throw new Error("centerOf: missing " + selector);
      return r;
    };
    const clickSel = async (selector) => {
      const r = await centerOf(selector);
      await cdp.clickAt(r.x, r.y);
      await wait(110);
    };
    const clickInPanel = async (selector) => {
      await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.scrollIntoView({ block: "center", inline: "nearest" }); })()`);
      await wait(100);
      await clickSel(selector);
    };
    const hideReviewBar = () => ev(`(() => { const el = document.getElementById('review-bar'); if (el) el.style.visibility = 'hidden'; })()`);
    const showReviewBar = () => ev(`(() => { const el = document.getElementById('review-bar'); if (el) el.style.visibility = ''; })()`);
    const setValue = async (selector, value) =>
      ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const shot = async (name, clip) => {
      const params = { format: "png", fromSurface: true, captureBeyondViewport: false };
      if (clip) params.clip = { ...clip, scale: clip.scale || 1 };
      const res = await cdp.send("Page.captureScreenshot", params);
      fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(res.data, "base64"));
      log(`SHOT  ${name}${clip ? `  clip=${JSON.stringify(clip)}` : ""}`);
    };

    /* ============================================================
       A. Token / 画布 / 纸页 / 5 个锚点 / 方案 A 主操作胶囊
       ============================================================ */
    log("\n== A. Token / 画布 / 纸页 / 锚点 / 方案 A 胶囊 ==");
    const tokens = await ev(`(() => {
      const s = getComputedStyle(document.getElementById('app'));
      const pick = (k) => s.getPropertyValue(k).trim().toLowerCase();
      return {
        canvas: pick('--canvas'), ink: pick('--ink'), body: pick('--body'), accent: pick('--accent'),
        current: pick('--current'), edge: pick('--edge'), muted: pick('--muted'), hover: pick('--hover'),
        tint: pick('--tint'), panel: pick('--panel'), glass: pick('--glass'), workHover: pick('--work-hover'),
        emphasis: pick('--emphasis'), focus: pick('--focus'),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        appBg: getComputedStyle(document.getElementById('app')).backgroundColor,
        sheetBg: getComputedStyle(document.getElementById('sheet')).backgroundColor,
        themeNodes: document.querySelectorAll('[data-theme], .theme-toggle, [data-action="theme"]').length,
        text: document.body.innerText,
        compare: document.getElementById('app').dataset.compare,
        scheme: document.getElementById('app').dataset.scheme,
      };
    })()`);
    check("纯白 token 未变：canvas/ink/body/accent/current/edge/muted/hover/tint/panel/glass/work-hover/emphasis/focus",
      tokens.canvas === "#ffffff" && tokens.ink === "#1d1d1f" && tokens.body === "#1d1d1f" && tokens.accent === "#0066cc" &&
      tokens.current === "#0066cc" && tokens.edge === "#d3d3d8" && tokens.muted === "#56565c" && tokens.hover === "#eeeef0" &&
      tokens.tint === "#ededf0" && tokens.panel === "#ffffff" && tokens.glass === "#ffffff" && tokens.workHover === "#f3f3f5" &&
      tokens.emphasis === "#3b3b40" && tokens.focus === "#62626b",
      JSON.stringify({ canvas: tokens.canvas, ink: tokens.ink, accent: tokens.accent, edge: tokens.edge, workHover: tokens.workHover }));
    check("画布 body / .white-app / 纸页 .sheet 均为 #FFFFFF", tokens.bodyBg === "rgb(255, 255, 255)" && tokens.appBg === "rgb(255, 255, 255)" && tokens.sheetBg === "rgb(255, 255, 255)", `${tokens.bodyBg} / ${tokens.appBg} / ${tokens.sheetBg}`);
    check("无主题切换 / 无柔灰 / 无鸢尾紫 / 无渐变背景", tokens.themeNodes === 0 && !/柔灰|鸢尾紫|主题切换|调色/.test(tokens.text) && tokens.compare === "new" && tokens.scheme === "a");

    const sheet1440 = await ev(`(() => {
      const sheet = document.getElementById('sheet');
      const writer = document.getElementById('writer');
      const app = document.getElementById('app');
      const vp = document.getElementById('viewport');
      const cs = getComputedStyle(sheet);
      const sr = sheet.getBoundingClientRect();
      const wr = writer.getBoundingClientRect();
      return {
        sheetW: sr.width, sheetLeft: sr.left, sheetRight: sr.right, sheetTop: sr.top,
        writerW: wr.width, writerRight: wr.right,
        mw: parseFloat(app.style.getPropertyValue('--manuscript-width')),
        padT: cs.paddingTop, padL: cs.paddingLeft, padR: cs.paddingRight, padB: cs.paddingBottom,
        radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, minH: cs.minHeight,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        vpOverflow: vp.scrollWidth - vp.clientWidth,
      };
    })()`);
    check("纸页宽度 = 正文列 + 128px（1440×900：824 = 696 + 128），正文列 = --manuscript-width",
      Math.abs(sheet1440.sheetW - (sheet1440.mw + 128)) < 0.5 && Math.abs(sheet1440.mw - 696) < 0.5 && Math.abs(sheet1440.writerW - sheet1440.mw) < 0.5,
      `sheet=${sheet1440.sheetW}, mw=${sheet1440.mw}, writer=${sheet1440.writerW}`);
    check("纸页内边距 52/64/96、圆角 28px、最小高 702px、inset 淡描边 + 双层柔和投影",
      sheet1440.padT === "52px" && sheet1440.padL === "64px" && sheet1440.padR === "64px" && sheet1440.padB === "96px" && sheet1440.radius === "28px" && sheet1440.minH === "702px" &&
      /inset/.test(sheet1440.shadow) && /rgba\(0, 0, 0, 0\.03\)/.test(sheet1440.shadow) && /rgba\(0, 0, 0, 0\.0(45|43)\)/.test(sheet1440.shadow),
      JSON.stringify({ pad: [sheet1440.padT, sheet1440.padL, sheet1440.padB], radius: sheet1440.radius, minH: sheet1440.minH }));
    check("1440×900 无横向溢出且纸页在视口内", sheet1440.docOverflow <= 0 && sheet1440.vpOverflow <= 0 && sheet1440.sheetLeft >= 0 && sheet1440.sheetRight <= 1440);

    const anchors = await ev(`(() => {
      const q = (s) => document.querySelector(s);
      const work = q('#work-btn').getBoundingClientRect();
      const sheet = q('#sheet').getBoundingClientRect();
      const anchor = q('#type-anchor').getBoundingClientRect();
      const deck = q('#deck').getBoundingClientRect();
      const more = q('.more-wrap').getBoundingClientRect();
      const pill = q('#add-chapter-pill').getBoundingClientRect();
      return {
        work: Boolean(work.width), sheet: Boolean(sheet.width), anchorCenter: anchor.left + anchor.width / 2, sheetRight: sheet.right,
        deckInside: deck.left >= 0 && deck.right <= innerWidth && deck.bottom <= innerHeight, moreInside: more.left >= 0 && more.bottom <= innerHeight,
        pillInsideDeck: pill.left >= deck.left && pill.right <= deck.right,
        text: q('#new-work-seg').textContent.replace(/\\s+/g, ' ').trim(),
      };
    })()`);
    check("主页 5 个锚点齐备：左上作品切换 / 右上主操作胶囊 / 纸页 / 纸页右缘 Aa / 底栏章节导航与更多",
      anchors.work && anchors.sheet && Math.abs(anchors.anchorCenter - anchors.sheetRight) < 1 && anchors.deckInside && anchors.moreInside && anchors.pillInsideDeck && anchors.text === "新建作品",
      JSON.stringify(anchors));

    const capsule = await ev(`(() => {
      const tools = document.getElementById('tools');
      const cs = getComputedStyle(tools);
      const tr = tools.getBoundingClientRect();
      const seg = document.getElementById('new-work-seg');
      const scs = getComputedStyle(seg);
      const sr = seg.getBoundingClientRect();
      const plus = seg.querySelector('.i');
      const pcs = getComputedStyle(plus);
      const pr = plus.getBoundingClientRect();
      const sep = document.getElementById('tools-sep');
      const secs = getComputedStyle(sep);
      const ser = sep.getBoundingClientRect();
      const children = Array.from(tools.children).map((el) => el.id);
      const toolsBtn = Array.from(tools.querySelectorAll('.tool')).map((el) => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); return { id: el.id, w: r.width, h: r.height, radius: c.borderTopLeftRadius, left: r.left, right: r.right }; });
      const badge = document.getElementById('note-count');
      const br = badge.getBoundingClientRect();
      const work = document.getElementById('work-btn').getBoundingClientRect();
      return {
        w: tr.width, h: tr.height, pad: cs.paddingTop, radius: cs.borderTopLeftRadius, gap: cs.columnGap, bg: cs.backgroundColor, border: cs.borderTopColor, shadow: cs.boxShadow, right: tr.right, left: tr.left,
        segH: sr.height, segRadius: scs.borderTopLeftRadius, segPadL: scs.paddingLeft, segPadR: scs.paddingRight, segBg: scs.backgroundColor, segColor: scs.color, segSize: scs.fontSize, segWeight: scs.fontWeight,
        segLeft: sr.left, segRight: sr.right,
        plusW: pr.width, plusH: pr.height, plusColor: pcs.color,
        sepW: ser.width, sepH: ser.height, sepBg: secs.backgroundColor, sepLeft: ser.left, sepRight: ser.right,
        children, toolsBtn, badgeText: badge.textContent, badgeVisible: br.width > 0,
        workRight: work.right,
      };
    })()`);
    check("方案 A 主操作胶囊：高 52px、padding 6px、圆角 26px、gap 4px、白玻璃 + 1px edge + --float，总宽约 300px（实测 " + Math.round(capsule.w) + "px）",
      capsule.h === 52 && capsule.pad === "6px" && capsule.radius === "26px" && capsule.gap === "4px" && capsule.bg === "rgb(255, 255, 255)" && capsule.border === "rgb(211, 211, 216)" && capsule.shadow !== "none" &&
      capsule.w >= 270 && capsule.w <= 315,
      JSON.stringify({ w: capsule.w, h: capsule.h, pad: capsule.pad, radius: capsule.radius, gap: capsule.gap }));
    check("胶囊顺序：「＋ 新建作品」段 → 1px×20px 分隔线 → 搜索 → 批注（徽标 2）→ 专注",
      JSON.stringify(capsule.children) === JSON.stringify(["new-work-seg", "tools-sep", "search-btn", "notes-btn", "focus-btn"]) &&
      JSON.stringify(capsule.toolsBtn.map((b) => b.id)) === JSON.stringify(["search-btn", "notes-btn", "focus-btn"]) &&
      capsule.badgeText === "2" && capsule.badgeVisible &&
      capsule.segRight <= capsule.sepLeft && capsule.sepRight <= capsule.toolsBtn[0].left,
      JSON.stringify(capsule.children));
    check("「＋ 新建作品」主段：高 39px、圆角 999px、padding 10/14、加号 14px accent、文字 13px/650 ink、透明底、非实心蓝",
      capsule.segH === 39 && capsule.segRadius === "999px" && capsule.segPadL === "10px" && capsule.segPadR === "14px" &&
      capsule.plusW === 14 && capsule.plusH === 14 && capsule.plusColor === "rgb(0, 102, 204)" &&
      capsule.segSize === "13px" && capsule.segWeight === "650" && capsule.segColor === "rgb(29, 29, 31)" && capsule.segBg === "rgba(0, 0, 0, 0)",
      JSON.stringify({ h: capsule.segH, radius: capsule.segRadius, pad: [capsule.segPadL, capsule.segPadR], color: capsule.segColor, bg: capsule.segBg }));
    check("竖分隔线 1px×20px --edge；三键图标圆按钮 39px 圆形", capsule.sepW === 1 && capsule.sepH === 20 && capsule.sepBg === "rgb(211, 211, 216)" && capsule.toolsBtn.every((b) => b.w === 39 && b.h === 39 && b.radius === "50%"), JSON.stringify(capsule.toolsBtn));

    // 主段 hover / active / focus-visible
    const segC = await centerOf("#new-work-seg");
    await cdp.mouseMove(segC.x, segC.y);
    await wait(280);
    const segHover = await ev(`(() => { const c = getComputedStyle(document.getElementById('new-work-seg')); return { bg: c.backgroundColor, color: c.color }; })()`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: segC.x, y: segC.y, button: "left", buttons: 1, clickCount: 1 });
    await wait(220);
    const segActive = await ev(`getComputedStyle(document.getElementById('new-work-seg')).transform`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: segC.x, y: segC.y, button: "left", buttons: 0, clickCount: 1 });
    await cdp.mouseMove(20, 420);
    await wait(120);
    check("「＋ 新建作品」hover：底色 --work-hover、文字 --emphasis；active 缩放到 .97",
      segHover.bg === "rgb(243, 243, 245)" && segHover.color === "rgb(59, 59, 64)" && /matrix\(0\.97/.test(segActive),
      JSON.stringify({ segHover, segActive }));
    await reload();
    await key("Tab", "Tab", 0, 9);
    await key("Tab", "Tab", 0, 9);
    await wait(320);
    const segFocus = await ev(`(() => { const el = document.getElementById('new-work-seg'); const c = getComputedStyle(el); return { active: document.activeElement && document.activeElement.id, shadow: c.boxShadow, matches: el.matches(':focus-visible') }; })()`);
    check("键盘 Tab 到达「＋ 新建作品」时 focus-visible 显示现有 --ring（0 0 0 2px #62626B）", segFocus.active === "new-work-seg" && /rgb\(98, 98, 107\)/.test(segFocus.shadow) && segFocus.matches, JSON.stringify(segFocus));
    await ev(`document.activeElement.blur()`);

    // 1280×800
    await setViewport(1280, 800);
    const mid = await ev(`(() => {
      const sheet = document.getElementById('sheet'); const writer = document.getElementById('writer'); const vp = document.getElementById('viewport');
      const sr = sheet.getBoundingClientRect(); const wr = writer.getBoundingClientRect();
      const tools = document.getElementById('tools').getBoundingClientRect(); const work = document.getElementById('work-btn').getBoundingClientRect();
      return { sheetW: sr.width, writerW: wr.width, doc: document.documentElement.scrollWidth - innerWidth, vp: vp.scrollWidth - vp.clientWidth, toolsLeft: tools.left, toolsRight: tools.right, workRight: work.right };
    })()`);
    check("1280×800：纸页 824 / 正文 696、无横向溢出、胶囊不挤压左上作品切换",
      Math.abs(mid.sheetW - 824) < 0.5 && Math.abs(mid.writerW - 696) < 0.5 && mid.doc <= 0 && mid.vp <= 0 && mid.toolsRight <= 1280 && mid.toolsLeft - mid.workRight >= 14,
      JSON.stringify(mid));
    await setViewport(1440, 900);
    await reload();

    // 评审开关默认关闭且不在应用 chrome 内
    const reviewInit = await ev(`(() => {
      const bar = document.getElementById('review-bar');
      return {
        insideApp: Boolean(bar.closest('.white-app')), toggleExists: Boolean(document.getElementById('review-toggle')),
        toolsHidden: document.getElementById('review-tools').hidden, annoHidden: document.getElementById('review-annotations').hidden,
        appText: document.getElementById('app').innerText,
        schemeHidden: document.querySelector('[data-scheme-set="a"]') !== null && document.querySelector('[data-scheme-set="b"]') !== null,
      };
    })()`);
    check("评审开关在 .white-app 之外、默认关闭（工具条 / 标注隐藏），含方案 A/B 切换按钮",
      !reviewInit.insideApp && reviewInit.toggleExists && reviewInit.toolsHidden && reviewInit.annoHidden && reviewInit.schemeHidden);
    check("评审文案（评审 / 现状 / 新方案 / 标注 / 方案）不混入应用 chrome", !/评审|现状|新方案|标注|方案 A|方案 B/.test(reviewInit.appText));

    /* ============================================================
       B. 方案 A：新建作品浮层（校验 / 创建 / 落点 / 焦点 / 快捷键）
       ============================================================ */
    log("\n== B. 方案 A 新建作品浮层 ==");
    await clickSel("#new-work-seg");
    await wait(140);
    const nwOpen = await ev(`(() => {
      const p = document.getElementById('new-work-popover'); const cs = getComputedStyle(p); const r = p.getBoundingClientRect();
      const tools = document.getElementById('tools').getBoundingClientRect();
      const input = document.getElementById('nw-input'); const ics = getComputedStyle(input);
      const err = document.getElementById('nw-error');
      return {
        open: !p.hidden, w: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, radius: cs.borderTopLeftRadius, pad: cs.paddingTop,
        bg: cs.backgroundColor, border: cs.borderTopColor, shadow: cs.boxShadow, modal: p.getAttribute('aria-modal'),
        toolsRight: tools.right, toolsBottom: tools.bottom, inputFocused: document.activeElement === input,
        placeholder: input.placeholder, label: p.querySelector('.nw-label')?.textContent, title: p.querySelector('#nw-title')?.textContent,
        submitText: p.querySelector('#nw-submit')?.textContent.trim(), importText: p.querySelector('#nw-import')?.textContent.trim(),
        expanded: document.getElementById('new-work-seg').getAttribute('aria-expanded'), errHidden: err.hidden,
        inputRadius: ics.borderTopLeftRadius, inputBg: ics.backgroundColor, vw: innerWidth,
        anchorTop: document.getElementById('type-anchor').getBoundingClientRect().top,
      };
    })()`);
    check("新建作品浮层：宽 324px、圆角 22px、内边距 16px、白底 --panel + 1px edge + --float、非模态（不跳页不遮罩）",
      nwOpen.open && Math.abs(nwOpen.w - 324) < 0.5 && nwOpen.radius === "22px" && nwOpen.pad === "16px" && nwOpen.bg === "rgb(255, 255, 255)" && nwOpen.border === "rgb(211, 211, 216)" && nwOpen.shadow !== "none" && nwOpen.modal !== "true",
      JSON.stringify({ w: nwOpen.w, radius: nwOpen.radius, pad: nwOpen.pad, bg: nwOpen.bg }));
    check("浮层锚定在胶囊正下方右对齐（right ≈ 胶囊 right、top 在胶囊下方、不出视口、不遮 Aa）",
      Math.abs(nwOpen.right - nwOpen.toolsRight) < 1 && nwOpen.top >= nwOpen.toolsBottom && nwOpen.top - nwOpen.toolsBottom <= 14 && nwOpen.left >= 0 && nwOpen.right <= nwOpen.vw && nwOpen.bottom <= nwOpen.anchorTop + 0.5,
      JSON.stringify({ left: nwOpen.left, right: nwOpen.right, toolsRight: nwOpen.toolsRight, top: nwOpen.top, bottom: nwOpen.bottom, toolsBottom: nwOpen.toolsBottom, anchorTop: nwOpen.anchorTop }));
    check("浮层内容：标题「新建作品」、作品名输入框（placeholder「给新作品起个名字」、自动聚焦）、主按钮「创建并开始写作」、次链「从文件导入…」",
      nwOpen.title === "新建作品" && nwOpen.label === "作品名" && nwOpen.placeholder === "给新作品起个名字" && nwOpen.inputFocused && nwOpen.submitText === "创建并开始写作" && nwOpen.importText === "从文件导入…" && nwOpen.expanded === "true" && nwOpen.errHidden,
      JSON.stringify({ title: nwOpen.title, label: nwOpen.label, submit: nwOpen.submitText, imp: nwOpen.importText }));
    await hideReviewBar();
    await shot("02-new-work-popover-open.png");
    await showReviewBar();

    // Esc 关闭 + 焦点回到新建作品
    await key("Escape", "Escape", 0, 27);
    await wait(110);
    const nwEsc = await ev(`({ hidden: document.getElementById('new-work-popover').hidden, expanded: document.getElementById('new-work-seg').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id })`);
    check("Esc 关闭新建作品浮层并把焦点还给「＋ 新建作品」", nwEsc.hidden && nwEsc.expanded === "false" && nwEsc.focus === "new-work-seg", JSON.stringify(nwEsc));

    // 键盘 Enter 打开 / 关闭按钮
    await ev(`document.getElementById('new-work-seg').focus()`);
    await key("Enter", "Enter", 0, 13);
    await wait(140);
    const nwEnter = await ev(`({ open: !document.getElementById('new-work-popover').hidden, focus: document.activeElement && document.activeElement.id })`);
    check("键盘 Enter 在「＋ 新建作品」上可打开浮层并聚焦输入框", nwEnter.open && nwEnter.focus === "nw-input", JSON.stringify(nwEnter));
    await clickSel("#nw-close");
    await wait(100);
    const nwClose = await ev(`({ hidden: document.getElementById('new-work-popover').hidden, focus: document.activeElement && document.activeElement.id })`);
    check("关闭小按钮关闭浮层并归还焦点到「＋ 新建作品」", nwClose.hidden && nwClose.focus === "new-work-seg", JSON.stringify(nwClose));

    // 空名 / 重名校验
    await clickSel("#new-work-seg");
    await wait(120);
    await clickSel("#nw-submit");
    await wait(80);
    const nwEmpty = await ev(`(() => { const err = document.getElementById('nw-error'); const input = document.getElementById('nw-input'); return { hidden: err.hidden, text: err.textContent.trim(), role: err.getAttribute('role'), invalid: input.getAttribute('aria-invalid'), fieldErr: document.getElementById('nw-field').classList.contains('has-error'), open: !document.getElementById('new-work-popover').hidden, count: window.__round4.state.projects.length }; })()`);
    check("空作品名校验：输入框下方内联错误「请填写作品名。」（role=alert、aria-invalid），不弹 alert、不关浮层",
      !nwEmpty.hidden && nwEmpty.text === "请填写作品名。" && nwEmpty.role === "alert" && nwEmpty.invalid === "true" && nwEmpty.fieldErr && nwEmpty.open && nwEmpty.count === 2,
      JSON.stringify(nwEmpty));
    await ev(`document.getElementById('nw-input').focus()`);
    await cdp.insertText("最后一班电梯");
    await wait(60);
    const errCleared = await ev(`document.getElementById('nw-error').hidden`);
    check("重新输入时内联错误自动清除", errCleared === true);
    await key("Enter", "Enter", 0, 13);
    await wait(140);
    const nwDup = await ev(`({ hidden: document.getElementById('nw-error').hidden, text: document.getElementById('nw-error').textContent.trim(), count: window.__round4.state.projects.length, open: !document.getElementById('new-work-popover').hidden })`);
    check("重名校验：内联错误「已有同名作品，请换一个名字。」且不创建", !nwDup.hidden && nwDup.text === "已有同名作品，请换一个名字。" && nwDup.count === 2 && nwDup.open, JSON.stringify(nwDup));

    // 输入合法作品名并提交（Enter）
    await ev(`(() => { const i = document.getElementById('nw-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); })()`);
    await cdp.insertText("雪夜行舟");
    await wait(60);
    await key("Enter", "Enter", 0, 13);
    await wait(240);
    const createdWork = await ev(`(() => {
      const r = window.__round4; const st = r.state; const p = st.projects.find((x) => x.id === st.activeProjectId);
      const e = document.getElementById('writer'); const caret = document.getElementById('writer-caret'); const cr = caret.getBoundingClientRect();
      const toast = document.getElementById('toast');
      return {
        count: st.projects.length, activeTitle: p.title, workName: document.getElementById('work-name').textContent,
        chapters: p.chapters.length, chTitle: p.chapters[0].title, chapterLabel: document.getElementById('chapter-label').textContent,
        byline: document.getElementById('chapter-count').textContent, segments: document.querySelectorAll('.segment').length,
        popHidden: document.getElementById('new-work-popover').hidden, expanded: document.getElementById('new-work-seg').getAttribute('aria-expanded'),
        focusEditor: document.activeElement === e, caretHidden: caret.hidden, solid: caret.classList.contains('is-solid'), caretH: cr.height,
        toastHidden: toast.hidden, toastText: document.getElementById('toast-text').textContent, toastActionHidden: document.getElementById('toast-action').hidden,
        mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')),
        sheetW: document.getElementById('sheet').getBoundingClientRect().width,
      };
    })()`);
    check("提交创建：新作品加入并切换为当前、第 1 章「未命名章节」、关闭浮层、聚焦正文（自绘光标常亮）",
      createdWork.count === 3 && createdWork.activeTitle === "雪夜行舟" && createdWork.workName === "雪夜行舟" && createdWork.chapters === 1 && createdWork.chTitle === "未命名章节" &&
      createdWork.chapterLabel === "第 1 章" && createdWork.byline === "0 字" && createdWork.segments === 1 && createdWork.popHidden && createdWork.expanded === "false" &&
      createdWork.focusEditor && !createdWork.caretHidden && createdWork.solid && Math.abs(createdWork.caretH - 21.6) < 0.2,
      JSON.stringify(createdWork));
    check("新作品应用默认排版（38 字 / 696px / 纸页 824px）；toast 显示「已新建作品《雪夜行舟》」且无撤销按钮",
      Math.abs(createdWork.mw - 696) < 0.5 && Math.abs(createdWork.sheetW - 824) < 0.5 && !createdWork.toastHidden && createdWork.toastText === "已新建作品《雪夜行舟》" && createdWork.toastActionHidden,
      JSON.stringify({ mw: createdWork.mw, sheet: createdWork.sheetW, toast: createdWork.toastText }));
    await hideReviewBar();
    await shot("03-new-work-created.png");
    await showReviewBar();

    // 重开仍存在 + 切换回来
    await clickSel("#work-btn");
    await wait(160);
    const worksAfterCreate = await ev(`(() => { const rows = Array.from(document.querySelectorAll('#works-list [data-work]')); return { open: !document.getElementById('works-panel').hidden, titles: rows.map((el) => el.querySelector('strong').textContent), active: rows.filter((el) => el.getAttribute('aria-current') === 'true').map((el) => el.querySelector('strong').textContent), count: rows.length }; })()`);
    check("重开作品面板：新建的《雪夜行舟》仍在列表中且为当前作品", worksAfterCreate.open && worksAfterCreate.count === 3 && worksAfterCreate.titles.includes("雪夜行舟") && JSON.stringify(worksAfterCreate.active) === JSON.stringify(["雪夜行舟"]), JSON.stringify(worksAfterCreate));
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    await clickSel("#new-work-seg");
    await wait(120);
    await cdp.insertText("雪夜行舟");
    await wait(50);
    await key("Enter", "Enter", 0, 13);
    await wait(120);
    const dupAgain = await ev(`({ text: document.getElementById('nw-error').textContent.trim(), hidden: document.getElementById('nw-error').hidden, count: window.__round4.state.projects.length })`);
    check("重开新建作品浮层再输入同名：仍判定重名（作品保留）", !dupAgain.hidden && dupAgain.text === "已有同名作品，请换一个名字。" && dupAgain.count === 3, JSON.stringify(dupAgain));
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    // 切回原作品，再切回新作品
    await clickSel("#work-btn");
    await wait(140);
    await clickSel('#works-list [data-work="elevator"]');
    await wait(180);
    const backElevator = await ev(`({ name: document.getElementById('work-name').textContent, segments: document.querySelectorAll('.segment').length, contentLen: document.getElementById('writer').value.length, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("作品面板切换回《最后一班电梯》：作品名 / 6 章 / 正文内容恢复并聚焦正文", backElevator.name === "最后一班电梯" && backElevator.segments === 6 && backElevator.contentLen > 100 && backElevator.focusEditor, JSON.stringify(backElevator));
    await clickSel("#work-btn");
    await wait(140);
    await clickSel('#works-list [data-work^="work-"]');
    await wait(180);
    const backNew = await ev(`({ name: document.getElementById('work-name').textContent, segments: document.querySelectorAll('.segment').length, title: document.getElementById('chapter-name').textContent })`);
    check("再次切回《雪夜行舟》：1 章「未命名章节」仍在", backNew.name === "雪夜行舟" && backNew.segments === 1 && backNew.title === "未命名章节", JSON.stringify(backNew));

    // 点外关闭 + 焦点归还
    await reload();
    await clickSel("#new-work-seg");
    await wait(120);
    await cdp.clickAt(40, 420);
    await wait(130);
    const outsideNw = await ev(`({ hidden: document.getElementById('new-work-popover').hidden, focus: document.activeElement && document.activeElement.id })`);
    check("点击浮层外空白画布关闭新建作品浮层并把焦点还给「＋ 新建作品」", outsideNw.hidden && outsideNw.focus === "new-work-seg", JSON.stringify(outsideNw));

    // 从文件导入… → 作品面板导入区
    await clickSel("#new-work-seg");
    await wait(120);
    await clickSel("#nw-import");
    await wait(160);
    const importFromNw = await ev(`(() => { const p = document.getElementById('works-panel'); const drop = document.getElementById('import-drop'); const box = document.getElementById('import-box'); const pr = p.getBoundingClientRect(); return { popHidden: document.getElementById('new-work-popover').hidden, worksOpen: !p.hidden, focusDrop: document.activeElement === drop, boxFocus: box.classList.contains('is-focus'), boxShadow: getComputedStyle(box).boxShadow, panelTop: pr.top, workBottom: document.getElementById('work-btn').getBoundingClientRect().bottom }; })()`);
    check("「从文件导入…」关闭新建浮层、打开作品面板并定位导入区（导入区聚焦并高亮）",
      importFromNw.popHidden && importFromNw.worksOpen && importFromNw.focusDrop && importFromNw.boxFocus && importFromNw.boxShadow !== "none" && importFromNw.panelTop >= importFromNw.workBottom,
      JSON.stringify(importFromNw));
    await key("Escape", "Escape", 0, 27);
    await wait(100);

    // ⌘⌥N 快捷键 + 输入法组合期保护
    await reload();
    await ev(`document.getElementById('writer').focus()`);
    await ev(`document.getElementById('writer').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))`);
    await combo({ meta: true, alt: true, key: "N", code: "KeyN", vk: 78 });
    await wait(120);
    const altDuringComp = await ev(`({ open: !document.getElementById('new-work-popover').hidden, composing: window.__round4.state.composing })`);
    check("输入法组合期 ⌘⌥N 不打开新建作品浮层", !altDuringComp.open && altDuringComp.composing === true, JSON.stringify(altDuringComp));
    await ev(`document.getElementById('writer').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))`);
    await wait(60);
    await combo({ meta: true, alt: true, key: "N", code: "KeyN", vk: 78 });
    await wait(150);
    const altOpen = await ev(`({ open: !document.getElementById('new-work-popover').hidden, focus: document.activeElement && document.activeElement.id, expanded: document.getElementById('new-work-seg').getAttribute('aria-expanded') })`);
    check("⌘⌥N 打开新建作品浮层并聚焦输入框", altOpen.open && altOpen.focus === "nw-input" && altOpen.expanded === "true", JSON.stringify(altOpen));
    await key("Escape", "Escape", 0, 27);
    await wait(90);

    /* ============================================================
       C. 方案 B（评审切换）与现状对照
       ============================================================ */
    log("\n== C. 方案 B 评审切换 / 现状对照 ==");
    await clickSel("#review-toggle");
    await wait(90);
    const toolsOpen = await ev(`document.getElementById('review-tools').hidden === false`);
    await clickSel('[data-scheme-set="b"]');
    await wait(180);
    const schemeB = await ev(`(() => {
      const app = document.getElementById('app');
      const pill = document.getElementById('new-work-pill-b'); const cs = getComputedStyle(pill); const pr = pill.getBoundingClientRect();
      const work = document.getElementById('work-btn').getBoundingClientRect();
      const seg = document.getElementById('new-work-seg'); const sep = document.getElementById('tools-sep');
      const tools = document.getElementById('tools').getBoundingClientRect();
      const topBtns = Array.from(document.querySelectorAll('#tools .tool')).map((el) => ({ id: el.id, disp: getComputedStyle(el).display }));
      const plus = pill.querySelector('.i'); const pcs = getComputedStyle(plus);
      return {
        scheme: app.dataset.scheme, pillDisp: cs.display, pillH: pr.height, pillRadius: cs.borderTopLeftRadius, pillBg: cs.backgroundColor, pillBorder: cs.borderTopColor, pillShadow: cs.boxShadow,
        pillLeft: pr.left, pillRight: pr.right, workRight: work.right, pillText: pill.textContent.trim(), plusColor: pcs.color,
        segDisp: getComputedStyle(seg).display, sepDisp: getComputedStyle(sep).display, toolsW: tools.width, topBtns,
        pressedA: document.querySelector('[data-scheme-set="a"]').getAttribute('aria-pressed'), pressedB: document.querySelector('[data-scheme-set="b"]').getAttribute('aria-pressed'),
      };
    })()`);
    check("方案 B：左上作品切换右侧出现独立「＋ 新建作品」玻璃胶囊（高 52、圆角 26、白底 + 1px edge + --float、加号 accent）",
      toolsOpen && schemeB.scheme === "b" && (schemeB.pillDisp === "inline-flex" || schemeB.pillDisp === "flex") && schemeB.pillH === 52 && schemeB.pillRadius === "26px" && schemeB.pillBg === "rgb(255, 255, 255)" && schemeB.pillBorder === "rgb(211, 211, 216)" && schemeB.pillShadow !== "none" && schemeB.pillText === "新建作品" && schemeB.plusColor === "rgb(0, 102, 204)" && schemeB.pillLeft - schemeB.workRight <= 16 && schemeB.pillLeft - schemeB.workRight >= 6,
      JSON.stringify({ h: schemeB.pillH, radius: schemeB.pillRadius, left: schemeB.pillLeft, workRight: schemeB.workRight, disp: schemeB.pillDisp, shadow: schemeB.pillShadow }));
    check("方案 B：右上胶囊回到原三键（仅搜索 / 批注 / 专注），新建主段与分隔线隐藏",
      schemeB.segDisp === "none" && schemeB.sepDisp === "none" && schemeB.topBtns.every((b) => b.disp !== "none") && schemeB.topBtns.length === 3 && schemeB.toolsW < 170 &&
      schemeB.pressedA === "false" && schemeB.pressedB === "true",
      JSON.stringify({ toolsW: schemeB.toolsW, topBtns: schemeB.topBtns }));
    await hideReviewBar();
    await shot("09-review-variant-b.png");
    await showReviewBar();
    await clickSel("#new-work-pill-b");
    await wait(150);
    const bPop = await ev(`(() => { const p = document.getElementById('new-work-popover'); const r = p.getBoundingClientRect(); const pill = document.getElementById('new-work-pill-b').getBoundingClientRect(); return { open: !p.hidden, left: r.left, top: r.top, w: r.width, pillLeft: pill.left, pillBottom: pill.bottom, focus: document.activeElement && document.activeElement.id, expanded: document.getElementById('new-work-pill-b').getAttribute('aria-expanded') }; })()`);
    check("方案 B 点击胶囊打开同一新建作品浮层：锚定在独立胶囊下方左对齐、输入框聚焦",
      bPop.open && Math.abs(bPop.left - bPop.pillLeft) < 1 && bPop.top >= bPop.pillBottom && Math.abs(bPop.w - 324) < 0.5 && bPop.focus === "nw-input" && bPop.expanded === "true",
      JSON.stringify(bPop));
    await hideReviewBar();
    await shot("10-scheme-b-with-popover.png");
    await showReviewBar();
    await cdp.insertText("潮汐笔记");
    await wait(50);
    await key("Enter", "Enter", 0, 13);
    await wait(220);
    const bCreated = await ev(`({ name: document.getElementById('work-name').textContent, count: window.__round4.state.projects.length, toast: document.getElementById('toast-text').textContent, hidden: document.getElementById('new-work-popover').hidden, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("方案 B 同样可新建作品：切换为《潮汐笔记》、toast 出现、聚焦正文", bCreated.name === "潮汐笔记" && bCreated.count === 3 && bCreated.toast === "已新建作品《潮汐笔记》" && bCreated.hidden && bCreated.focusEditor, JSON.stringify(bCreated));
    await clickSel("#new-work-pill-b");
    await wait(120);
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    const bEsc = await ev(`({ hidden: document.getElementById('new-work-popover').hidden, focus: document.activeElement && document.activeElement.id })`);
    check("方案 B 浮层 Esc 关闭后焦点回到独立胶囊", bEsc.hidden && bEsc.focus === "new-work-pill-b", JSON.stringify(bEsc));

    // 切回 A 并验证
    await clickSel('[data-scheme-set="a"]');
    await wait(150);
    const backA = await ev(`(() => ({ scheme: document.getElementById('app').dataset.scheme, segDisp: getComputedStyle(document.getElementById('new-work-seg')).display, pillDisp: getComputedStyle(document.getElementById('new-work-pill-b')).display, pressedA: document.querySelector('[data-scheme-set="a"]').getAttribute('aria-pressed') }))()`);
    check("切回方案 A：右上主段恢复、左上独立胶囊隐藏", backA.scheme === "a" && backA.segDisp !== "none" && backA.pillDisp === "none" && backA.pressedA === "true", JSON.stringify(backA));

    // 现状对照
    await clickSel('[data-compare-set="current"]');
    await wait(180);
    const currentMode = await ev(`(() => {
      const app = document.getElementById('app');
      const tools = document.getElementById('tools').getBoundingClientRect();
      const tool = document.querySelector('#tools .tool').getBoundingClientRect();
      const sheet = document.getElementById('sheet'); const an = document.getElementById('type-anchor');
      const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true }));
      return {
        compare: app.dataset.compare, toolsH: tools.height, toolW: tool.width,
        segDisp: getComputedStyle(document.getElementById('new-work-seg')).display, pillDisp: getComputedStyle(document.getElementById('new-work-pill-b')).display,
        sheetShadow: getComputedStyle(sheet).boxShadow, sheetPad: getComputedStyle(sheet).paddingTop,
        anchorDisp: getComputedStyle(an).display, caretHidden: document.getElementById('writer-caret').hidden, caretColor: getComputedStyle(e).caretColor,
        legacyDisp: getComputedStyle(document.getElementById('add-chapter-legacy')).display,
      };
    })()`);
    check("现状对照（HEAD）：右上回到旧三键胶囊（43px 图标）、无新建段 / 无方案 B 胶囊、无纸页、无 Aa、裸＋",
      currentMode.compare === "current" && Math.abs(currentMode.toolW - 43) < 0.5 && Math.abs(currentMode.toolsH - 55) < 0.5 && currentMode.segDisp === "none" && currentMode.pillDisp === "none" &&
      currentMode.sheetShadow === "none" && currentMode.sheetPad === "0px" && currentMode.anchorDisp === "none" && currentMode.caretHidden === true && currentMode.caretColor === "rgb(0, 102, 204)" && currentMode.legacyDisp === "grid",
      JSON.stringify(currentMode));
    await clickSel("#more-btn");
    await wait(130);
    const currentMenu = await ev(`(() => { const menu = document.getElementById('more-menu'); const items = Array.from(menu.querySelectorAll('.menu-item')); return { count: items.length, texts: items.map((el) => el.querySelector('span')?.textContent || ''), hasTypo: /排版/.test(menu.textContent), hasNew: /新建作品/.test(menu.textContent) }; })()`);
    check("现状对照：更多菜单 9 项，含「新建作品…」与「排版…」", currentMenu.count === 9 && currentMenu.hasTypo && currentMenu.hasNew && currentMenu.texts.includes("排版…") && currentMenu.texts.includes("新建作品…"), JSON.stringify(currentMenu.texts));
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    await clickSel('[data-compare-set="new"]');
    await wait(160);
    const schemeBackNew = await ev(`(() => ({ compare: document.getElementById('app').dataset.compare, segDisp: getComputedStyle(document.getElementById('new-work-seg')).display, anchorDisp: getComputedStyle(document.getElementById('type-anchor')).display, shadow: getComputedStyle(document.getElementById('sheet')).boxShadow }))()`);
    check("切回新方案：方案 A 胶囊 / 纸页 / Aa 恢复", schemeBackNew.compare === "new" && schemeBackNew.segDisp !== "none" && schemeBackNew.anchorDisp !== "none" && /inset/.test(schemeBackNew.shadow), JSON.stringify(schemeBackNew));
    await clickSel("#review-toggle");
    await wait(80);
    await reload();

    /* ============================================================
       D. 更多菜单 7 项 + 作品面板（切换 / 新建 / 导入 / 行内导出 / 按作品排版）
       ============================================================ */
    log("\n== D. 更多菜单 7 项 / 作品面板 ==");
    await clickSel("#more-btn");
    await wait(120);
    const moreInfo = await ev(`(() => {
      const menu = document.getElementById('more-menu');
      const items = Array.from(menu.querySelectorAll('.menu-item'));
      return {
        open: !menu.hidden, count: items.length, texts: items.map((el) => el.querySelector('span')?.textContent || ''),
        fullText: menu.textContent, groups: Array.from(menu.querySelectorAll('.menu-group-label')).map((el) => el.textContent),
        ux: items.map((el) => el.dataset.ux),
        focused: document.activeElement?.closest('#more-menu') !== null,
        rect: (() => { const r = menu.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })(), vw: innerWidth, vh: innerHeight,
      };
    })()`);
    check("更多菜单 7 项且顺序：导出 Markdown… / 导入作品… / 版本历史 / 码字会话 / 人物 / 故事线 / 设置…",
      moreInfo.open && moreInfo.count === 7 && JSON.stringify(moreInfo.texts) === JSON.stringify(["导出 Markdown…", "导入作品…", "版本历史", "码字会话", "人物", "故事线", "设置…"]),
      JSON.stringify(moreInfo.texts));
    check("更多菜单无「排版」「新建作品」字样 / 无 menu-typography、menu-new-work；分组 作品 / 工作台 / 设置；焦点在首项",
      !/排版/.test(moreInfo.fullText) && !/新建作品/.test(moreInfo.fullText) && !moreInfo.ux.includes("menu-typography") && !moreInfo.ux.includes("menu-new-work") &&
      JSON.stringify(moreInfo.groups) === JSON.stringify(["作品", "工作台", "设置"]) && moreInfo.focused && moreInfo.rect.left >= 0 && moreInfo.rect.bottom <= moreInfo.vh,
      JSON.stringify(moreInfo.groups));
    await hideReviewBar();
    await shot("06-more-menu-7-items.png");
    await showReviewBar();
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    const moreClosed = await ev(`({ hidden: document.getElementById('more-menu').hidden, expanded: document.getElementById('more-btn').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id })`);
    check("Esc 关闭更多菜单并把焦点还给更多按钮", moreClosed.hidden && moreClosed.expanded === "false" && moreClosed.focus === "more-btn", JSON.stringify(moreClosed));

    // 更多 → 导入作品 → 打开作品面板并聚焦导入区
    await clickSel("#more-btn");
    await wait(100);
    await clickSel('#more-menu [data-action="import"]');
    await wait(160);
    const importViaMore = await ev(`({ open: !document.getElementById('works-panel').hidden, focusDrop: document.activeElement === document.getElementById('import-drop'), menuHidden: document.getElementById('more-menu').hidden, workExpanded: document.getElementById('work-btn').getAttribute('aria-expanded') })`);
    check("更多 → 导入作品…：打开作品面板并聚焦导入区", importViaMore.open && importViaMore.focusDrop && importViaMore.menuHidden && importViaMore.workExpanded === "true", JSON.stringify(importViaMore));
    await key("Escape", "Escape", 0, 27);
    await wait(90);

    // 作品面板基础
    await clickSel("#work-btn");
    await wait(160);
    const worksPanel = await ev(`(() => {
      const p = document.getElementById('works-panel'); const cs = getComputedStyle(p); const r = p.getBoundingClientRect(); const work = document.getElementById('work-btn').getBoundingClientRect();
      const rows = Array.from(document.querySelectorAll('#works-list [data-work]'));
      return {
        open: !p.hidden, w: r.width, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor, left: r.left, top: r.top, workLeft: work.left, workBottom: work.bottom, vw: innerWidth,
        titles: rows.map((el) => el.querySelector('strong').textContent), active: rows.filter((el) => el.getAttribute('aria-current') === 'true').map((el) => el.querySelector('strong').textContent),
        newToggle: document.getElementById('new-work-toggle')?.textContent.trim(), importDrop: document.getElementById('import-drop')?.textContent.replace(/\\s+/g, ' ').trim(),
        sampleLink: document.querySelector('.import-link')?.textContent, workExpanded: document.getElementById('work-btn').getAttribute('aria-expanded'),
      };
    })()`);
    check("作品面板：打开于左上作品切换下方（360px、圆角 22px、白底），作品列表含 2 部并标出当前",
      worksPanel.open && Math.abs(worksPanel.w - 360) < 0.5 && worksPanel.radius === "22px" && worksPanel.bg === "rgb(255, 255, 255)" && worksPanel.top >= worksPanel.workBottom &&
      Math.abs(worksPanel.left - worksPanel.workLeft) < 1 && JSON.stringify(worksPanel.titles) === JSON.stringify(["最后一班电梯", "雾中站台"]) && JSON.stringify(worksPanel.active) === JSON.stringify(["最后一班电梯"]) && worksPanel.workExpanded === "true",
      JSON.stringify({ titles: worksPanel.titles, left: worksPanel.left, top: worksPanel.top }));
    check("作品面板保留新建 / 导入（txt/md/doc/docx + 示例稿件）能力", worksPanel.newToggle === "新建作品" && /导入作品/.test(worksPanel.importDrop) && /txt \/ md \/ doc \/ docx/.test(worksPanel.importDrop) && worksPanel.sampleLink === "使用示例稿件", JSON.stringify({ new: worksPanel.newToggle, imp: worksPanel.importDrop }));
    await hideReviewBar();
    await shot("13-works-panel.png");
    await showReviewBar();

    // 行内导出菜单
    await clickSel('[data-work-more="platform"]');
    await wait(120);
    const rowMenu = await ev(`(() => { const m = document.querySelector('.row-menu'); return { open: Boolean(m), text: m ? m.textContent.replace(/\\s+/g, ' ').trim() : '', itemCount: m ? m.querySelectorAll('.menu-item').length : 0 }; })()`);
    check("作品行内「…」菜单：导出 Markdown…", rowMenu.open && rowMenu.text === "导出 Markdown…" && rowMenu.itemCount === 1, JSON.stringify(rowMenu));
    await clickSel('[data-work-export="platform"]');
    await wait(150);
    const exported = await ev(`({ noticeHidden: document.getElementById('notice').hidden, notice: document.getElementById('notice').textContent, rowMenuGone: !document.querySelector('.row-menu') })`);
    check("行内导出触发提示（《雾中站台》.md）并收起行内菜单", !exported.noticeHidden && /雾中站台/.test(exported.notice) && /导出/.test(exported.notice) && exported.rowMenuGone, JSON.stringify(exported));

    // 切换作品 + 按作品保存排版
    await clickSel('#works-list [data-work="platform"]');
    await wait(200);
    const switched = await ev(`(() => {
      const app = document.getElementById('app'); const e = document.getElementById('writer');
      const sr = document.getElementById('sheet').getBoundingClientRect(); const wr = e.getBoundingClientRect();
      return {
        panelHidden: document.getElementById('works-panel').hidden, name: document.getElementById('work-name').textContent, segments: document.querySelectorAll('.segment').length,
        title: document.getElementById('chapter-name').textContent, typo: window.__round4.typography(),
        mw: parseFloat(app.style.getPropertyValue('--manuscript-width')), sheetW: sr.width, writerW: wr.width,
        fontSize: getComputedStyle(e).fontSize, lineHeight: getComputedStyle(e).lineHeight, fontFamily: getComputedStyle(e).fontFamily,
        focusEditor: document.activeElement === e,
      };
    })()`);
    check("切换作品 →《雾中站台》：3 章、应用该作品自己的排版（42 字 / 17px / 1.84→2.05 舒展 / 宋体）",
      switched.panelHidden && switched.name === "雾中站台" && switched.segments === 3 && switched.title === "雾中站台" &&
      switched.typo.charsPerLine === 42 && switched.typo.fontSize === 17 && switched.typo.lineHeightKey === "relaxed" && switched.typo.fontKey === "songti" &&
      Math.abs(switched.mw - Math.ceil(42 * 17 * 1.017)) < 0.5 && Math.abs(switched.writerW - switched.mw) < 0.5 && Math.abs(switched.sheetW - (switched.mw + 128)) < 0.5 &&
      switched.fontSize === "17px" && /Songti SC/.test(switched.fontFamily) && switched.focusEditor,
      JSON.stringify({ typo: switched.typo, mw: switched.mw, sheetW: switched.sheetW, fs: switched.fontSize }));
    await clickSel("#work-btn");
    await wait(140);
    await clickSel('#works-list [data-work="elevator"]');
    await wait(200);
    const switchedBack = await ev(`(() => ({ name: document.getElementById('work-name').textContent, segments: document.querySelectorAll('.segment').length, typo: window.__round4.typography(), sheetW: document.getElementById('sheet').getBoundingClientRect().width }))()`);
    check("切回《最后一班电梯》：恢复其自己的默认排版（38 / 18 / 1.84 / 系统）与 6 章", switchedBack.name === "最后一班电梯" && switchedBack.segments === 6 && switchedBack.typo.charsPerLine === 38 && switchedBack.typo.fontSize === 18 && switchedBack.typo.lineHeightKey === "body" && switchedBack.typo.fontKey === "system" && Math.abs(switchedBack.sheetW - 824) < 0.5, JSON.stringify(switchedBack));

    // 作品面板内新建作品（空 / 重名 / 成功）
    await clickSel("#work-btn");
    await wait(140);
    await clickSel("#new-work-toggle");
    await wait(120);
    const inlineForm = await ev(`({ inputExists: Boolean(document.getElementById('new-work-title')), focused: document.activeElement && document.activeElement.id === 'new-work-title', placeholder: document.getElementById('new-work-title')?.placeholder })`);
    check("作品面板「新建作品」→ 展开行内表单并聚焦输入框", inlineForm.inputExists && inlineForm.focused && /输入作品名/.test(inlineForm.placeholder), JSON.stringify(inlineForm));
    await key("Enter", "Enter", 0, 13);
    await wait(120);
    const inlineEmpty = await ev(`({ err: document.querySelector('#new-work-form .feedback.err')?.textContent || '', rows: document.querySelectorAll('#works-list [data-work]').length })`);
    check("作品面板行内新建：空名校验（请填写作品名。）", inlineEmpty.err === "请填写作品名。" && inlineEmpty.rows === 2, JSON.stringify(inlineEmpty));
    await cdp.insertText("最后一班电梯");
    await wait(50);
    await key("Enter", "Enter", 0, 13);
    await wait(120);
    const inlineDup = await ev(`({ err: document.querySelector('#new-work-form .feedback.err')?.textContent || '', rows: document.querySelectorAll('#works-list [data-work]').length })`);
    check("作品面板行内新建：重名校验（已有同名作品，请换一个名字。）", /已有同名作品/.test(inlineDup.err) && inlineDup.rows === 2, JSON.stringify(inlineDup));
    await ev(`(() => { const i = document.getElementById('new-work-title'); i.value = '临时作品'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await key("Enter", "Enter", 0, 13);
    await wait(140);
    const inlineOk = await ev(`(() => { const rows = Array.from(document.querySelectorAll('#works-list [data-work] strong')).map((el) => el.textContent); return { rows, notice: document.querySelector('.works-body .feedback.ok')?.textContent || '', formGone: !document.getElementById('new-work-form'), stillActive: document.getElementById('work-name').textContent }; })()`);
    check("作品面板行内新建成功：《临时作品》加入列表并提示（不自动切换当前作品）", inlineOk.rows.includes("临时作品") && inlineOk.rows.length === 3 && /已新建《临时作品》/.test(inlineOk.notice) && inlineOk.formGone && inlineOk.stillActive === "最后一班电梯", JSON.stringify(inlineOk));

    // 导入示例稿件
    const beforeImportCount = inlineOk.rows.length;
    await clickInPanel('.import-link[data-ux="import-sample"]');
    await wait(160);
    const parsing = await ev(`(() => { const box = document.getElementById('import-box'); return { text: box.textContent.replace(/\\s+/g, ' ').trim(), spinner: Boolean(box.querySelector('.spinner')), stateRole: box.querySelector('.import-state')?.getAttribute('role') }; })()`);
    check("导入示例稿件：先进入解析态（spinner + 正在解析《雨夜归舟.md》）", parsing.spinner && /正在解析《雨夜归舟\.md》/.test(parsing.text), parsing.text.slice(0, 80));
    await wait(820);
    const imported = await ev(`(() => { const box = document.getElementById('import-box'); const btn = box.querySelector('[data-ux="import-open"]'); const rows = Array.from(document.querySelectorAll('#works-list [data-work] strong')).map((el) => el.textContent); return { text: box.textContent.replace(/\\s+/g, ' ').trim(), openBtn: btn?.textContent, focusOpen: document.activeElement === btn, rows, hasImportId: Boolean(btn?.dataset.importOpen) }; })()`);
    check("导入成功态：已导入《雨夜归舟》（3 章）、加入作品列表、提供「打开作品 / 继续导入」",
      /已导入《雨夜归舟》/.test(imported.text) && /共 3 章/.test(imported.text) && imported.openBtn === "打开作品" && /继续导入/.test(imported.text) && imported.focusOpen && imported.rows.includes("雨夜归舟") && imported.rows.length === beforeImportCount + 1,
      JSON.stringify({ rows: imported.rows, open: imported.openBtn }));
    await hideReviewBar();
    await shot("14-works-import-success.png");
    await showReviewBar();
    await clickInPanel('[data-ux="import-open"]');
    await wait(220);
    const openedImported = await ev(`({ panelHidden: document.getElementById('works-panel').hidden, name: document.getElementById('work-name').textContent, segments: document.querySelectorAll('.segment').length, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("「打开作品」切换到《雨夜归舟》（3 章）并聚焦正文", openedImported.panelHidden && openedImported.name === "雨夜归舟" && openedImported.segments === 3 && openedImported.focusEditor, JSON.stringify(openedImported));
    await reload();

    /* ============================================================
       E. Aa 排版浮层：滑块 + 横向滚动选择器
       ============================================================ */
    log("\n== E. Aa 浮层：滑块 / 滚动选择器 ==");
    const anchorInfo = await ev(`(() => {
      const a = document.getElementById('type-anchor'); const cs = getComputedStyle(a); const r = a.getBoundingClientRect();
      const sr = document.getElementById('sheet').getBoundingClientRect();
      return { w: r.width, h: r.height, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor, border: cs.borderTopColor, fontSize: cs.fontSize, fontWeight: cs.fontWeight, centerX: r.left + r.width / 2, sheetRight: sr.right, top: r.top, vh: innerHeight };
    })()`);
    check("Aa 浮钮沿用第三轮：36px 圆形白底 --glass + --edge + --float、骑纸页右缘、约 38vh",
      anchorInfo.w === 36 && anchorInfo.h === 36 && anchorInfo.radius === "50%" && anchorInfo.bg === "rgb(255, 255, 255)" && anchorInfo.border === "rgb(211, 211, 216)" && anchorInfo.fontSize === "13px" && anchorInfo.fontWeight === "650" &&
      Math.abs(anchorInfo.centerX - anchorInfo.sheetRight) < 1 && Math.abs(anchorInfo.top - (0.38 * anchorInfo.vh - 18)) < 1,
      JSON.stringify({ centerX: anchorInfo.centerX, sheetRight: anchorInfo.sheetRight, top: anchorInfo.top }));

    await clickSel("#type-anchor");
    await wait(160);
    const typeInfo = await ev(`(() => {
      const p = document.getElementById('type-popover'); const cs = getComputedStyle(p); const r = p.getBoundingClientRect();
      const writer = document.getElementById('writer').getBoundingClientRect(); const ar = document.getElementById('type-anchor').getBoundingClientRect(); const acs = getComputedStyle(document.getElementById('type-anchor'));
      const labels = Array.from(p.querySelectorAll('.type-label')).map((el) => el.textContent);
      return {
        open: !p.hidden, w: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, radius: cs.borderTopLeftRadius, pad: cs.paddingTop, bg: cs.backgroundColor, border: cs.borderTopColor, shadow: cs.boxShadow,
        side: p.dataset.side, writerRight: writer.right, arTop: ar.top, arBottom: ar.bottom, arLeft: ar.left, arRight: ar.right, vw: innerWidth, vh: innerHeight,
        expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), anchorShadow: acs.boxShadow, anchorColor: acs.color,
        labels, hasDone: /完成/.test(p.textContent), reset: document.getElementById('type-reset').textContent, saved: p.querySelector('.type-saved').textContent,
        firstFocus: document.activeElement && document.activeElement.id,
      };
    })()`);
    check("Aa 浮层：宽 320px、圆角 22px、内边距 16px、白底 --panel + 1px edge + --float、无「完成」按钮",
      typeInfo.open && Math.abs(typeInfo.w - 320) < 0.5 && typeInfo.radius === "22px" && typeInfo.pad === "16px" && typeInfo.bg === "rgb(255, 255, 255)" && typeInfo.border === "rgb(211, 211, 216)" && typeInfo.shadow !== "none" && !typeInfo.hasDone && typeInfo.reset === "恢复默认" && typeInfo.saved === "随作品保存",
      JSON.stringify({ w: typeInfo.w, radius: typeInfo.radius, pad: typeInfo.pad }));
    check("1440 桌面：浮层落在 Aa 下方、纸页右侧留白，不遮正文列且不遮 Aa；Aa 打开态 --ring + --emphasis",
      typeInfo.side === "below" && typeInfo.left >= typeInfo.writerRight && typeInfo.right <= typeInfo.vw && typeInfo.top >= typeInfo.arBottom && typeInfo.bottom <= typeInfo.vh - 10 && typeInfo.expanded === "true" &&
      /rgb\(98, 98, 107\)/.test(typeInfo.anchorShadow) && typeInfo.anchorColor === "rgb(59, 59, 64)",
      JSON.stringify({ side: typeInfo.side, left: typeInfo.left, writerRight: typeInfo.writerRight, top: typeInfo.top, bottom: typeInfo.bottom, anchorShadow: typeInfo.anchorShadow }));
    check("浮层四组控件与底部：每行字数 / 字号 / 行距 / 字体 + 恢复默认 + 随作品保存；初始焦点在首个控件（字数 −）",
      JSON.stringify(typeInfo.labels) === JSON.stringify(["每行字数", "字号", "行距", "字体"]) && typeInfo.firstFocus === "chars-minus", JSON.stringify(typeInfo.labels));
    await hideReviewBar();
    await shot("04-typography-popover-sliders.png");
    await showReviewBar();

    // 滑块样式与结构（拇指伪元素样式通过 CSSOM 规则核对）
    const sliderInfo = await ev(`(() => {
      const range = document.getElementById('chars-range');
      const wrap = document.getElementById('chars-slider'); const rail = wrap.querySelector('.type-rail'); const fill = wrap.querySelector('.type-fill');
      const rcs = getComputedStyle(rail); const fcs = getComputedStyle(fill);
      const val = document.getElementById('chars-value'); const vcs = getComputedStyle(val);
      const step = document.getElementById('chars-minus'); const scs = getComputedStyle(step); const sr = step.getBoundingClientRect();
      const ticks = Array.from(document.querySelectorAll('.type-ticks')[0].querySelectorAll('span')).map((el) => el.textContent);
      const rules = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try { for (const rule of Array.from(sheet.cssRules)) rules.push(rule.cssText); } catch {}
      }
      const thumbRule = rules.find((t) => t.includes('.type-range::-webkit-slider-thumb') && !t.includes('hover') && !t.includes('active') && !t.includes('focus-visible')) || '';
      const thumbHoverRule = rules.find((t) => t.includes('.type-range:hover::-webkit-slider-thumb')) || '';
      const thumbFocusRule = rules.find((t) => t.includes('.type-range:focus-visible::-webkit-slider-thumb')) || '';
      return {
        min: range.min, max: range.max, step: range.step, value: range.value, ariaNow: range.getAttribute('aria-valuenow'), ariaText: range.getAttribute('aria-valuetext'), label: range.getAttribute('aria-label'),
        rangeW: range.getBoundingClientRect().width, rangeH: range.getBoundingClientRect().height,
        thumbRule, thumbHoverRule, thumbFocusRule,
        railH: rcs.height, railRadius: rcs.borderTopLeftRadius, railBg: rcs.backgroundColor, fillBg: fcs.backgroundColor, fillH: fcs.height,
        valText: val.textContent, valSize: vcs.fontSize, valWeight: vcs.fontWeight, valColor: vcs.color, valNum: vcs.fontVariantNumeric,
        stepW: sr.width, stepH: sr.height, stepRadius: scs.borderTopLeftRadius, stepBg: scs.backgroundColor,
        ticks, p: wrap.style.getPropertyValue('--p'),
      };
    })()`);
    check("每行字数滑块：原生 range（30–80、步进 1、默认 38）+ aria-label/valuenow/valuetext",
      sliderInfo.min === "30" && sliderInfo.max === "80" && sliderInfo.step === "1" && sliderInfo.value === "38" && sliderInfo.label === "每行字数" && sliderInfo.ariaNow === "38" && sliderInfo.ariaText === "38 字",
      JSON.stringify({ min: sliderInfo.min, max: sliderInfo.max, value: sliderInfo.value, aria: sliderInfo.ariaText }));
    const thumbOk = /width:\s*16px/.test(sliderInfo.thumbRule) && /height:\s*16px/.test(sliderInfo.thumbRule) && /border-radius:\s*50%/.test(sliderInfo.thumbRule) && /background:\s*(#fff|rgb\(255,\s*255,\s*255\)|white)/i.test(sliderInfo.thumbRule) && /border:\s*1px solid var\(--edge\)/.test(sliderInfo.thumbRule) && /box-shadow:/.test(sliderInfo.thumbRule);
    const thumbStatesOk = /scale\(1\.15\)/.test(sliderInfo.thumbHoverRule) && /var\(--ring\)/.test(sliderInfo.thumbHoverRule) && /var\(--ring\)/.test(sliderInfo.thumbFocusRule);
    check("滑块视觉：轨道 4px 圆角（--accent 已选 / --edge 未选）、拇指 16px 白圆 + 1px --edge + 小投影（hover/active/focus 放大并带 --ring）、数值 13px/650 tabular-nums --ink",
      sliderInfo.railH === "4px" && sliderInfo.railRadius === "999px" && sliderInfo.railBg === "rgb(211, 211, 216)" && sliderInfo.fillBg === "rgb(0, 102, 204)" && sliderInfo.fillH === "4px" &&
      thumbOk && thumbStatesOk &&
      sliderInfo.valText === "38 字" && sliderInfo.valSize === "13px" && sliderInfo.valWeight === "650" && sliderInfo.valColor === "rgb(29, 29, 31)" && /tabular-nums/.test(sliderInfo.valNum) &&
      JSON.stringify(sliderInfo.ticks) === JSON.stringify(["30", "80"]),
      JSON.stringify({ thumbOk, thumbStatesOk, thumbRule: sliderInfo.thumbRule.slice(0, 140), rail: sliderInfo.railH, fill: sliderInfo.fillBg, val: sliderInfo.valText }));
    check("两侧 − / ＋ 精确微调：32px 圆按钮、--hover 底", sliderInfo.stepW === 32 && sliderInfo.stepH === 32 && sliderInfo.stepRadius === "50%" && sliderInfo.stepBg === "rgb(238, 238, 240)", JSON.stringify({ w: sliderInfo.stepW, bg: sliderInfo.stepBg }));

    // 真实鼠标拖动每行字数滑块
    const sliderRect = await centerOf("#chars-slider");
    const p38 = (38 - 30) / (80 - 30);
    const startX = sliderRect.left + 8 + p38 * (sliderRect.w - 16);
    const targetP = (60 - 30) / (80 - 30);
    const endX = sliderRect.left + 8 + targetP * (sliderRect.w - 16);
    await cdp.drag(startX, sliderRect.y, endX, sliderRect.y, 12);
    await wait(160);
    const dragChars = await ev(`(() => {
      const app = document.getElementById('app'); const e = document.getElementById('writer');
      const sr = document.getElementById('sheet').getBoundingClientRect(); const wr = e.getBoundingClientRect(); const ar = document.getElementById('type-anchor').getBoundingClientRect();
      const t = window.__round4.typography(); const range = document.getElementById('chars-range');
      return {
        chars: t.charsPerLine, val: document.getElementById('chars-value').textContent, ariaNow: range.getAttribute('aria-valuenow'), ariaText: range.getAttribute('aria-valuetext'),
        mw: parseFloat(app.style.getPropertyValue('--manuscript-width')), sheetW: sr.width, writerW: wr.width, sheetRight: sr.right, anchorCenter: ar.left + ar.width / 2,
        content: e.value.length, open: !document.getElementById('type-popover').hidden,
      };
    })()`);
    check("拖动手柄：每行字数实时改变（≈60 字）、数值 / aria 同步、--manuscript-width / 纸页 / 正文列 / Aa 位置同步联动",
      dragChars.chars >= 56 && dragChars.chars <= 64 && dragChars.val === `${dragChars.chars} 字` && dragChars.ariaNow === String(dragChars.chars) && dragChars.ariaText === `${dragChars.chars} 字` &&
      Math.abs(dragChars.mw - Math.ceil(dragChars.chars * 18 * 1.017)) < 0.5 && Math.abs(dragChars.sheetW - (dragChars.mw + 128)) < 0.5 && Math.abs(dragChars.writerW - dragChars.mw) < 0.5 &&
      Math.abs(dragChars.anchorCenter - dragChars.sheetRight) < 1 && dragChars.content > 100 && dragChars.open,
      JSON.stringify({ chars: dragChars.chars, mw: dragChars.mw, sheetW: dragChars.sheetW, anchorCenter: dragChars.anchorCenter, sheetRight: dragChars.sheetRight }));
    await clickSel("#type-reset");
    await wait(120);
    const resetAfterDrag = await ev(`({ typo: window.__round4.typography(), mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')), sheetW: document.getElementById('sheet').getBoundingClientRect().width, open: !document.getElementById('type-popover').hidden })`);
    check("恢复默认：拖到约 60 字后回到 38 字 / 18px / 1.84 / 系统、纸页 824px，浮层保持打开", resetAfterDrag.typo.charsPerLine === 38 && resetAfterDrag.typo.fontSize === 18 && resetAfterDrag.typo.lineHeightKey === "body" && resetAfterDrag.typo.fontKey === "system" && Math.abs(resetAfterDrag.sheetW - 824) < 0.5 && resetAfterDrag.open, JSON.stringify(resetAfterDrag));

    // 键盘：滑块
    await ev(`document.getElementById('chars-range').focus()`);
    await key("End", "End", 0, 35);
    await wait(90);
    const keyEnd = await ev(`({ chars: window.__round4.typography().charsPerLine, text: document.getElementById('chars-value').textContent, aria: document.getElementById('chars-range').getAttribute('aria-valuetext'), plusDisabled: document.getElementById('chars-plus').disabled })`);
    await key("Home", "Home", 0, 36);
    await wait(90);
    const keyHome = await ev(`({ chars: window.__round4.typography().charsPerLine, text: document.getElementById('chars-value').textContent, aria: document.getElementById('chars-range').getAttribute('aria-valuetext'), minusDisabled: document.getElementById('chars-minus').disabled, plusDisabled: document.getElementById('chars-plus').disabled, docOverflow: document.documentElement.scrollWidth - innerWidth })`);
    await key("ArrowRight", "ArrowRight", 0, 39);
    await wait(80);
    await key("ArrowRight", "ArrowRight", 0, 39);
    await wait(80);
    const keyRight = await ev(`({ chars: window.__round4.typography().charsPerLine, text: document.getElementById('chars-value').textContent })`);
    await key("ArrowLeft", "ArrowLeft", 0, 37);
    await wait(80);
    const keyLeft = await ev(`({ chars: window.__round4.typography().charsPerLine, text: document.getElementById('chars-value').textContent })`);
    check("滑块键盘：End → 80 字（＋禁用）、Home → 30 字（−禁用、无横向溢出）、→/← 步进 1，aria 与数值同步",
      keyEnd.chars === 80 && keyEnd.text === "80 字" && keyEnd.aria === "80 字" && keyEnd.plusDisabled &&
      keyHome.chars === 30 && keyHome.text === "30 字" && keyHome.aria === "30 字" && keyHome.minusDisabled && !keyHome.plusDisabled && keyHome.docOverflow <= 0 &&
      keyRight.chars === 32 && keyRight.text === "32 字" && keyLeft.chars === 31 && keyLeft.text === "31 字",
      JSON.stringify({ keyEnd, keyHome, keyRight, keyLeft }));
    await clickSel("#type-reset");
    await wait(100);

    // 步进器
    await clickSel("#chars-plus");
    await wait(100);
    const plus39 = await ev(`({ chars: window.__round4.typography().charsPerLine, val: document.getElementById('chars-value').textContent, mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')), sheetW: document.getElementById('sheet').getBoundingClientRect().width, writerW: document.getElementById('writer').getBoundingClientRect().width })`);
    check("每行字数 ＋：38→39 字、列宽 714、纸页 842、正文列 714 实时联动", plus39.chars === 39 && plus39.val === "39 字" && Math.abs(plus39.mw - 714) < 0.5 && Math.abs(plus39.sheetW - 842) < 0.5 && Math.abs(plus39.writerW - 714) < 0.5, JSON.stringify(plus39));
    await clickSel("#chars-minus");
    await wait(100);
    const minus38 = await ev(`({ chars: window.__round4.typography().charsPerLine, val: document.getElementById('chars-value').textContent, mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')) })`);
    check("每行字数 −：39→38 字、列宽回到 696", minus38.chars === 38 && minus38.val === "38 字" && Math.abs(minus38.mw - 696) < 0.5, JSON.stringify(minus38));

    // 字号滑块
    const sizeInit = await ev(`(() => { const r = document.getElementById('size-range'); const v = document.getElementById('size-value'); const cs = getComputedStyle(v); return { min: r.min, max: r.max, step: r.step, value: r.value, ariaNow: r.getAttribute('aria-valuenow'), ariaText: r.getAttribute('aria-valuetext'), text: v.textContent, size: cs.fontSize, weight: cs.fontWeight, color: cs.color, ticks: Array.from(document.querySelectorAll('.type-ticks')[1].querySelectorAll('span')).map((el) => el.textContent) }; })()`);
    check("字号滑块：15–20、步进 1、默认 18；右侧「18 px」13px/650 --ink；两端 15 / 20", sizeInit.min === "15" && sizeInit.max === "20" && sizeInit.step === "1" && sizeInit.value === "18" && sizeInit.text === "18 px" && sizeInit.ariaNow === "18" && sizeInit.ariaText === "18 像素" && sizeInit.size === "13px" && sizeInit.weight === "650" && sizeInit.color === "rgb(29, 29, 31)" && JSON.stringify(sizeInit.ticks) === JSON.stringify(["15", "20"]), JSON.stringify(sizeInit));
    // 真实拖动字号滑块到 20（或 19）
    const sizeRect = await centerOf("#size-slider");
    const s18 = (18 - 15) / (20 - 15);
    const s20 = 1;
    await cdp.drag(sizeRect.left + 8 + s18 * (sizeRect.w - 16), sizeRect.y, sizeRect.left + 8 + s20 * (sizeRect.w - 16), sizeRect.y, 8);
    await wait(160);
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(120);
    const draggedSize = await ev(`(() => {
      const t = window.__round4.typography(); const e = document.getElementById('writer'); const cs = getComputedStyle(e);
      const caret = document.getElementById('writer-caret'); const cr = caret.getBoundingClientRect(); const er = e.getBoundingClientRect();
      const lh = parseFloat(cs.lineHeight), fs = parseFloat(cs.fontSize);
      return { fs, value: document.getElementById('size-value').textContent, computedFs: cs.fontSize, mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')), writerW: e.getBoundingClientRect().width,
        caretH: cr.height, caretTop: cr.top - er.top, expectedTop: (lh - 1.2 * fs) / 2, ariaNow: document.getElementById('size-range').getAttribute('aria-valuenow'), ariaText: document.getElementById('size-range').getAttribute('aria-valuetext'), typoFs: t.fontSize };
    })()`);
    check("拖动字号滑块：字号变为 20px、正文 computed 20px、数值「20 px」、列宽联动、自绘光标 24px 高并按 20px 行盒居中",
      draggedSize.typoFs === 20 && draggedSize.value === "20 px" && draggedSize.computedFs === "20px" && draggedSize.ariaNow === "20" && draggedSize.ariaText === "20 像素" &&
      Math.abs(draggedSize.mw - Math.ceil(38 * 20 * 1.017)) < 0.5 && Math.abs(draggedSize.writerW - draggedSize.mw) < 0.5 &&
      Math.abs(draggedSize.caretH - 24) < 0.15 && Math.abs(draggedSize.caretTop - draggedSize.expectedTop) < 0.25,
      JSON.stringify(draggedSize));
    await ev(`document.getElementById('size-range').focus()`);
    await key("Home", "Home", 0, 36);
    await wait(120);
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(120);
    const size15 = await ev(`(() => { const e = document.getElementById('writer'); const cs = getComputedStyle(e); const caret = document.getElementById('writer-caret'); const cr = caret.getBoundingClientRect(); const er = e.getBoundingClientRect(); const fs = parseFloat(cs.fontSize), lh = parseFloat(cs.lineHeight); return { fs, value: document.getElementById('size-value').textContent, minusDisabled: document.getElementById('size-minus').disabled, caretHidden: caret.hidden, caretH: cr.height, caretTop: cr.top - er.top, expected: (lh - 1.2 * fs) / 2 }; })()`);
    check("字号键盘 Home → 15px（− 禁用）、自绘光标 18px 高居中", size15.fs === 15 && size15.value === "15 px" && size15.minusDisabled && Math.abs(size15.caretH - 18) < 0.15 && Math.abs(size15.caretTop - size15.expected) < 0.25, JSON.stringify(size15));
    await clickSel("#type-reset");
    await wait(110);

    // 行距滚动选择器
    const lhInfo = await ev(`(() => {
      const pick = document.getElementById('lh-pick'); const pcs = getComputedStyle(pick);
      const items = Array.from(pick.querySelectorAll('.type-pick-item'));
      const rects = items.map((el) => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); return { w: r.width, h: r.height, radius: c.borderTopLeftRadius, bg: c.backgroundColor, color: c.color, border: c.borderTopColor, snap: c.scrollSnapAlign, checked: el.getAttribute('aria-checked'), tabindex: el.tabIndex, name: el.querySelector('.pick-name')?.textContent, note: el.querySelector('.pick-note')?.textContent, nameSize: getComputedStyle(el.querySelector('.pick-name')).fontSize, noteSize: getComputedStyle(el.querySelector('.pick-note')).fontSize }; });
      return { overflowX: pcs.overflowX, snapType: pcs.scrollSnapType, scrollbarWidth: pcs.scrollbarWidth, scrollW: pick.scrollWidth, clientW: pick.clientWidth, pickW: pick.getBoundingClientRect().width, rects };
    })()`);
    check("行距横向滚动选择器：3 档胶囊卡（88×46、圆角 14、名称 12px/650 + 数值 11px）、scroll-snap x mandatory、隐藏滚动条",
      lhInfo.overflowX === "auto" && lhInfo.snapType === "x mandatory" && lhInfo.scrollbarWidth === "none" && lhInfo.rects.length === 3 &&
      lhInfo.rects.every((r) => r.w === 88 && r.h === 46 && r.radius === "14px" && r.snap === "start") &&
      JSON.stringify(lhInfo.rects.map((r) => r.name)) === JSON.stringify(["紧凑", "正文", "舒展"]) &&
      JSON.stringify(lhInfo.rects.map((r) => r.note)) === JSON.stringify(["1.60", "1.84", "2.05"]) &&
      lhInfo.rects.every((r) => r.nameSize === "12px" && r.noteSize === "11px"),
      JSON.stringify({ snap: lhInfo.snapType, items: lhInfo.rects.length }));
    check("行距选中态（正文）：--tint 底 + accent 混合描边 + --accent 名称；未选白底 + 1px --edge；roving tabindex",
      lhInfo.rects[1].checked === "true" && lhInfo.rects[1].bg === "rgb(237, 237, 240)" && lhInfo.rects[1].color === "rgb(0, 102, 204)" && lhInfo.rects[1].border !== "rgb(211, 211, 216)" && lhInfo.rects[1].tabindex === 0 &&
      lhInfo.rects[0].checked === "false" && lhInfo.rects[0].bg === "rgb(255, 255, 255)" && lhInfo.rects[0].border === "rgb(211, 211, 216)" && lhInfo.rects[0].tabindex === -1 && lhInfo.rects[2].tabindex === -1,
      JSON.stringify({ sel: lhInfo.rects[1], unsel: lhInfo.rects[0] }));

    await clickSel('#lh-pick [data-lh="relaxed"]');
    await wait(140);
    const lhRelaxed = await ev(`(() => { const e = document.getElementById('writer'); const cs = getComputedStyle(e); return { key: window.__round4.typography().lineHeightKey, lh: parseFloat(cs.lineHeight), cssVar: document.getElementById('app').style.getPropertyValue('--body-line-height'), checked: document.querySelector('#lh-pick [data-lh="relaxed"]').getAttribute('aria-checked'), bodyChecked: document.querySelector('#lh-pick [data-lh="body"]').getAttribute('aria-checked'), open: !document.getElementById('type-popover').hidden, tab: document.querySelector('#lh-pick [data-lh="relaxed"]').tabIndex }; })()`);
    check("点击行距「舒展」：2.05（18px×2.05=36.9px）、选中态与 roving tabindex 切换、浮层保持打开",
      lhRelaxed.key === "relaxed" && Math.abs(lhRelaxed.lh - 36.9) < 0.1 && lhRelaxed.cssVar === "2.05" && lhRelaxed.checked === "true" && lhRelaxed.bodyChecked === "false" && lhRelaxed.open && lhRelaxed.tab === 0,
      JSON.stringify(lhRelaxed));
    // 键盘选择：focus 舒展 item，ArrowLeft → 正文；Home → 紧凑；End → 舒展
    await ev(`document.querySelector('#lh-pick [data-lh="relaxed"]').focus()`);
    await key("ArrowLeft", "ArrowLeft", 0, 37);
    await wait(110);
    const lhKeyLeft = await ev(`({ key: window.__round4.typography().lineHeightKey, lh: parseFloat(getComputedStyle(document.getElementById('writer')).lineHeight), focus: document.activeElement?.dataset?.lh, checked: document.querySelector('#lh-pick [data-lh="body"]').getAttribute('aria-checked') })`);
    await key("Home", "Home", 0, 36);
    await wait(110);
    const lhKeyHome = await ev(`({ key: window.__round4.typography().lineHeightKey, lh: parseFloat(getComputedStyle(document.getElementById('writer')).lineHeight), focus: document.activeElement?.dataset?.lh })`);
    await key("End", "End", 0, 35);
    await wait(110);
    const lhKeyEnd = await ev(`({ key: window.__round4.typography().lineHeightKey, lh: parseFloat(getComputedStyle(document.getElementById('writer')).lineHeight), focus: document.activeElement?.dataset?.lh })`);
    await key("Enter", "Enter", 0, 13);
    await wait(80);
    check("行距选择器键盘：←/→ 切换、Home 紧凑（28.8px）、End 舒展（36.9px），焦点跟随并实时生效",
      lhKeyLeft.key === "body" && Math.abs(lhKeyLeft.lh - 33.12) < 0.1 && lhKeyLeft.focus === "body" && lhKeyLeft.checked === "true" &&
      lhKeyHome.key === "compact" && Math.abs(lhKeyHome.lh - 28.8) < 0.1 && lhKeyHome.focus === "compact" &&
      lhKeyEnd.key === "relaxed" && Math.abs(lhKeyEnd.lh - 36.9) < 0.1 && lhKeyEnd.focus === "relaxed",
      JSON.stringify({ left: lhKeyLeft, home: lhKeyHome, end: lhKeyEnd }));
    await clickSel('#lh-pick [data-lh="body"]');
    await wait(100);

    // 字体滚动选择器
    const fontInfo = await ev(`(() => {
      const pick = document.getElementById('font-pick'); const pcs = getComputedStyle(pick);
      const items = Array.from(pick.querySelectorAll('.type-pick-item'));
      const rects = items.map((el) => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); const glyph = el.querySelector('.pick-glyph'); const gcs = getComputedStyle(glyph); const name = el.querySelector('.pick-name'); return { w: r.width, h: r.height, radius: c.borderTopLeftRadius, bg: c.backgroundColor, color: c.color, border: c.borderTopColor, snap: c.scrollSnapAlign, checked: el.getAttribute('aria-checked'), tabindex: el.tabIndex, glyph: glyph.textContent, glyphSize: gcs.fontSize, glyphFont: gcs.fontFamily, name: name.textContent, nameSize: getComputedStyle(name).fontSize }; });
      return { overflowX: pcs.overflowX, snapType: pcs.scrollSnapType, scrollW: pick.scrollWidth, clientW: pick.clientWidth, scrollable: pick.scrollWidth > pick.clientWidth, rects };
    })()`);
    check("字体横向滚动选择器：4 档字体卡（72×62、圆角 14、上方 22px「墨」用各自字体、下方 11px 名称），可在 320px 内横向滑动",
      fontInfo.overflowX === "auto" && fontInfo.snapType === "x mandatory" && fontInfo.scrollable && fontInfo.rects.length === 4 &&
      fontInfo.rects.every((r) => r.w === 72 && r.h === 62 && r.radius === "14px" && r.snap === "start" && r.glyph === "墨" && r.glyphSize === "22px" && r.nameSize === "11px") &&
      JSON.stringify(fontInfo.rects.map((r) => r.name)) === JSON.stringify(["系统", "宋体", "黑体", "楷体"]) &&
      new Set(fontInfo.rects.map((r) => r.glyphFont)).size === 4 && /Songti SC/.test(fontInfo.rects[1].glyphFont) && /Kaiti/.test(fontInfo.rects[3].glyphFont),
      JSON.stringify({ scrollW: fontInfo.scrollW, clientW: fontInfo.clientW, fonts: fontInfo.rects.map((r) => r.glyphFont) }));

    // 滚轮横向滚动
    const fp = await centerOf("#font-pick");
    await cdp.wheel(fp.x, fp.y, 90);
    await wait(160);
    const wheelScroll = await ev(`(() => { const pick = document.getElementById('font-pick'); return { scrollLeft: pick.scrollLeft, max: pick.scrollWidth - pick.clientWidth }; })()`);
    check("字体选择器滚轮横向滚动（垂直滚轮转为横向滚动）", wheelScroll.scrollLeft > 0 && wheelScroll.scrollLeft <= wheelScroll.max + 1, JSON.stringify(wheelScroll));
    await ev(`(() => { const pick = document.getElementById('font-pick'); pick.scrollLeft = 0; })()`);
    await wait(80);

    // 点击选字体
    await clickSel('#font-pick [data-font="songti"]');
    await wait(140);
    const fontSong = await ev(`(() => { const e = document.getElementById('writer'); const btn = document.querySelector('#font-pick [data-font="songti"]'); const cs = getComputedStyle(e); return { key: window.__round4.typography().fontKey, family: cs.fontFamily, checked: btn.getAttribute('aria-checked'), bg: getComputedStyle(btn).backgroundColor, color: getComputedStyle(btn).color, open: !document.getElementById('type-popover').hidden, tab: btn.tabIndex }; })()`);
    check("点击字体「宋体」：正文立即改用宋体栈、选中态 --tint 底 + --accent 字、浮层保持打开",
      fontSong.key === "songti" && /Songti SC/.test(fontSong.family) && fontSong.checked === "true" && fontSong.bg === "rgb(237, 237, 240)" && fontSong.color === "rgb(0, 102, 204)" && fontSong.open && fontSong.tab === 0,
      JSON.stringify(fontSong));
    await ev(`document.querySelector('#font-pick [data-font="songti"]').focus()`);
    await key("ArrowRight", "ArrowRight", 0, 39);
    await wait(120);
    const fontKeyRight = await ev(`({ key: window.__round4.typography().fontKey, family: getComputedStyle(document.getElementById('writer')).fontFamily, focus: document.activeElement?.dataset?.font, checked: document.querySelector('#font-pick [data-font="heiti"]').getAttribute('aria-checked') })`);
    await key("End", "End", 0, 35);
    await wait(140);
    const fontKeyEnd = await ev(`({ key: window.__round4.typography().fontKey, family: getComputedStyle(document.getElementById('writer')).fontFamily, focus: document.activeElement?.dataset?.font, scrollLeft: document.getElementById('font-pick').scrollLeft, scrollMax: document.getElementById('font-pick').scrollWidth - document.getElementById('font-pick').clientWidth })`);
    check("字体选择器键盘：→ 切到黑体、End 切到楷体，焦点跟随并实时生效、容器滚到可见",
      fontKeyRight.key === "heiti" && /PingFang SC/.test(fontKeyRight.family) && fontKeyRight.focus === "heiti" && fontKeyRight.checked === "true" &&
      fontKeyEnd.key === "kaiti" && /Kaiti/.test(fontKeyEnd.family) && fontKeyEnd.focus === "kaiti" && fontKeyEnd.scrollLeft > 0 && fontKeyEnd.scrollLeft <= fontKeyEnd.scrollMax + 1,
      JSON.stringify({ right: fontKeyRight, end: fontKeyEnd }));

    // 截图 05：滚动选择器选中态（字体=楷体、行距=舒展、字体列表已滚到右侧）
    await clickSel('#lh-pick [data-lh="relaxed"]');
    await wait(160);
    await ev(`(() => { const pick = document.getElementById('font-pick'); pick.scrollLeft = pick.scrollWidth; })()`);
    await wait(120);
    await hideReviewBar();
    await shot("05-typography-scroll-picker.png");
    await showReviewBar();

    // Tab 顺序
    await clickSel("#type-reset");
    await wait(100);
    await key("Escape", "Escape", 0, 27);
    await wait(110);
    await clickSel("#type-anchor");
    await wait(150);
    const tabSeq = [];
    for (let i = 0; i < 8; i++) {
      await key("Tab", "Tab", 0, 9);
      await wait(35);
      tabSeq.push(await ev(`(() => { const a = document.activeElement; return a.id || a.dataset.lh || a.dataset.font || a.tagName; })()`));
    }
    const expectedTabs = ["chars-range", "chars-plus", "size-minus", "size-range", "size-plus", "body", "system", "type-reset"];
    check("浮层 Tab 顺序：字数滑块 / ＋ → 字号 −/滑块/＋ → 行距选中项 → 字体选中项 → 恢复默认（选择器单一 Tab 停靠点）",
      JSON.stringify(tabSeq) === JSON.stringify(expectedTabs), tabSeq.join(" → "));
    await ev(`document.getElementById('chars-minus').focus()`);
    await key("Tab", "Tab", 8, 9);
    await wait(50);
    const shiftTab = await ev(`document.activeElement.id || document.activeElement.tagName`);
    check("Shift+Tab 从首个控件（字数 −）回到关闭按钮", shiftTab === "type-close", shiftTab);

    // Esc 关闭 / ⌘⇧P / 点外关闭 / 互斥
    await key("Escape", "Escape", 0, 27);
    await wait(110);
    const typeEsc = await ev(`({ hidden: document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id })`);
    check("Esc 关闭排版浮层，焦点回到 Aa", typeEsc.hidden && typeEsc.expanded === "false" && typeEsc.focus === "type-anchor", JSON.stringify(typeEsc));

    await ev(`document.getElementById('writer').focus()`);
    await combo({ meta: true, shift: true, key: "P", code: "KeyP", vk: 80 });
    await wait(150);
    const pOpen = await ev(`({ open: !document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id })`);
    await combo({ meta: true, shift: true, key: "P", code: "KeyP", vk: 80 });
    await wait(130);
    const pClosed = await ev(`({ hidden: document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id })`);
    check("⌘⇧P 开关排版浮层；打开聚焦字数 −，关闭焦点回到 Aa", pOpen.open && pOpen.expanded === "true" && pOpen.focus === "chars-minus" && pClosed.hidden && pClosed.expanded === "false" && pClosed.focus === "type-anchor", JSON.stringify({ pOpen, pClosed }));

    await clickSel("#type-anchor");
    await wait(140);
    await cdp.clickAt(40, 420);
    await wait(140);
    const outsideType = await ev(`({ hidden: document.getElementById('type-popover').hidden, focus: document.activeElement && document.activeElement.id })`);
    check("点击浮层外空白画布关闭并把焦点还给 Aa", outsideType.hidden && outsideType.focus === "type-anchor", JSON.stringify(outsideType));

    // 互斥：搜索 ↔ 排版
    await clickSel("#search-btn");
    await wait(130);
    const searchOpen = await ev(`({ search: !document.getElementById('search-panel').hidden, popover: !document.getElementById('type-popover').hidden })`);
    await combo({ meta: true, shift: true, key: "P", code: "KeyP", vk: 80 });
    await wait(150);
    const mutual1 = await ev(`({ searchHidden: document.getElementById('search-panel').hidden, popoverOpen: !document.getElementById('type-popover').hidden, searchExpanded: document.getElementById('search-btn').getAttribute('aria-expanded') })`);
    await clickSel("#search-btn");
    await wait(140);
    const mutual2 = await ev(`({ searchOpen: !document.getElementById('search-panel').hidden, popoverHidden: document.getElementById('type-popover').hidden, anchorExpanded: document.getElementById('type-anchor').getAttribute('aria-expanded') })`);
    check("排版浮层与搜索浮层互斥：开排版收起搜索、开搜索收起排版", searchOpen.search && !searchOpen.popover && mutual1.searchHidden && mutual1.popoverOpen && mutual1.searchExpanded === "false" && mutual2.searchOpen && mutual2.popoverHidden && mutual2.anchorExpanded === "false", JSON.stringify({ mutual1, mutual2 }));
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    // 排版 ↔ 新建作品 / 作品面板 互斥
    await clickSel("#type-anchor");
    await wait(130);
    await clickSel("#new-work-seg");
    await wait(140);
    const mutualNw = await ev(`({ typeHidden: document.getElementById('type-popover').hidden, nwOpen: !document.getElementById('new-work-popover').hidden })`);
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    await clickSel("#type-anchor");
    await wait(130);
    await clickSel("#work-btn");
    await wait(150);
    const mutualWorks = await ev(`({ typeHidden: document.getElementById('type-popover').hidden, worksOpen: !document.getElementById('works-panel').hidden, anchorExpanded: document.getElementById('type-anchor').getAttribute('aria-expanded') })`);
    check("排版浮层与新建作品浮层 / 作品面板互斥", mutualNw.typeHidden && mutualNw.nwOpen && mutualWorks.typeHidden && mutualWorks.worksOpen && mutualWorks.anchorExpanded === "false", JSON.stringify({ mutualNw, mutualWorks }));
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    // 搜索 ↔ 批注 ↔ 新建作品浮层 互斥
    await clickSel("#search-btn");
    await wait(110);
    await clickSel("#notes-btn");
    await wait(130);
    const searchNotes = await ev(`({ searchHidden: document.getElementById('search-panel').hidden, notesOpen: !document.getElementById('notes-panel').hidden, searchExpanded: document.getElementById('search-btn').getAttribute('aria-expanded'), notesExpanded: document.getElementById('notes-btn').getAttribute('aria-expanded') })`);
    await clickSel("#new-work-seg");
    await wait(140);
    const notesToNw = await ev(`({ notesHidden: document.getElementById('notes-panel').hidden, notesExpanded: document.getElementById('notes-btn').getAttribute('aria-expanded'), nwOpen: !document.getElementById('new-work-popover').hidden, inputFocus: document.activeElement && document.activeElement.id })`);
    check("搜索 / 批注 / 新建作品互斥：开批注收起搜索，开新建作品收起批注并聚焦输入框",
      searchNotes.searchHidden && searchNotes.notesOpen && searchNotes.searchExpanded === "false" && searchNotes.notesExpanded === "true" && notesToNw.notesHidden && notesToNw.notesExpanded === "false" && notesToNw.nwOpen && notesToNw.inputFocus === "nw-input",
      JSON.stringify({ searchNotes, notesToNw }));
    await key("Escape", "Escape", 0, 27);
    await wait(90);

    /* ============================================================
       F. 第 3 轮能力回归：＋新章 / 撤销 / 光标 / 底栏淡出 / 预览 / 专注 / reduced-motion
       ============================================================ */
    log("\n== F. 第 3 轮能力回归 ==");
    await reload();
    const pillInfo = await ev(`(() => {
      const pill = document.getElementById('add-chapter-pill'); const cs = getComputedStyle(pill); const pr = pill.getBoundingClientRect();
      const sep = document.querySelector('.add-chapter-sep'); const ss = getComputedStyle(sep); const sr = sep.getBoundingClientRect();
      const lastSeg = document.querySelectorAll('.segment')[5].getBoundingClientRect();
      return { text: pill.textContent.trim(), aria: pill.getAttribute('aria-label'), title: pill.title, h: pr.height, radius: cs.borderTopLeftRadius, padL: cs.paddingLeft, padR: cs.paddingRight, bg: cs.backgroundColor, color: cs.color, size: cs.fontSize, weight: cs.fontWeight, sepW: sr.width, sepH: sr.height, sepBg: ss.backgroundColor, sepBefore: sr.left - lastSeg.right, sepAfter: pr.left - sr.right, deckH: document.getElementById('deck').getBoundingClientRect().height, deckRadius: getComputedStyle(document.getElementById('deck')).borderTopLeftRadius };
    })()`);
    check("＋ 新章胶囊与分隔线沿用第 3 轮：30px/999px/8·10/12px·650/透明底/--muted，分隔线 1×16 --edge、间距 8px；底栏 52px 高 / 圆角 26px",
      pillInfo.text === "新章" && pillInfo.aria === "新建下一章" && /接在第 6 章之后/.test(pillInfo.title) && /⌘⇧N/.test(pillInfo.title) && pillInfo.h === 30 && pillInfo.radius === "999px" && pillInfo.padL === "8px" && pillInfo.padR === "10px" && pillInfo.bg === "rgba(0, 0, 0, 0)" && pillInfo.color === "rgb(86, 86, 92)" && pillInfo.size === "12px" && pillInfo.weight === "650" &&
      pillInfo.sepW === 1 && pillInfo.sepH === 16 && pillInfo.sepBg === "rgb(211, 211, 216)" && Math.abs(pillInfo.sepBefore - 8) < 0.6 && Math.abs(pillInfo.sepAfter - 8) < 0.6 && pillInfo.deckH === 52 && pillInfo.deckRadius === "26px",
      JSON.stringify(pillInfo));
    await clickSel("#add-chapter-pill");
    await wait(200);
    const createdChapter = await ev(`(() => {
      const st = window.__round4.state; const input = document.getElementById('chapter-title-input'); const cur = document.querySelector('.segment[aria-current="true"]');
      return { count: st.chapters.length, activeIndex: st.chapters.findIndex((c) => c.id === st.activeId), editing: st.titleEditing, inputHidden: input.hidden, focused: document.activeElement === input, value: input.value, sel: [input.selectionStart, input.selectionEnd], placeholder: input.placeholder, label: document.getElementById('chapter-label').textContent, byline: document.getElementById('chapter-count').textContent, curBg: getComputedStyle(cur).backgroundColor, toast: document.getElementById('toast-text').textContent, action: document.getElementById('toast-action').textContent, actionHidden: document.getElementById('toast-action').hidden };
    })()`);
    check("点击「＋ 新章」：7 章、新章当前蓝胶囊、自动进入标题编辑态全选「新章节」、toast「已新建章节 / 撤销」",
      createdChapter.count === 7 && createdChapter.activeIndex === 6 && createdChapter.curBg === "rgb(0, 102, 204)" && createdChapter.editing && !createdChapter.inputHidden && createdChapter.focused && createdChapter.value === "新章节" && createdChapter.sel[0] === 0 && createdChapter.sel[1] === 3 && createdChapter.placeholder === "新章节" && createdChapter.label === "第 7 章" && createdChapter.byline === "0 字" && createdChapter.toast === "已新建章节" && createdChapter.action === "撤销" && !createdChapter.actionHidden,
      JSON.stringify(createdChapter));
    await hideReviewBar();
    await shot("07-new-chapter-pill-created.png");
    await showReviewBar();
    await key("Escape", "Escape", 0, 27);
    await wait(120);
    const cancelEdit = await ev(`({ editing: window.__round4.state.titleEditing, heading: document.getElementById('chapter-name').textContent, inputHidden: document.getElementById('chapter-title-input').hidden, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("标题编辑 Esc：保留「未命名章节」并回到正文", !cancelEdit.editing && cancelEdit.heading === "未命名章节" && cancelEdit.inputHidden && cancelEdit.focusEditor, JSON.stringify(cancelEdit));
    await clickSel("#toast-action");
    await wait(180);
    const undone = await ev(`(() => { const st = window.__round4.state; return { count: st.chapters.length, activeId: st.activeId, notice: document.getElementById('notice').textContent, toastHidden: document.getElementById('toast').hidden }; })()`);
    check("撤销新建章节：回到 6 章 / 第 1 章并提示已撤销", undone.count === 6 && undone.activeId === 1 && undone.toastHidden && /已撤销新建章节/.test(undone.notice), JSON.stringify(undone));

    await reload();
    await ev(`document.getElementById('writer').focus()`);
    await ev(`document.getElementById('writer').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))`);
    await combo({ meta: true, shift: true, key: "N", code: "KeyN", vk: 78 });
    await wait(120);
    const duringComp = await ev(`({ count: window.__round4.state.chapters.length, composing: window.__round4.state.composing })`);
    await ev(`document.getElementById('writer').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))`);
    await wait(60);
    await combo({ meta: true, shift: true, key: "N", code: "KeyN", vk: 78 });
    await wait(200);
    const shortcut = await ev(`(() => { const st = window.__round4.state; const input = document.getElementById('chapter-title-input'); return { count: st.chapters.length, activeIndex: st.chapters.findIndex((c) => c.id === st.activeId), editing: st.titleEditing, focused: document.activeElement === input, value: input.value }; })()`);
    check("⌘⇧N：组合期不响应、结束后新建下一章并进入标题编辑态", duringComp.count === 6 && duringComp.composing && shortcut.count === 7 && shortcut.activeIndex === 6 && shortcut.editing && shortcut.focused && shortcut.value === "新章节", JSON.stringify({ duringComp, shortcut }));
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    await ev(`document.getElementById('writer').focus()`);
    await cdp.insertText("测试内容");
    await wait(120);
    await clickSel("#toast-action");
    await wait(140);
    const undoBlocked = await ev(`({ count: window.__round4.state.chapters.length, notice: document.getElementById('notice').textContent, noticeHidden: document.getElementById('notice').hidden, toastHidden: document.getElementById('toast').hidden })`);
    check("新章写入正文后撤销被拒并提示", undoBlocked.count === 7 && !undoBlocked.noticeHidden && undoBlocked.toastHidden && /无法撤销/.test(undoBlocked.notice), JSON.stringify(undoBlocked));

    // 自绘光标
    await reload();
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(100);
    const caret18 = await ev(`(() => {
      const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      const e = document.getElementById('writer'); const ics = getComputedStyle(e); const er = e.getBoundingClientRect();
      const fs = parseFloat(ics.fontSize), lh = parseFloat(ics.lineHeight);
      const span = document.createElement('span'); span.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;white-space:pre;font-family:' + ics.fontFamily + ';font-size:' + ics.fontSize + ';font-weight:' + ics.fontWeight + ';letter-spacing:' + ics.letterSpacing; span.textContent = e.value.slice(0, 20); document.body.appendChild(span);
      const prefixW = span.getBoundingClientRect().width; span.remove();
      return { hidden: el.hidden, w: r.width, h: r.height, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor, leftRel: r.left - er.left, topRel: r.top - er.top, prefixW, expectedTop: (lh - 1.2 * fs) / 2, caretColor: ics.caretColor, anim: cs.animationName, fs, lh };
    })()`);
    check("自绘光标 18px：2px × 21.6px、圆角 1px、#0066CC、行盒内居中 5.76px、x 对齐前缀宽度、原生 caret 透明",
      !caret18.hidden && Math.abs(caret18.w - 2) < 0.5 && Math.abs(caret18.h - 21.6) < 0.15 && caret18.radius === "1px" && caret18.bg === "rgb(0, 102, 204)" && Math.abs(caret18.topRel - 5.76) < 0.2 && Math.abs(caret18.topRel - caret18.expectedTop) < 0.1 && Math.abs(caret18.leftRel - caret18.prefixW) < 0.5 && caret18.caretColor === "rgba(0, 0, 0, 0)" && caret18.anim === "caret-blink",
      JSON.stringify({ w: caret18.w, h: caret18.h, top: caret18.topRel, leftRel: caret18.leftRel, prefixW: caret18.prefixW, lh: caret18.lh }));
    // 600ms 常亮 → 闪烁
    await ev(`(() => { const e = document.getElementById('writer'); e.setSelectionRange(e.value.length, e.value.length); e.focus(); })()`);
    await cdp.insertText("。");
    await wait(60);
    const solidNow = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); return { solid: el.classList.contains('is-solid'), anim: cs.animationName, opacity: cs.opacity }; })()`);
    await wait(720);
    const after600 = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); return { solid: el.classList.contains('is-solid'), anim: cs.animationName, dur: cs.animationDuration }; })()`);
    check("输入后 600ms 内常亮（is-solid / animation none / opacity 1），之后转入 caret-blink 1.06s 周期闪烁",
      solidNow.solid && solidNow.anim === "none" && solidNow.opacity === "1" && !after600.solid && after600.anim === "caret-blink" && after600.dur === "1.06s",
      JSON.stringify({ solidNow, after600 }));
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(0, 6); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(90);
    const selHidden = await ev(`document.getElementById('writer-caret').hidden`);
    await ev(`(() => { const e = document.getElementById('writer'); e.setSelectionRange(6, 6); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(90);
    const selBack = await ev(`document.getElementById('writer-caret').hidden`);
    await ev(`document.getElementById('writer').blur()`);
    await wait(80);
    const blurHidden = await ev(`document.getElementById('writer-caret').hidden`);
    check("自绘光标：选区非折叠隐藏、折叠恢复、失焦隐藏", selHidden === true && selBack === false && blurHidden === true, JSON.stringify({ selHidden, selBack, blurHidden }));

    // 底栏淡出 / 唤回 + 按住/悬停预览
    await reload();
    await ev(`document.getElementById('writer').focus()`);
    await cdp.insertText("字");
    await wait(140);
    const collapsed = await ev(`({ deck: document.getElementById('deck').dataset.collapsed, quiet: document.getElementById('more-wrap').classList.contains('is-quiet') })`);
    await wait(1050);
    const restored = await ev(`({ deck: document.getElementById('deck').dataset.collapsed, quiet: document.getElementById('more-wrap').classList.contains('is-quiet') })`);
    check("底栏自动淡出与唤回：输入后 data-collapsed=true / 更多 is-quiet，停笔约 0.9s 后自动恢复", collapsed.deck === "true" && collapsed.quiet && restored.deck === "false" && !restored.quiet, JSON.stringify({ collapsed, restored }));
    // 按住圆点预览（>180ms 显示，拖动后松手不跳章）
    const segs = await ev(`Array.from(document.querySelectorAll('.segment')).map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.chapter, x: r.left + r.width / 2, y: r.top + r.height / 2, current: el.getAttribute('aria-current') }; })`);
    const targetSeg = segs.find((s) => s.current === "false");
    await cdp.mouseMove(targetSeg.x, targetSeg.y);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: targetSeg.x, y: targetSeg.y, button: "left", buttons: 1, clickCount: 1 });
    await wait(280);
    const holdPeek = await ev(`({ hidden: document.getElementById('peek').hidden, title: document.getElementById('peek-title').textContent, probe: !document.getElementById('probe').hidden, activeId: window.__round4.state.activeId })`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: targetSeg.x + 12, y: targetSeg.y, button: "left", buttons: 1 });
    await wait(80);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: targetSeg.x + 12, y: targetSeg.y, button: "left", buttons: 0, clickCount: 1 });
    await wait(140);
    const afterHold = await ev(`({ hidden: document.getElementById('peek').hidden, activeId: window.__round4.state.activeId })`);
    check("按住圆点预览：按住超过 180ms 弹出章末预览并可拖动，松手不跳章、预览收起",
      !holdPeek.hidden && holdPeek.title === "雨停之前" && holdPeek.probe && holdPeek.activeId === 1 && afterHold.hidden && afterHold.activeId === 1,
      JSON.stringify({ holdPeek, afterHold }));
    // 悬停圆点预览（先移出，再重新悬停）
    await cdp.mouseMove(20, 420);
    await wait(120);
    await cdp.mouseMove(targetSeg.x, targetSeg.y);
    await wait(160);
    const peekOn = await ev(`({ hidden: document.getElementById('peek').hidden, title: document.getElementById('peek-title').textContent, kind: document.getElementById('peek-kind').textContent, textLen: document.getElementById('peek-text').textContent.length, probeHidden: document.getElementById('probe').hidden })`);
    await cdp.mouseMove(20, 420);
    await wait(120);
    const peekOff = await ev(`document.getElementById('peek').hidden`);
    check("按住/悬停圆点预览：悬停非当前圆点显示章节预览（标题 / 字数 / 正文摘要 + 探测点），移出后隐藏",
      !peekOn.hidden && peekOn.title === "雨停之前" && /第 2 章/.test(peekOn.kind) && peekOn.textLen > 10 && !peekOn.probeHidden && peekOff === true,
      JSON.stringify(peekOn));
    // 点选跳章
    await clickSel('.segment[data-chapter="2"]');
    await wait(160);
    const jumped = await ev(`({ activeId: window.__round4.state.activeId, heading: document.getElementById('chapter-name').textContent, label: document.getElementById('chapter-label').textContent, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("点击圆点跳章：切到第 2 章《雨停之前》并聚焦正文", jumped.activeId === 2 && jumped.heading === "雨停之前" && jumped.label === "第 2 章" && jumped.focusEditor, JSON.stringify(jumped));

    // 专注态
    await reload();
    await clickSel("#focus-btn");
    await wait(160);
    const focusInfo = await ev(`(() => {
      const app = document.getElementById('app'); const cs = (sel) => getComputedStyle(document.querySelector(sel));
      return { cls: app.classList.contains('focus'), lead: cs('.top-lead').display, seg: cs('#new-work-seg').display, sep: cs('.tools-sep').display, anchor: cs('#type-anchor').display, deck: cs('.deck').display, more: cs('.more-wrap').display, search: cs('[data-action="search"]').display, notes: cs('[data-action="notes"]').display, focusBtn: cs('#focus-btn').display, sheetShadow: cs('#sheet').boxShadow, pressed: document.getElementById('focus-btn').getAttribute('aria-pressed') };
    })()`);
    check("专注态隐藏新建作品段 / 搜索 / 批注 / 作品入口 / Aa / 底栏 / 更多，“专注”键保留；纸页描边投影隐藏",
      focusInfo.cls && focusInfo.lead === "none" && focusInfo.seg === "none" && focusInfo.sep === "none" && focusInfo.anchor === "none" && focusInfo.deck === "none" && focusInfo.more === "none" && focusInfo.search === "none" && focusInfo.notes === "none" && focusInfo.focusBtn !== "none" && focusInfo.sheetShadow === "none" && focusInfo.pressed === "true",
      JSON.stringify(focusInfo));
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); const idx = e.value.indexOf('电梯停在十三层') + 4; e.setSelectionRange(idx, idx); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(100);
    await hideReviewBar();
    await shot("11-focus-mode.png");
    await showReviewBar();
    await key("Escape", "Escape", 0, 27);
    await wait(160);
    const focusExit = await ev(`(() => ({ cls: document.getElementById('app').classList.contains('focus'), shadow: getComputedStyle(document.getElementById('sheet')).boxShadow, lead: getComputedStyle(document.querySelector('.top-lead')).display, seg: getComputedStyle(document.getElementById('new-work-seg')).display, anchor: getComputedStyle(document.getElementById('type-anchor')).display, deck: getComputedStyle(document.getElementById('deck')).display }))()`);
    check("Esc 退出专注：纸页描边/投影、作品切换、新建作品段、Aa、底栏恢复", !focusExit.cls && /inset/.test(focusExit.shadow) && focusExit.lead !== "none" && focusExit.seg !== "none" && focusExit.anchor !== "none" && focusExit.deck !== "none", JSON.stringify({ shadowInset: /inset/.test(focusExit.shadow), lead: focusExit.lead, seg: focusExit.seg }));

    // reduced-motion
    await reload();
    await setReducedMotion("reduce");
    await clickSel("#new-work-seg");
    await wait(120);
    const rmNw = await ev(`(() => { const p = document.getElementById('new-work-popover'); const cs = getComputedStyle(p); return { open: !p.hidden, anim: cs.animationName, dur: cs.animationDuration }; })()`);
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    await clickSel("#type-anchor");
    await wait(120);
    const rmType = await ev(`(() => { const p = document.getElementById('type-popover'); const cs = getComputedStyle(p); const seg = getComputedStyle(document.getElementById('new-work-seg')); const tick = getComputedStyle(document.querySelector('.type-pick-item')); return { open: !p.hidden, anim: cs.animationName, dur: cs.animationDuration, pickDur: tick.transitionDuration }; })()`);
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await cdp.insertText("，");
    await wait(850);
    const rmCaret = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); return { hidden: el.hidden, solid: el.classList.contains('is-solid'), anim: cs.animationName, opacity: cs.opacity }; })()`);
    check("prefers-reduced-motion: reduce：新建作品浮层 / 排版浮层与选择器无动画过渡，自绘光标不闪烁、常亮",
      rmNw.open && rmNw.anim === "none" && rmType.open && rmType.anim === "none" && rmType.pickDur === "0s" && !rmCaret.hidden && rmCaret.anim === "none" && rmCaret.opacity === "1",
      JSON.stringify({ rmNw, rmType, rmCaret }));
    await setReducedMotion("no-preference");
    await key("Escape", "Escape", 0, 27);
    await wait(80);
    await reload();

    /* ============================================================
       G. 1440×900 首屏截图 / 窄窗 900×640 / 420
       ============================================================ */
    log("\n== G. 首屏与窄窗 ==");
    await hideReviewBar();
    await wait(80);
    await shot("01-first-screen-1440.png");
    await showReviewBar();

    await setViewport(900, 640);
    await reload();
    const narrow = await ev(`(() => {
      const sheet = document.getElementById('sheet'); const cs = getComputedStyle(sheet); const sr = sheet.getBoundingClientRect();
      const writer = document.getElementById('writer'); const wr = writer.getBoundingClientRect();
      const tools = document.getElementById('tools').getBoundingClientRect(); const work = document.getElementById('work-btn').getBoundingClientRect();
      const anchor = document.getElementById('type-anchor').getBoundingClientRect();
      const seg = document.getElementById('new-work-seg').getBoundingClientRect();
      const pill = document.getElementById('add-chapter-pill'); const pr = pill.getBoundingClientRect(); const label = pill.querySelector('.add-chapter-label');
      const deck = document.getElementById('deck').getBoundingClientRect(); const track = document.getElementById('track');
      const vp = document.getElementById('viewport');
      return { sheetW: sr.width, sheetLeft: sr.left, sheetRight: sr.right, writerW: wr.width, padT: cs.paddingTop, padL: cs.paddingLeft, padR: cs.paddingRight, padB: cs.paddingBottom, radius: cs.borderTopLeftRadius,
        docOverflow: document.documentElement.scrollWidth - innerWidth, vpOverflow: vp.scrollWidth - vp.clientWidth, toolsLeft: tools.left, toolsRight: tools.right, toolsTop: tools.top, toolsBottom: tools.bottom, workRight: work.right,
        segH: seg.height, segW: seg.width, anchorRight: innerWidth - anchor.right, pillH: pr.height, labelDisplay: getComputedStyle(label).display, trackOverflow: track.scrollWidth - track.clientWidth, deckLeft: deck.left, deckRight: deck.right, deckBottom: deck.bottom, sheetTop: sr.top };
    })()`);
    check("900×640：纸页 752 = 696 + 56、正文 696、内边距 36/28/92、圆角 22px、无横向溢出",
      Math.abs(narrow.sheetW - 752) < 0.5 && Math.abs(narrow.writerW - 696) < 0.5 && narrow.padT === "36px" && narrow.padL === "28px" && narrow.padR === "28px" && narrow.padB === "92px" && narrow.radius === "22px" && narrow.docOverflow <= 0 && narrow.vpOverflow <= 0 && narrow.sheetLeft >= 0 && narrow.sheetRight <= 900,
      JSON.stringify({ sheetW: narrow.sheetW, writerW: narrow.writerW, pad: [narrow.padT, narrow.padL, narrow.padB], radius: narrow.radius }));
    check("900×640：主操作胶囊（约 " + Math.round(narrow.toolsRight - narrow.toolsLeft) + "px）不挤压左上作品切换、不出视口；标题不被压；＋新章胶囊不换行；Aa 贴右缘 10px",
      narrow.toolsLeft - narrow.workRight >= 14 && narrow.toolsRight <= 900 && narrow.toolsTop >= 0 && narrow.segH === 39 && Math.abs(narrow.anchorRight - 10) < 0.6 && narrow.pillH === 30 && narrow.labelDisplay !== "none" && narrow.trackOverflow <= 0 && narrow.deckLeft >= 0 && narrow.deckRight <= 900 && narrow.sheetTop >= narrow.toolsBottom,
      JSON.stringify({ capsuleW: narrow.toolsRight - narrow.toolsLeft, gap: narrow.toolsLeft - narrow.workRight, sheetTop: narrow.sheetTop, toolsBottom: narrow.toolsBottom, anchorRight: narrow.anchorRight }));
    await hideReviewBar();
    await shot("08-narrow-900x640.png");
    await showReviewBar();

    // 900 下 Aa 浮层翻转到左侧且不出视口
    await clickSel("#type-anchor");
    await wait(160);
    const narrowPop = await ev(`(() => { const p = document.getElementById('type-popover').getBoundingClientRect(); const a = document.getElementById('type-anchor').getBoundingClientRect(); const pick = document.getElementById('font-pick'); return { left: p.left, right: p.right, top: p.top, bottom: p.bottom, w: p.width, side: document.getElementById('type-popover').dataset.side, vw: innerWidth, vh: innerHeight, anchorLeft: a.left, scrollable: pick.scrollWidth > pick.clientWidth }; })()`);
    check("900×640 排版浮层：宽 320、翻转到 Aa 左侧（不遮 Aa）、不超出视口，字体选择器仍可横向滚动",
      narrowPop.side === "left" && Math.abs(narrowPop.w - 320) < 0.5 && narrowPop.left >= 0 && narrowPop.right <= narrowPop.vw && narrowPop.top >= 0 && narrowPop.bottom <= narrowPop.vh && narrowPop.right <= narrowPop.anchorLeft && narrowPop.scrollable,
      JSON.stringify(narrowPop));
    await key("Escape", "Escape", 0, 27);
    await wait(90);
    // 900 下新建作品浮层不出视口
    await clickSel("#new-work-seg");
    await wait(150);
    const narrowNw = await ev(`(() => { const p = document.getElementById('new-work-popover').getBoundingClientRect(); const t = document.getElementById('tools').getBoundingClientRect(); return { left: p.left, right: p.right, top: p.top, bottom: p.bottom, w: p.width, vw: innerWidth, vh: innerHeight, toolsRight: t.right, toolsBottom: t.bottom }; })()`);
    check("900×640 新建作品浮层：宽 324、右对齐胶囊、不超出视口", Math.abs(narrowNw.w - 324) < 0.5 && Math.abs(narrowNw.right - narrowNw.toolsRight) < 1 && narrowNw.left >= 0 && narrowNw.right <= narrowNw.vw && narrowNw.top >= narrowNw.toolsBottom && narrowNw.bottom <= narrowNw.vh, JSON.stringify(narrowNw));
    await key("Escape", "Escape", 0, 27);
    await wait(80);

    // 420×640 极窄窗
    await setViewport(420, 640);
    await wait(220);
    const tiny = await ev(`(() => {
      const seg = document.getElementById('new-work-seg'); const sr = seg.getBoundingClientRect(); const label = seg.querySelector('.new-work-label');
      const pill = document.getElementById('add-chapter-pill'); const pr = pill.getBoundingClientRect(); const plabel = pill.querySelector('.add-chapter-label');
      const tools = document.getElementById('tools').getBoundingClientRect(); const work = document.getElementById('work-btn').getBoundingClientRect();
      return { segW: sr.width, segH: sr.height, labelDisplay: getComputedStyle(label).display, aria: seg.getAttribute('aria-label'), pillW: pr.width, pillH: pr.height, plabelDisplay: getComputedStyle(plabel).display, pillAria: pill.getAttribute('aria-label'), toolsLeft: tools.left, toolsRight: tools.right, workRight: work.right, docOverflow: document.documentElement.scrollWidth - innerWidth };
    })()`);
    check("420×640 极窄窗：新建作品段收为 39px 图标（aria-label 新建作品）、＋新章收为 30px 图标，不溢出",
      tiny.segW === 39 && tiny.segH === 39 && tiny.labelDisplay === "none" && tiny.aria === "新建作品" && tiny.pillW === 30 && tiny.pillH === 30 && tiny.plabelDisplay === "none" && tiny.pillAria === "新建下一章" && tiny.toolsRight <= 420 && tiny.toolsLeft - tiny.workRight >= 0 && tiny.docOverflow <= 0,
      JSON.stringify(tiny));
    await setViewport(1440, 900);
    await reload();

    /* ============================================================
       H. 评审：4 个编号标注 + 现状/方案 B 截图
       ============================================================ */
    log("\n== H. 评审开关 / 标注 ==");
    await clickSel("#review-toggle");
    await wait(100);
    const reviewOpen = await ev(`({ toolsHidden: document.getElementById('review-tools').hidden, expanded: document.getElementById('review-toggle').getAttribute('aria-expanded') })`);
    await clickSel("#review-anno-toggle");
    await wait(200);
    const annoInfo = await ev(`(() => { const layer = document.getElementById('review-annotations'); const pins = Array.from(layer.querySelectorAll('.review-pin')); return { hidden: layer.hidden, count: pins.length, nums: pins.map((p) => p.querySelector('.pin-num').textContent), texts: pins.map((p) => p.querySelector('.pin-card').textContent), onScreen: pins.map((p) => { const r = p.getBoundingClientRect(); return r.left >= 0 && r.left <= innerWidth && r.top >= 0 && r.top <= innerHeight; }), cardsOnScreen: pins.map((p) => { const r = p.querySelector('.pin-card').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }) }; })()`);
    check("评审开关：打开后显示 4 个编号标注（1–4）且标注点与卡片均在视口内，文案对应主操作胶囊 / Aa 排版浮层 / 底栏",
      !reviewOpen.toolsHidden && reviewOpen.expanded === "true" && !annoInfo.hidden && annoInfo.count === 4 && JSON.stringify(annoInfo.nums) === JSON.stringify(["1", "2", "3", "4"]) &&
      annoInfo.onScreen.every(Boolean) && annoInfo.cardsOnScreen.every(Boolean) &&
      /右上主操作胶囊/.test(annoInfo.texts[1]) && /Aa/.test(annoInfo.texts[2]) && /新章/.test(annoInfo.texts[3]),
      JSON.stringify({ nums: annoInfo.nums, cardsOnScreen: annoInfo.cardsOnScreen }));
    await hideReviewBar();
    await ev(`(() => { document.getElementById('review-bar').style.visibility = ''; })()`);
    await shot("12-review-annotations.png");
    await clickSel("#review-anno-toggle");
    await wait(80);
    await clickSel("#review-toggle");
    await wait(80);

    /* ============================================================
       I. 异常 / 网络 / 资源
       ============================================================ */
    log("\n== I. 页面异常 / 外部请求 ==");
    const perfResources = await ev(`performance.getEntriesByType('resource').map((e) => e.name)`);
    const externalRequests = cdp.requests.filter((u) => /^(https?|wss?):/i.test(u));
    const staticExternal = await ev(`document.querySelectorAll('script[src], link[href], img[src], iframe[src]').length`);
    check("页面运行时异常 0", cdp.errors.length === 0, cdp.errors.join(" | "));
    check("控制台错误 0", cdp.consoleErrors.length === 0, cdp.consoleErrors.join(" | "));
    check("外部网络请求 0（file:// 离线单文件）", externalRequests.length === 0, externalRequests.join(" | "));
    check("无外部静态依赖（script/link/img/iframe 均为 0）且无资源加载", staticExternal === 0 && perfResources.length === 0, JSON.stringify({ staticExternal, perfResources }));

    log("\n== 截图清单 ==");
    const shots = fs.readdirSync(SHOT_DIR).filter((f) => f.endsWith(".png")).sort();
    log(shots.join("\n"));

    log(`\n== 汇总 ==`);
    log(`检查项 ${results.length}，通过 ${results.filter((r) => r.ok).length}，失败 ${failed}`);
    if (failed > 0) log("失败项：\n" + results.filter((r) => !r.ok).map((r) => `- ${r.name} (${r.detail})`).join("\n"));
  } catch (error) {
    failed++;
    log("\nFATAL " + (error && error.stack ? error.stack : String(error)));
  } finally {
    try {
      if (cdp) {
        await cdp.send("Browser.close").catch(() => {});
      }
    } catch {}
    try {
      chrome.kill("SIGKILL");
    } catch {}
    fs.writeFileSync(path.join(QA_DIR, "check.log"), logLines.join("\n") + "\n");
    fs.writeFileSync(
      path.join(QA_DIR, "results.json"),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          total: results.length,
          passed: results.filter((r) => r.ok).length,
          failed,
          checks: results,
        },
        null,
        2,
      ) + "\n",
    );
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
