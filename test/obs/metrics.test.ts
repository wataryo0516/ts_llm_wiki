import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getMetricsPath, isMetricsEnabled, logMetric } from "../../src/obs/metrics.js";
import type { MetricEvent } from "../../src/obs/types.js";

function sampleEvent(overrides: Partial<MetricEvent> = {}): MetricEvent {
  return {
    ts: "2026-05-16T00:00:00.000Z",
    op: "ingest",
    model: "default",
    schema_hash: "deadbeef",
    tokens_in: 100,
    tokens_out: 50,
    latency_ms: 1234,
    status: "ok",
    retries: 0,
    ...overrides,
  };
}

let tmpDir: string;
let metricsPath: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-metrics-"));
  metricsPath = path.join(tmpDir, "metrics.jsonl");
  delete process.env["WIKI_METRICS_PATH"];
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
  delete process.env["WIKI_METRICS_PATH"];
});

describe("isMetricsEnabled / getMetricsPath", () => {
  it("env 未設定なら無効", () => {
    expect(isMetricsEnabled()).toBe(false);
    expect(getMetricsPath()).toBeUndefined();
  });

  it("空文字も無効扱い", () => {
    process.env["WIKI_METRICS_PATH"] = "  ";
    expect(isMetricsEnabled()).toBe(false);
  });

  it("env 設定時に絶対パスとして返る", () => {
    process.env["WIKI_METRICS_PATH"] = metricsPath;
    expect(isMetricsEnabled()).toBe(true);
    expect(getMetricsPath()).toBe(path.resolve(metricsPath));
  });
});

describe("logMetric — 無効時", () => {
  it("env 未設定なら fs.appendFile を一切呼ばない", async () => {
    const spy = vi.spyOn(fs, "appendFile");
    await logMetric(sampleEvent());
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("logMetric — 有効時", () => {
  beforeEach(() => {
    process.env["WIKI_METRICS_PATH"] = metricsPath;
  });

  it("1 行の JSON を append し改行で終わる", async () => {
    await logMetric(sampleEvent());
    const content = await fs.readFile(metricsPath, "utf-8");
    expect(content.endsWith("\n")).toBe(true);
    const lines = content.trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as MetricEvent;
    expect(parsed.op).toBe("ingest");
    expect(parsed.tokens_in).toBe(100);
  });

  it("連続呼出で複数行になり順序が保たれる", async () => {
    await logMetric(sampleEvent({ op: "ingest" }));
    await logMetric(sampleEvent({ op: "query" }));
    await logMetric(sampleEvent({ op: "lint" }));
    const content = await fs.readFile(metricsPath, "utf-8");
    const ops = content.trimEnd().split("\n").map((l) => (JSON.parse(l) as MetricEvent).op);
    expect(ops).toEqual(["ingest", "query", "lint"]);
  });

  it("tokens_in/out が null でも valid な JSON で書ける", async () => {
    await logMetric(sampleEvent({ tokens_in: null, tokens_out: null }));
    const content = await fs.readFile(metricsPath, "utf-8");
    const parsed = JSON.parse(content.trimEnd()) as MetricEvent;
    expect(parsed.tokens_in).toBeNull();
    expect(parsed.tokens_out).toBeNull();
  });

  it("error イベントは error_kind を含めて書ける", async () => {
    await logMetric(sampleEvent({
      status: "error",
      error_kind: "server",
      tokens_in: null,
      tokens_out: null,
    }));
    const content = await fs.readFile(metricsPath, "utf-8");
    const parsed = JSON.parse(content.trimEnd()) as MetricEvent;
    expect(parsed.status).toBe("error");
    expect(parsed.error_kind).toBe("server");
  });

  it("appendFile 失敗時に例外を伝搬せず warn を出す", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const appendSpy = vi.spyOn(fs, "appendFile").mockRejectedValueOnce(new Error("disk full"));
    await expect(logMetric(sampleEvent())).resolves.toBeUndefined();
    expect(appendSpy).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain("disk full");
  });
});
