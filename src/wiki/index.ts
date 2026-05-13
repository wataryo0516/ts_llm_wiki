import path from "node:path";
import { defaultRoots, type WikiRoots } from "./paths.js";
import { readPage, writePage, listPages, type WikiPage } from "./io.js";
import { groupByKind, KIND_ORDER, KIND_LABELS } from "./categories.js";

const INDEX_PATH_REL = "index.md";
const MARKER_START = "<!-- AUTO-INDEX:START -->";
const MARKER_END = "<!-- AUTO-INDEX:END -->";

export class MissingIndexMarkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingIndexMarkerError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function localDateStr(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function buildIndexSection(pages: WikiPage[], wikiRoot: string): string {
  const groups = groupByKind(pages);
  const sections: string[] = [];

  for (const kind of KIND_ORDER) {
    const group = groups[kind];
    if (!group || group.length === 0) continue;

    const sorted = [...group].sort((a, b) => {
      const ta = String(a.matter["title"] ?? "");
      const tb = String(b.matter["title"] ?? "");
      return ta.localeCompare(tb);
    });

    const lines: string[] = [`### ${KIND_LABELS[kind]}`];
    for (const page of sorted) {
      const title = String(page.matter["title"] ?? path.basename(page.filePath, ".md"));
      const relPath = path
        .relative(wikiRoot, page.filePath)
        .replace(/\\/g, "/")
        .replace(/\.md$/, "");
      const summary = page.matter["summary"];
      const suffix = typeof summary === "string" && summary.length > 0 ? ` — ${summary}` : "";
      lines.push(`- [[${relPath}|${title}]]${suffix}`);
    }
    sections.push(lines.join("\n"));
  }

  return sections.join("\n\n");
}

export async function rebuildIndex(roots: WikiRoots = defaultRoots): Promise<void> {
  const indexPath = path.resolve(roots.wikiRoot, INDEX_PATH_REL);
  const page = await readPage(indexPath, roots);

  const startIdx = page.content.indexOf(MARKER_START);
  const endIdx = page.content.indexOf(MARKER_END);

  if (startIdx === -1) {
    throw new MissingIndexMarkerError(`Missing ${MARKER_START} in ${indexPath}`);
  }
  if (endIdx === -1) {
    throw new MissingIndexMarkerError(`Missing ${MARKER_END} in ${indexPath}`);
  }
  if (endIdx < startIdx) {
    throw new MissingIndexMarkerError(
      `${MARKER_END} appears before ${MARKER_START} in ${indexPath}`
    );
  }

  const allPages = await listPages(roots);
  const contentPages = allPages.filter((p) => p.filePath !== indexPath);

  const indexContent = buildIndexSection(contentPages, roots.wikiRoot);

  const before = page.content.slice(0, startIdx + MARKER_START.length);
  const after = page.content.slice(endIdx);

  const newContent =
    indexContent.length > 0
      ? `${before}\n${indexContent}\n${after}`
      : `${before}\n${after}`;

  const updatedMatter = { ...page.matter, updated: localDateStr() };
  await writePage(indexPath, newContent, updatedMatter, roots);
}
