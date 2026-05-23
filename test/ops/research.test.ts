import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

vi.mock("../../src/llm/client.js", () => ({ chatWithUsage: vi.fn() }));
vi.mock("../../src/schema/loader.js", () => ({ loadSchemas: vi.fn() }));
vi.mock("../../src/search/tavily.js", () => ({ tavilySearch: vi.fn(), tavilyExtract: vi.fn() }));
vi.mock("../../src/search/brave.js", () => ({ braveSearch: vi.fn() }));
vi.mock("../../src/ops/ingest.js", () => ({ runIngest: vi.fn() }));

import { chatWithUsage } from "../../src/llm/client.js";
import { loadSchemas, type SchemaContent } from "../../src/schema/loader.js";
import { tavilySearch, tavilyExtract } from "../../src/search/tavily.js";
import { braveSearch } from "../../src/search/brave.js";
import { runIngest } from "../../src/ops/ingest.js";
import { runResearch, ResearchError, MAX_QUERIES, MAX_RESULTS_PER_QUERY } from "../../src/ops/research.js";
import { SearchError } from "../../src/search/types.js";
import type { WikiRoots } from "../../src/wiki/paths.js";
import type { SearchResult } from "../../src/search/types.js";

const rawChatMock = vi.mocked(chatWithUsage);
const wrapResult = (s: string) => ({ content: s, usage: null, model: "default", retries: 0 });
const mockChatOnce = (s: string): void => {
  rawChatMock.mockResolvedValueOnce(wrapResult(s));
};

const mockLoadSchemas = vi.mocked(loadSchemas);
const mockTavily = vi.mocked(tavilySearch);
const mockBrave = vi.mocked(braveSearch);
const mockExtract = vi.mocked(tavilyExtract);
const mockIngest = vi.mocked(runIngest);

const FAKE_SCHEMAS: Readonly<SchemaContent> = Object.freeze({
  system: "# System",
  ingest: "# Ingest",
  query: "# Query",
  lint: "# Lint",
  augment: "# Augment",
  templates: Object.freeze({ entity: "# Entity", concept: "# Concept", synthesis: "# Synthesis" }),
  hash: "fake-hash",
});

function makeResults(
  count: number,
  queryLabel: string,
  base = 0,
  provider: "tavily" | "brave" = "tavily",
): SearchResult[] {
  return Array.from({ length: count }, (_, i) => ({
    title: `${queryLabel} result ${i + base + 1}`,
    url: `https://example.com/${queryLabel}/${i + base + 1}`,
    content: `Content for ${queryLabel} #${i + base + 1}`,
    score: 1 - (i + base) * 0.05,
    query: queryLabel,
    provider,
  }));
}

let tmpDir: string;
let roots: WikiRoots;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-research-"));
  roots = { wikiRoot: path.join(tmpDir, "wiki"), rawRoot: path.join(tmpDir, "raw") };
  await fs.mkdir(roots.wikiRoot, { recursive: true });
  await fs.mkdir(roots.rawRoot, { recursive: true });

  process.env["TAVILY_API_KEY"] = "tvly-test-key";
  process.env["BRAVE_SEARCH_API_KEY"] = "bsa-test-key";
  mockLoadSchemas.mockResolvedValue(FAKE_SCHEMAS);
  // 既存テストでは raw_content 補完を呼ぶが空配列を返すデフォルト挙動にしておく
  mockExtract.mockResolvedValue([]);
  // Brave は既定で空配列 — 既存テストの動作 (Tavily-only 挙動を期待) を維持
  mockBrave.mockResolvedValue([]);
});

afterEach(async () => {
  delete process.env["TAVILY_API_KEY"];
  delete process.env["BRAVE_SEARCH_API_KEY"];
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("runResearch — input validation", () => {
  it("throws when theme is empty", async () => {
    await expect(
      runResearch({ theme: "  ", apply: false, queries: 3, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });

  it("throws when queries is 0", async () => {
    await expect(
      runResearch({ theme: "x", apply: false, queries: 0, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });

  it("throws when both TAVILY_API_KEY and BRAVE_SEARCH_API_KEY are unset", async () => {
    delete process.env["TAVILY_API_KEY"];
    delete process.env["BRAVE_SEARCH_API_KEY"];
    await expect(
      runResearch({ theme: "x", apply: false, queries: 3, resultsPerQuery: 5, roots }),
    ).rejects.toMatchObject({ message: expect.stringContaining("TAVILY_API_KEY") });
  });
});

describe("runResearch — augment parsing", () => {
  it("rejects when LLM returns invalid JSON", async () => {
    mockChatOnce("not json at all");
    await expect(
      runResearch({ theme: "x", apply: false, queries: 3, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });

  it("rejects when LLM response misses 'queries' field", async () => {
    mockChatOnce(JSON.stringify({ other: ["a"] }));
    await expect(
      runResearch({ theme: "x", apply: false, queries: 3, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });

  it("deduplicates queries case-insensitively and truncates to N", async () => {
    mockChatOnce(JSON.stringify({ queries: ["A", "a", "B", "C", "D"] }));
    mockTavily.mockResolvedValue([]);
    const r = await runResearch({ theme: "x", apply: false, queries: 3, resultsPerQuery: 5, roots });
    expect(r.generatedQueries).toEqual(["A", "B", "C"]);
  });

  it("accepts JSON wrapped in a ```json fence", async () => {
    mockChatOnce("```json\n" + JSON.stringify({ queries: ["q1", "q2"] }) + "\n```");
    mockTavily.mockResolvedValue([]);
    const r = await runResearch({ theme: "x", apply: false, queries: 2, resultsPerQuery: 5, roots });
    expect(r.generatedQueries).toEqual(["q1", "q2"]);
  });
});

describe("runResearch — dry-run", () => {
  it("plans raws without touching FS and without calling ingest", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2", "q3"] }));
    mockTavily
      .mockResolvedValueOnce(makeResults(2, "q1"))
      .mockResolvedValueOnce(makeResults(2, "q2"))
      .mockResolvedValueOnce(makeResults(2, "q3"));

    const r = await runResearch({
      theme: "Local LLM",
      apply: false,
      queries: 3,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.uniqueCount).toBe(6);
    expect(r.planned).toHaveLength(6);
    expect(r.written).toHaveLength(0);
    expect(r.ingested).toHaveLength(0);
    expect(mockIngest).not.toHaveBeenCalled();

    // No raw files should exist
    const themeDir = path.join(roots.rawRoot, "research", "local-llm");
    await expect(fs.access(themeDir)).rejects.toThrow();
  });

  it("dedups by URL keeping highest score", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2"] }));
    const overlap: SearchResult = {
      title: "Shared",
      url: "https://example.com/shared",
      content: "x",
      score: 0.3,
      query: "q1",
      provider: "tavily",
    };
    const overlapHi: SearchResult = { ...overlap, score: 0.9, query: "q2" };
    mockTavily
      .mockResolvedValueOnce([overlap, ...makeResults(2, "q1")])
      .mockResolvedValueOnce([overlapHi, ...makeResults(2, "q2")]);

    const r = await runResearch({
      theme: "Dedup",
      apply: false,
      queries: 2,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.totalFetched).toBe(6);
    expect(r.uniqueCount).toBe(5);
    const shared = r.planned.find((p) => p.url === "https://example.com/shared");
    expect(shared?.query).toBe("q2"); // higher score wins
  });

  it("clamps to HARD_RAW_LIMIT (20)", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2"] }));
    mockTavily
      .mockResolvedValueOnce(makeResults(15, "q1"))
      .mockResolvedValueOnce(makeResults(15, "q2", 100));

    const r = await runResearch({
      theme: "Big",
      apply: false,
      queries: 2,
      resultsPerQuery: 15,
      roots,
    });

    expect(r.totalFetched).toBe(30);
    expect(r.uniqueCount).toBe(20);
    expect(r.planned).toHaveLength(20);
  });
});

describe("runResearch — apply mode", () => {
  it("writes raw md files and chains ingest for each", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce(makeResults(2, "q1"));
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: ["wiki/entities/x.md"],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Apply Test",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.written).toHaveLength(2);
    expect(r.ingested).toHaveLength(2);
    expect(mockIngest).toHaveBeenCalledTimes(2);
    for (const w of r.written) {
      const text = await fs.readFile(w, "utf-8");
      // 単一プロバイダ由来 (Brave mock は空) → providers: [tavily] / source: "tavily"
      expect(text).toContain("providers: [tavily]");
      expect(text).toContain('source: "tavily"');
      expect(text).toContain("> Source: https://example.com/q1/");
    }
  });

  it("propagates ingest failure as ResearchError", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce(makeResults(1, "q1"));
    mockIngest.mockRejectedValueOnce(new Error("LLM down"));

    await expect(
      runResearch({ theme: "Fail", apply: true, queries: 1, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });

  it("continueOnIngestError=true records per-raw failures and completes overall", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce(makeResults(3, "q1"));
    // 3 件中 2 件目だけ失敗。残りは成功して全体は完了する想定。
    mockIngest
      .mockResolvedValueOnce({
        plan: { pages: [], contradictions: [] },
        written: ["wiki/entities/a.md"],
        contradictions: [],
        schemaHash: FAKE_SCHEMAS.hash,
      })
      .mockRejectedValueOnce(new Error("LLM empty response"))
      .mockResolvedValueOnce({
        plan: { pages: [], contradictions: [] },
        written: ["wiki/entities/c.md"],
        contradictions: [],
        schemaHash: FAKE_SCHEMAS.hash,
      });

    const r = await runResearch({
      theme: "Continue",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
      continueOnIngestError: true,
    });

    expect(r.written).toHaveLength(3);
    expect(r.ingested).toHaveLength(2);
    expect(r.ingestErrors).toHaveLength(1);
    expect(r.ingestErrors[0]?.message).toContain("LLM empty response");
    expect(mockIngest).toHaveBeenCalledTimes(3);
  });
});

describe("runResearch — query failure handling", () => {
  it("continues on per-query non-auth failure with empty results", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2"] }));
    mockTavily
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce(makeResults(2, "q2"));

    const r = await runResearch({
      theme: "Partial",
      apply: false,
      queries: 2,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.totalFetched).toBe(2);
    expect(r.uniqueCount).toBe(2);
  });

  it("aborts remaining searches when one returns auth error (C-1)", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2", "q3"] }));
    let observedSignal: AbortSignal | undefined;
    mockTavily.mockImplementation(async (input) => {
      if (input.query === "q1") {
        throw new SearchError("auth", "401");
      }
      // Remaining queries observe the shared signal and should already be aborted.
      observedSignal = input.signal;
      return [];
    });

    await expect(
      runResearch({ theme: "Auth", apply: false, queries: 3, resultsPerQuery: 5, roots }),
    ).rejects.toMatchObject({
      name: "ResearchError",
      cause: expect.objectContaining({ kind: "auth" }) as unknown,
    });
    // 共通 controller が abort されたことの確認 (auth catch 内で abortCtrl.abort())
    expect(observedSignal?.aborted).toBe(true);
  });
});

describe("runResearch — upper bounds (C-6)", () => {
  it(`rejects queries > MAX_QUERIES (${MAX_QUERIES})`, async () => {
    await expect(
      runResearch({
        theme: "x",
        apply: false,
        queries: MAX_QUERIES + 1,
        resultsPerQuery: 5,
        roots,
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("cost guard") });
  });

  it(`rejects resultsPerQuery > MAX_RESULTS_PER_QUERY (${MAX_RESULTS_PER_QUERY})`, async () => {
    await expect(
      runResearch({
        theme: "x",
        apply: false,
        queries: 3,
        resultsPerQuery: MAX_RESULTS_PER_QUERY + 1,
        roots,
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("cost guard") });
  });
});

describe("runResearch — Unicode slugify (C-5)", () => {
  it("preserves CJK characters in theme and result slugs", async () => {
    mockChatOnce(JSON.stringify({ queries: ["量子化"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "量子化の基礎",
        url: "https://example.com/jp/quant",
        content: "本文",
        score: 0.9,
        query: "量子化",
        provider: "tavily",
      },
    ]);
    const r = await runResearch({
      theme: "GGUF 量子化フォーマット",
      apply: false,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });
    expect(r.themeSlug).toContain("量子化");
    expect(r.planned[0]?.rawPath).toContain("量子化");
  });
});

describe("runResearch — exclude_domains default", () => {
  it("passes DEFAULT_EXCLUDE_DOMAINS (reddit/quora) to tavilySearch", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([]);
    await runResearch({ theme: "x", apply: false, queries: 1, resultsPerQuery: 5, roots });
    const call = mockTavily.mock.calls[0]?.[0];
    expect(call?.excludeDomains).toEqual(
      expect.arrayContaining(["reddit.com", "old.reddit.com", "quora.com"]),
    );
  });
});

describe("runResearch — raw_content extract fallback", () => {
  const RICH = "x".repeat(2000);

  it("calls tavilyExtract for sources with short raw_content and adopts the longer text", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "short",
        url: "https://ex.test/short",
        content: "snippet only",
        score: 0.9,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockExtract.mockResolvedValueOnce([{ url: "https://ex.test/short", raw_content: RICH }]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Extract", apply: true, queries: 1, resultsPerQuery: 5, roots,
    });

    expect(mockExtract).toHaveBeenCalledTimes(1);
    expect(mockExtract.mock.calls[0]?.[0].urls).toEqual(["https://ex.test/short"]);
    const text = await fs.readFile(r.written[0]!, "utf-8");
    expect(text).toContain(RICH);
    // snippet フォールバック注記は raw_content 採用時には入らない
    expect(text).not.toContain("本文取得失敗");
  });

  it("does NOT call tavilyExtract when raw_content is already rich", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "rich",
        url: "https://ex.test/rich",
        content: "snippet",
        raw_content: RICH,
        score: 0.9,
        query: "q1",
        provider: "tavily",
      },
    ]);
    await runResearch({ theme: "Rich", apply: false, queries: 1, resultsPerQuery: 5, roots });
    expect(mockExtract).not.toHaveBeenCalled();
  });

  it("falls back to snippet (with note) when extract rejects with non-auth error", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "fb",
        url: "https://ex.test/fb",
        content: "snippet body",
        score: 0.8,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockExtract.mockRejectedValueOnce(new SearchError("server", "boom"));
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const r = await runResearch({
      theme: "FB", apply: true, queries: 1, resultsPerQuery: 5, roots,
    });

    const text = await fs.readFile(r.written[0]!, "utf-8");
    expect(text).toContain("snippet body");
    expect(text).toContain("> Note: 本文取得失敗 — snippet のみ");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("uses '空のレスポンス' note when both raw_content and snippet are empty", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "empty",
        url: "https://ex.test/empty",
        content: "   ",
        score: 0.5,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockExtract.mockResolvedValueOnce([]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Empty", apply: true, queries: 1, resultsPerQuery: 5, roots,
    });

    const text = await fs.readFile(r.written[0]!, "utf-8");
    expect(text).toContain("> Note: 本文取得失敗 — 空のレスポンス");
    expect(text).not.toContain("snippet のみ");
  });

  it("throws ResearchError when extract returns auth error", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "auth",
        url: "https://ex.test/auth",
        content: "snippet",
        score: 0.7,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockExtract.mockRejectedValueOnce(new SearchError("auth", "401"));

    await expect(
      runResearch({ theme: "AuthExt", apply: true, queries: 1, resultsPerQuery: 5, roots }),
    ).rejects.toBeInstanceOf(ResearchError);
  });
});

describe("runResearch — frontmatter escaping (C-3)", () => {
  it("escapes url/published_date containing special characters via JSON.stringify", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "Tricky",
        url: 'https://example.com/path?q="quoted"&n=\nbreak',
        content: "body",
        score: 0.5,
        published_date: "2025-01-01\n--- injected ---",
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Escape",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });
    const text = await fs.readFile(r.written[0]!, "utf-8");
    // 改行/二重引用符が JSON エスケープされて、frontmatter 区切りを破壊していないこと
    expect(text).toContain('url: "https://example.com/path?q=\\"quoted\\"&n=\\nbreak"');
    expect(text).toContain('published_date: "2025-01-01\\n--- injected ---"');
    // frontmatter は --- で正しく閉じている
    const fmEnd = text.indexOf("\n---\n", 4);
    expect(fmEnd).toBeGreaterThan(0);
  });
});

describe("runResearch — Brave + Tavily multi-provider", () => {
  it("calls both providers per query and merges URLs into providers=[tavily, brave]", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    const shared: SearchResult = {
      title: "Shared",
      url: "https://example.com/shared",
      content: "tav snippet",
      score: 0.7,
      query: "q1",
      provider: "tavily",
    };
    mockTavily.mockResolvedValueOnce([shared]);
    mockBrave.mockResolvedValueOnce([
      {
        title: "Shared",
        url: "https://example.com/shared",
        content: "brave snippet",
        score: 0.9,
        query: "q1",
        provider: "brave",
      },
    ]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Merge",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(mockTavily).toHaveBeenCalledTimes(1);
    expect(mockBrave).toHaveBeenCalledTimes(1);
    expect(r.searchCounts["q1"]).toEqual({ tavily: 1, brave: 1 });
    expect(r.totalFetched).toBe(2);
    expect(r.uniqueCount).toBe(1);
    const text = await fs.readFile(r.written[0]!, "utf-8");
    expect(text).toContain("providers: [tavily, brave]");
    expect(text).toContain('source: "tavily+brave"');
  });

  it("includes Brave-only URLs in planned raw pages (providers=[brave])", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([]);
    mockBrave.mockResolvedValueOnce([
      {
        title: "Brave only",
        url: "https://brave-only.example/x",
        content: "brave snippet",
        score: 1.0,
        query: "q1",
        provider: "brave",
      },
    ]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "BraveOnly",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.uniqueCount).toBe(1);
    const text = await fs.readFile(r.written[0]!, "utf-8");
    expect(text).toContain("providers: [brave]");
    expect(text).toContain('source: "brave"');
  });

  it("sorts merged (multi-provider) hits before single-provider hits", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    // 単一プロバイダ高スコアと、両プロバイダ低スコア合致 — 後者を先頭に並べたい
    mockTavily.mockResolvedValueOnce([
      {
        title: "TavHigh",
        url: "https://example.com/tav-high",
        content: "tav",
        score: 0.99,
        query: "q1",
        provider: "tavily",
      },
      {
        title: "Both",
        url: "https://example.com/both",
        content: "tav",
        score: 0.3,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockBrave.mockResolvedValueOnce([
      {
        title: "Both",
        url: "https://example.com/both",
        content: "brv",
        score: 0.4,
        query: "q1",
        provider: "brave",
      },
    ]);

    const r = await runResearch({
      theme: "Sort",
      apply: false,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.planned[0]?.url).toBe("https://example.com/both");
    expect(r.planned[1]?.url).toBe("https://example.com/tav-high");
  });

  it("falls back to Tavily-only and warns when BRAVE_SEARCH_API_KEY is unset", async () => {
    delete process.env["BRAVE_SEARCH_API_KEY"];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce(makeResults(2, "q1"));

    const r = await runResearch({
      theme: "FallbackBrave",
      apply: false,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(mockBrave).not.toHaveBeenCalled();
    expect(r.searchCounts["q1"]).toEqual({ tavily: 2, brave: 0 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("BRAVE_SEARCH_API_KEY not set"));
    warn.mockRestore();
  });

  it("Brave auth failure warns and continues with Tavily-only (no abort)", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1", "q2"] }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockTavily
      .mockResolvedValueOnce(makeResults(2, "q1"))
      .mockResolvedValueOnce(makeResults(2, "q2"));
    mockBrave
      .mockRejectedValueOnce(new SearchError("auth", "Brave 401"))
      .mockResolvedValueOnce([]);

    const r = await runResearch({
      theme: "BraveAuth",
      apply: false,
      queries: 2,
      resultsPerQuery: 5,
      roots,
    });

    // 全体は完走 (Tavily 結果が残る)
    expect(r.totalFetched).toBe(4);
    expect(r.searchCounts["q1"]?.tavily).toBe(2);
    expect(r.searchCounts["q1"]?.brave).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("brave auth failed — dropping Brave"),
    );
    warn.mockRestore();
  });

  it("on score-tie merge, Tavily wins descriptive fields (iteration order)", async () => {
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockTavily.mockResolvedValueOnce([
      {
        title: "TavTitle",
        url: "https://tie.example/x",
        content: "tav body content longer",
        score: 0.5,
        query: "q1",
        provider: "tavily",
      },
    ]);
    mockBrave.mockResolvedValueOnce([
      {
        title: "BrvTitle",
        url: "https://tie.example/x",
        content: "brv",
        score: 0.5, // identical score
        query: "q1",
        provider: "brave",
      },
    ]);
    mockIngest.mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: FAKE_SCHEMAS.hash,
    });

    const r = await runResearch({
      theme: "Tie",
      apply: true,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(r.uniqueCount).toBe(1);
    expect(r.planned[0]?.title).toBe("TavTitle");
    const text = await fs.readFile(r.written[0]!, "utf-8");
    // providers は両方マージ済み、本文は長い側 (tav) を採用
    expect(text).toContain("providers: [tavily, brave]");
    expect(text).toContain("tav body content longer");
  });

  it("runs Brave-only and skips tavilyExtract when TAVILY_API_KEY is unset", async () => {
    delete process.env["TAVILY_API_KEY"];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockChatOnce(JSON.stringify({ queries: ["q1"] }));
    mockBrave.mockResolvedValueOnce(makeResults(2, "q1", 0, "brave"));

    const r = await runResearch({
      theme: "BraveOnlyKey",
      apply: false,
      queries: 1,
      resultsPerQuery: 5,
      roots,
    });

    expect(mockTavily).not.toHaveBeenCalled();
    expect(mockExtract).not.toHaveBeenCalled();
    expect(r.searchCounts["q1"]).toEqual({ tavily: 0, brave: 2 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("TAVILY_API_KEY not set"));
    warn.mockRestore();
  });
});
