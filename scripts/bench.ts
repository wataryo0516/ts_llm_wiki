/**
 * scripts/bench.ts — メトリクス jsonl の集計 (p50/p95/失敗率/トークン/秒)
 *
 * 使い方:
 *   npm run bench -- --mode jsonl --metrics-path .wiki-metrics.jsonl
 *
 * 出力例 (op ごとに 1 行):
 *   op=ingest n=5 ok=5 err=0 p50=2143ms p95=3801ms tokens/s_in=412 tokens/s_out=78
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { MetricEvent, OpName } from "../src/obs/types.js";

export interface BenchStatsForOp {
  op: OpName;
  n: number;
  ok: number;
  err: number;
  errorRate: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  meanTokensIn: number | null;
  meanTokensOut: number | null;
  tokensPerSecondIn: number | null;
  tokensPerSecondOut: number | null;
}

export interface BenchReport {
  totalEvents: number;
  byOp: BenchStatsForOp[];
}

export function quantile(values: number[], q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

function mean(values: number[]): number | null {
  const vs = values.filter((v) => Number.isFinite(v));
  if (vs.length === 0) return null;
  return vs.reduce((a, b) => a + b, 0) / vs.length;
}

function computeStatsForOp(op: OpName, events: MetricEvent[]): BenchStatsForOp {
  const oks = events.filter((e) => e.status === "ok");
  const errs = events.filter((e) => e.status === "error");
  const latencies = events.map((e) => e.latency_ms);
  const tokensIn = oks
    .map((e) => e.tokens_in)
    .filter((v): v is number => typeof v === "number");
  const tokensOut = oks
    .map((e) => e.tokens_out)
    .filter((v): v is number => typeof v === "number");

  const totalLatencyMs = oks.reduce((s, e) => s + e.latency_ms, 0);
  const sumTokensIn = tokensIn.reduce((a, b) => a + b, 0);
  const sumTokensOut = tokensOut.reduce((a, b) => a + b, 0);

  return {
    op,
    n: events.length,
    ok: oks.length,
    err: errs.length,
    errorRate: events.length === 0 ? 0 : errs.length / events.length,
    p50LatencyMs: quantile(latencies, 0.5),
    p95LatencyMs: quantile(latencies, 0.95),
    meanTokensIn: mean(tokensIn),
    meanTokensOut: mean(tokensOut),
    tokensPerSecondIn:
      totalLatencyMs > 0 && tokensIn.length > 0 ? sumTokensIn / (totalLatencyMs / 1000) : null,
    tokensPerSecondOut:
      totalLatencyMs > 0 && tokensOut.length > 0 ? sumTokensOut / (totalLatencyMs / 1000) : null,
  };
}

export function computeStats(events: MetricEvent[]): BenchReport {
  const ops: OpName[] = ["ingest", "query", "lint"];
  const byOp: BenchStatsForOp[] = [];
  for (const op of ops) {
    const subset = events.filter((e) => e.op === op);
    if (subset.length > 0) byOp.push(computeStatsForOp(op, subset));
  }
  return { totalEvents: events.length, byOp };
}

export async function readJsonl(filePath: string): Promise<MetricEvent[]> {
  const raw = await fs.readFile(filePath, "utf-8");
  const lines = raw.split("\n").filter((l) => l.trim().length > 0);
  const events: MetricEvent[] = [];
  for (const [i, line] of lines.entries()) {
    try {
      events.push(JSON.parse(line) as MetricEvent);
    } catch (err) {
      process.stderr.write(`[bench] skipping malformed line ${i + 1}: ${String(err)}\n`);
    }
  }
  return events;
}

export function formatStats(report: BenchReport): string {
  if (report.totalEvents === 0) return "(no events)\n";
  const fmt = (n: number | null, unit = ""): string =>
    n == null ? "n/a" : `${n.toFixed(unit === "ms" ? 0 : 1)}${unit}`;
  const lines: string[] = [];
  for (const s of report.byOp) {
    lines.push(
      [
        `op=${s.op}`,
        `n=${s.n}`,
        `ok=${s.ok}`,
        `err=${s.err}`,
        `err_rate=${(s.errorRate * 100).toFixed(1)}%`,
        `p50=${fmt(s.p50LatencyMs, "ms")}`,
        `p95=${fmt(s.p95LatencyMs, "ms")}`,
        `tok_in/s=${fmt(s.tokensPerSecondIn)}`,
        `tok_out/s=${fmt(s.tokensPerSecondOut)}`,
      ].join(" "),
    );
  }
  return lines.join("\n") + "\n";
}

interface BenchArgs {
  mode: "jsonl";
  metricsPath: string;
}

function parseArgs(argv: string[]): BenchArgs {
  let mode: "jsonl" = "jsonl";
  let metricsPath: string | undefined = process.env["WIKI_METRICS_PATH"];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode") {
      const v = argv[++i];
      if (v !== "jsonl") {
        throw new Error(`Unsupported --mode: ${v} (only 'jsonl' is supported in this version)`);
      }
      mode = v;
    } else if (a === "--metrics-path") {
      metricsPath = argv[++i];
    }
  }
  if (!metricsPath) {
    throw new Error(
      "Missing metrics path. Provide --metrics-path <file> or set WIKI_METRICS_PATH.",
    );
  }
  return { mode, metricsPath: path.resolve(metricsPath) };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const events = await readJsonl(args.metricsPath);
  const report = computeStats(events);
  process.stdout.write(formatStats(report));
}

// 直接実行時のみ main() を呼ぶ (テストからの import 時には呼ばない)
const isDirectRun =
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
  (process.argv[1] ?? "").endsWith("bench.ts");
if (isDirectRun) {
  main().catch((err) => {
    process.stderr.write(`bench failed: ${String(err)}\n`);
    process.exit(1);
  });
}
