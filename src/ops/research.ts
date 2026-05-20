import fs from "node:fs/promises";
import { z } from "zod";
import { loadEnv } from "../config/env.js";
import { loadSchemas } from "../schema/loader.js";
import { instrumentChat } from "../obs/instrument.js";
import { tavilySearch, tavilyExtract } from "../search/tavily.js";
import { SearchError, type SearchResult } from "../search/types.js";
import { defaultRoots, pathSafeJoin, type WikiRoots } from "../wiki/paths.js";
import { runIngest, type IngestResult } from "./ingest.js";
import type { Message } from "../llm/types.js";

export const HARD_RAW_LIMIT = 20;
export const MAX_QUERIES = 10;
export const MAX_RESULTS_PER_QUERY = 20;
export const MAX_EXTRACT_URLS = 20;
const MIN_RAW_BYTES = 800;
const DEFAULT_EXCLUDE_DOMAINS = ["reddit.com", "old.reddit.com", "quora.com"];

export interface ResearchOptions {
  theme: string;
  apply: boolean;
  queries: number;
  resultsPerQuery: number;
  roots?: WikiRoots;
  schemaDir?: string;
  date?: string;
  signal?: AbortSignal;
  continueOnIngestError?: boolean;
}

export interface PlannedRaw {
  rawPath: string;
  title: string;
  url: string;
  query: string;
}

export interface ResearchResult {
  theme: string;
  themeSlug: string;
  generatedQueries: string[];
  searchCounts: Record<string, number>;
  totalFetched: number;
  uniqueCount: number;
  planned: PlannedRaw[];
  written: string[];
  ingested: Array<{ rawPath: string; written: string[]; contradictions: string[] }>;
  ingestErrors: Array<{ rawPath: string; message: string }>;
  schemaHash: string;
}

export class ResearchError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "ResearchError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const QueriesResponseSchema = z.object({
  queries: z.array(z.string().min(1)).min(1),
});

function slugify(input: string, max = 60): string {
  // Unicode カテゴリ L/N を残し、非対応文字は捨てる。日本語・中国語等 CJK もそのまま許容。
  const base = input
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return base.slice(0, max);
}

function slugFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    const pth = u.pathname.replace(/\/+$/g, "").replace(/\//g, "-");
    return slugify(`${host}${pth}`);
  } catch {
    return "untitled";
  }
}

function buildResultSlug(r: SearchResult, used: Set<string>): string {
  let candidate = slugify(r.title) || slugFromUrl(r.url) || "untitled";
  if (candidate === "") candidate = "untitled";
  let final = candidate;
  let n = 2;
  while (used.has(final)) {
    final = `${candidate}-${n++}`;
  }
  used.add(final);
  return final;
}

function buildRawMd(r: SearchResult, fetchedAt: string): string {
  // 全文字列は JSON.stringify で囲む — 改行や特殊文字を含む外部入力でも frontmatter が壊れない。
  const hasRaw = typeof r.raw_content === "string" && r.raw_content.trim().length > 0;
  const hasSnippet = typeof r.content === "string" && r.content.trim().length > 0;
  let noteLine: string | undefined;
  let body: string;
  if (hasRaw) {
    body = r.raw_content as string;
  } else if (hasSnippet) {
    body = r.content;
    noteLine = "> Note: 本文取得失敗 — snippet のみ";
  } else {
    body = "";
    noteLine = "> Note: 本文取得失敗 — 空のレスポンス";
  }
  const fmLines = [
    "---",
    `title: ${JSON.stringify(r.title)}`,
    `url: ${JSON.stringify(r.url)}`,
    `query: ${JSON.stringify(r.query)}`,
    `source: tavily`,
    `fetched_at: ${JSON.stringify(fetchedAt)}`,
    `score: ${r.score}`,
    ...(r.published_date ? [`published_date: ${JSON.stringify(r.published_date)}`] : []),
    "---",
    "",
    `# ${r.title}`,
    "",
    `> Source: ${r.url}`,
    `> Query: ${r.query}`,
    ...(noteLine ? [noteLine] : []),
    "",
    body,
    "",
  ];
  return fmLines.join("\n");
}

function buildAugmentMessages(augmentPrompt: string, system: string, theme: string, n: number): Message[] {
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: [
        "[SYSTEM RESTATEMENT]",
        augmentPrompt,
        "",
        `N = ${n}`,
        `Theme: ${theme}`,
        "",
        "Return only the JSON object, no other text.",
      ].join("\n"),
    },
  ];
}

function stripJsonFence(text: string): string {
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(text.trim());
  return fence?.[1] ?? text;
}

function parseQueries(raw: string, expectedN: number): string[] {
  let json: unknown;
  try {
    json = JSON.parse(stripJsonFence(raw));
  } catch (err) {
    throw new ResearchError(`Failed to parse augment LLM response as JSON: ${String(err)}`, err);
  }
  const parsed = QueriesResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResearchError(`Augment LLM response did not match schema: ${parsed.error.message}`);
  }
  const dedup: string[] = [];
  const seen = new Set<string>();
  for (const q of parsed.data.queries) {
    const t = q.trim();
    const key = t.toLowerCase();
    if (t === "" || seen.has(key)) continue;
    seen.add(key);
    dedup.push(t);
  }
  if (dedup.length === 0) {
    throw new ResearchError("Augment LLM returned no usable queries after dedup");
  }
  // 期待数より少なくても進める。多ければ先頭から expectedN 件で切る。
  return dedup.slice(0, expectedN);
}

export async function runResearch(opts: ResearchOptions): Promise<ResearchResult> {
  if (opts.theme.trim() === "") {
    throw new ResearchError("theme must be non-empty");
  }
  if (!Number.isInteger(opts.queries) || opts.queries <= 0) {
    throw new ResearchError("queries must be a positive integer");
  }
  if (opts.queries > MAX_QUERIES) {
    throw new ResearchError(`queries must be <= ${MAX_QUERIES} (cost guard)`);
  }
  if (!Number.isInteger(opts.resultsPerQuery) || opts.resultsPerQuery <= 0) {
    throw new ResearchError("resultsPerQuery must be a positive integer");
  }
  if (opts.resultsPerQuery > MAX_RESULTS_PER_QUERY) {
    throw new ResearchError(`resultsPerQuery must be <= ${MAX_RESULTS_PER_QUERY} (cost guard)`);
  }

  const env = loadEnv();
  const apiKey = env.TAVILY_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    throw new ResearchError("TAVILY_API_KEY is not set");
  }

  const roots = opts.roots ?? defaultRoots;
  const schemas = await loadSchemas(opts.schemaDir);

  // 1. LLM でクエリ生成
  const messages = buildAugmentMessages(schemas.augment, schemas.system, opts.theme, opts.queries);
  const llm = await instrumentChat({ op: "research", schemaHash: schemas.hash }, messages);
  const queries = parseQueries(llm.content, opts.queries);

  // 2. 各クエリで Tavily 検索 (並列)
  // 共通 AbortController で auth 失敗時に残り fetch を即座に打ち切る (無駄打ち・課金防止)
  const abortCtrl = new AbortController();
  const forwardAbort = (): void => abortCtrl.abort();
  if (opts.signal) opts.signal.addEventListener("abort", forwardAbort, { once: true });

  const searchCounts: Record<string, number> = {};
  const searchPromises = queries.map((q) =>
    tavilySearch({
      query: q,
      apiKey,
      maxResults: opts.resultsPerQuery,
      excludeDomains: DEFAULT_EXCLUDE_DOMAINS,
      signal: abortCtrl.signal,
    }).catch((err) => {
      // 1 クエリの失敗で全体を止めない: 空配列で続行 (上位で件数集計可)
      if (err instanceof SearchError && err.kind === "auth") {
        // auth エラーは致命的 — 残り fetch を打ち切ってから再 throw
        abortCtrl.abort();
        throw err;
      }
      // それ以外はログのみ
      console.warn(`[research] search failed for query "${q}": ${String(err)}`);
      return [] as SearchResult[];
    }),
  );

  let perQueryResults: SearchResult[][];
  try {
    perQueryResults = await Promise.all(searchPromises);
  } catch (err) {
    if (err instanceof SearchError) {
      throw new ResearchError(`Search failed: ${err.message}`, err);
    }
    throw err;
  }

  const allResults: SearchResult[] = [];
  perQueryResults.forEach((rs, i) => {
    const q = queries[i];
    if (q !== undefined) searchCounts[q] = rs.length;
    allResults.push(...rs);
  });
  const totalFetched = allResults.length;

  // 3. URL で重複排除 (score 高い方を残す)
  const byUrl = new Map<string, SearchResult>();
  for (const r of allResults) {
    const existing = byUrl.get(r.url);
    if (existing === undefined || r.score > existing.score) {
      byUrl.set(r.url, r);
    }
  }
  // score 降順、安定化のため URL でタイブレーク
  const unique = Array.from(byUrl.values()).sort(
    (a, b) => b.score - a.score || a.url.localeCompare(b.url),
  );

  // 4. ingest 上限 (HARD_RAW_LIMIT) にクランプ
  const limited = unique.slice(0, HARD_RAW_LIMIT);
  const uniqueCount = limited.length;

  // 4b. raw_content が不足している URL を /extract で一括補完
  //     snippet しか取れていないソースを救済し、下流 ingest の事実抽出を厚くする。
  const needsExtract = limited.filter(
    (r) => (r.raw_content ?? "").length < MIN_RAW_BYTES,
  );
  if (needsExtract.length > 0) {
    const targets = needsExtract.slice(0, MAX_EXTRACT_URLS);
    try {
      const extracted = await tavilyExtract({
        urls: targets.map((t) => t.url),
        apiKey,
        signal: abortCtrl.signal,
      });
      const byUrlExtract = new Map(extracted.map((e) => [e.url, e.raw_content]));
      for (const r of limited) {
        const ex = byUrlExtract.get(r.url);
        if (ex !== undefined && ex.length > (r.raw_content ?? "").length) {
          r.raw_content = ex;
        }
      }
    } catch (err) {
      if (err instanceof SearchError && err.kind === "auth") {
        abortCtrl.abort();
        throw new ResearchError(`Extract auth failed: ${err.message}`, err);
      }
      console.warn(`[research] extract fallback failed: ${String(err)} — keeping snippets`);
    }
  }

  // 5. raw md 計画作成
  const themeSlug = slugify(opts.theme) || "research";
  const themeDir = pathSafeJoin(roots.rawRoot, "research", themeSlug);
  const usedSlugs = new Set<string>();
  const planned: PlannedRaw[] = limited.map((r) => {
    const slug = buildResultSlug(r, usedSlugs);
    const rawPath = pathSafeJoin(themeDir, `${slug}.md`);
    return { rawPath, title: r.title, url: r.url, query: r.query };
  });

  // 6. dry-run なら計画のみ返す
  if (!opts.apply) {
    return {
      theme: opts.theme,
      themeSlug,
      generatedQueries: queries,
      searchCounts,
      totalFetched,
      uniqueCount,
      planned,
      written: [],
      ingested: [],
      ingestErrors: [],
      schemaHash: schemas.hash,
    };
  }

  // 7. raw md 書込み
  await fs.mkdir(themeDir, { recursive: true });
  const fetchedAt = new Date().toISOString();
  const written: string[] = [];
  for (let i = 0; i < planned.length; i++) {
    const p = planned[i];
    const r = limited[i];
    if (p === undefined || r === undefined) continue;
    const content = buildRawMd(r, fetchedAt);
    await fs.writeFile(p.rawPath, content, "utf-8");
    written.push(p.rawPath);
  }

  // 8. 各 raw に対し ingest を順次実行
  const ingested: Array<{ rawPath: string; written: string[]; contradictions: string[] }> = [];
  const ingestErrors: Array<{ rawPath: string; message: string }> = [];
  for (const w of written) {
    try {
      const r: IngestResult = await runIngest({
        rawPath: w,
        apply: true,
        roots,
        ...(opts.schemaDir !== undefined && { schemaDir: opts.schemaDir }),
        ...(opts.date !== undefined && { date: opts.date }),
      });
      ingested.push({ rawPath: w, written: r.written, contradictions: r.contradictions });
    } catch (err) {
      if (opts.continueOnIngestError === true) {
        // 1 件失敗で全体停止しないモード。失敗を記録して継続。
        ingestErrors.push({ rawPath: w, message: String(err) });
        continue;
      }
      throw new ResearchError(`Ingest failed for ${w}: ${String(err)}`, err);
    }
  }

  return {
    theme: opts.theme,
    themeSlug,
    generatedQueries: queries,
    searchCounts,
    totalFetched,
    uniqueCount,
    planned,
    written,
    ingested,
    ingestErrors,
    schemaHash: schemas.hash,
  };
}
