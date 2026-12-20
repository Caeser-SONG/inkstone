import { invoke } from "@tauri-apps/api/core";

export const sampleManuscript = [
  "# 雨夜归舟",
  "",
  "## 雨夜归舟",
  "",
  "雨落在旧城的青瓦上，像有人从很远的地方轻轻叩门。",
  "",
  "沈砚推开“归舟书局”的门时，风铃没有响。他抬头看见柜台后的林见山，正把一封没有署名的信放进抽屉。那封信的火漆印是褪色的赭红，和三年前父亲失踪那夜留在书桌上的一模一样。",
  "",
  "“你不该回来。”林见山说。",
  "",
  "沈砚没有回答。他的手指停在湿透的袖口上，那里藏着半枚铜钱。另一半，在林见山颈间的旧银链上。窗外的雨忽然大了起来。",
  "",
  "## 旧信与铜钱",
  "",
  "林见山把抽屉合上，却没有上锁。他给沈砚倒了一杯冷掉的茶，杯底压着一小片裁齐的宣纸，上面只写了一个渡口的名字：南渡。",
  "",
  "沈砚把半枚铜钱放在桌上。铜钱的断口很新，像是最近才被谁掰开的。林见山看了很久，才从领口里拉出那根旧银链，另一半铜钱在灯下晃了一下。",
  "",
  "“你父亲走的那晚，也下着这样的雨。”他说，“他把信留在我这里，说等你回来再拆。可三年过去，信封上的字先淡了。”",
  "",
  "沈砚没有伸手去接。他听见柜台底下有很轻的滴水声，一下，又一下，像有人在暗处数着时辰。",
].join("\n");

export type ParsedImport = {
  title: string;
  chapters: { title: string; content: string }[];
};

export const allowedExtensions = ["txt", "md", "doc", "docx"];
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function toDraft(text: string) {
  const normalized = String(text || "")
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  return normalized ? `　　${normalized.replace(/\n\n/g, "\n\n　　")}` : "";
}

function extensionOf(filename: string) {
  return String(filename.split(".").pop() || "").toLowerCase();
}

function toBase64(buffer: ArrayBuffer) {
  const view = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < view.length; index += chunk) {
    binary += String.fromCharCode(...view.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** Browser preview fallback for .docx: real ZIP central-directory + XML text extraction. */
export async function extractDocxBrowser(buffer: ArrayBuffer): Promise<string> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 22) throw new Error("不是有效的 docx（zip）文件。");
  let eocd = -1;
  const earliest = Math.max(0, bytes.length - 22 - 65535);
  for (let index = bytes.length - 22; index >= earliest; index--) {
    if (view.getUint32(index, true) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("不是有效的 docx（zip）文件。");
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  let offset = cdOffset;
  for (let entry = 0; entry < totalEntries; entry++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLength));
    if (name === "word/document.xml") {
      if (view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error("Word 文档本地文件头损坏。");
      }
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(start, start + compressedSize);
      let xmlBytes: Uint8Array;
      if (method === 0) {
        xmlBytes = compressed;
      } else if (method === 8) {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        xmlBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error(`不支持的 Word 压缩方式：${method}`);
      }
      const xml = new TextDecoder().decode(xmlBytes);
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.getElementsByTagName("parsererror").length) throw new Error("无法解析 Word 文档 XML。");
      const paragraphs = Array.from(doc.getElementsByTagName("*"))
        .filter((element) => element.localName === "p")
        .map((paragraph) => {
          let text = "";
          const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              text += node.textContent || "";
              return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const element = node as Element;
            if (element.localName === "t") {
              text += element.textContent || "";
              return;
            }
            if (element.localName === "tab") {
              text += "\t";
              return;
            }
            if (element.localName === "br" || element.localName === "cr") {
              text += "\n";
              return;
            }
            Array.from(element.childNodes).forEach(walk);
          };
          Array.from(paragraph.childNodes).forEach(walk);
          return text.trim();
        })
        .filter(Boolean);
      const text = paragraphs.join("\n\n").trim();
      if (!text) throw new Error("Word 文档中没有可导入的文本。");
      return text;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error("Word 文档缺少 word/document.xml。");
}

async function readWordText(file: File, extension: string) {
  const buffer = await file.arrayBuffer();
  if (isTauriRuntime()) {
    return invoke<string>("extract_word_text", {
      filename: file.name,
      contentsBase64: toBase64(buffer),
    });
  }
  if (extension === "docx") return extractDocxBrowser(buffer);
  throw new Error("浏览器预览暂不支持解析旧版 .doc 文件，请在桌面应用导入或先转为 .docx / 文本。");
}

export async function readImportFile(file: File): Promise<string> {
  const extension = extensionOf(file.name);
  if (!allowedExtensions.includes(extension)) {
    throw new Error("不支持的文件格式：仅支持 .txt、.md、.doc、.docx 文件。");
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("文件超过 20 MB，请拆分后再导入。");
  }
  let text = "";
  if (extension === "txt" || extension === "md") {
    try {
      text = await file.text();
    } catch {
      throw new Error("读取文件失败，请检查文件是否损坏后重试。");
    }
    text = text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "").trim();
  } else {
    try {
      text = await readWordText(file, extension);
    } catch (error) {
      if (error instanceof Error && /Word 文档|不支持|20 MB/.test(error.message)) throw error;
      throw new Error("读取文件失败，请检查文件是否损坏后重试。");
    }
    text = String(text || "").replace(/\r\n/g, "\n").trim();
  }
  if (!text) throw new Error("文件中没有可导入的文本。");
  return text;
}

/** Order: markdown #/## headings -> plain-text 第X章 lines -> ~900-char paragraph aggregation. */
export function parseImportedText(raw: string, filename: string, extInput?: string): ParsedImport {
  const ext = (extInput || extensionOf(filename)).toLowerCase();
  let text = String(raw || "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "").trim();
  const baseTitle =
    String(filename || "导入作品")
      .replace(/\.[^.]+$/u, "")
      .trim() || "导入作品";
  let bookTitle = baseTitle;
  if (ext === "md" || ext === "markdown" || ext === "doc" || ext === "docx") {
    const lines = text.split("\n");
    const h1: { index: number; title: string }[] = [];
    const h2: { index: number; title: string }[] = [];
    lines.forEach((line, index) => {
      const match = line.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
      if (!match) return;
      if (match[1].length === 1) h1.push({ index, title: match[2].trim() });
      else if (match[1].length === 2) h2.push({ index, title: match[2].trim() });
    });
    if (h2.length >= 1) {
      if (h1.length) bookTitle = h1[0].title;
      const chapters = h2.map((heading, index) => {
        const end = index + 1 < h2.length ? h2[index + 1].index : lines.length;
        const body = lines.slice(heading.index + 1, end).join("\n").trim();
        return { title: heading.title, content: body || "（本章暂无正文）" };
      });
      return { title: bookTitle, chapters };
    }
    if (h1.length >= 2) {
      const chapters = h1.map((heading, index) => {
        const end = index + 1 < h1.length ? h1[index + 1].index : lines.length;
        return { title: heading.title, content: lines.slice(heading.index + 1, end).join("\n").trim() };
      });
      return { title: baseTitle, chapters };
    }
    if (h1.length === 1) {
      bookTitle = h1[0].title;
      text = lines.slice(h1[0].index + 1).join("\n").trim();
    }
  }
  const lines = text.split("\n");
  const cn = /^第[零一二三四五六七八九十百千0-9]+章[\s、.．:：-]*(.*)$/;
  const marks: { index: number; title: string }[] = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length <= 40 && cn.test(trimmed)) marks.push({ index, title: trimmed });
  });
  if (marks.length >= 2) {
    const chapters = marks.map((mark, index) => {
      const end = index + 1 < marks.length ? marks[index + 1].index : lines.length;
      const title = mark.title.replace(/^第[零一二三四五六七八九十百千0-9]+章[\s、.．:：-]*/u, "").trim() || mark.title;
      return { title, content: lines.slice(mark.index + 1, end).join("\n").trim() };
    });
    return { title: bookTitle, chapters };
  }
  const paragraphs = text
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!paragraphs.length) return { title: bookTitle, chapters: [{ title: bookTitle, content: "" }] };
  const chunks: string[] = [];
  let current: string[] = [];
  let length = 0;
  for (const paragraph of paragraphs) {
    if (length && length + paragraph.length > 900) {
      chunks.push(current.join("\n\n"));
      current = [];
      length = 0;
    }
    current.push(paragraph);
    length += paragraph.length + 2;
  }
  if (current.length) chunks.push(current.join("\n\n"));
  if (chunks.length === 1) {
    return { title: bookTitle, chapters: [{ title: bookTitle, content: chunks[0] }] };
  }
  return {
    title: bookTitle,
    chapters: chunks.map((chunk, index) => ({ title: `第 ${index + 1} 节`, content: chunk })),
  };
}
