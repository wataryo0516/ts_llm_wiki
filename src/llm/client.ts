import OpenAI, { APIConnectionError, APIError, APIUserAbortError } from "openai";
import { loadEnv, type Env } from "../config/env.js";
import { DEFAULT_SAMPLING, DEFAULT_SAMPLING_EXTRA } from "../config/sampling.js";
import { LlmError, type ChatOptions, type ChatResult, type ChatUsage, type Message } from "./types.js";

const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 10_000;

function backoff(attempt: number): number {
  return Math.min(BACKOFF_BASE_MS * Math.pow(2, attempt), BACKOFF_MAX_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractUsage(response: unknown): ChatUsage | null {
  if (typeof response !== "object" || response === null) return null;
  const usage = (response as { usage?: unknown }).usage;
  if (typeof usage !== "object" || usage === null) return null;
  const prompt = (usage as { prompt_tokens?: unknown }).prompt_tokens;
  const completion = (usage as { completion_tokens?: unknown }).completion_tokens;
  if (typeof prompt !== "number" || typeof completion !== "number") return null;
  return { prompt_tokens: prompt, completion_tokens: completion };
}

function extractModel(response: unknown, fallback: string): string {
  if (typeof response !== "object" || response === null) return fallback;
  const m = (response as { model?: unknown }).model;
  return typeof m === "string" && m.length > 0 ? m : fallback;
}

export async function chatWithUsage(
  messages: Message[],
  opts: ChatOptions = {},
): Promise<ChatResult> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    throw new LlmError("client", `Invalid environment configuration: ${String(err)}`, err);
  }

  // maxRetries:0 — SDK の組み込みリトライを無効化し、以下のループで制御する
  const client = new OpenAI({ baseURL: env.LLAMA_BASE_URL, apiKey: "local", maxRetries: 0 });

  const {
    model = "default",
    timeoutMs = env.LLAMA_TIMEOUT_MS,
    signal,
    temperature,
    top_p,
    presence_penalty,
    top_k,
    min_p,
    repetition_penalty,
    disableThinking,
  } = opts;

  // fullBody に 6 つのサンプリング値を全て含める。
  // stream:false で非ストリーミング型に確定させ、RequestOptions.body に渡すことで
  // llama.cpp 拡張フィールド（top_k/min_p/repetition_penalty）を HTTP ボディに含める。
  // options.body が create() の第1引数を上書きする SDK 仕様（buildBody の実装）を利用。
  // disableThinking=true のときのみ chat_template_kwargs を含める。Qwen3.5 thinking モデルの
  // <think>...</think> 生成を抑止し、空 content (finish_reason=length) を回避するため。
  // 既定（未指定/false）では含めず、query/research 経路の thinking を維持する。
  const fullBody = {
    model,
    messages,
    stream: false as const,
    temperature: temperature ?? DEFAULT_SAMPLING.temperature,
    top_p: top_p ?? DEFAULT_SAMPLING.top_p,
    presence_penalty: presence_penalty ?? DEFAULT_SAMPLING.presence_penalty,
    top_k: top_k ?? DEFAULT_SAMPLING_EXTRA.top_k,
    min_p: min_p ?? DEFAULT_SAMPLING_EXTRA.min_p,
    repetition_penalty: repetition_penalty ?? DEFAULT_SAMPLING_EXTRA.repetition_penalty,
    ...(disableThinking === true ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  };

  let lastError: LlmError | undefined;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await client.chat.completions.create(fullBody, {
        timeout: timeoutMs,
        signal,
        body: fullBody,
      });

      const content = response.choices[0]?.message?.content;
      if (content == null || content.trim() === "") {
        const finishReason = response.choices[0]?.finish_reason;
        const usage = extractUsage(response);
        const reasoning = (response.choices[0]?.message as { reasoning_content?: unknown } | undefined)
          ?.reasoning_content;
        const parts: string[] = [];
        if (finishReason != null) parts.push(`finish_reason=${finishReason}`);
        if (usage != null) {
          parts.push(`prompt_tokens=${usage.prompt_tokens}`);
          parts.push(`completion_tokens=${usage.completion_tokens}`);
        }
        if (typeof reasoning === "string") {
          parts.push(`reasoning_content_length=${reasoning.length}`);
        }
        const suffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
        throw new LlmError("parse", `Empty content in LLM response${suffix}`);
      }
      return {
        content,
        usage: extractUsage(response),
        model: extractModel(response, model),
        retries: attempt,
      };
    } catch (err) {
      if (err instanceof LlmError) throw err;

      if (err instanceof APIUserAbortError) {
        throw new LlmError("network", "Request aborted by caller", err);
      }

      if (err instanceof APIConnectionError) {
        lastError = new LlmError("network", `Connection failed: ${String(err)}`, err);
        if (attempt < MAX_RETRIES - 1) await sleep(backoff(attempt));
        continue;
      }

      if (err instanceof APIError) {
        const kind = (err.status ?? 0) >= 500 ? "server" : "client";
        lastError = new LlmError(kind, `HTTP ${err.status}: ${err.message}`, err);
        if ((err.status ?? 0) >= 500 && attempt < MAX_RETRIES - 1) {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastError;
      }

      throw new LlmError("network", `Unexpected error: ${String(err)}`, err);
    }
  }

  throw lastError ?? new LlmError("network", "Max retries exceeded");
}

export async function chat(messages: Message[], opts: ChatOptions = {}): Promise<string> {
  const result = await chatWithUsage(messages, opts);
  return result.content;
}
