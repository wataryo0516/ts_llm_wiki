import fs from "node:fs/promises";
import path from "node:path";
import { loadSchemas } from "../schema/loader.js";
import { QueryResultSchema, type QueryResult } from "../schema/contracts.js";
import { listPages, writePage, type WikiPage, type WikiRoots } from "../wiki/io.js";
import { rebuildIndex, MissingIndexMarkerError } from "../wiki/index.js";
import { appendLog } from "../wiki/log.js";
import { defaultRoots, pathSafeJoin } from "../wiki/paths.js";
import type { Message } from "../llm/types.js";
import { instrumentChat } from "../obs/instrument.js";

export interface QueryOptions {
  question: string;
  topK?: number;
  fileBack?: boolean;
  roots?: WikiRoots;
  schemaDir?: string;
  date?: string;
}

export interface QueryOutput {
  answer: string;
  citations: string[];
  confidence: number;
  savedTo?: string;
  schemaHash: string;
}

export class QueryError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "QueryError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || `query-${Date.now()}`;
}

function stripFence(raw: string): string {
  const m = raw.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1].trim() : raw.trim();
}

function parseQueryResult(llmResponse: string): QueryResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(llmResponse));
  } catch (err) {
    throw new QueryError(`LLM response is not valid JSON: ${llmResponse.slice(0, 200)}`, err);
  }
  const r = QueryResultSchema.safeParse(parsed);
  if (!r.success) {
    throw new QueryError(`QueryResult validation failed: ${r.error.message}`, r.error);
  }
  return r.data;
}

function pageExcerpt(page: WikiPage, wikiRoot: string, maxChars = 500): string {
  const slug = path.relative(wikiRoot, page.filePath).replace(/\\/g, "/").replace(/\.md$/, "");
  const title = String(page.matter["title"] ?? path.basename(page.filePath, ".md"));
  const kind = String(page.matter["kind"] ?? "");
  const summary = String(page.matter["summary"] ?? "");
  const body = page.content.slice(0, maxChars);
  return [
    `### [[${slug}|${title}]]`,
    `Kind: ${kind}  Summary: ${summary || "(none)"}`,
    "---",
    body,
    "---",
  ].join("\n");
}

function buildQueryUserMessage(
  queryPrompt: string,
  question: string,
  pages: WikiPage[],
  wikiRoot: string,
): string {
  const excerpts = pages.map((p) => pageExcerpt(p, wikiRoot)).join("\n\n");
  return [
    "[SYSTEM RESTATEMENT]",
    queryPrompt,
    "",
    "## Question",
    question,
    "",
    `## Wiki Pages (${pages.length} total)`,
    excerpts || "(empty — no wiki pages yet)",
    "",
    "Return only the JSON query result, no other text.",
  ].join("\n");
}

export async function runQuery(opts: QueryOptions): Promise<QueryOutput> {
  const roots = opts.roots ?? defaultRoots;
  const today = opts.date ?? new Date().toLocaleDateString("sv-SE");

  const schemas = await loadSchemas(opts.schemaDir);
  const allPages = await listPages(roots);

  const pages =
    opts.topK && opts.topK > 0 ? allPages.slice(0, opts.topK) : allPages;

  const messages: Message[] = [
    { role: "system", content: schemas.system },
    { role: "user", content: buildQueryUserMessage(schemas.query, opts.question, pages, roots.wikiRoot) },
  ];

  const { content: llmResponse } = await instrumentChat(
    { op: "query", schemaHash: schemas.hash },
    messages,
  );

  let result: QueryResult;
  try {
    result = parseQueryResult(llmResponse);
  } catch (err) {
    throw new QueryError(`Failed to parse query result: ${String(err)}`, err);
  }

  let savedTo: string | undefined;

  if (opts.fileBack && result.confidence >= 0.7) {
    const slug = slugify(opts.question);
    const relPath = `syntheses/${slug}.md`;
    const absPath = pathSafeJoin(roots.wikiRoot, relPath);

    const indexPath = path.join(roots.wikiRoot, "index.md");
    let indexBackup: string | undefined;
    try {
      indexBackup = await fs.readFile(indexPath, "utf-8");
    } catch { /* index.md may not exist */ }

    const content = result.answer;
    const fm: Record<string, unknown> = {
      title: opts.question.slice(0, 80),
      kind: "synthesis",
      created: today,
      updated: today,
      summary: `Auto-generated answer to: ${opts.question.slice(0, 80)}`,
      sources: result.citations,
      tags: ["query-result"],
    };

    await writePage(absPath, content, fm, roots);

    try {
      try {
        await rebuildIndex(roots);
      } catch (err) {
        if (!(err instanceof MissingIndexMarkerError)) throw err;
        console.warn(`[query] Warning: ${String(err)}`);
      }
      await appendLog("query", opts.question, opts.date, roots);
    } catch (err) {
      await fs.rm(absPath, { force: true });
      if (indexBackup !== undefined) {
        try { await fs.writeFile(indexPath, indexBackup, "utf-8"); } catch { /* best effort */ }
      }
      throw new QueryError(`File-back post-write step failed: ${String(err)}`, err);
    }

    savedTo = `wiki/${relPath}`;
  }

  return {
    answer: result.answer,
    citations: result.citations,
    confidence: result.confidence,
    savedTo,
    schemaHash: schemas.hash,
  };
}
