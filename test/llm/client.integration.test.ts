import { describe, it, expect } from "vitest";
import { chat } from "../../src/llm/client.js";

// SKIP_LLM=false の場合のみ実行（npm run test:llm 専用）
const skip = process.env["SKIP_LLM"] !== "false";

describe.skipIf(skip)("LLM integration (requires running llama-server)", () => {
  it("ping: hello に対してレスポンスが返る", async () => {
    const result = await chat([{ role: "user", content: "Reply with exactly: pong" }]);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  }, 120_000);
});
