import { fileURLToPath } from "node:url";
import path from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, "../..");
export const WIKI_ROOT = path.join(PROJECT_ROOT, "wiki");
export const RAW_ROOT = path.join(PROJECT_ROOT, "raw");

export interface WikiRoots {
  wikiRoot: string;
  rawRoot: string;
}

export const defaultRoots: WikiRoots = { wikiRoot: WIKI_ROOT, rawRoot: RAW_ROOT };

/**
 * Returns true if `target` resolves to a path strictly inside `dir`.
 * `target === dir` (empty relative path) returns false — this function
 * is intended for file paths only, not the directory root itself.
 */
export function isInsideDir(dir: string, target: string): boolean {
  const rel = path.relative(dir, path.resolve(target));
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Safely join `parts` onto `base`, throwing on any path traversal attempt. */
export function pathSafeJoin(base: string, ...parts: string[]): string {
  const resolved = path.resolve(base, ...parts);
  const rel = path.relative(base, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path traversal detected: ${JSON.stringify(parts)}`);
  }
  return resolved;
}
