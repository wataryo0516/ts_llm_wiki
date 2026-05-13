import type { WikiPage } from "./io.js";

export type KnownKind = "entity" | "concept" | "synthesis" | "raw";

export const KIND_ORDER: KnownKind[] = ["entity", "concept", "synthesis", "raw"];

export const KIND_LABELS: Record<KnownKind, string> = {
  entity: "Entities",
  concept: "Concepts",
  synthesis: "Syntheses",
  raw: "Raw",
};

export type GroupedPages = Partial<Record<KnownKind, WikiPage[]>>;

export function groupByKind(pages: WikiPage[]): GroupedPages {
  const groups: GroupedPages = {};
  for (const page of pages) {
    const k = page.matter["kind"];
    if (typeof k !== "string" || !KIND_ORDER.includes(k as KnownKind)) continue;
    const key = k as KnownKind;
    if (!groups[key]) groups[key] = [];
    groups[key]!.push(page);
  }
  return groups;
}
