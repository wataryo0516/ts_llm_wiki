import { SearchError, type SearchResult } from "./types.js";

const TAVILY_ENDPOINT = "https://api.tavily.com/search";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 500;

export interface TavilySearchOptions {
  query: string;
  apiKey: string;
  maxResults: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

interface TavilyRawResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  score?: unknown;
  published_date?: unknown;
}

interface TavilyRawResponse {
  results?: unknown;
}

function backoff(attempt: number): number {
  return BACKOFF_BASE_MS * Math.pow(3, attempt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseResults(body: unknown, query: string): SearchResult[] {
  if (typeof body !== "object" || body === null) {
    throw new SearchError("parse", "Tavily response is not an object");
  }
  const raw = body as TavilyRawResponse;
  if (!Array.isArray(raw.results)) {
    throw new SearchError("parse", "Tavily response missing 'results' array");
  }
  const out: SearchResult[] = [];
  for (const r of raw.results as TavilyRawResult[]) {
    if (typeof r !== "object" || r === null) continue;
    const title = typeof r.title === "string" ? r.title : "";
    const url = typeof r.url === "string" ? r.url : "";
    const content = typeof r.content === "string" ? r.content : "";
    const score = typeof r.score === "number" ? r.score : 0;
    if (url === "") continue;
    const entry: SearchResult = {
      title: title || url,
      url,
      content,
      score,
      query,
    };
    if (typeof r.published_date === "string" && r.published_date.length > 0) {
      entry.published_date = r.published_date;
    }
    out.push(entry);
  }
  return out;
}

export async function tavilySearch(opts: TavilySearchOptions): Promise<SearchResult[]> {
  const { query, apiKey, maxResults, timeoutMs = DEFAULT_TIMEOUT_MS, signal, fetchFn } = opts;
  if (apiKey.trim() === "") {
    throw new SearchError("auth", "TAVILY_API_KEY is empty");
  }
  if (query.trim() === "") {
    throw new SearchError("client", "query is empty");
  }
  if (maxResults <= 0) {
    throw new SearchError("client", "maxResults must be > 0");
  }

  const doFetch = fetchFn ?? fetch;
  const body = JSON.stringify({
    api_key: apiKey,
    query,
    search_depth: "basic",
    max_results: maxResults,
    include_answer: false,
    include_raw_content: false,
  });

  let lastErr: SearchError | undefined;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = (): void => ctrl.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await doFetch(TAVILY_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: ctrl.signal,
      });

      if (res.status === 401 || res.status === 403) {
        const text = await res.text().catch(() => "");
        throw new SearchError("auth", `Tavily auth failed (HTTP ${res.status}): ${text}`);
      }
      if (res.status >= 400 && res.status < 500) {
        const text = await res.text().catch(() => "");
        throw new SearchError("client", `Tavily HTTP ${res.status}: ${text}`);
      }
      if (res.status >= 500) {
        const text = await res.text().catch(() => "");
        lastErr = new SearchError("server", `Tavily HTTP ${res.status}: ${text}`);
        if (attempt < MAX_RETRIES - 1) {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastErr;
      }

      const json: unknown = await res.json().catch((err) => {
        throw new SearchError("parse", `Failed to parse Tavily JSON: ${String(err)}`, err);
      });
      return parseResults(json, query);
    } catch (err) {
      if (err instanceof SearchError) {
        // auth/client/parse は即時 throw (リトライ無意味)
        if (err.kind === "server") {
          lastErr = err;
          if (attempt < MAX_RETRIES - 1) {
            await sleep(backoff(attempt));
            continue;
          }
        }
        throw err;
      }
      // fetch のネットワーク・AbortError 等
      const isAbort =
        (err as { name?: string } | null)?.name === "AbortError" || ctrl.signal.aborted;
      const msg = isAbort ? "Tavily request aborted/timed out" : `Tavily network error: ${String(err)}`;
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

  throw lastErr ?? new SearchError("network", "Tavily search exhausted retries");
}
