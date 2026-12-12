import type { TextChange, VersionEvidence } from "../types/serialHandoff";
import type { SavedChapter } from "../types/story";

export function versionEvidence(chapter: SavedChapter, excerpt: string, offset = chapter.content.indexOf(excerpt)): VersionEvidence | undefined {
  if (!excerpt || offset < 0 || chapter.content.slice(offset, offset + excerpt.length) !== excerpt) return undefined;
  return { chapterId: chapter.id, chapterTitle: chapter.title, savedAt: chapter.savedAt, excerpt, offset };
}

function commonPrefix(a: string, b: string) {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  const next = a.charCodeAt(index);
  const last = a.charCodeAt(index - 1);
  return next >= 0xdc00 && next <= 0xdfff && last >= 0xd800 && last <= 0xdbff ? index - 1 : index;
}

function commonSuffix(a: string, b: string, prefix: number) {
  let count = 0;
  while (count < a.length - prefix && count < b.length - prefix &&
    a[a.length - count - 1] === b[b.length - count - 1]) count++;
  const first = a.charCodeAt(a.length - count);
  return first >= 0xdc00 && first <= 0xdfff ? Math.max(0, count - 1) : count;
}

export function diffSavedText(previous: SavedChapter | undefined, current: SavedChapter): TextChange[] {
  const oldText = previous?.content ?? "";
  const newText = current.content;
  if (oldText === newText) return [];

  const changes: TextChange[] = [];
  function append(oldPart: string, newPart: string, oldOffset: number, newOffset: number) {
    const prefix = commonPrefix(oldPart, newPart);
    const suffix = commonSuffix(oldPart, newPart, prefix);
    const before = previous && versionEvidence(previous, oldPart.slice(prefix, oldPart.length - suffix), oldOffset + prefix);
    const after = versionEvidence(current, newPart.slice(prefix, newPart.length - suffix), newOffset + prefix);
    if (before || after) changes.push({ kind: before ? after ? "modified" : "deleted" : "added", before, after });
  }

  // Treat line breaks separately so adding a final line does not change its neighbor.
  const oldLines = oldText.match(/[^\n]+|\n/g) ?? [];
  const newLines = newText.match(/[^\n]+|\n/g) ?? [];
  const width = newLines.length + 1;
  const cells = (oldLines.length + 1) * width;
  if (!oldLines.length || !newLines.length || cells > 250_000) {
    append(oldText, newText, 0, 0);
    return changes;
  }

  // Match unchanged lines, then trim common text at the edges of each edited block.
  const lengths = new Uint32Array(cells);
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      const cell = i * width + j;
      lengths[cell] = oldLines[i] === newLines[j]
        ? 1 + lengths[cell + width + 1]
        : Math.max(lengths[cell + width], lengths[cell + 1]);
    }
  }

  let i = 0;
  let j = 0;
  let oldOffset = 0;
  let newOffset = 0;
  let oldStart = 0;
  let newStart = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      append(oldText.slice(oldStart, oldOffset), newText.slice(newStart, newOffset), oldStart, newStart);
      oldOffset += oldLines[i++].length;
      newOffset += newLines[j++].length;
      oldStart = oldOffset;
      newStart = newOffset;
    } else if (j === newLines.length || (i < oldLines.length && lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) {
      oldOffset += oldLines[i++].length;
    } else {
      newOffset += newLines[j++].length;
    }
  }
  append(oldText.slice(oldStart, oldOffset), newText.slice(newStart, newOffset), oldStart, newStart);
  return changes;
}
