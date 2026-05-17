import type { LlmErrorKind } from "../llm/types.js";

export type OpName = "ingest" | "query" | "lint" | "research";

export interface MetricEvent {
  ts: string;
  op: OpName;
  model: string;
  schema_hash: string;
  tokens_in: number | null;
  tokens_out: number | null;
  latency_ms: number;
  status: "ok" | "error";
  error_kind?: LlmErrorKind;
  retries?: number;
}
