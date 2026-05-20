export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  top_p?: number;
  presence_penalty?: number;
  top_k?: number;
  min_p?: number;
  repetition_penalty?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  disableThinking?: boolean;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface ChatResult {
  content: string;
  usage: ChatUsage | null;
  model: string;
  retries: number;
}

export type LlmErrorKind = "network" | "client" | "server" | "parse";

export class LlmError extends Error {
  constructor(
    public readonly kind: LlmErrorKind,
    message: string,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "LlmError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
