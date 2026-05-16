import { describe, it, expect, vi } from "vitest";
import path from "node:path";
import {
  buildToolHandlers,
  IngestInputSchema,
  QueryInputSchema,
  LintInputSchema,
} from "../../src/mcp/tools.js";
import { IngestError } from "../../src/ops/ingest.js";

describe("Input schemas", () => {
  it("IngestInputSchema: apply defaults to false", () => {
    const r = IngestInputSchema.parse({ rawPath: "raw/a.md" });
    expect(r.apply).toBe(false);
  });

  it("IngestInputSchema: apply=true は反映", () => {
    const r = IngestInputSchema.parse({ rawPath: "raw/a.md", apply: true });
    expect(r.apply).toBe(true);
  });

  it("IngestInputSchema: 空の rawPath で reject", () => {
    expect(() => IngestInputSchema.parse({ rawPath: "" })).toThrow();
  });

  it("QueryInputSchema: fileBack defaults to false", () => {
    const r = QueryInputSchema.parse({ question: "q?" });
    expect(r.fileBack).toBe(false);
  });

  it("LintInputSchema: strict defaults to false", () => {
    const r = LintInputSchema.parse({});
    expect(r.strict).toBe(false);
  });
});

describe("buildToolHandlers", () => {
  it("3 つのツールを返し、名前は wiki.{ingest|query|lint}", () => {
    const tools = buildToolHandlers();
    expect(tools.ingest.name).toBe("wiki.ingest");
    expect(tools.query.name).toBe("wiki.query");
    expect(tools.lint.name).toBe("wiki.lint");
    expect(tools.all).toHaveLength(3);
  });

  it("ingest.handler は apply=false で runIngest を呼ぶ (apply 未指定時)", async () => {
    const mockIngest = vi.fn().mockResolvedValue({
      plan: { pages: [{ action: "create", path: "wiki/x.md", title: "X" }], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: "h",
    });
    const tools = buildToolHandlers({ runIngest: mockIngest });
    const parsed = IngestInputSchema.parse({ rawPath: "raw/x.md" });
    const result = await tools.ingest.handler(parsed);
    expect(mockIngest).toHaveBeenCalledOnce();
    expect(mockIngest.mock.calls[0]![0].apply).toBe(false);
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('"dryRun": true');
  });

  it("ingest.handler は apply=true を runIngest に渡す", async () => {
    const mockIngest = vi.fn().mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: ["wiki/x.md"],
      contradictions: [],
      schemaHash: "h",
    });
    const tools = buildToolHandlers({ runIngest: mockIngest });
    const parsed = IngestInputSchema.parse({ rawPath: "raw/x.md", apply: true });
    const result = await tools.ingest.handler(parsed);
    expect(mockIngest.mock.calls[0]![0].apply).toBe(true);
    expect(result.content[0]!.text).toContain('"dryRun": false');
  });

  it("rawPath は path.resolve で絶対パス化される", async () => {
    const mockIngest = vi.fn().mockResolvedValue({
      plan: { pages: [], contradictions: [] },
      written: [],
      contradictions: [],
      schemaHash: "h",
    });
    const tools = buildToolHandlers({ runIngest: mockIngest });
    const parsed = IngestInputSchema.parse({ rawPath: "raw/x.md" });
    await tools.ingest.handler(parsed);
    expect(mockIngest.mock.calls[0]![0].rawPath).toBe(path.resolve("raw/x.md"));
  });

  it("query.handler は runQuery を呼び結果を JSON で返す", async () => {
    const mockQuery = vi.fn().mockResolvedValue({
      answer: "A",
      citations: ["[[entities/foo]]"],
      confidence: 0.9,
      schemaHash: "h",
    });
    const tools = buildToolHandlers({ runQuery: mockQuery });
    const parsed = QueryInputSchema.parse({ question: "What is X?" });
    const result = await tools.query.handler(parsed);
    expect(mockQuery).toHaveBeenCalledOnce();
    const payload = JSON.parse(result.content[0]!.text);
    expect(payload.answer).toBe("A");
    expect(payload.confidence).toBe(0.9);
  });

  it("lint.handler は runLint を呼び report を JSON で返す", async () => {
    const mockLint = vi.fn().mockResolvedValue({
      report: { orphaned: [], missing_concepts: [], contradictions: [], unsourced_syntheses: [] },
      reportPath: "wiki/_lint-report.md",
      schemaHash: "h",
    });
    const tools = buildToolHandlers({ runLint: mockLint });
    const parsed = LintInputSchema.parse({});
    const result = await tools.lint.handler(parsed);
    expect(mockLint).toHaveBeenCalledOnce();
    const payload = JSON.parse(result.content[0]!.text);
    expect(payload.reportPath).toBe("wiki/_lint-report.md");
  });

  it("ops エラーは isError:true の content にマッピングされる", async () => {
    const mockIngest = vi.fn().mockRejectedValue(new IngestError("boom"));
    const tools = buildToolHandlers({ runIngest: mockIngest });
    const result = await tools.ingest.handler(IngestInputSchema.parse({ rawPath: "raw/x.md" }));
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("IngestError");
    expect(result.content[0]!.text).toContain("boom");
  });

  it("各ツールの jsonSchema が type:object を含む", () => {
    const tools = buildToolHandlers();
    expect(tools.ingest.jsonSchema["type"]).toBe("object");
    expect(tools.query.jsonSchema["type"]).toBe("object");
    expect(tools.lint.jsonSchema["type"]).toBe("object");
    const ingestProps = (tools.ingest.jsonSchema as { properties: Record<string, unknown> }).properties;
    expect(ingestProps).toHaveProperty("rawPath");
    expect(ingestProps).toHaveProperty("apply");
  });
});
