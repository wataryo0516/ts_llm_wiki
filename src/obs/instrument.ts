import { chatWithUsage } from "../llm/client.js";
import { LlmError, type ChatOptions, type ChatResult, type Message } from "../llm/types.js";
import { logMetric } from "./metrics.js";
import type { OpName } from "./types.js";

export interface InstrumentChatContext {
  op: OpName;
  schemaHash: string;
}

const FALLBACK_MODEL = "default";

/**
 * `chatWithUsage` を呼びつつ、成功・失敗双方で `logMetric` を行う共通ラッパ。
 * env 未設定なら logMetric は no-op なので、本番外でも安全。
 */
export async function instrumentChat(
  ctx: InstrumentChatContext,
  messages: Message[],
  opts?: ChatOptions,
): Promise<ChatResult> {
  const startedAt = Date.now();
  try {
    const result = await chatWithUsage(messages, opts);
    await logMetric({
      ts: new Date().toISOString(),
      op: ctx.op,
      model: result.model,
      schema_hash: ctx.schemaHash,
      tokens_in: result.usage?.prompt_tokens ?? null,
      tokens_out: result.usage?.completion_tokens ?? null,
      latency_ms: Date.now() - startedAt,
      status: "ok",
      retries: result.retries,
    });
    return result;
  } catch (err) {
    await logMetric({
      ts: new Date().toISOString(),
      op: ctx.op,
      model: FALLBACK_MODEL,
      schema_hash: ctx.schemaHash,
      tokens_in: null,
      tokens_out: null,
      latency_ms: Date.now() - startedAt,
      status: "error",
      ...(err instanceof LlmError ? { error_kind: err.kind } : {}),
    });
    throw err;
  }
}
