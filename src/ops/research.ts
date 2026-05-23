import fs from "node:fs/promises";
import { z } from "zod";
import { loadEnv } from "../config/env.js";
import { loadSchemas } from "../schema/loader.js";
import { instrumentChat } from "../obs/instrument.js";
import { tavilySearch, tavilyExtract } from "../search/tavily.js";
import { braveSearch } from "../search/brave.js";
import { SearchError, type SearchProviderName, type SearchResult } from "../search/types.js";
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

export interface PerProviderCount {
  tavily: number;
  brave: number;
}

export interface ResearchResult {
  theme: string;
  themeSlug: string;
  generatedQueries: string[];
  searchCounts: Record<string, PerProviderCount>;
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
  // r.providers がセットされているのは「2 プロバイダ以上が同 URL を返した」merge 経路のみ。
  // 単独プロバイダ由来時は r.providers === undefined なので [r.provider] にフォールバックさせ、
  // frontmatter からは provider が常に array で見えるよう揃える。
  const providers: SearchProviderName[] = r.providers ?? [r.provider];
  const providersInline = `[${providers.join(", ")}]`;
  // source は providers.join("+") の文字列。"tavily+brave" / "tavily" / "brave" のいずれか。
  const sourceCombined = providers.join("+");
  const fmLines = [
    "---",
    `title: ${JSON.stringify(r.title)}`,
    `url: ${JSON.stringify(r.url)}`,
    `query: ${JSON.stringify(r.query)}`,
    `providers: ${providersInline}`,
    `source: ${JSON.stringify(sourceCombined)}`,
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
  const tavilyKey = env.TAVILY_API_KEY?.trim() ?? "";
  const braveKey = env.BRAVE_SEARCH_API_KEY?.trim() ?? "";
  if (tavilyKey === "" && braveKey === "") {
    throw new ResearchError(
      "Neither TAVILY_API_KEY nor BRAVE_SEARCH_API_KEY is set",
    );
  }
  if (braveKey === "") {
    console.warn(
      "[research] BRAVE_SEARCH_API_KEY not set — falling back to Tavily-only",
    );
  }
  if (tavilyKey === "") {
    console.warn(
      "[research] TAVILY_API_KEY not set — running Brave-only (no /extract fallback)",
    );
  }

  const roots = opts.roots ?? defaultRoots;
  const schemas = await loadSchemas(opts.schemaDir);

  // 1. LLM でクエリ生成
  const messages = buildAugmentMessages(schemas.augment, schemas.system, opts.theme, opts.queries);
  const llm = await instrumentChat({ op: "research", schemaHash: schemas.hash }, messages);
  const queries = parseQueries(llm.content, opts.queries);

  // 2. 各クエリで Tavily + Brave を並列検索
  // 共通 AbortController で auth 失敗時に残り fetch を即座に打ち切る (無駄打ち・課金防止)
  const abortCtrl = new AbortController();
  const forwardAbort = (): void => abortCtrl.abort();
  if (opts.signal) opts.signal.addEventListener("abort", forwardAbort, { once: true });

  const searchCounts: Record<string, PerProviderCount> = {};
  // Brave 側で auth エラーが出たら以降のクエリで Brave 呼び出しを skip する。
  // 並列に発射済みのものはそのまま走るが、各 runOne で個別に [] にフォールバックされるので無害。
  let braveDisabled = false;

  const runOne = async (
    providerLabel: SearchProviderName,
    q: string,
    fn: () => Promise<SearchResult[]>,
  ): Promise<SearchResult[]> => {
    try {
      return await fn();
    } catch (err) {
      const errSummary =
        err instanceof SearchError ? `${err.kind}: ${err.message}` : String(err);
      if (err instanceof SearchError && err.kind === "auth") {
        if (providerLabel === "brave") {
          // Brave auth 失敗は致命的扱いしない: Tavily 側だけで研究を継続する。
          // (Tavily 側 auth 失敗時のみ全体 abort — extract も依存しているため)
          if (!braveDisabled) {
            console.warn(
              `[research] brave auth failed — dropping Brave for the rest of this run: ${err.message}`,
            );
            braveDisabled = true;
          }
          return [];
        }
        abortCtrl.abort();
        throw err;
      }
      console.warn(
        `[research] ${providerLabel} search failed for query "${q}": ${errSummary}`,
      );
      return [];
    }
  };

  // 1 クエリ → tavily/brave 同時実行。disabled プロバイダは空配列を返す。
  const perQueryPromises = queries.map(async (q) => {
    const tavilyPromise: Promise<SearchResult[]> =
      tavilyKey === ""
        ? Promise.resolve([])
        : runOne("tavily", q, () =>
            tavilySearch({
              query: q,
              apiKey: tavilyKey,
              maxResults: opts.resultsPerQuery,
              excludeDomains: DEFAULT_EXCLUDE_DOMAINS,
              signal: abortCtrl.signal,
            }),
          );
    const bravePromise: Promise<SearchResult[]> =
      braveKey === "" || braveDisabled
        ? Promise.resolve([])
        : runOne("brave", q, () =>
            braveSearch({
              query: q,
              apiKey: braveKey,
              maxResults: opts.resultsPerQuery,
              excludeDomains: DEFAULT_EXCLUDE_DOMAINS,
              signal: abortCtrl.signal,
            }),
          );
    const [tav, brv] = await Promise.all([tavilyPromise, bravePromise]);
    return { query: q, tavily: tav, brave: brv };
  });

  let perQueryResults: Array<{ query: string; tavily: SearchResult[]; brave: SearchResult[] }>;
  try {
    perQueryResults = await Promise.all(perQueryPromises);
  } catch (err) {
    if (err instanceof SearchError) {
      throw new ResearchError(`Search failed: ${err.message}`, err);
    }
    throw err;
  }

  const allResults: SearchResult[] = [];
  for (const { query: q, tavily: tav, brave: brv } of perQueryResults) {
    searchCounts[q] = { tavily: tav.length, brave: brv.length };
    allResults.push(...tav, ...brv);
  }
  const totalFetched = allResults.length;

  // 3. URL で重複排除 (両プロバイダ一致は providers にマージ、score は max)
  const byUrl = new Map<string, SearchResult>();
  for (const r of allResults) {
    const existing = byUrl.get(r.url);
    if (existing === undefined) {
      byUrl.set(r.url, { ...r });
      continue;
    }
    // 高スコア側を「主」、低スコア側を「副」として title/query/score をそれ側から取る
    // (同一プロバイダで複数クエリが同一 URL を返した場合の「高スコア勝ち」既存挙動を維持)。
    // スコア同点時は existing が better になる → 反復順 (allResults は tavily を先に push、:325)
    // により Tavily が同点で勝つ。Tavily は raw_content を返すので意図通り。
    const better = r.score > existing.score ? r : existing;
    const worse = r.score > existing.score ? existing : r;
    const existingProviders = existing.providers ?? [existing.provider];
    const mergedProviders = Array.from(
      new Set<SearchProviderName>([...existingProviders, r.provider]),
    );
    const betterRaw = better.raw_content ?? "";
    const worseRaw = worse.raw_content ?? "";
    // raw_content / content とも「長い方を採用」で統一 (Brave は raw_content を返さないので
    // Tavily 側が raw で勝ち、snippet については長い説明文を持つ側が勝つ)。
    const merged: SearchResult = {
      ...better,
      providers: mergedProviders,
      raw_content: worseRaw.length > betterRaw.length ? worse.raw_content : better.raw_content,
      content: worse.content.length > better.content.length ? worse.content : better.content,
      // 公開日は better 優先、空なら worse
      ...(better.published_date === undefined && worse.published_date !== undefined
        ? { published_date: worse.published_date }
        : {}),
    };
    byUrl.set(r.url, merged);
  }
  // 両プロバイダ一致 (providers.length>=2) を優先 → score 降順 → URL 安定化
  const unique = Array.from(byUrl.values()).sort((a, b) => {
    const ap = a.providers?.length ?? 1;
    const bp = b.providers?.length ?? 1;
    if (ap !== bp) return bp - ap;
    if (b.score !== a.score) return b.score - a.score;
    return a.url.localeCompare(b.url);
  });

  // 4. ingest 上限 (HARD_RAW_LIMIT) にクランプ
  const limited = unique.slice(0, HARD_RAW_LIMIT);
  const uniqueCount = limited.length;

  // 4b. raw_content が不足している URL を /extract で一括補完
  //     snippet しか取れていないソースを救済し、下流 ingest の事実抽出を厚くする。
  //     Tavily キーが無い場合 (Brave-only 運用) は extract そのものを skip。
  const needsExtract =
    tavilyKey === ""
      ? []
      : limited.filter((r) => (r.raw_content ?? "").length < MIN_RAW_BYTES);
  if (needsExtract.length > 0) {
    // Defence-in-depth: 上の needsExtract ガードを将来誰かが緩めても、ここで止める。
    /* istanbul ignore if */
    if (tavilyKey === "") {
      throw new ResearchError("internal: tavilyExtract attempted without TAVILY_API_KEY");
    }
    const targets = needsExtract.slice(0, MAX_EXTRACT_URLS);
    try {
      const extracted = await tavilyExtract({
        urls: targets.map((t) => t.url),
        apiKey: tavilyKey,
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
