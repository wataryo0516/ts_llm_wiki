import fs from "node:fs/promises";
import path from "node:path";
import type { MetricEvent } from "./types.js";

export function getMetricsPath(): string | undefined {
  const raw = process.env["WIKI_METRICS_PATH"];
  if (raw == null || raw.trim() === "") return undefined;
  return path.resolve(raw);
}

export function isMetricsEnabled(): boolean {
  return getMetricsPath() !== undefined;
}

function serialize(event: MetricEvent): string {
  // 改行が値に混じると jsonl が破壊されるため除去 (現状フィールドは全て安全な型だが保険)
  return JSON.stringify(event).replace(/\n/g, " ") + "\n";
}

// NOTE: 同一プロセス内の連続追記は安全 (1 イベント 200–500B、 POSIX append アトミック < PIPE_BUF=4KB)。
// 複数プロセスから同一ファイルへの並行追記は本実装では想定外。並行運用時はプロセス/PID 別パスに分けること。

export async function logMetric(event: MetricEvent): Promise<void> {
  const filePath = getMetricsPath();
  if (filePath === undefined) return;
  try {
    await fs.appendFile(filePath, serialize(event), "utf-8");
  } catch (err) {
    // 観測性が業務処理を壊さないこと: 失敗を warn で吸収
    // eslint-disable-next-line no-console
    console.warn(`[metrics] failed to append: ${String(err)}`);
  }
}
