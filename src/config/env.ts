import { z } from "zod";

const EnvSchema = z.object({
  LLAMA_BASE_URL: z.string().url().default("http://localhost:8080/v1"),
  LLAMA_TIMEOUT_MS: z.coerce.number().positive().default(60_000),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  return EnvSchema.parse({
    LLAMA_BASE_URL: process.env["LLAMA_BASE_URL"],
    LLAMA_TIMEOUT_MS: process.env["LLAMA_TIMEOUT_MS"],
  });
}
