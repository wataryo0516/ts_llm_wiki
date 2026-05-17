import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

vi.mock("../../src/llm/client.js", () => ({ chatWithUsage: vi.fn() }));
vi.mock("../../src/schema/loader.js", () => ({ loadSchemas: vi.fn() }));

import { chatWithUsage } from "../../src/llm/client.js";
import { loadSchemas } from "../../src/schema/loader.js";
import { runQuery, QueryError } from "../../src/ops/query.js";
import type { WikiRoots } from "../../src/wiki/paths.js";
import type { SchemaContent } from "../../src/schema/loader.js";

const rawChatMock = vi.mocked(chatWithUsage);
const wrapResult = (s: string) => ({ content: s, usage: null, model: "default", retries: 0 });
const mockChat = {
  mockResolvedValue: (s: string) => rawChatMock.mockResolvedValue(wrapResult(s)),
  mockResolvedValueOnce: (s: string) => rawChatMock.mockResolvedValueOnce(wrapResult(s)),
  mockClear: () => rawChatMock.mockClear(),
};
const mockLoadSchemas = vi.mocked(loadSchemas);

const FAKE_SCHEMAS: Readonly<SchemaContent> = Object.freeze({
  system: "# System\nYou are the wiki assistant.",
  ingest: "# Ingest",
  query: "# Query\nAnswer based on the wiki pages.",
  lint: "# Lint",
  augment: "# Augment",
  templates: Object.freeze({ entity: "# Entity", concept: "# Concept", synthesis: "# Synthesis" }),
  hash: "abc123",
});

function makeQueryJson(overrides?: {
  answer?: string;
  citations?: string[];
  confidence?: number;
}): string {
  return JSON.stringify({
    answer: overrides?.answer ?? "The answer to your question.",
    citations: overrides?.citations ?? ["[[entities/foo]]"],
    confidence: overrides?.confidence ?? 0.85,
  });
}

let tmpDir: string;
let roots: WikiRoots;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-query-"));
  roots = {
    wikiRoot: path.join(tmpDir, "wiki"),
    rawRoot: path.join(tmpDir, "raw"),
  };
  await fs.mkdir(roots.wikiRoot, { recursive: true });
  await fs.mkdir(roots.rawRoot, { recursive: true });

  await fs.writeFile(
    path.join(roots.wikiRoot, "index.md"),
    "---\ntitle: Index\nkind: index\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n<!-- AUTO-INDEX:START -->\n<!-- AUTO-INDEX:END -->\n",
    "utf-8",
  );

  await fs.writeFile(
    path.join(roots.wikiRoot, "log.md"),
    "---\ntitle: Log\nkind: log\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n<!-- AUTO-LOG:START -->\n<!-- AUTO-LOG:END -->\n",
    "utf-8",
  );

  mockLoadSchemas.mockResolvedValue(FAKE_SCHEMAS);
});

afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("runQuery — basic output", () => {
  it("Q1: returns answer, citations, and confidence from LLM", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ answer: "Test answer.", citations: ["[[entities/foo]]"], confidence: 0.9 }));
    const result = await runQuery({ question: "What is foo?", roots, date: "2026-05-16" });
    expect(result.answer).toBe("Test answer.");
    expect(result.citations).toEqual(["[[entities/foo]]"]);
    expect(result.confidence).toBe(0.9);
    expect(result.schemaHash).toBe("abc123");
  });

  it("Q2: strips markdown code fence from LLM response", async () => {
    const fenced = "```json\n" + makeQueryJson() + "\n```";
    mockChat.mockResolvedValue(fenced);
    const result = await runQuery({ question: "Anything?", roots, date: "2026-05-16" });
    expect(result.answer).toBe("The answer to your question.");
  });

  it("Q2b: strips plain code fence without json label", async () => {
    const fenced = "```\n" + makeQueryJson({ confidence: 0.75 }) + "\n```";
    mockChat.mockResolvedValue(fenced);
    const result = await runQuery({ question: "Anything?", roots, date: "2026-05-16" });
    expect(result.confidence).toBe(0.75);
  });

  it("Q10: empty wiki (no pages) still works", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.5 }));
    const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-query-empty-"));
    const emptyRoots: WikiRoots = {
      wikiRoot: path.join(emptyDir, "wiki"),
      rawRoot: path.join(emptyDir, "raw"),
    };
    await fs.mkdir(emptyRoots.wikiRoot, { recursive: true });
    await fs.mkdir(emptyRoots.rawRoot, { recursive: true });

    try {
      const result = await runQuery({ question: "Anything?", roots: emptyRoots, date: "2026-05-16" });
      expect(result.answer).toBeTruthy();
    } finally {
      await fs.rm(emptyDir, { recursive: true, force: true });
    }
  });
});

describe("runQuery — file-back disabled", () => {
  it("Q11: fileBack=false does not write any synthesis file", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.9 }));
    const result = await runQuery({ question: "What is foo?", fileBack: false, roots, date: "2026-05-16" });
    expect(result.savedTo).toBeUndefined();
    const synthDir = path.join(roots.wikiRoot, "syntheses");
    await expect(fs.readdir(synthDir)).rejects.toThrow();
  });
});

describe("runQuery — file-back enabled", () => {
  it("Q4: fileBack=true with confidence >= 0.7 writes synthesis page", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.85 }));
    const result = await runQuery({ question: "What is foo?", fileBack: true, roots, date: "2026-05-16" });
    expect(result.savedTo).toBeDefined();
    expect(result.savedTo).toMatch(/^wiki\/syntheses\//);
    const absPath = path.join(roots.wikiRoot, result.savedTo!.slice("wiki/".length));
    const text = await fs.readFile(absPath, "utf-8");
    expect(text).toContain("The answer to your question.");
  });

  it("Q5: fileBack=true with confidence < 0.7 does not write", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.6 }));
    const result = await runQuery({ question: "What is foo?", fileBack: true, roots, date: "2026-05-16" });
    expect(result.savedTo).toBeUndefined();
  });

  it("Q6: file-back triggers index rebuild", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.85 }));
    await runQuery({ question: "What is foo?", fileBack: true, roots, date: "2026-05-16" });
    const index = await fs.readFile(path.join(roots.wikiRoot, "index.md"), "utf-8");
    expect(index).toContain("<!-- AUTO-INDEX:START -->");
  });

  it("Q7: file-back appends an entry to log.md", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.85 }));
    await runQuery({ question: "What is foo?", fileBack: true, roots, date: "2026-05-16" });
    const log = await fs.readFile(path.join(roots.wikiRoot, "log.md"), "utf-8");
    expect(log).toContain("What is foo?");
  });

  it("Q9: slug is derived from the question", async () => {
    mockChat.mockResolvedValue(makeQueryJson({ confidence: 0.85 }));
    const result = await runQuery({ question: "What is the Entity Model?", fileBack: true, roots, date: "2026-05-16" });
    expect(result.savedTo).toContain("what-is-the-entity-model");
  });
});

describe("runQuery — error handling", () => {
  it("Q8: invalid JSON from LLM throws QueryError", async () => {
    mockChat.mockResolvedValue("not json at all");
    await expect(runQuery({ question: "Anything?", roots, date: "2026-05-16" })).rejects.toThrow(QueryError);
  });

  it("Q8b: zod validation failure (missing answer) throws QueryError", async () => {
    mockChat.mockResolvedValue(JSON.stringify({ citations: [], confidence: 0.5 }));
    await expect(runQuery({ question: "Anything?", roots, date: "2026-05-16" })).rejects.toThrow(QueryError);
  });
});
