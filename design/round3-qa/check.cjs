#!/usr/bin/env node
/*
 * 墨舟 · 纯白版第三轮设计稿离线验证脚本（无第三方依赖）
 * 运行：node design/round3-qa/check.cjs
 * 使用本机 Chrome headless + DevTools Protocol，通过 file:// 离线打开 design/round3.html。
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");

const QA_DIR = __dirname;
const ROOT = path.resolve(QA_DIR, "..", "..");
const HTML = path.join(ROOT, "design", "round3.html");
const URL = pathToFileURL(HTML).href;
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9455;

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
  async combo(meta, ctrl, shift, key, code, vk) {
    let modifiers = 0;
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
  async insertText(text) {
    await this.send("Input.insertText", { text });
  }
}

const SHOT_DIR = path.join(QA_DIR);
async function main() {
  if (!fs.existsSync(CHROME)) throw new Error("Chrome not found: " + CHROME);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-r3-"));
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
    await cdp.waitFor(`Boolean(window.__round3 && document.querySelector("#writer") && document.querySelector("#add-chapter-pill"))`, 8000, "boot");
    await wait(250);

    const ev = (expr) => cdp.evaluate(expr);
    const key = (k, c, m, vk) => cdp.key(k, c, m, vk);
    const combo = (meta, ctrl, shift, k, c, vk) => cdp.combo(meta, ctrl, shift, k, c, vk);
    const setViewport = async (w, h) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await wait(180);
    };
    const setReducedMotion = async (value) => {
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
      await wait(80);
    };
    const reload = async () => {
      await cdp.send("Page.reload", { ignoreCache: true });
      await wait(320);
      await cdp.waitFor(`Boolean(window.__round3 && document.querySelector("#writer"))`, 8000, "reload");
      await wait(180);
    };
    const centerOf = async (selector) => {
      const r = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
      if (!r) throw new Error("centerOf: missing " + selector);
      return r;
    };
    const clickSel = async (selector) => {
      const r = await centerOf(selector);
      await cdp.clickAt(r.x, r.y);
      await wait(90);
    };
    const hideReviewBar = () => ev(`(() => { const el = document.getElementById('review-bar'); if (el) el.style.visibility = 'hidden'; })()`);
    const showReviewBar = () => ev(`(() => { const el = document.getElementById('review-bar'); if (el) el.style.visibility = ''; })()`);
    const shot = async (name, clip) => {
      const params = { format: "png", fromSurface: true, captureBeyondViewport: false };
      if (clip) params.clip = { ...clip, scale: clip.scale || 1 };
      const res = await cdp.send("Page.captureScreenshot", params);
      fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(res.data, "base64"));
      log(`SHOT  ${name}${clip ? `  clip=${JSON.stringify(clip)}` : ""}`);
    };

    /* ============================================================
       A. Token / canvas / sheet / 初始布局
       ============================================================ */
    log("\n== A. Token / 画布 / 纸页 / 初始布局 ==");
    const tokens = await ev(`(() => {
      const s = getComputedStyle(document.getElementById('app'));
      const pick = (k) => s.getPropertyValue(k).trim().toLowerCase();
      return {
        canvas: pick('--canvas'), ink: pick('--ink'), body: pick('--body'), accent: pick('--accent'),
        current: pick('--current'), edge: pick('--edge'), muted: pick('--muted'), hover: pick('--hover'),
        tint: pick('--tint'), panel: pick('--panel'), glass: pick('--glass'),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        appBg: getComputedStyle(document.getElementById('app')).backgroundColor,
        sheetBg: getComputedStyle(document.getElementById('sheet')).backgroundColor,
        themeNodes: document.querySelectorAll('[data-theme], .theme-toggle, [data-action="theme"]').length,
        text: document.body.innerText,
        compare: document.getElementById('app').dataset.compare,
      };
    })()`);
    check("纯白 token 未变：canvas/ink/body/accent/current/edge", tokens.canvas === "#ffffff" && tokens.ink === "#1d1d1f" && tokens.body === "#1d1d1f" && tokens.accent === "#0066cc" && tokens.current === "#0066cc" && tokens.edge === "#d3d3d8", JSON.stringify({ canvas: tokens.canvas, ink: tokens.ink, accent: tokens.accent, edge: tokens.edge }));
    check("纯白 token 未变：muted/hover/tint/panel/glass", tokens.muted === "#56565c" && tokens.hover === "#eeeef0" && tokens.tint === "#ededf0" && tokens.panel === "#ffffff" && tokens.glass === "#ffffff");
    check("画布 body 与 .white-app 为 #FFFFFF", tokens.bodyBg === "rgb(255, 255, 255)" && tokens.appBg === "rgb(255, 255, 255)", `${tokens.bodyBg} / ${tokens.appBg}`);
    check("纸页 .sheet 白底 #FFFFFF（白纸浮在白上）", tokens.sheetBg === "rgb(255, 255, 255)", tokens.sheetBg);
    check("无主题切换 / 无柔灰 / 无鸢尾紫", tokens.themeNodes === 0 && !/柔灰|鸢尾紫|主题切换|调色/.test(tokens.text));
    check("主界面默认新方案 data-compare=new", tokens.compare === "new");

    const sheet1440 = await ev(`(() => {
      const sheet = document.getElementById('sheet');
      const writer = document.getElementById('writer');
      const app = document.getElementById('app');
      const vp = document.getElementById('viewport');
      const cs = getComputedStyle(sheet);
      const sr = sheet.getBoundingClientRect();
      const wr = writer.getBoundingClientRect();
      const vr = vp.getBoundingClientRect();
      return {
        sheetW: sr.width, sheetLeft: sr.left, sheetRight: sr.right, sheetTop: sr.top,
        writerW: wr.width, writerLeft: wr.left,
        mw: parseFloat(app.style.getPropertyValue('--manuscript-width')),
        padT: cs.paddingTop, padL: cs.paddingLeft, padR: cs.paddingRight, padB: cs.paddingBottom,
        radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, minH: cs.minHeight,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        vpOverflow: vp.scrollWidth - vp.clientWidth,
        vw: window.innerWidth, vh: window.innerHeight,
      };
    })()`);
    check("纸页宽度 = 正文列 + 128px（1440×900：824 = 696 + 128）", Math.abs(sheet1440.sheetW - (sheet1440.mw + 128)) < 0.5 && Math.abs(sheet1440.mw - 696) < 0.5, `sheet=${sheet1440.sheetW}, mw=${sheet1440.mw}`);
    check("正文列严格等于 --manuscript-width（696px）", Math.abs(sheet1440.writerW - sheet1440.mw) < 0.5, `writer=${sheet1440.writerW}`);
    check("纸页内边距 52 / 64 / 96，圆角 28px，最小高度 min(78vh,860px)", sheet1440.padT === "52px" && sheet1440.padL === "64px" && sheet1440.padR === "64px" && sheet1440.padB === "96px" && sheet1440.radius === "28px" && sheet1440.minH === "702px", JSON.stringify({ pad: [sheet1440.padT, sheet1440.padL, sheet1440.padB], radius: sheet1440.radius, minH: sheet1440.minH }));
    check("纸页描边 1px 极淡 + 柔和投影（inset 环 + 双层阴影）", /inset/.test(sheet1440.shadow) && /rgba\(0, 0, 0, 0\.03\)/.test(sheet1440.shadow) && /rgba\(0, 0, 0, 0\.0(43|45)\)/.test(sheet1440.shadow), sheet1440.shadow.replace(/\s+/g, " ").slice(0, 150));
    check("1440×900 无横向溢出", sheet1440.docOverflow <= 0 && sheet1440.vpOverflow <= 0 && sheet1440.sheetLeft >= 0 && sheet1440.sheetRight <= sheet1440.vw, `doc=${sheet1440.docOverflow}, vp=${sheet1440.vpOverflow}`);

    // 1280x800
    await setViewport(1280, 800);
    const sheet1280 = await ev(`(() => {
      const sheet = document.getElementById('sheet'); const writer = document.getElementById('writer'); const vp = document.getElementById('viewport');
      const sr = sheet.getBoundingClientRect(); const wr = writer.getBoundingClientRect();
      return { sheetW: sr.width, writerW: wr.width, left: sr.left, right: sr.right, vw: innerWidth, doc: document.documentElement.scrollWidth - innerWidth, vp: vp.scrollWidth - vp.clientWidth };
    })()`);
    check("1280×800 纸页 824 / 正文 696 且无横向溢出", Math.abs(sheet1280.sheetW - 824) < 0.5 && Math.abs(sheet1280.writerW - 696) < 0.5 && sheet1280.doc <= 0 && sheet1280.vp <= 0 && sheet1280.left >= 0 && sheet1280.right <= 1280, JSON.stringify(sheet1280));
    await setViewport(1440, 900);
    await reload();
    await wait(120);

    // 评审开关默认关闭且不在应用 chrome 内
    const reviewInit = await ev(`(() => {
      const bar = document.getElementById('review-bar');
      return {
        insideApp: Boolean(bar.closest('.white-app')),
        toggleExists: Boolean(document.getElementById('review-toggle')),
        toolsHidden: document.getElementById('review-tools').hidden,
        annoHidden: document.getElementById('review-annotations').hidden,
        appText: document.getElementById('app').innerText,
      };
    })()`);
    check("评审开关在 .white-app 之外且默认关闭（工具条与标注隐藏）", !reviewInit.insideApp && reviewInit.toggleExists && reviewInit.toolsHidden && reviewInit.annoHidden);
    check("评审文案不混入应用 chrome", !/评审|现状|新方案|标注/.test(reviewInit.appText));

    // 更多菜单 7 项且无排版
    await clickSel("#more-btn");
    const moreInfo = await ev(`(() => {
      const menu = document.getElementById('more-menu');
      const items = Array.from(menu.querySelectorAll('.menu-item'));
      return {
        open: !menu.hidden,
        count: items.length,
        texts: items.map((el) => el.querySelector('span')?.textContent || el.textContent.trim()),
        hasTypography: Boolean(menu.querySelector('[data-ux="menu-typography"]')),
        fullText: menu.textContent,
        groups: Array.from(menu.querySelectorAll('.menu-group-label')).map((el) => el.textContent),
        focused: document.activeElement?.closest('#more-menu') !== null,
      };
    })()`);
    check("更多菜单为 7 项且无「排版」字样 / menu-typography", moreInfo.open && moreInfo.count === 7 && !moreInfo.hasTypography && !/排版/.test(moreInfo.fullText), JSON.stringify(moreInfo.texts));
    check("更多菜单保留顺序：导出/导入/版本历史/码字会话/人物/故事线/设置", JSON.stringify(moreInfo.texts) === JSON.stringify(["导出 Markdown…", "导入作品…", "版本历史", "码字会话", "人物", "故事线", "设置…"]), JSON.stringify(moreInfo.texts));
    check("更多菜单打开后焦点进入首项（键盘可用）", moreInfo.focused);
    await hideReviewBar();
    await shot("05-more-menu-no-typography.png");
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    const moreClosed = await ev(`({ hidden: document.getElementById('more-menu').hidden, expanded: document.getElementById('more-btn').getAttribute('aria-expanded'), focusMore: document.activeElement && document.activeElement.id === 'more-btn' })`);
    check("Esc 关闭更多菜单并把焦点还给更多按钮", moreClosed.hidden && moreClosed.expanded === "false" && moreClosed.focusMore, JSON.stringify(moreClosed));

    // 章节目录浮层「新建下一章」
    await clickSel("#chapters-btn");
    const chaptersPanelInfo = await ev(`(() => {
      const p = document.getElementById('chapters-panel');
      const add = document.getElementById('add-chapter-row');
      return { open: !p.hidden, addText: add ? add.textContent.replace(/\\s+/g, "") : '', bodyText: document.body.innerText };
    })()`);
    check("章节目录浮层底部按钮为「新建下一章」，全页无「添加章节」", chaptersPanelInfo.open && chaptersPanelInfo.addText === "新建下一章" && !/添加章节/.test(chaptersPanelInfo.bodyText), chaptersPanelInfo.addText);
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    await shot("01-first-screen-1440.png");
    await showReviewBar();

    /* ============================================================
       B. ＋ 新章胶囊 / 新建 / 撤销 / 快捷键
       ============================================================ */
    log("\n== B. ＋ 新章胶囊 / 新建 / 撤销 / ⌘⇧N ==");
    await reload();
    const pillInfo = await ev(`(() => {
      const pill = document.getElementById('add-chapter-pill');
      const sep = document.querySelector('.add-chapter-sep');
      const cs = getComputedStyle(pill);
      const ss = getComputedStyle(sep);
      const pr = pill.getBoundingClientRect();
      const sr = sep.getBoundingClientRect();
      const lastSeg = document.querySelectorAll('.segment')[5].getBoundingClientRect();
      const label = pill.querySelector('.add-chapter-label');
      const cs2 = getComputedStyle(label);
      return {
        text: pill.textContent.trim(), aria: pill.getAttribute('aria-label'), title: pill.title,
        height: pr.height, radius: cs.borderRadius, padL: cs.paddingLeft, padR: cs.paddingRight,
        bg: cs.backgroundColor, color: cs.color, fontSize: cs.fontSize, fontWeight: cs.fontWeight,
        letterSpacing: cs.letterSpacing, border: cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor,
        whiteSpace: cs.whiteSpace, labelDisplay: cs2.display,
        sepW: sr.width, sepH: sr.height, sepBg: ss.backgroundColor,
        gapLeft: pr.left - lastSeg.right, sepBefore: sr.left - lastSeg.right, sepAfter: pr.left - sr.right,
        bgIsAccent: cs.backgroundColor === 'rgb(0, 102, 204)',
      };
    })()`);
    check("「＋ 新章」胶囊文案 / aria-label / title（接在第 6 章之后 · ⌘⇧N）", pillInfo.text === "新章" && pillInfo.aria === "新建下一章" && /接在第 6 章之后/.test(pillInfo.title) && /⌘⇧N/.test(pillInfo.title), pillInfo.title);
    check("胶囊形态：高 30px、圆角 999px、padding 8/10、12px/650/.02em、透明底 --muted 字", Math.abs(pillInfo.height - 30) < 0.5 && pillInfo.radius === "999px" && pillInfo.padL === "8px" && pillInfo.padR === "10px" && pillInfo.fontSize === "12px" && pillInfo.fontWeight === "650" && pillInfo.letterSpacing === "0.24px" && pillInfo.bg === "rgba(0, 0, 0, 0)" && pillInfo.color === "rgb(86, 86, 92)" && pillInfo.border === "1px solid rgba(0, 0, 0, 0)" && pillInfo.whiteSpace === "nowrap" && !pillInfo.bgIsAccent, JSON.stringify({ h: pillInfo.height, bg: pillInfo.bg, color: pillInfo.color, ls: pillInfo.letterSpacing }));
    check("竖分隔线 1px × 16px、--edge 色，与圆点/胶囊间距 8px", pillInfo.sepW === 1 && pillInfo.sepH === 16 && pillInfo.sepBg === "rgb(211, 211, 216)" && Math.abs(pillInfo.sepBefore - 8) < 0.6 && Math.abs(pillInfo.sepAfter - 8) < 0.6, JSON.stringify({ before: pillInfo.sepBefore, after: pillInfo.sepAfter }));

    // hover
    const pc = await centerOf("#add-chapter-pill");
    await cdp.mouseMove(pc.x, pc.y);
    await wait(300);
    const hoverInfo = await ev(`(() => { const cs = getComputedStyle(document.getElementById('add-chapter-pill')); return { bg: cs.backgroundColor, color: cs.color }; })()`);
    await cdp.mouseMove(20, 400);
    await wait(100);
    check("胶囊 hover：底色 --hover、文字 --emphasis", hoverInfo.bg === "rgb(238, 238, 240)" && hoverInfo.color === "rgb(59, 59, 64)", JSON.stringify(hoverInfo));

    // 真实 Tab 到胶囊 + Enter 触发
    await ev(`document.getElementById('chapters-btn').focus()`);
    let tabbed = -1;
    const tabTrail = [];
    for (let i = 0; i < 12; i++) {
      await key("Tab", "Tab", 0, 9);
      await wait(35);
      const ae = await ev(`(() => { const a = document.activeElement; return a ? (a.id || a.className || a.tagName) : ''; })()`);
      tabTrail.push(ae);
      if (ae === "add-chapter-pill") { tabbed = i; break; }
    }
    check("键盘 Tab 可到达「＋ 新章」胶囊", tabbed >= 0, tabTrail.join(" → "));
    await key("Enter", "Enter", 0, 13);
    await wait(180);
    const created = await ev(`(() => {
      const st = window.__round3.state;
      const input = document.getElementById('chapter-title-input');
      const cur = document.querySelector('.segment[aria-current="true"]');
      const toast = document.getElementById('toast');
      const cs = getComputedStyle(cur);
      return {
        count: st.chapters.length, activeId: st.activeId, activeIndex: st.chapters.findIndex((c) => c.id === st.activeId),
        activeTitle: st.chapters[st.activeId - 0] ? null : null,
        titleEditing: st.titleEditing,
        inputHidden: input.hidden, inputFocused: document.activeElement === input,
        inputValue: input.value, selStart: input.selectionStart, selEnd: input.selectionEnd, placeholder: input.placeholder,
        headingHidden: document.getElementById('chapter-name').hidden,
        toastHidden: toast.hidden, toastText: toast.textContent.replace(/\\s+/g, ' ').trim(),
        curBg: cs.backgroundColor, curLabel: cur.querySelector('.seg-label')?.textContent,
        chapterLabel: document.getElementById('chapter-label').textContent,
        byline: document.getElementById('chapter-count').textContent,
        pillTitle: document.getElementById('add-chapter-pill').title,
        segments: document.querySelectorAll('.segment').length,
      };
    })()`);
    check("点击/Enter 新建：章节数 +1、新章成为当前章（强调蓝 + 章名标签）", created.count === 7 && created.activeIndex === 6 && created.curBg === "rgb(0, 102, 204)" && created.segments === 7, JSON.stringify({ count: created.count, idx: created.activeIndex, label: created.curLabel, bg: created.curBg }));
    check("新建后自动进入标题编辑态：输入框聚焦并全选「新章节」，placeholder=新章节", created.titleEditing && !created.inputHidden && created.inputFocused && created.inputValue === "新章节" && created.selStart === 0 && created.selEnd === 3 && created.placeholder === "新章节" && created.headingHidden, JSON.stringify({ focused: created.inputFocused, value: created.inputValue, sel: [created.selStart, created.selEnd] }));
    check("新建反馈：byline 0 字、第 7 章、撤销提示「已新建章节 / 撤销」", created.chapterLabel === "第 7 章" && created.byline === "0 字" && !created.toastHidden && /已新建章节/.test(created.toastText) && /撤销/.test(created.toastText) && /接在第 7 章之后/.test(created.pillTitle), created.toastText);
    await hideReviewBar();
    await shot("02-new-chapter-pill-and-created.png");

    // 撤销
    await clickSel("#toast-action");
    await wait(180);
    const undone = await ev(`(() => {
      const st = window.__round3.state;
      return {
        count: st.chapters.length, activeId: st.activeId, activeIndex: st.chapters.findIndex((c) => c.id === st.activeId),
        toastHidden: document.getElementById('toast').hidden,
        notice: document.getElementById('notice').textContent, noticeHidden: document.getElementById('notice').hidden,
        inputHidden: document.getElementById('chapter-title-input').hidden,
        byline: document.getElementById('chapter-count').textContent,
      };
    })()`);
    check("撤销新建：章节回到 6、恢复到原第 1 章、提示已撤销", undone.count === 6 && undone.activeId === 1 && undone.activeIndex === 0 && undone.toastHidden && !undone.noticeHidden && /已撤销新建章节/.test(undone.notice) && undone.inputHidden, JSON.stringify(undone));

    // ⌘⇧N + 输入法组合期保护
    await reload();
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); })()`);
    await combo(true, false, true, "N", "KeyN", 78);
    await wait(120);
    const duringComp = await ev(`({ count: window.__round3.state.chapters.length, composing: window.__round3.state.composing })`);
    check("输入法组合期 ⌘⇧N 不新建章节", duringComp.count === 6 && duringComp.composing === true, JSON.stringify(duringComp));
    await ev(`document.getElementById('writer').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))`);
    await wait(60);
    await combo(true, false, true, "N", "KeyN", 78);
    await wait(200);
    const shortcut = await ev(`(() => { const st = window.__round3.state; const input = document.getElementById('chapter-title-input'); return { count: st.chapters.length, activeIndex: st.chapters.findIndex((c) => c.id === st.activeId), editing: st.titleEditing, focused: document.activeElement === input, value: input.value, sel: [input.selectionStart, input.selectionEnd] }; })()`);
    check("⌘⇧N 新建下一章并进入标题编辑态", shortcut.count === 7 && shortcut.activeIndex === 6 && shortcut.editing && shortcut.focused && shortcut.value === "新章节" && shortcut.sel[0] === 0 && shortcut.sel[1] === 3, JSON.stringify(shortcut));

    // 标题编辑：Esc 取消保留「未命名章节」
    await key("Escape", "Escape", 0, 27);
    await wait(120);
    const cancelEdit = await ev(`({ editing: window.__round3.state.titleEditing, heading: document.getElementById('chapter-name').textContent, inputHidden: document.getElementById('chapter-title-input').hidden, focusEditor: document.activeElement === document.getElementById('writer') })`);
    check("标题编辑态 Esc 取消：保留「未命名章节」并回到正文", !cancelEdit.editing && cancelEdit.heading === "未命名章节" && cancelEdit.inputHidden && cancelEdit.focusEditor, JSON.stringify(cancelEdit));

    // 新章已有内容时不可撤销
    await ev(`document.getElementById('writer').focus()`);
    await cdp.insertText("测试内容");
    await wait(120);
    await clickSel("#toast-action");
    await wait(150);
    const undoBlocked = await ev(`({ count: window.__round3.state.chapters.length, notice: document.getElementById('notice').textContent, noticeHidden: document.getElementById('notice').hidden, toastHidden: document.getElementById('toast').hidden })`);
    check("新章已有内容时撤销被拒并提示（沿用现有逻辑）", undoBlocked.count === 7 && !undoBlocked.noticeHidden && /无法撤销/.test(undoBlocked.notice) && undoBlocked.toastHidden, JSON.stringify(undoBlocked));

    // 标题自绘光标：3px / 1.08em
    await reload();
    await clickSel("#add-chapter-pill");
    await wait(160);
    const titleSelCaret = await ev(`({ hidden: document.getElementById('title-caret').hidden, sel: [document.getElementById('chapter-title-input').selectionStart, document.getElementById('chapter-title-input').selectionEnd] })`);
    await ev(`(() => { const input = document.getElementById('chapter-title-input'); input.setSelectionRange(0, 0); input.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(80);
    const titleCaretInfo = await ev(`(() => {
      const el = document.getElementById('title-caret'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      const input = document.getElementById('chapter-title-input'); const ics = getComputedStyle(input);
      return { hidden: el.hidden, width: r.width, height: r.height, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor, fs: parseFloat(ics.fontSize), lh: parseFloat(ics.lineHeight), inputTop: input.getBoundingClientRect().top, caretTop: r.top };
    })()`);
    check("标题编辑态自绘光标：3px × 1.08em、圆角 1.5px、--accent，全选时隐藏", titleSelCaret.hidden === true && titleCaretInfo.hidden === false && Math.abs(titleCaretInfo.width - 3) < 0.5 && Math.abs(titleCaretInfo.height - titleCaretInfo.fs * 1.08) < 0.2 && titleCaretInfo.radius === "1.5px" && titleCaretInfo.bg === "rgb(0, 102, 204)" && Math.abs(titleCaretInfo.caretTop - (titleCaretInfo.inputTop + (titleCaretInfo.lh - titleCaretInfo.fs * 1.08) / 2)) < 0.3, JSON.stringify({ w: titleCaretInfo.width, h: titleCaretInfo.height, fs: titleCaretInfo.fs, expected: titleCaretInfo.fs * 1.08 }));

    /* ============================================================
       C. 自绘光标（18 / 15 / 20 / 行距 / 闪烁 / 选区 / 失焦 / reduced-motion）
       ============================================================ */
    log("\n== C. 自绘光标 ==");
    await reload();
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(80);
    const caret18 = await ev(`(() => {
      const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      const e = document.getElementById('writer'); const ics = getComputedStyle(e); const er = e.getBoundingClientRect();
      const fs = parseFloat(ics.fontSize), lh = parseFloat(ics.lineHeight);
      // 独立前缀宽度测量（只测第一行前缀，white-space: pre）
      const span = document.createElement('span');
      span.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;white-space:pre;font-family:' + ics.fontFamily + ';font-size:' + ics.fontSize + ';font-weight:' + ics.fontWeight + ';letter-spacing:' + ics.letterSpacing;
      span.textContent = e.value.slice(0, 20);
      document.body.appendChild(span);
      const prefixW = span.getBoundingClientRect().width;
      span.remove();
      const m = window.__round3.measureCaret(e, 20);
      return {
        hidden: el.hidden, width: r.width, height: r.height, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor,
        leftRel: r.left - er.left, topRel: r.top - er.top,
        prefixW, expectedTop: (lh - 1.2 * fs) / 2, fs, lh,
        mirrorTop: m.y - er.top + (m.lineHeight - 1.2 * m.fontSize) / 2,
        caretColor: ics.caretColor,
        animationName: cs.animationName,
      };
    })()`);
    check("#writer 原生 caret 透明化（caret-color: transparent）", caret18.caretColor === "rgba(0, 0, 0, 0)", caret18.caretColor);
    check("18px 自绘光标：宽 2px、高 21.6px（1.2em）、圆角 1px、颜色 #0066CC", !caret18.hidden && Math.abs(caret18.width - 2) < 0.5 && Math.abs(caret18.height - 21.6) < 0.15 && caret18.radius === "1px" && caret18.bg === "rgb(0, 102, 204)", JSON.stringify({ w: caret18.width, h: caret18.height, bg: caret18.bg }));
    check("18px 光标在 33.12px 行盒内垂直居中于 em 盒（top +5.76px，不是撑满行高）", Math.abs(caret18.lh - 33.12) < 0.05 && Math.abs(caret18.topRel - 5.76) < 0.2 && Math.abs(caret18.topRel - caret18.expectedTop) < 0.1, `lh=${caret18.lh}, topRel=${caret18.topRel}`);
    check("光标 x 与镜像/前缀文本宽度对齐（误差 < 0.5px）", Math.abs(caret18.leftRel - caret18.prefixW) < 0.5 && Math.abs(caret18.topRel - caret18.mirrorTop) < 0.5, `leftRel=${caret18.leftRel.toFixed(2)}, prefixW=${caret18.prefixW.toFixed(2)}`);

    // 第二行（跨行）光标
    await ev(`(() => { const e = document.getElementById('writer'); const idx = e.value.indexOf('\\n') + 4; e.setSelectionRange(idx, idx); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(80);
    const caretLine2 = await ev(`(() => {
      const el = document.getElementById('writer-caret'); const r = el.getBoundingClientRect();
      const e = document.getElementById('writer'); const er = e.getBoundingClientRect(); const ics = getComputedStyle(e);
      const lh = parseFloat(ics.lineHeight); const topRel = r.top - er.top;
      return { topRel, expected: lh + (lh - 21.6) / 2, lh };
    })()`);
    check("换行后光标落到第二行并保持行盒内居中", Math.abs(caretLine2.topRel - caretLine2.expected) < 0.25, `topRel=${caretLine2.topRel.toFixed(2)}, expected=${caretLine2.expected.toFixed(2)}`);

    // 输入后常亮 600ms → 1.06s 周期闪烁
    await ev(`(() => { const e = document.getElementById('writer'); e.setSelectionRange(e.value.length, e.value.length); e.focus(); })()`);
    await cdp.insertText("。");
    await wait(40);
    const solidNow = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); return { solid: el.classList.contains('is-solid'), animationName: cs.animationName, opacity: cs.opacity }; })()`);
    check("输入后 600ms 内常亮（is-solid、animation none、opacity 1）", solidNow.solid && solidNow.animationName === "none" && solidNow.opacity === "1", JSON.stringify(solidNow));
    await wait(700);
    const after600 = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); const anims = el.getAnimations().map((a) => ({ name: a.animationName, duration: a.effect.getTiming().duration })); return { solid: el.classList.contains('is-solid'), animationName: cs.animationName, duration: cs.animationDuration, anims }; })()`);
    check("600ms 后转入 1.06s 周期闪烁（caret-blink / 1.06s）", !after600.solid && after600.animationName === "caret-blink" && after600.duration === "1.06s", JSON.stringify(after600));
    const samples = [];
    for (let i = 0; i < 12; i++) {
      await wait(100);
      samples.push(parseFloat(await ev(`getComputedStyle(document.getElementById('writer-caret')).opacity`)));
    }
    const sawVisible = samples.some((v) => v > 0.9);
    const sawHidden = samples.some((v) => v < 0.1);
    check("闪烁周期内可见与隐藏交替（可见约 55%）", sawVisible && sawHidden, samples.join(","));

    // 选区非折叠隐藏
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(0, 6); e.dispatchEvent(new Event('select', { bubbles: true })); document.dispatchEvent(new Event('selectionchange')); })()`);
    await wait(80);
    const selHidden = await ev(`document.getElementById('writer-caret').hidden`);
    check("选区非折叠时自绘光标隐藏", selHidden === true);
    // 折叠回来显示
    await ev(`(() => { const e = document.getElementById('writer'); e.setSelectionRange(6, 6); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(80);
    const selBack = await ev(`document.getElementById('writer-caret').hidden`);
    check("选区折叠后自绘光标恢复显示", selBack === false);
    // 失焦隐藏
    await ev(`document.getElementById('writer').blur()`);
    await wait(80);
    const blurHidden = await ev(`document.getElementById('writer-caret').hidden`);
    check("textarea 失焦时自绘光标隐藏", blurHidden === true);
    // 窗口失焦隐藏
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(8, 8); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(80);
    const beforeWinBlur = await ev(`document.getElementById('writer-caret').hidden`);
    await ev(`window.dispatchEvent(new Event('blur'))`);
    await wait(60);
    const afterWinBlur = await ev(`document.getElementById('writer-caret').hidden`);
    await ev(`window.dispatchEvent(new Event('focus'))`);
    await wait(60);
    check("窗口失焦时自绘光标隐藏（聚焦时恢复）", beforeWinBlur === false && afterWinBlur === true, JSON.stringify({ beforeWinBlur, afterWinBlur }));

    // 15 / 20px 与行距
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await wait(60);
    for (let i = 0; i < 3; i++) await ev(`document.getElementById('size-minus').click()`);
    await wait(90);
    const caret15 = await ev(`(() => { const el = document.getElementById('writer-caret'); const r = el.getBoundingClientRect(); const e = document.getElementById('writer'); const er = e.getBoundingClientRect(); const ics = getComputedStyle(e); const lh = parseFloat(ics.lineHeight), fs = parseFloat(ics.fontSize); return { h: r.height, topRel: r.top - er.top, expected: (lh - 1.2 * fs) / 2, fs, lh, sizeVal: document.getElementById('size-value').textContent }; })()`);
    check("15px 字号：光标高 18px 且按 15px 行盒居中", caret15.fs === 15 && Math.abs(caret15.h - 18) < 0.15 && Math.abs(caret15.topRel - caret15.expected) < 0.2 && Math.abs(caret15.topRel - 4.8) < 0.2, JSON.stringify({ h: caret15.h, topRel: caret15.topRel, lh: caret15.lh }));
    for (let i = 0; i < 5; i++) await ev(`document.getElementById('size-plus').click()`);
    await wait(90);
    const caret20 = await ev(`(() => { const el = document.getElementById('writer-caret'); const r = el.getBoundingClientRect(); const e = document.getElementById('writer'); const er = e.getBoundingClientRect(); const ics = getComputedStyle(e); const lh = parseFloat(ics.lineHeight), fs = parseFloat(ics.fontSize); return { h: r.height, topRel: r.top - er.top, expected: (lh - 1.2 * fs) / 2, fs, lh }; })()`);
    check("20px 字号：光标高 24px 且按 20px 行盒居中", caret20.fs === 20 && Math.abs(caret20.h - 24) < 0.15 && Math.abs(caret20.topRel - caret20.expected) < 0.2 && Math.abs(caret20.topRel - 6.4) < 0.2, JSON.stringify({ h: caret20.h, topRel: caret20.topRel, lh: caret20.lh }));
    // compact 行距 @18px
    await ev(`document.getElementById('type-reset').click()`);
    await wait(80);
    await ev(`document.querySelector('[data-lh="compact"]').click()`);
    await wait(90);
    const caretCompact = await ev(`(() => { const el = document.getElementById('writer-caret'); const r = el.getBoundingClientRect(); const e = document.getElementById('writer'); const er = e.getBoundingClientRect(); const ics = getComputedStyle(e); return { h: r.height, topRel: r.top - er.top, lh: parseFloat(ics.lineHeight) }; })()`);
    check("行距 1.60（28.8px 行盒）时光标仍高 21.6px 且顶部偏移 3.6px", Math.abs(caretCompact.lh - 28.8) < 0.05 && Math.abs(caretCompact.h - 21.6) < 0.15 && Math.abs(caretCompact.topRel - 3.6) < 0.2, JSON.stringify(caretCompact));
    await ev(`document.querySelector('[data-lh="body"]').click()`);
    await wait(80);

    // reduced-motion：不闪烁、常亮
    await setReducedMotion("reduce");
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); e.setSelectionRange(24, 24); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await cdp.insertText("，");
    await wait(850);
    const reduced1 = await ev(`(() => { const el = document.getElementById('writer-caret'); const cs = getComputedStyle(el); return { hidden: el.hidden, solid: el.classList.contains('is-solid'), animationName: cs.animationName, opacity: cs.opacity }; })()`);
    const opSamples = [];
    for (let i = 0; i < 5; i++) {
      await wait(120);
      opSamples.push(await ev(`getComputedStyle(document.getElementById('writer-caret')).opacity`));
    }
    check("prefers-reduced-motion: reduce 时不闪烁、常亮（800ms 后仍 opacity 1）", reduced1.hidden === false && reduced1.animationName === "none" && reduced1.opacity === "1" && opSamples.every((v) => v === "1"), JSON.stringify({ reduced1, opSamples }));
    await setReducedMotion("no-preference");

    // 04 caret closeup screenshot: 恢复 18px / 1.84，聚焦到第二段中部
    await reload();
    await hideReviewBar();
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); const idx = e.value.indexOf('走廊里的灯') + 2; e.setSelectionRange(idx, idx); e.dispatchEvent(new Event('select', { bubbles: true })); e.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'ArrowRight' })); })()`);
    await wait(80);
    const cc = await centerOf("#writer-caret");
    await shot("04-caret-closeup.png", { x: Math.max(0, Math.round(cc.left - 160)), y: Math.max(0, Math.round(cc.top - 70)), width: 340, height: 160, scale: 2 });
    await showReviewBar();

    /* ============================================================
       D. Aa 浮钮 + 排版浮层
       ============================================================ */
    log("\n== D. Aa 浮钮 + 排版浮层 ==");
    await reload();
    const anchorInfo = await ev(`(() => {
      const a = document.getElementById('type-anchor'); const cs = getComputedStyle(a); const r = a.getBoundingClientRect();
      const sr = document.getElementById('sheet').getBoundingClientRect();
      return { text: a.textContent.trim(), w: r.width, h: r.height, radius: cs.borderRadius, fontSize: cs.fontSize, fontWeight: cs.fontWeight, color: cs.color, bg: cs.backgroundColor, border: cs.borderTopColor, left: r.left, right: r.right, centerX: r.left + r.width / 2, sheetRight: sr.right, top: r.top, vh: innerHeight, aria: a.getAttribute('aria-label'), expanded: a.getAttribute('aria-expanded') };
    })()`);
    check("Aa 浮钮：36px 圆形、白底 --glass + --edge + 浮投影、13px/650 --muted 字", anchorInfo.text === "Aa" && Math.abs(anchorInfo.w - 36) < 0.5 && Math.abs(anchorInfo.h - 36) < 0.5 && anchorInfo.radius === "50%" && anchorInfo.fontSize === "13px" && anchorInfo.fontWeight === "650" && anchorInfo.color === "rgb(86, 86, 92)" && anchorInfo.bg === "rgb(255, 255, 255)" && anchorInfo.border === "rgb(211, 211, 216)", JSON.stringify(anchorInfo));
    check("Aa 浮钮骑在纸页右边缘（中心对齐纸页右缘），位置约 38vh", Math.abs(anchorInfo.centerX - anchorInfo.sheetRight) < 1 && anchorInfo.left < anchorInfo.sheetRight && anchorInfo.right > anchorInfo.sheetRight, `center=${anchorInfo.centerX.toFixed(1)}, sheetRight=${anchorInfo.sheetRight.toFixed(1)}`);

    // 真实点击 Aa 打开
    await clickSel("#type-anchor");
    await wait(160);
    const popInfo = await ev(`(() => {
      const p = document.getElementById('type-popover'); const cs = getComputedStyle(p); const r = p.getBoundingClientRect();
      const writer = document.getElementById('writer').getBoundingClientRect();
      const sheet = document.getElementById('sheet').getBoundingClientRect();
      const a = document.getElementById('type-anchor');
      const first = document.activeElement;
      const labels = Array.from(p.querySelectorAll('.type-label')).map((el) => el.textContent);
      return {
        open: !p.hidden, w: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        radius: cs.borderTopLeftRadius, pad: cs.paddingTop, bg: cs.backgroundColor, border: cs.borderTopColor,
        expanded: a.getAttribute('aria-expanded'),
        writerRight: writer.right, sheetRight: sheet.right, anchor: (() => { const r = a.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })(),
        vw: innerWidth, vh: innerHeight,
        firstFocus: first ? first.id : '',
        labels, hasDone: /完成/.test(p.textContent), savedHint: p.querySelector('.type-saved')?.textContent,
        resetText: p.querySelector('.type-reset')?.textContent,
      };
    })()`);
    check("点击 Aa 打开锚定浮层：304px、圆角 22px、padding 14px、白底 --panel/--edge", popInfo.open && Math.abs(popInfo.w - 304) < 0.5 && popInfo.radius === "22px" && popInfo.pad === "14px" && popInfo.bg === "rgb(255, 255, 255)" && popInfo.border === "rgb(211, 211, 216)" && popInfo.expanded === "true", JSON.stringify({ w: popInfo.w, radius: popInfo.radius }));
    check("浮层默认落在纸页右侧留白，不遮正文列（popover.left > 正文列 right）", popInfo.left >= popInfo.writerRight && popInfo.right <= popInfo.vw && popInfo.left >= 0, `popLeft=${popInfo.left.toFixed(1)}, writerRight=${popInfo.writerRight.toFixed(1)}, sheetRight=${popInfo.sheetRight.toFixed(1)}`);
    const overlapsAnchor = !(popInfo.right <= popInfo.anchor.left || popInfo.left >= popInfo.anchor.right || popInfo.bottom <= popInfo.anchor.top || popInfo.top >= popInfo.anchor.bottom);
    check("浮层不遮挡 Aa 浮钮本身（锚定在按钮下方留白）", !overlapsAnchor && popInfo.top >= popInfo.anchor.bottom, JSON.stringify({ popTop: popInfo.top, anchorBottom: popInfo.anchor.bottom, anchorLeft: popInfo.anchor.left }));
    check("打开后焦点进入首个步进器（字数 −）", popInfo.firstFocus === "chars-minus", popInfo.firstFocus);
    check("浮层内容：标题 + 四组控制 + 恢复默认 + 随作品保存，无「完成」按钮", JSON.stringify(popInfo.labels) === JSON.stringify(["每行字数", "字号", "行距", "字体"]) && !popInfo.hasDone && popInfo.resetText === "恢复默认" && popInfo.savedHint === "随作品保存", JSON.stringify(popInfo.labels));

    // 每行字数步进器 + 滑轨 + 联动
    const beforeW = await ev(`({ mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')), sheetW: document.getElementById('sheet').getBoundingClientRect().width, writerW: document.getElementById('writer').getBoundingClientRect().width, content: document.getElementById('writer').value })`);
    await clickSel("#chars-plus");
    const afterPlus = await ev(`(() => { const app = document.getElementById('app'); const r = document.getElementById('chars-range'); return { chars: window.__round3.typography().charsPerLine, value: document.getElementById('chars-value').textContent, mw: parseFloat(app.style.getPropertyValue('--manuscript-width')), sheetW: document.getElementById('sheet').getBoundingClientRect().width, writerW: document.getElementById('writer').getBoundingClientRect().width, valuenow: r.getAttribute('aria-valuenow'), valuetext: r.getAttribute('aria-valuetext'), open: !document.getElementById('type-popover').hidden, sameContent: document.getElementById('writer').value === ${JSON.stringify(beforeW.content)} }; })()`);
    check("每行字数 ＋：38→39 字、数值 tabular-nums、aria-valuenow/valuetext 同步、纸页与正文列实时联动", afterPlus.chars === 39 && afterPlus.value === "39 字" && Math.abs(afterPlus.mw - Math.ceil(39 * 18 * 1.017)) < 0.5 && Math.abs(afterPlus.sheetW - (afterPlus.mw + 128)) < 0.5 && Math.abs(afterPlus.writerW - afterPlus.mw) < 0.5 && afterPlus.valuenow === "39" && afterPlus.valuetext === "39 字" && afterPlus.open && afterPlus.sameContent, JSON.stringify(afterPlus));
    await clickSel("#chars-minus");
    const back38 = await ev(`({ chars: window.__round3.typography().charsPerLine, value: document.getElementById('chars-value').textContent, mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')) })`);
    check("每行字数 −：回到 38 字 / 696px", back38.chars === 38 && back38.value === "38 字" && Math.abs(back38.mw - 696) < 0.5, JSON.stringify(back38));
    // 滑轨拖动（input 事件）
    await ev(`(() => { const r = document.getElementById('chars-range'); r.value = '45'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(80);
    const slider45 = await ev(`(() => { const app = document.getElementById('app'); const r = document.getElementById('chars-range'); return { chars: window.__round3.typography().charsPerLine, mw: parseFloat(app.style.getPropertyValue('--manuscript-width')), writerW: document.getElementById('writer').getBoundingClientRect().width, value: document.getElementById('chars-value').textContent, valuenow: r.getAttribute('aria-valuenow') }; })()`);
    check("每行字数滑轨拖动：45 字 → 列宽 824px、正文 824px", slider45.chars === 45 && Math.abs(slider45.mw - Math.ceil(45 * 18 * 1.017)) < 0.5 && Math.abs(slider45.writerW - slider45.mw) < 0.5 && slider45.value === "45 字" && slider45.valuenow === "45", JSON.stringify(slider45));
    // 边界
    await ev(`(() => { const r = document.getElementById('chars-range'); r.value = '80'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(60);
    const bound80 = await ev(`({ plusDisabled: document.getElementById('chars-plus').disabled, minusDisabled: document.getElementById('chars-minus').disabled, value: document.getElementById('chars-value').textContent })`);
    await ev(`(() => { const r = document.getElementById('chars-range'); r.value = '30'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(60);
    const bound30 = await ev(`({ plusDisabled: document.getElementById('chars-plus').disabled, minusDisabled: document.getElementById('chars-minus').disabled, value: document.getElementById('chars-value').textContent })`);
    check("每行字数范围 30–80：到达边界时对应步进器禁用", bound80.plusDisabled && !bound80.minusDisabled && bound80.value === "80 字" && bound30.minusDisabled && !bound30.plusDisabled && bound30.value === "30 字", JSON.stringify({ bound80, bound30 }));
    await clickSel("#type-reset");
    const reset1 = await ev(`({ typo: window.__round3.typography(), value: document.getElementById('chars-value').textContent, open: !document.getElementById('type-popover').hidden })`);
    check("恢复默认：回到 38 字 / 18px / 1.84 / 系统字体，浮层保持打开", reset1.typo.charsPerLine === 38 && reset1.typo.fontSize === 18 && reset1.typo.lineHeightKey === "body" && reset1.typo.fontKey === "system" && reset1.value === "38 字" && reset1.open, JSON.stringify(reset1));

    // 字号
    await clickSel("#size-plus");
    const sizePlus = await ev(`(() => { const r = document.getElementById('size-range'); const e = document.getElementById('writer'); return { fs: window.__round3.typography().fontSize, value: document.getElementById('size-value').textContent, computedFs: getComputedStyle(e).fontSize, mw: parseFloat(document.getElementById('app').style.getPropertyValue('--manuscript-width')), writerW: e.getBoundingClientRect().width, valuenow: r.getAttribute('aria-valuenow'), valuetext: r.getAttribute('aria-valuetext') }; })()`);
    check("字号 ＋：18→19px、正文 computed 19px、列宽联动、aria 同步", sizePlus.fs === 19 && sizePlus.value === "19 px" && sizePlus.computedFs === "19px" && Math.abs(sizePlus.mw - Math.ceil(38 * 19 * 1.017)) < 0.5 && Math.abs(sizePlus.writerW - sizePlus.mw) < 0.5 && sizePlus.valuenow === "19" && sizePlus.valuetext === "19 像素", JSON.stringify(sizePlus));
    await clickSel("#size-minus");
    await ev(`(() => { const r = document.getElementById('size-range'); r.value = '20'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(60);
    const bound20 = await ev(`({ plusDisabled: document.getElementById('size-plus').disabled, value: document.getElementById('size-value').textContent })`);
    await ev(`(() => { const r = document.getElementById('size-range'); r.value = '15'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await wait(60);
    const bound15 = await ev(`({ minusDisabled: document.getElementById('size-minus').disabled, value: document.getElementById('size-value').textContent })`);
    check("字号范围 15–20：边界禁用且数值正确", bound20.plusDisabled && bound20.value === "20 px" && bound15.minusDisabled && bound15.value === "15 px", JSON.stringify({ bound20, bound15 }));
    await clickSel("#type-reset");

    // 行距
    await clickSel('[data-lh="relaxed"]');
    await wait(220);
    const lhRelaxed = await ev(`(() => { const e = document.getElementById('writer'); const cs = getComputedStyle(e); return { key: window.__round3.typography().lineHeightKey, lh: cs.lineHeight, cssVar: document.getElementById('app').style.getPropertyValue('--body-line-height'), note: document.getElementById('lh-note').textContent, checked: document.querySelector('[data-lh="relaxed"]').getAttribute('aria-checked'), bg: getComputedStyle(document.querySelector('[data-lh="relaxed"]')).backgroundColor, color: getComputedStyle(document.querySelector('[data-lh="relaxed"]')).color, open: !document.getElementById('type-popover').hidden }; })()`);
    check("行距「舒展」：2.05、正文 36.9px、选中态 --tint 底 + --accent 字、浮层保持打开", lhRelaxed.key === "relaxed" && Math.abs(parseFloat(lhRelaxed.lh) - 36.9) < 0.1 && lhRelaxed.cssVar === "2.05" && lhRelaxed.note === "2.05" && lhRelaxed.checked === "true" && lhRelaxed.bg === "rgb(237, 237, 240)" && lhRelaxed.color === "rgb(0, 102, 204)" && lhRelaxed.open, JSON.stringify(lhRelaxed));
    await clickSel('[data-lh="compact"]');
    const lhCompact = await ev(`parseFloat(getComputedStyle(document.getElementById('writer')).lineHeight)`);
    await clickSel('[data-lh="body"]');
    const lhBody = await ev(`parseFloat(getComputedStyle(document.getElementById('writer')).lineHeight)`);
    check("行距三档切换：紧凑 28.8px / 正文 33.12px", Math.abs(lhCompact - 28.8) < 0.1 && Math.abs(lhBody - 33.12) < 0.1, `${lhCompact} / ${lhBody}`);

    // 字体
    await clickSel('[data-font="songti"]');
    const fontSong = await ev(`(() => { const e = document.getElementById('writer'); const btn = document.querySelector('[data-font="songti"]'); return { key: window.__round3.typography().fontKey, family: getComputedStyle(e).fontFamily, btnFamily: getComputedStyle(btn).fontFamily, checked: btn.getAttribute('aria-checked'), kaitiFamily: getComputedStyle(document.querySelector('[data-font="kaiti"]')).fontFamily, open: !document.getElementById('type-popover').hidden }; })()`);
    check("字体「宋体」：正文与按钮均使用宋体栈，各选项用自身字体渲染，浮层保持打开", fontSong.key === "songti" && /Songti SC/.test(fontSong.family) && /Songti SC/.test(fontSong.btnFamily) && fontSong.checked === "true" && /Kaiti SC/.test(fontSong.kaitiFamily) && fontSong.open, JSON.stringify(fontSong));
    await clickSel('[data-font="system"]');
    const fontSys = await ev(`getComputedStyle(document.getElementById('writer')).fontFamily`);
    check("字体切回「系统」生效", /-apple-system/.test(fontSys), fontSys);

    // Tab 顺序（重新打开以保证焦点从首个步进器开始）
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    await clickSel("#type-anchor");
    await wait(140);
    const tabSeq = [];
    for (let i = 0; i < 13; i++) {
      await key("Tab", "Tab", 0, 9);
      await wait(35);
      tabSeq.push(await ev(`(() => { const a = document.activeElement; return a.id || a.dataset.lh || a.dataset.font || a.tagName; })()`));
    }
    const expectedTabs = ["chars-plus", "chars-range", "size-minus", "size-plus", "size-range", "compact", "body", "relaxed", "system", "songti", "heiti", "kaiti", "type-reset"];
    check("浮层 Tab 顺序：字数 −/＋/滑轨 → 字号 −/＋/滑轨 → 行距 → 字体 → 恢复默认", JSON.stringify(tabSeq) === JSON.stringify(expectedTabs), tabSeq.join(" → "));
    await ev(`document.getElementById('chars-minus').focus()`);
    await key("Tab", "Tab", 8, 9);
    await wait(40);
    const shiftTab = await ev(`document.activeElement.id || document.activeElement.tagName`);
    check("浮层 Shift+Tab 可从首个步进器到达关闭按钮", shiftTab === "type-close", shiftTab);
    await ev(`document.getElementById('type-reset').focus()`);

    // Esc 关闭焦点回到 Aa
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    const escClose = await ev(`({ hidden: document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focusAnchor: document.activeElement && document.activeElement.id === 'type-anchor' })`);
    check("Esc 关闭排版浮层，焦点回到 Aa", escClose.hidden && escClose.expanded === "false" && escClose.focusAnchor, JSON.stringify(escClose));

    // 截图 03：打开浮层（默认设置）
    await hideReviewBar();
    await clickSel("#type-anchor");
    await wait(160);
    await shot("03-typography-popover.png");
    await key("Escape", "Escape", 0, 27);
    await wait(100);
    await showReviewBar();

    // ⌘⇧P 开关
    await ev(`document.getElementById('writer').focus()`);
    await combo(true, false, true, "P", "KeyP", 80);
    await wait(140);
    const pOpen = await ev(`({ open: !document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focus: document.activeElement.id })`);
    await combo(true, false, true, "P", "KeyP", 80);
    await wait(120);
    const pClosed = await ev(`({ hidden: document.getElementById('type-popover').hidden, expanded: document.getElementById('type-anchor').getAttribute('aria-expanded'), focus: document.activeElement.id })`);
    check("⌘⇧P 开关排版浮层；关闭后焦点回到 Aa", pOpen.open && pOpen.expanded === "true" && pOpen.focus === "chars-minus" && pClosed.hidden && pClosed.expanded === "false" && pClosed.focus === "type-anchor", JSON.stringify({ pOpen, pClosed }));

    // 点击浮层外关闭并归还焦点
    await clickSel("#type-anchor");
    await wait(140);
    await cdp.clickAt(40, 420);
    await wait(140);
    const outsideClose = await ev(`({ hidden: document.getElementById('type-popover').hidden, focus: document.activeElement ? document.activeElement.id || document.activeElement.tagName : '' })`);
    check("点击浮层外关闭并把焦点还给 Aa（空白画布不抢焦点）", outsideClose.hidden && outsideClose.focus === "type-anchor", JSON.stringify(outsideClose));

    // 与搜索浮层互斥
    await clickSel("#search-btn");
    await wait(120);
    const searchOpen = await ev(`({ search: !document.getElementById('search-panel').hidden, popover: !document.getElementById('type-popover').hidden })`);
    await combo(true, false, true, "P", "KeyP", 80);
    await wait(140);
    const mutual = await ev(`({ searchHidden: document.getElementById('search-panel').hidden, popoverOpen: !document.getElementById('type-popover').hidden, searchExpanded: document.getElementById('search-btn').getAttribute('aria-expanded') })`);
    check("排版浮层与搜索浮层互斥（开排版即收起搜索，同一时刻只开一个）", searchOpen.search && !searchOpen.popover && mutual.searchHidden && mutual.popoverOpen && mutual.searchExpanded === "false", JSON.stringify(mutual));
    await key("Escape", "Escape", 0, 27);
    await wait(80);
    await key("Escape", "Escape", 0, 27);
    await wait(80);

    /* ============================================================
       E. 专注态
       ============================================================ */
    log("\n== E. 专注态 ==");
    await reload();
    await clickSel("#focus-btn");
    await wait(160);
    const focusInfo = await ev(`(() => {
      const app = document.getElementById('app');
      const cs = (sel) => getComputedStyle(document.querySelector(sel));
      return {
        cls: app.classList.contains('focus'),
        anchorDisplay: cs('#type-anchor').display,
        deckDisplay: cs('#deck').display,
        moreDisplay: cs('.more-wrap').display,
        workDisplay: cs('.work').display,
        searchDisplay: cs('#search-btn').display,
        notesDisplay: cs('#notes-btn').display,
        sheetShadow: cs('#sheet').boxShadow,
        focusBtnDisplay: cs('#focus-btn').display,
        pressed: document.getElementById('focus-btn').getAttribute('aria-pressed'),
      };
    })()`);
    check("专注态隐藏 Aa、底栏、更多、作品入口、搜索/批注，保留专注退出键", focusInfo.cls && focusInfo.anchorDisplay === "none" && focusInfo.deckDisplay === "none" && focusInfo.moreDisplay === "none" && focusInfo.workDisplay === "none" && focusInfo.searchDisplay === "none" && focusInfo.notesDisplay === "none" && focusInfo.focusBtnDisplay !== "none" && focusInfo.pressed === "true", JSON.stringify(focusInfo));
    check("专注态隐藏纸页描边与投影（box-shadow: none）", focusInfo.sheetShadow === "none", focusInfo.sheetShadow);
    await ev(`(() => { const e = document.getElementById('writer'); e.focus(); const idx = e.value.indexOf('电梯停在十三层') + 4; e.setSelectionRange(idx, idx); e.dispatchEvent(new Event('select', { bubbles: true })); })()`);
    await hideReviewBar();
    await wait(100);
    await shot("07-focus-mode.png");
    await showReviewBar();
    await key("Escape", "Escape", 0, 27);
    await wait(160);
    const focusExit = await ev(`(() => ({ cls: document.getElementById('app').classList.contains('focus'), shadow: getComputedStyle(document.getElementById('sheet')).boxShadow, anchorDisplay: getComputedStyle(document.getElementById('type-anchor')).display, deckDisplay: getComputedStyle(document.getElementById('deck')).display }))()`);
    check("Esc 退出专注态：纸页描边/投影与 Aa、底栏恢复", !focusExit.cls && focusExit.shadow !== "none" && focusExit.anchorDisplay !== "none" && focusExit.deckDisplay !== "none", JSON.stringify({ shadowHasInset: /inset/.test(focusExit.shadow), anchor: focusExit.anchorDisplay }));

    /* ============================================================
       F. 窄窗 900×640（及 420 容器阈值）
       ============================================================ */
    log("\n== F. 窄窗 900×640 ==");
    await setViewport(900, 640);
    await reload();
    const narrow = await ev(`(() => {
      const sheet = document.getElementById('sheet'); const cs = getComputedStyle(sheet); const sr = sheet.getBoundingClientRect();
      const writer = document.getElementById('writer'); const wr = writer.getBoundingClientRect();
      const app = document.getElementById('app');
      const pill = document.getElementById('add-chapter-pill'); const pr = pill.getBoundingClientRect(); const pcs = getComputedStyle(pill);
      const label = pill.querySelector('.add-chapter-label'); const lcs = getComputedStyle(label);
      const track = document.getElementById('track'); const tr = track.getBoundingClientRect();
      const deck = document.getElementById('deck'); const dr = deck.getBoundingClientRect();
      const anchor = document.getElementById('type-anchor'); const ar = anchor.getBoundingClientRect();
      const vp = document.getElementById('viewport');
      const segs = Array.from(document.querySelectorAll('.segment')).map((s) => s.getBoundingClientRect());
      return {
        sheetW: sr.width, sheetLeft: sr.left, sheetRight: sr.right, writerW: wr.width,
        padT: cs.paddingTop, padL: cs.paddingLeft, padR: cs.paddingRight, padB: cs.paddingBottom, radius: cs.borderTopLeftRadius,
        mw: parseFloat(app.style.getPropertyValue('--manuscript-width')),
        docOverflow: document.documentElement.scrollWidth - innerWidth, vpOverflow: vp.scrollWidth - vp.clientWidth,
        pillH: pr.height, pillW: pr.width, pillWhiteSpace: pcs.whiteSpace, labelDisplay: lcs.display, labelText: label.textContent,
        pillAria: pill.getAttribute('aria-label'),
        trackOverflow: track.scrollWidth - track.clientWidth, trackLeft: tr.left, trackRight: tr.right,
        deckLeft: dr.left, deckRight: dr.right, vw: innerWidth,
        segCount: segs.length, segMinW: Math.min(...segs.map((r) => r.width)),
        anchorRight: innerWidth - ar.right, anchorLeft: ar.left,
        overlapPillSeg: pr.left < Math.max(...segs.map((r) => r.right)),
      };
    })()`);
    check("900×640 纸页：宽度 752 = 696 + 56，正文 696，内边距 36/28/92，圆角 22px", Math.abs(narrow.sheetW - 752) < 0.5 && Math.abs(narrow.writerW - 696) < 0.5 && narrow.padT === "36px" && narrow.padL === "28px" && narrow.padR === "28px" && narrow.padB === "92px" && narrow.radius === "22px", JSON.stringify({ sheetW: narrow.sheetW, writerW: narrow.writerW, pad: [narrow.padT, narrow.padL, narrow.padB], radius: narrow.radius }));
    check("900×640 无横向溢出，纸页在视口内", narrow.docOverflow <= 0 && narrow.vpOverflow <= 0 && narrow.sheetLeft >= 0 && narrow.sheetRight <= 900, JSON.stringify({ doc: narrow.docOverflow, vp: narrow.vpOverflow }));
    check("900×640 「＋ 新章」胶囊不换行、不挤压圆点、轨道无溢出", narrow.pillH === 30 && narrow.labelDisplay !== "none" && narrow.labelText === "新章" && narrow.pillWhiteSpace === "nowrap" && narrow.trackOverflow <= 0 && !narrow.overlapPillSeg && narrow.segCount === 6 && narrow.segMinW >= 20 && narrow.deckLeft >= 0 && narrow.deckRight <= 900, JSON.stringify({ pillH: narrow.pillH, pillW: narrow.pillW, segMinW: narrow.segMinW, trackOverflow: narrow.trackOverflow }));
    check("900×640 Aa 浮钮自动贴到视口右侧 10px", Math.abs(narrow.anchorRight - 10) < 0.6, `right=${narrow.anchorRight}`);
    await hideReviewBar();
    await shot("06-narrow-900x640.png");
    await showReviewBar();
    // 900 下打开浮层，确认不超出视口且能操作
    await clickSel("#type-anchor");
    await wait(160);
    const narrowPop = await ev(`(() => { const p = document.getElementById('type-popover').getBoundingClientRect(); return { left: p.left, right: p.right, top: p.top, bottom: p.bottom, w: p.width, side: document.getElementById('type-popover').dataset.side, vw: innerWidth, vh: innerHeight }; })()`);
    check("900×640 排版浮层翻转到按钮左侧且不超出视口", narrowPop.side === "left" && narrowPop.left >= 0 && narrowPop.right <= narrowPop.vw && narrowPop.top >= 0 && narrowPop.bottom <= narrowPop.vh && Math.abs(narrowPop.w - 304) < 0.5, JSON.stringify(narrowPop));
    await key("Escape", "Escape", 0, 27);
    await wait(100);

    // 窄容器阈值（< 420px）：只保留图标 + aria-label
    await setViewport(420, 640);
    await wait(180);
    const tiny = await ev(`(() => {
      const pill = document.getElementById('add-chapter-pill'); const pr = pill.getBoundingClientRect();
      const label = pill.querySelector('.add-chapter-label');
      const deck = document.getElementById('deck').getBoundingClientRect();
      const track = document.getElementById('track');
      return { labelDisplay: getComputedStyle(label).display, w: pr.width, h: pr.height, aria: pill.getAttribute('aria-label'), deckW: deck.width, trackOverflow: track.scrollWidth - track.clientWidth, docOverflow: document.documentElement.scrollWidth - innerWidth };
    })()`);
    check("容器宽度 < 420px：胶囊只保留图标（30px）+ aria-label，无溢出", tiny.labelDisplay === "none" && Math.abs(tiny.w - 30) < 0.5 && tiny.h === 30 && tiny.aria === "新建下一章" && tiny.trackOverflow <= 0 && tiny.docOverflow <= 0, JSON.stringify(tiny));
    await setViewport(1440, 900);
    await reload();

    /* ============================================================
       G. 评审开关与现状/新方案对照
       ============================================================ */
    log("\n== G. 评审开关 / 现状对照 ==");
    const reviewState = await ev(`(() => { const bar = document.getElementById('review-bar'); return { inside: Boolean(bar.closest('.white-app')), toolsHidden: document.getElementById('review-tools').hidden, annoHidden: document.getElementById('review-annotations').hidden }; })()`);
    await clickSel("#review-toggle");
    await wait(100);
    const reviewOpen = await ev(`({ toolsHidden: document.getElementById('review-tools').hidden, expanded: document.getElementById('review-toggle').getAttribute('aria-expanded') })`);
    await clickSel("#review-anno-toggle");
    await wait(150);
    const annoInfo = await ev(`(() => { const layer = document.getElementById('review-annotations'); const pins = Array.from(layer.querySelectorAll('.review-pin')); return { hidden: layer.hidden, count: pins.length, visible: pins.filter((p) => !p.hidden && p.getBoundingClientRect().width > 0 || true).length, texts: pins.map((p) => p.querySelector('.pin-card').textContent), nums: pins.map((p) => p.querySelector('.pin-num').textContent), onScreen: pins.map((p) => { const r = p.getBoundingClientRect(); return r.left >= 0 && r.left <= innerWidth && r.top >= 0 && r.top <= innerHeight; }),
        cardsOnScreen: pins.map((p) => { const r = p.querySelector('.pin-card').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }) }; })()`);
    check("评审开关：默认关闭；打开后显示 4 个编号标注点（对应说明书 1–4）", !reviewState.inside && reviewState.toolsHidden && reviewState.annoHidden && !reviewOpen.toolsHidden && reviewOpen.expanded === "true" && !annoInfo.hidden && annoInfo.count === 4 && JSON.stringify(annoInfo.nums) === JSON.stringify(["1", "2", "3", "4"]) && annoInfo.onScreen.every(Boolean) && annoInfo.cardsOnScreen.every(Boolean), JSON.stringify({ nums: annoInfo.nums, cardsOnScreen: annoInfo.cardsOnScreen }));
    await shot("08-review-annotations.png");
    await clickSel('[data-compare-set="current"]');
    await wait(180);
    const currentMode = await ev(`(() => {
      const app = document.getElementById('app');
      const pill = document.getElementById('add-chapter-pill');
      const legacy = document.getElementById('add-chapter-legacy');
      const sheet = document.getElementById('sheet');
      const anchor = document.getElementById('type-anchor');
      const e = document.getElementById('writer');
      e.focus(); e.setSelectionRange(20, 20); e.dispatchEvent(new Event('select', { bubbles: true }));
      return {
        compare: app.dataset.compare,
        pillDisplay: getComputedStyle(pill).display, legacyDisplay: getComputedStyle(legacy).display,
        legacyW: legacy.getBoundingClientRect().width, legacyH: legacy.getBoundingClientRect().height,
        sheetShadow: getComputedStyle(sheet).boxShadow, sheetPad: getComputedStyle(sheet).paddingTop,
        anchorDisplay: getComputedStyle(anchor).display,
        writerCaretColor: getComputedStyle(e).caretColor,
        caretHidden: document.getElementById('writer-caret').hidden,
        manuscriptW: document.getElementById('manuscript').getBoundingClientRect().width,
        writerW: e.getBoundingClientRect().width,
      };
    })()`);
    await wait(120);
    await clickSel("#more-btn");
    await wait(140);
    const currentMenu = await ev(`(() => { const menu = document.getElementById('more-menu'); const items = Array.from(menu.querySelectorAll('.menu-item')); return { count: items.length, texts: items.map((el) => el.querySelector('span')?.textContent), hasTypography: /排版/.test(menu.textContent) }; })()`);
    check("现状对照：光秃「＋」（28×37）、无纸页（无描边/投影/内边距）、Aa 隐藏、原生光标可见（caret-color 强调蓝）", currentMode.compare === "current" && currentMode.pillDisplay === "none" && currentMode.legacyDisplay === "grid" && Math.abs(currentMode.legacyW - 28) < 0.5 && Math.abs(currentMode.legacyH - 37) < 0.5 && currentMode.sheetShadow === "none" && currentMode.sheetPad === "0px" && currentMode.anchorDisplay === "none" && currentMode.writerCaretColor === "rgb(0, 102, 204)" && currentMode.caretHidden === true, JSON.stringify(currentMode));
    check("现状对照：更多菜单出现「排版…」（⌘⇧P），共 8 项", currentMenu.count === 8 && currentMenu.hasTypography && currentMenu.texts.includes("排版…"), JSON.stringify(currentMenu.texts));
    await shot("09-review-current.png");
    await key("Escape", "Escape", 0, 27);
    await wait(80);
    await clickSel('[data-compare-set="new"]');
    await wait(180);
    const newAgain = await ev(`(() => ({ compare: document.getElementById('app').dataset.compare, pillDisplay: getComputedStyle(document.getElementById('add-chapter-pill')).display, legacyDisplay: getComputedStyle(document.getElementById('add-chapter-legacy')).display, anchorDisplay: getComputedStyle(document.getElementById('type-anchor')).display, shadow: getComputedStyle(document.getElementById('sheet')).boxShadow }))()`);
    await clickSel("#more-btn");
    await wait(120);
    const newMenu = await ev(`({ count: document.querySelectorAll('#more-menu .menu-item').length, text: document.getElementById('more-menu').textContent })`);
    await key("Escape", "Escape", 0, 27);
    check("切回新方案：胶囊/纸页/Aa 恢复，更多菜单回到 7 项且无「排版」", newAgain.compare === "new" && newAgain.pillDisplay !== "none" && newAgain.legacyDisplay === "none" && newAgain.anchorDisplay !== "none" && /inset/.test(newAgain.shadow) && newMenu.count === 7 && !/排版/.test(newMenu.text), JSON.stringify({ count: newMenu.count }));

    /* ============================================================
       H. 异常 / 网络 / 资源
       ============================================================ */
    log("\n== H. 页面异常 / 外部请求 ==");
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
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
