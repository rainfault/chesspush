import { invoke } from "@tauri-apps/api/core";
import type {
  KnowledgeDocument,
  KnowledgeChapter,
  KnowledgeLink,
} from "../types";
import { loadDocument } from "../api";
import { indexChapter } from "../navigation";
import {
  kinds,
  type Entry,
  type LibraryEntry,
  type Note,
  type Example,
} from "./material";
import type { Colors } from "./Tags";
import { colorChanges } from "./recovery";

type Row = Omit<LibraryEntry, "metadata"> & {
  category: string;
  tags: string[];
};
export async function library() {
  const { entries, colors } = await invoke<{
    entries: Row[];
    colors: Record<string, string>;
  }>("study_library");
  return {
    entries: entries.map(({ category, tags, ...row }) => ({
      ...row,
      metadata: { type: kinds.includes(category) ? category : kinds[0], tags },
    })),
    colors: new Map(Object.entries(colors)),
  };
}
export const searchStudies = (query: string) =>
  invoke<string[]>("study_search", { query });

export async function loadStudy(entry: Entry): Promise<Note> {
  const doc = await loadDocument(entry.id, entry.revision);
  if (doc.kind !== "study") throw Error("Документ не является знанием");
  const { focus, text } = doc.metadata;
  const chapters = doc.chapters.map((c) => {
    const id =
      focus && typeof focus === "object"
        ? (focus as Record<string, string>)[c.id]
        : undefined;
    return { ...c, focus: id && indexChapter(c).has(id) ? id : c.root.id };
  });
  return {
    ...doc,
    related: entry.related,
    chapters,
    metadata: {
      ...doc.metadata,
      ...entry.metadata,
      text: typeof text === "string" ? text : "",
    },
  };
}
export async function prepareChapters(
  pgn?: string,
  fen?: string,
  links: KnowledgeLink[] = [],
): Promise<Example[]> {
  const chapters = await invoke<KnowledgeChapter[]>("study_prepare", {
    pgn: pgn ?? null,
    fen: fen?.trim() || null,
    links,
  });
  return chapters.map((c) => ({ ...c, focus: c.root.id }));
}
export function draftOf(note: Note) {
  const { metadata: m } = note;
  return {
    id: note.revision ? note.id : null,
    revision: note.revision,
    side: note.side,
    title: note.title.trim() || "Знание",
    category: m.type,
    text: m.text,
    tags: m.tags,
    chapters: note.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      focus: c.focus,
      initial_fen: c.initial_fen,
      source_pgn: c.source_pgn,
      headers: c.headers,
      links: c.links,
      nodes: Array.from(indexChapter(c).values(), ({ node, parentId }) => ({
        id: node.id,
        parent: parentId,
        uci: node.uci,
        comments: node.comments,
        starting_comments: node.starting_comments,
        shapes: node.shapes,
        nags: node.nags,
      })),
    })),
  };
}
export const exportDraft = (note: Note, path?: string) =>
  invoke<string>("study_export", { draft: draftOf(note), path: path ?? null });
export function saveStudy(
  note: Note,
  related?: string[],
  colors?: Colors,
  original?: Colors,
) {
  const changes = colors && original ? colorChanges(original, colors) : [];
  return invoke<Pick<KnowledgeDocument, "id" | "revision" | "updated_at_ms">>(
    "study_save",
    {
      draft: {
        ...draftOf(note),
        related,
        previous_related: note.related,
        colors: Object.fromEntries(changes),
      },
    },
  );
}
