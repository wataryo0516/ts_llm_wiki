import path from "node:path";
import type { WikiPage } from "./io.js";

const LINK_RE = /\[\[([^\]|#]+?)(?:\|[^\]]*?)?\]\]/g;

const EXCLUDED_SLUGS = new Set(["index", "log", "_lint-report"]);

function pageSlug(filePath: string, wikiRoot: string): string {
  return path.relative(wikiRoot, filePath).replace(/\\/g, "/").replace(/\.md$/, "");
}

function normalizeLink(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^wiki\//, "")
    .replace(/\.md$/, "");
}

export function extractLinks(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(LINK_RE)) {
    const slug = normalizeLink(m[1]);
    if (slug) seen.add(slug);
  }
  return [...seen];
}

export function buildInboundGraph(
  pages: WikiPage[],
  wikiRoot: string,
): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();

  // pre-register every page so zero-inbound pages are detectable
  for (const page of pages) {
    const slug = pageSlug(page.filePath, wikiRoot);
    if (!graph.has(slug)) graph.set(slug, new Set());
  }

  for (const page of pages) {
    const fromSlug = pageSlug(page.filePath, wikiRoot);
    for (const link of extractLinks(page.content)) {
      if (link === fromSlug) continue;
      if (!graph.has(link)) graph.set(link, new Set());
      graph.get(link)!.add(fromSlug);
    }
  }

  return graph;
}

export function findOrphaned(
  pages: WikiPage[],
  graph: Map<string, Set<string>>,
  wikiRoot: string,
): string[] {
  const result: string[] = [];
  for (const page of pages) {
    const slug = pageSlug(page.filePath, wikiRoot);
    const base = path.basename(slug);
    if (EXCLUDED_SLUGS.has(base)) continue;
    const kind = String(page.matter["kind"] ?? "");
    if (kind === "index" || kind === "log") continue;
    const inbound = graph.get(slug);
    if (!inbound || inbound.size === 0) {
      result.push("wiki/" + slug + ".md");
    }
  }
  return result.sort();
}

export function findUnsourcedSyntheses(pages: WikiPage[], wikiRoot: string): string[] {
  const result: string[] = [];
  for (const page of pages) {
    if (String(page.matter["kind"] ?? "") !== "synthesis") continue;
    const sources = page.matter["sources"];
    const empty = !sources || (Array.isArray(sources) && sources.length === 0);
    if (empty) {
      result.push("wiki/" + pageSlug(page.filePath, wikiRoot) + ".md");
    }
  }
  return result.sort();
}
