import fs from "node:fs/promises";
import path from "node:path";
import { defaultRoots, isInsideDir, type WikiRoots } from "./paths.js";
import { parseFrontmatter, serializePage } from "./frontmatter.js";

export { type WikiRoots, pathSafeJoin } from "./paths.js";

export class WriteOutsideWikiError extends Error {
  constructor(target: string) {
    super(`Write target is outside wiki/: ${target}`);
    this.name = "WriteOutsideWikiError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type RawPage = {
  kind: "raw";
  filePath: string;
  content: string;
  matter: Record<string, unknown>;
};

export type WikiPage = {
  kind: "wiki";
  filePath: string;
  content: string;
  matter: Record<string, unknown>;
};

export type Page = RawPage | WikiPage;

export async function readPage(target: string, roots: WikiRoots = defaultRoots): Promise<Page> {
  const resolved = path.resolve(target);

  // Validate path before any file I/O
  const isRaw = isInsideDir(roots.rawRoot, resolved);
  const isWiki = isInsideDir(roots.wikiRoot, resolved);
  if (!isRaw && !isWiki) {
    throw new Error(`Path is outside raw/ and wiki/: ${target}`);
  }

  const text = await fs.readFile(resolved, "utf-8");
  const { matter, content } = parseFrontmatter(text);
  return isRaw
    ? { kind: "raw", filePath: resolved, content, matter }
    : { kind: "wiki", filePath: resolved, content, matter };
}

export async function writePage(
  target: string,
  content: string,
  fm: Record<string, unknown>,
  roots: WikiRoots = defaultRoots
): Promise<void> {
  const resolved = path.resolve(target);
  if (!isInsideDir(roots.wikiRoot, resolved)) {
    throw new WriteOutsideWikiError(target);
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, serializePage(fm, content), "utf-8");
}

const EXCLUDED_DIRS = [".obsidian", ".trash"];

function isExcluded(filePath: string): boolean {
  return EXCLUDED_DIRS.some(
    (dir) =>
      filePath.includes(`${path.sep}${dir}${path.sep}`) || filePath.endsWith(`${path.sep}${dir}`)
  );
}

/** Recursively yield all file paths under `dir`. */
async function* walk(dir: string): AsyncGenerator<string> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

export async function listPages(roots: WikiRoots = defaultRoots): Promise<WikiPage[]> {
  const pages: WikiPage[] = [];
  for await (const filePath of walk(roots.wikiRoot)) {
    if (!filePath.endsWith(".md")) continue;
    if (isExcluded(filePath)) continue;
    try {
      const text = await fs.readFile(filePath, "utf-8");
      const { matter, content } = parseFrontmatter(text);
      pages.push({ kind: "wiki", filePath, content, matter });
    } catch (err) {
      console.warn(`[listPages] skipping unreadable file: ${filePath}`, err);
    }
  }
  return pages;
}
