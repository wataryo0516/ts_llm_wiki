import { SearchError, type SearchResult } from "./types.js";

const BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 500;
// Brave Web Search API は count 最大 20 (公式ドキュメント)
const BRAVE_MAX_COUNT = 20;

export interface BraveSearchOptions {
  query: string;
  apiKey: string;
  maxResults: number;
  excludeDomains?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

interface BraveRawResult {
  title?: unknown;
  url?: unknown;
  description?: unknown;
  age?: unknown;
}

interface BraveRawResponse {
  web?: { results?: unknown } | undefined;
}

function backoff(attempt: number): number {
  return BACKOFF_BASE_MS * Math.pow(3, attempt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripHtml(s: string): string {
  // Brave description には <strong> 等のハイライト HTML が混ざる — 落としておく。
  return s.replace(/<[^>]+>/g, "");
}

function buildQuery(query: string, excludeDomains: string[] | undefined): string {
  if (!excludeDomains || excludeDomains.length === 0) return query;
  const ex = excludeDomains.map((d) => `-site:${d}`).join(" ");
  return `${query} ${ex}`;
}

function parseResults(body: unknown, query: string): SearchResult[] {
  if (typeof body !== "object" || body === null) {
    throw new SearchError("parse", "Brave response is not an object");
  }
  const raw = body as BraveRawResponse;
  const arr = raw.web?.results;
  if (!Array.isArray(arr)) {
    // Brave は web.results が無い (全件フィルタなど) 場合があるため空配列扱い。
    return [];
  }
  const out: SearchResult[] = [];
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i] as BraveRawResult;
    if (typeof r !== "object" || r === null) continue;
    const title = typeof r.title === "string" ? stripHtml(r.title) : "";
    const url = typeof r.url === "string" ? r.url : "";
    const description = typeof r.description === "string" ? stripHtml(r.description) : "";
    if (url === "") continue;
    // Brave はスコアを返さない — 順位から合成スコアを作る (Tavily の振る舞いと揃える)
    const score = Math.max(0, 1 - i * 0.05);
    const entry: SearchResult = {
      title: title || url,
      url,
      content: description,
      score,
      query,
      provider: "brave",
    };
    // Brave の age は "March 2024" や "5 days ago" 等の人間可読文字列も返す。
    // 下流が ISO-8601 を期待するため、YYYY-MM-DD で始まる形のみ採用。
    if (typeof r.age === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.age)) {
      entry.published_date = r.age;
    }
    out.push(entry);
  }
  return out;
}

export async function braveSearch(opts: BraveSearchOptions): Promise<SearchResult[]> {
  const { query, apiKey, maxResults, excludeDomains, timeoutMs = DEFAULT_TIMEOUT_MS, signal, fetchFn } = opts;
  if (apiKey.trim() === "") {
    throw new SearchError("auth", "BRAVE_SEARCH_API_KEY is empty");
  }
  if (query.trim() === "") {
    throw new SearchError("client", "query is empty");
  }
  if (maxResults <= 0) {
    throw new SearchError("client", "maxResults must be > 0");
  }

  const doFetch = fetchFn ?? fetch;
  const effectiveCount = Math.min(maxResults, BRAVE_MAX_COUNT);
  // Invariant: API キーは URL に絶対含めない — ヘッダ X-Subscription-Token のみで送る。
  // ネットワークエラーメッセージや 5xx の text レスポンスにキーが混入してログ流出するのを防ぐため。
  const params = new URLSearchParams({
    q: buildQuery(query, excludeDomains),
    count: String(effectiveCount),
  });
  const url = `${BRAVE_ENDPOINT}?${params.toString()}`;
  const authHeaders = {
    Accept: "application/json",
    "X-Subscription-Token": apiKey,
  };

  let lastErr: SearchError | undefined;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = (): void => ctrl.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await doFetch(url, {
        method: "GET",
        headers: authHeaders,
        signal: ctrl.signal,
      });

      if (res.status === 401 || res.status === 403) {
        const text = await res.text().catch(() => "");
        throw new SearchError("auth", `Brave auth failed (HTTP ${res.status}): ${text}`);
      }
      if (res.status === 429) {
        // Brave Free tier は 1 req/s 制限が日常的に踏まれるため、429 だけは server 系扱いで
        // バックオフリトライする (Tavily は 429 を client 即時失敗にしているのと意図的に非対称)。
        const text = await res.text().catch(() => "");
        lastErr = new SearchError("server", `Brave rate-limited (HTTP 429): ${text}`);
        if (attempt < MAX_RETRIES - 1) {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastErr;
      }
      if (res.status >= 400 && res.status < 500) {
        const text = await res.text().catch(() => "");
        throw new SearchError("client", `Brave HTTP ${res.status}: ${text}`);
      }
      if (res.status >= 500) {
        const text = await res.text().catch(() => "");
        lastErr = new SearchError("server", `Brave HTTP ${res.status}: ${text}`);
        if (attempt < MAX_RETRIES - 1) {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastErr;
      }

      const json: unknown = await res.json().catch((err) => {
        throw new SearchError("parse", `Failed to parse Brave JSON: ${String(err)}`, err);
      });
      return parseResults(json, query);
    } catch (err) {
      if (err instanceof SearchError) {
        if (err.kind === "server") {
          lastErr = err;
          if (attempt < MAX_RETRIES - 1) {
            await sleep(backoff(attempt));
            continue;
          }
        }
        throw err;
      }
      const isAbort =
        (err as { name?: string } | null)?.name === "AbortError" || ctrl.signal.aborted;
      const msg = isAbort ? "Brave request aborted/timed out" : `Brave network error: ${String(err)}`;
      lastErr = new SearchError("network", msg, err);
      if (attempt < MAX_RETRIES - 1) {
        await sleep(backoff(attempt));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  throw lastErr ?? new SearchError("network", "Brave search exhausted retries");
}
