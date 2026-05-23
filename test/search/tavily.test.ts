import { describe, it, expect, vi } from "vitest";
import { tavilySearch } from "../../src/search/tavily.js";
import { SearchError } from "../../src/search/types.js";

function mockResponse(status: number, body: unknown, ok = status >= 200 && status < 300): Response {
  return {
    status,
    ok,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  } as unknown as Response;
}

const TAVILY_BODY_OK = {
  results: [
    { title: "T1", url: "https://example.com/a", content: "C1", score: 0.9 },
    { title: "T2", url: "https://example.com/b", content: "C2", score: 0.5, published_date: "2025-01-01" },
  ],
};

describe("tavilySearch — successful response", () => {
  it("returns normalized results with the query attached", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, TAVILY_BODY_OK));
    const results = await tavilySearch({
      query: "qwen3 quantization",
      apiKey: "tvly-test",
      maxResults: 5,
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://api.tavily.com/search");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tvly-test");
    const reqBody = JSON.parse((init as RequestInit).body as string);
    expect(reqBody.api_key).toBeUndefined();
    expect(reqBody.query).toBe("qwen3 quantization");
    expect(reqBody.max_results).toBe(5);
    expect(reqBody.search_depth).toBe("basic");
    expect(reqBody.include_raw_content).toBe("markdown");

    expect(results).toHaveLength(2);
    expect(results[0]?.query).toBe("qwen3 quantization");
    expect(results[0]?.provider).toBe("tavily");
    expect(results[1]?.provider).toBe("tavily");
    expect(results[1]?.published_date).toBe("2025-01-01");
  });

  it("skips results without a url", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      mockResponse(200, { results: [{ title: "no url", url: "", content: "x", score: 1 }] }),
    );
    const results = await tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(results).toHaveLength(0);
  });
});

describe("tavilySearch — input validation", () => {
  it("throws SearchError(auth) when apiKey is empty", async () => {
    await expect(
      tavilySearch({ query: "q", apiKey: "  ", maxResults: 5, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "auth" });
  });

  it("throws SearchError(client) when query is empty", async () => {
    await expect(
      tavilySearch({ query: "", apiKey: "k", maxResults: 5, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "client" });
  });

  it("throws SearchError(client) when maxResults is 0", async () => {
    await expect(
      tavilySearch({ query: "q", apiKey: "k", maxResults: 0, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "client" });
  });
});

describe("tavilySearch — HTTP errors", () => {
  it("throws SearchError(auth) on 401 without retry", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(401, "unauthorized"));
    await expect(
      tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "auth" });
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("throws SearchError(client) on 400 without retry", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(400, "bad request"));
    await expect(
      tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "client" });
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("retries on 500 and eventually succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(500, "down"))
      .mockResolvedValueOnce(mockResponse(200, TAVILY_BODY_OK));
    const results = await tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
  });

  it("throws SearchError(server) after exhausting retries on 500", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(500, "down"));
    await expect(
      tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toBeInstanceOf(SearchError);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("tavilySearch — network errors", () => {
  it("retries on fetch rejection then succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(mockResponse(200, TAVILY_BODY_OK));
    const results = await tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
  });
});

describe("tavilySearch — malformed response", () => {
  it("throws SearchError(parse) when results is missing", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, { other: 1 }));
    await expect(
      tavilySearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "parse" });
  });
});
