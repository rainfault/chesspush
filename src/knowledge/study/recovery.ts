import { indexChapter } from "../navigation";
import { parseNags } from "../presentation";
import type { Cursor } from "./Board";
import type { Note } from "./material";
import type { Colors } from "./Tags";

// Keep the existing profile backup allowlist and restore pre-1.4 annotation drafts.
function key(note: Note) {
  return `chesspush.knowledge.draft.${note.revision ? note.id : "new-study"}`;
}
export type Recovery = {
  draft: Note;
  cursor: Cursor;
  related: string[];
  colors: [string, string | null][];
};
export function readRecovery(note: Note): Recovery | undefined {
  try {
    const raw = localStorage.getItem(key(note));
    if (!raw) return;
    const value = JSON.parse(raw);
    if (value.draft) {
      if (
        value.draft.revision !== note.revision ||
        (note.revision && note.id !== value.draft.id)
      )
        return;
      if (
        !Array.isArray(value.draft.chapters) ||
        !Array.isArray(value.related) ||
        !Array.isArray(value.colors) ||
        !value.cursor ||
        typeof value.draft.metadata?.text !== "string"
      )
        return;
      for (const chapter of value.draft.chapters) indexChapter(chapter);
      return value;
    }
    const draft = structuredClone(note);
    const chapter = draft.chapters.find((c) => c.id === value.chapterId);
    if (!chapter) return;
    const node = indexChapter(chapter).get(value.nodeId)?.node;
    if (!node) return;
    draft.title = value.title;
    if (!(draft.metadata.repertoire_attachment as { active?: boolean })?.active)
      draft.side = value.side ?? draft.side;
    draft.metadata.tags = value.tags ?? draft.metadata.tags;
    chapter.title = value.chapterTitle;
    chapter.headers = value.headers ?? chapter.headers;
    node.comments = value.comments.split("\n\n").filter(Boolean);
    node.shapes = value.shapes;
    node.nags = parseNags(value.nags);
    return {
      draft,
      cursor: { chapter: chapter.id, node: node.id },
      related: note.related,
      colors: [],
    };
  } catch {
    return;
  }
}
// Retain the former editor's detached text. A draft from another revision may
// also be inspected here but must never overwrite a newer document.
export function detachedText(note: Note, recovered: boolean) {
  try {
    const stored = localStorage.getItem(
      `chesspush.knowledge.orphan.${note.id}`,
    );
    const raw = !recovered && localStorage.getItem(key(note));
    if (!raw) return stored;
    let text = raw;
    try {
      const value = JSON.parse(raw);
      if (value.draft?.chapters) {
        const draft: Note = value.draft;
        const body = draft.chapters.flatMap((ch) => [
          ch.title,
          ...Array.from(indexChapter(ch).values(), ({ node }) =>
            node.comments.join(" "),
          ),
        ]);
        text =
          [draft.title, draft.metadata.text, ...body]
            .filter(Boolean)
            .join("\n\n") || raw;
      } else if (value.comments) text = value.comments;
    } catch {
      /* A broken draft remains accessible as-is. */
    }
    return stored?.endsWith(text)
      ? stored
      : [stored, text].filter(Boolean).join("\n\n");
  } catch {
    return null;
  }
}
export function colorChanges(before: Colors, after: Colors) {
  const changes = new Map<string, string | null>();
  for (const [key, value] of after)
    if (before.get(key) !== value) changes.set(key, value);
  for (const key of before.keys()) if (!after.has(key)) changes.set(key, null);
  return changes;
}
export function writeRecovery(value: Recovery) {
  try {
    localStorage.setItem(key(value.draft), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function clearRecovery(note: Note) {
  try {
    localStorage.removeItem(key(note));
  } catch {
    /* SQLite has already committed. */
  }
}
