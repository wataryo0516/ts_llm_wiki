import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// default export (OpenAI クラス) のみモック。エラークラスは実物を保持する
vi.mock("openai", async (importOriginal) => {
  const original = await importOriginal<typeof import("openai")>();
  return { ...original, default: vi.fn() };
});

import OpenAI, {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  BadRequestError,
  InternalServerError,
} from "openai";
import { chat, chatWithUsage } from "../../src/llm/client.js";
import { LlmError } from "../../src/llm/types.js";
import { DEFAULT_SAMPLING, DEFAULT_SAMPLING_EXTRA } from "../../src/config/sampling.js";

function makeOkResponse(content: string) {
  return { choices: [{ message: { content } }] };
}

function setupMockCreate(impl: () => Promise<unknown>) {
  const mockCreate = vi.fn(impl);
  vi.mocked(OpenAI).mockImplementation(
    () => ({ chat: { completions: { create: mockCreate } } }) as unknown as OpenAI
  );
  return mockCreate;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env["LLAMA_BASE_URL"];
  delete process.env["LLAMA_TIMEOUT_MS"];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("chat — デフォルトサンプリング値", () => {
  it("6つのサンプリング値が全てリクエストに含まれる", async () => {
    const mockCreate = setupMockCreate(async () => makeOkResponse("hello"));

    await chat([{ role: "user", content: "hi" }]);

    expect(mockCreate).toHaveBeenCalledOnce();
    const [, requestOptions] = mockCreate.mock.calls[0]!;
    const body = (requestOptions as { body: Record<string, unknown> }).body;

    // OpenAI 標準フィールド
    expect(body["temperature"]).toBe(DEFAULT_SAMPLING.temperature);
    expect(body["top_p"]).toBe(DEFAULT_SAMPLING.top_p);
    expect(body["presence_penalty"]).toBe(DEFAULT_SAMPLING.presence_penalty);
    // llama.cpp 拡張フィールド
    expect(body["top_k"]).toBe(DEFAULT_SAMPLING_EXTRA.top_k);
    expect(body["min_p"]).toBe(DEFAULT_SAMPLING_EXTRA.min_p);
    expect(body["repetition_penalty"]).toBe(DEFAULT_SAMPLING_EXTRA.repetition_penalty);
  });

  it("opts で指定した値がデフォルトを上書きする", async () => {
    const mockCreate = setupMockCreate(async () => makeOkResponse("ok"));

    await chat([{ role: "user", content: "hi" }], {
      temperature: 0.5,
      top_k: 50,
      repetition_penalty: 1.2,
    });

    const [, requestOptions] = mockCreate.mock.calls[0]!;
    const body = (requestOptions as { body: Record<string, unknown> }).body;

    expect(body["temperature"]).toBe(0.5);
    expect(body["top_k"]).toBe(50);
    expect(body["repetition_penalty"]).toBe(1.2);
    // 上書きしていない値はデフォルトのまま
    expect(body["top_p"]).toBe(DEFAULT_SAMPLING.top_p);
    expect(body["min_p"]).toBe(DEFAULT_SAMPLING_EXTRA.min_p);
  });

  it("disableThinking=true のとき chat_template_kwargs が body に含まれる", async () => {
    const mockCreate = setupMockCreate(async () => makeOkResponse("ok"));

    await chat([{ role: "user", content: "hi" }], { disableThinking: true });

    const [, requestOptions] = mockCreate.mock.calls[0]!;
    const body = (requestOptions as { body: Record<string, unknown> }).body;

    expect(body["chat_template_kwargs"]).toEqual({ enable_thinking: false });
  });

  it("disableThinking 未指定では chat_template_kwargs が含まれない", async () => {
    const mockCreate = setupMockCreate(async () => makeOkResponse("ok"));

    await chat([{ role: "user", content: "hi" }]);

    const [, requestOptions] = mockCreate.mock.calls[0]!;
    const body = (requestOptions as { body: Record<string, unknown> }).body;

    expect(body["chat_template_kwargs"]).toBeUndefined();
  });
});

describe("chat — 正常レスポンス", () => {
  it("content 文字列を返す", async () => {
    setupMockCreate(async () => makeOkResponse("世界よ、こんにちは"));

    const result = await chat([{ role: "user", content: "hello" }]);
    expect(result).toBe("世界よ、こんにちは");
  });

  it("content が null のとき LlmError('parse') を throw する", async () => {
    setupMockCreate(async () => ({ choices: [{ message: { content: null } }] }));

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "parse",
      name: "LlmError",
    });
  });

  it("空 content 時のエラーメッセージに diagnostic 情報が含まれる", async () => {
    setupMockCreate(async () => ({
      choices: [
        {
          message: { content: "", reasoning_content: "thinking...".repeat(100) },
          finish_reason: "length",
        },
      ],
      usage: { prompt_tokens: 3984, completion_tokens: 4208 },
    }));

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "parse",
      name: "LlmError",
      message: expect.stringMatching(
        /finish_reason=length.*prompt_tokens=3984.*completion_tokens=4208.*reasoning_content_length=/,
      ),
    });
  });
});

describe("chat — エラー分類とリトライ", () => {
  it("4xx は即 LlmError('client') を throw する（リトライなし）", async () => {
    const err = new BadRequestError(400, { message: "Bad Request" }, "Bad Request", undefined);
    const mockCreate = setupMockCreate(async () => {
      throw err;
    });

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "client",
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("5xx は最大3回リトライ後 LlmError('server') を throw する", async () => {
    const err = new InternalServerError(500, { message: "Server Error" }, "Server Error", undefined);
    const mockCreate = vi.fn(async () => {
      throw err;
    });
    vi.mocked(OpenAI).mockImplementation(
      () => ({ chat: { completions: { create: mockCreate } } }) as unknown as OpenAI
    );

    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      (fn as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "server",
    });
    expect(mockCreate).toHaveBeenCalledTimes(3);
  });

  it("ネットワークエラーは最大3回リトライ後 LlmError('network') を throw する", async () => {
    const err = new APIConnectionError({ message: "ECONNREFUSED" });
    const mockCreate = vi.fn(async () => {
      throw err;
    });
    vi.mocked(OpenAI).mockImplementation(
      () => ({ chat: { completions: { create: mockCreate } } }) as unknown as OpenAI
    );

    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      (fn as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "network",
    });
    expect(mockCreate).toHaveBeenCalledTimes(3);
  });

  it("2回目の呼び出しで成功した場合は値を返す", async () => {
    const err = new InternalServerError(503, { message: "Service Unavailable" }, "Service Unavailable", undefined);
    let callCount = 0;
    const mockCreate = vi.fn(async () => {
      callCount++;
      if (callCount === 1) throw err;
      return makeOkResponse("retry ok");
    });
    vi.mocked(OpenAI).mockImplementation(
      () => ({ chat: { completions: { create: mockCreate } } }) as unknown as OpenAI
    );

    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      (fn as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    const result = await chat([{ role: "user", content: "hi" }]);
    expect(result).toBe("retry ok");
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });
});

describe("LlmError", () => {
  it("instanceof LlmError で検出できる", () => {
    const e = new LlmError("parse", "test");
    expect(e).toBeInstanceOf(LlmError);
    expect(e).toBeInstanceOf(Error);
    expect(e.kind).toBe("parse");
    expect(e.name).toBe("LlmError");
  });

  it("APIError / APIConnectionError は openai から import できる", () => {
    const apiErr = new APIError(404, { message: "Not Found" }, "Not Found", undefined);
    const connErr = new APIConnectionError({ message: "refused" });
    expect(apiErr).toBeInstanceOf(APIError);
    expect(connErr).toBeInstanceOf(APIConnectionError);
  });
});

describe("chatWithUsage — usage / model / retries", () => {
  it("usage と model を含む ChatResult を返す", async () => {
    setupMockCreate(async () => ({
      choices: [{ message: { content: "ok" } }],
      usage: { prompt_tokens: 42, completion_tokens: 7 },
      model: "qwen3.5-9b-q4_k_m",
    }));

    const result = await chatWithUsage([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("ok");
    expect(result.usage).toEqual({ prompt_tokens: 42, completion_tokens: 7 });
    expect(result.model).toBe("qwen3.5-9b-q4_k_m");
    expect(result.retries).toBe(0);
  });

  it("usage 欠落時は null を返す", async () => {
    setupMockCreate(async () => ({ choices: [{ message: { content: "ok" } }] }));

    const result = await chatWithUsage([{ role: "user", content: "hi" }]);
    expect(result.usage).toBeNull();
    expect(result.model).toBe("default");
  });

  it("リトライ後成功時の retries が試行失敗回数と一致する", async () => {
    const err = new InternalServerError(503, { message: "Unavailable" }, "Unavailable", undefined);
    let count = 0;
    const mockCreate = vi.fn(async () => {
      count++;
      if (count < 2) throw err;
      return makeOkResponse("retry ok");
    });
    vi.mocked(OpenAI).mockImplementation(
      () => ({ chat: { completions: { create: mockCreate } } }) as unknown as OpenAI
    );
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      (fn as () => void)();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    const result = await chatWithUsage([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("retry ok");
    expect(result.retries).toBe(1);
  });
});

describe("chat — AbortSignal", () => {
  it("APIUserAbortError は LlmError('network') を throw する", async () => {
    const err = new APIUserAbortError();
    const mockCreate = setupMockCreate(async () => {
      throw err;
    });

    await expect(chat([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "network",
      message: expect.stringContaining("aborted"),
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
});
