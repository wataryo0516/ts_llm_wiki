import { describe, it, expect, vi } from "vitest";
import { braveSearch } from "../../src/search/brave.js";
import { SearchError } from "../../src/search/types.js";

function mockResponse(status: number, body: unknown, ok = status >= 200 && status < 300): Response {
  return {
    status,
    ok,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  } as unknown as Response;
}

const BRAVE_BODY_OK = {
  web: {
    results: [
      {
        title: "B1 <strong>highlight</strong>",
        url: "https://example.com/a",
        description: "Desc <strong>one</strong>",
        age: "2025-03-01",
      },
      {
        title: "B2",
        url: "https://example.com/b",
        description: "Desc two",
      },
    ],
  },
};

describe("braveSearch — successful response", () => {
  it("returns normalized results with description→content, age→published_date, provider=brave, synthetic score", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, BRAVE_BODY_OK));
    const results = await braveSearch({
      query: "qwen3 量子化",
      apiKey: "bsa-test",
      maxResults: 5,
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(typeof url).toBe("string");
    expect(url as string).toContain("https://api.search.brave.com/res/v1/web/search");
    expect(url as string).toContain("count=5");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["X-Subscription-Token"]).toBe("bsa-test");
    expect(headers.Accept).toBe("application/json");

    expect(results).toHaveLength(2);
    expect(results[0]?.provider).toBe("brave");
    expect(results[0]?.title).toBe("B1 highlight"); // HTML tag stripped
    expect(results[0]?.content).toBe("Desc one"); // description → content, tag stripped
    expect(results[0]?.published_date).toBe("2025-03-01");
    expect(results[0]?.query).toBe("qwen3 量子化");
    // 順位ベースの合成スコア: i=0 → 1.0, i=1 → 0.95
    expect(results[0]?.score).toBeCloseTo(1.0, 5);
    expect(results[1]?.score).toBeCloseTo(0.95, 5);
    expect(results[1]?.published_date).toBeUndefined();
  });

  it("appends -site: operators when excludeDomains is provided", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, { web: { results: [] } }));
    await braveSearch({
      query: "foo",
      apiKey: "bsa",
      maxResults: 3,
      excludeDomains: ["reddit.com", "quora.com"],
      fetchFn,
    });
    const [url] = fetchFn.mock.calls[0]!;
    const u = new URL(url as string);
    const q = u.searchParams.get("q") ?? "";
    expect(q).toContain("foo");
    expect(q).toContain("-site:reddit.com");
    expect(q).toContain("-site:quora.com");
  });

  it("clamps count to Brave max (20) when maxResults exceeds it", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, { web: { results: [] } }));
    await braveSearch({ query: "q", apiKey: "k", maxResults: 50, fetchFn });
    const [url] = fetchFn.mock.calls[0]!;
    expect(new URL(url as string).searchParams.get("count")).toBe("20");
  });

  it("returns empty array when web.results is missing", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, { web: {} }));
    const results = await braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(results).toEqual([]);
  });

  it("skips results without a url", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      mockResponse(200, {
        web: { results: [{ title: "no url", url: "", description: "x" }] },
      }),
    );
    const results = await braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(results).toHaveLength(0);
  });
});

describe("braveSearch — input validation", () => {
  it("throws SearchError(auth) when apiKey is empty", async () => {
    await expect(
      braveSearch({ query: "q", apiKey: "  ", maxResults: 5, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "auth" });
  });

  it("throws SearchError(client) when query is empty", async () => {
    await expect(
      braveSearch({ query: "", apiKey: "k", maxResults: 5, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "client" });
  });

  it("throws SearchError(client) when maxResults is 0", async () => {
    await expect(
      braveSearch({ query: "q", apiKey: "k", maxResults: 0, fetchFn: vi.fn() }),
    ).rejects.toMatchObject({ kind: "client" });
  });
});

describe("braveSearch — HTTP errors", () => {
  it("throws SearchError(auth) on 401 without retry", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(401, "unauthorized"));
    await expect(
      braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "auth" });
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("throws SearchError(client) on 400 without retry", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(400, "bad"));
    await expect(
      braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "client" });
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("retries on 429 (rate-limited) and eventually succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(429, "slow down"))
      .mockResolvedValueOnce(mockResponse(200, BRAVE_BODY_OK));
    const results = await braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
  });

  it("retries on 500 and eventually succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(500, "down"))
      .mockResolvedValueOnce(mockResponse(200, BRAVE_BODY_OK));
    const results = await braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
  });

  it("throws SearchError(server) after exhausting retries on 500", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(500, "down"));
    await expect(
      braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toBeInstanceOf(SearchError);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("braveSearch — network errors", () => {
  it("retries on fetch rejection then succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(mockResponse(200, BRAVE_BODY_OK));
    const results = await braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
  });
});

describe("braveSearch — malformed response", () => {
  it("throws SearchError(parse) when body is not an object", async () => {
    const fetchFn = vi.fn().mockResolvedValue(mockResponse(200, "not an object"));
    await expect(
      braveSearch({ query: "q", apiKey: "k", maxResults: 5, fetchFn }),
    ).rejects.toMatchObject({ kind: "parse" });
  });
});
