import { describe, it, expect } from "vitest";
import { computeStats, quantile, formatStats } from "../../scripts/bench.js";
import type { MetricEvent } from "../../src/obs/types.js";

function ev(over: Partial<MetricEvent> = {}): MetricEvent {
  return {
    ts: "2026-05-16T00:00:00.000Z",
    op: "ingest",
    model: "default",
    schema_hash: "h",
    tokens_in: 100,
    tokens_out: 50,
    latency_ms: 1000,
    status: "ok",
    retries: 0,
    ...over,
  };
}

describe("quantile", () => {
  it("empty 配列で NaN", () => {
    expect(Number.isNaN(quantile([], 0.5))).toBe(true);
  });

  it("単一値はその値を返す", () => {
    expect(quantile([42], 0.5)).toBe(42);
    expect(quantile([42], 0.95)).toBe(42);
  });

  it("線形補間 (p50 of [1,2,3,4] = 2.5)", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });

  it("p95 of [1..20] は線形補間で 19.05", () => {
    const vs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(quantile(vs, 0.95)).toBeCloseTo(19.05, 2);
  });
});

describe("computeStats", () => {
  it("空配列で空 report", () => {
    const r = computeStats([]);
    expect(r.totalEvents).toBe(0);
    expect(r.byOp).toEqual([]);
  });

  it("op 別に集計し、未出現の op は除外", () => {
    const r = computeStats([
      ev({ op: "ingest", latency_ms: 1000 }),
      ev({ op: "ingest", latency_ms: 2000 }),
      ev({ op: "query", latency_ms: 500 }),
    ]);
    expect(r.totalEvents).toBe(3);
    expect(r.byOp.map((s) => s.op)).toEqual(["ingest", "query"]);
    const ingest = r.byOp.find((s) => s.op === "ingest")!;
    expect(ingest.n).toBe(2);
    expect(ingest.p50LatencyMs).toBe(1500);
  });

  it("error が混ざると errorRate に反映、ok の latency も含む", () => {
    const r = computeStats([
      ev({ status: "ok", latency_ms: 1000 }),
      ev({ status: "ok", latency_ms: 2000 }),
      ev({ status: "error", latency_ms: 500, error_kind: "server", tokens_in: null, tokens_out: null }),
      ev({ status: "error", latency_ms: 100, error_kind: "network", tokens_in: null, tokens_out: null }),
    ]);
    const s = r.byOp[0]!;
    expect(s.ok).toBe(2);
    expect(s.err).toBe(2);
    expect(s.errorRate).toBe(0.5);
  });

  it("tokens null を filter してトークン/秒を計算", () => {
    const r = computeStats([
      ev({ status: "ok", latency_ms: 1000, tokens_in: 100, tokens_out: 50 }),
      ev({ status: "ok", latency_ms: 1000, tokens_in: null, tokens_out: null }),
    ]);
    const s = r.byOp[0]!;
    // 1 件のみが tokens を持つ。合計 latency = 2000ms (ok のみ)、tokens_in 合計 = 100
    // tokens/s_in = 100 / 2 = 50
    expect(s.tokensPerSecondIn).toBe(50);
    expect(s.tokensPerSecondOut).toBe(25);
  });

  it("全 tokens null なら tokensPerSecond は null", () => {
    const r = computeStats([
      ev({ status: "ok", latency_ms: 1000, tokens_in: null, tokens_out: null }),
    ]);
    const s = r.byOp[0]!;
    expect(s.tokensPerSecondIn).toBeNull();
    expect(s.tokensPerSecondOut).toBeNull();
    expect(s.meanTokensIn).toBeNull();
  });
});

describe("formatStats", () => {
  it("0 件で '(no events)'", () => {
    expect(formatStats({ totalEvents: 0, byOp: [] })).toContain("no events");
  });

  it("各 op の 1 行サマリを出す", () => {
    const r = computeStats([ev({ op: "ingest", latency_ms: 1000 })]);
    const out = formatStats(r);
    expect(out).toContain("op=ingest");
    expect(out).toContain("n=1");
    expect(out).toContain("p50=1000ms");
  });
});
