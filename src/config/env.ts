import { z } from "zod";

const EnvSchema = z.object({
  LLAMA_BASE_URL: z.string().url().default("http://localhost:8080/v1"),
  LLAMA_TIMEOUT_MS: z.coerce.number().positive().default(60_000),
  LLAMA_INGEST_MAX_RAW_CHARS: z.coerce.number().positive().default(40_000),
  WIKI_METRICS_PATH: z.string().min(1).optional(),
  TAVILY_API_KEY: z.string().min(1).optional(),
  BRAVE_SEARCH_API_KEY: z.string().min(1).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  return EnvSchema.parse({
    LLAMA_BASE_URL: process.env["LLAMA_BASE_URL"],
    LLAMA_TIMEOUT_MS: process.env["LLAMA_TIMEOUT_MS"],
    LLAMA_INGEST_MAX_RAW_CHARS: process.env["LLAMA_INGEST_MAX_RAW_CHARS"],
    WIKI_METRICS_PATH: process.env["WIKI_METRICS_PATH"],
    TAVILY_API_KEY: process.env["TAVILY_API_KEY"],
    BRAVE_SEARCH_API_KEY: process.env["BRAVE_SEARCH_API_KEY"],
  });
}
