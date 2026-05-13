import path from "node:path";
import { defaultRoots, type WikiRoots } from "./paths.js";
import { readPage, writePage } from "./io.js";

const LOG_PATH_REL = "log.md";

function localDateStr(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function buildEntry(op: string, title: string, date: string): string {
  return `## [${date}] ${op} | ${title}`;
}

export async function appendLog(
  op: string,
  title: string,
  date?: string,
  roots: WikiRoots = defaultRoots
): Promise<void> {
  if (!op.trim() || !title.trim()) throw new Error("op and title must be non-empty strings");
  if (op.includes("\n") || title.includes("\n")) throw new Error("op and title must not contain newlines");
  const effectiveDate = date ?? localDateStr();
  const entry = buildEntry(op, title, effectiveDate);
  const logPath = path.join(roots.wikiRoot, LOG_PATH_REL);

  let content: string;
  let matter: Record<string, unknown>;

  try {
    const page = await readPage(logPath, roots);
    content = page.content;
    matter = page.matter;
  } catch (err: unknown) {
    if (!(typeof err === "object" && err !== null && (err as NodeJS.ErrnoException).code === "ENOENT")) throw err;
    const today = localDateStr();
    matter = { title: "Wiki Log", kind: "log", created: today, updated: today };
    content = "";
  }

  if (content.includes(entry)) return;

  const newContent = content.length > 0 ? `${content}\n\n${entry}` : entry;
  const updatedMatter = { ...matter, updated: effectiveDate };
  await writePage(logPath, newContent, updatedMatter, roots);
}
