import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { loadSchemas } from "../../src/schema/loader.js";
import {
  IngestPlanSchema,
  QueryResultSchema,
  LintReportSchema,
} from "../../src/schema/contracts.js";

async function makeSchemaDir(tmpDir: string): Promise<string> {
  const dir = path.join(tmpDir, "schema");
  const templateDir = path.join(dir, "page-templates");
  await fs.mkdir(templateDir, { recursive: true });
  await fs.writeFile(path.join(dir, "system.md"), "# System\ncontent.", "utf-8");
  await fs.writeFile(path.join(dir, "ingest.md"), "# Ingest\ncontent.", "utf-8");
  await fs.writeFile(path.join(dir, "query.md"), "# Query\ncontent.", "utf-8");
  await fs.writeFile(path.join(dir, "lint.md"), "# Lint\ncontent.", "utf-8");
  await fs.writeFile(path.join(dir, "augment.md"), "# Augment\ncontent.", "utf-8");
  await fs.writeFile(path.join(templateDir, "entity.md"), "# Entity\ncontent.", "utf-8");
  await fs.writeFile(path.join(templateDir, "concept.md"), "# Concept\ncontent.", "utf-8");
  await fs.writeFile(path.join(templateDir, "synthesis.md"), "# Synthesis\ncontent.", "utf-8");
  return dir;
}

describe("loadSchemas — real schema/ directory", () => {
  it("all schema files exist and are non-empty", async () => {
    const schemas = await loadSchemas();
    expect(schemas.system.length).toBeGreaterThan(0);
    expect(schemas.ingest.length).toBeGreaterThan(0);
    expect(schemas.query.length).toBeGreaterThan(0);
    expect(schemas.lint.length).toBeGreaterThan(0);
    expect(schemas.augment.length).toBeGreaterThan(0);
    expect(schemas.templates.entity.length).toBeGreaterThan(0);
    expect(schemas.templates.concept.length).toBeGreaterThan(0);
    expect(schemas.templates.synthesis.length).toBeGreaterThan(0);
  });

  it("hash is a 64-character hex string", async () => {
    const schemas = await loadSchemas();
    expect(schemas.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("hash is stable across multiple loadSchemas calls", async () => {
    const [a, b] = await Promise.all([loadSchemas(), loadSchemas()]);
    expect(a.hash).toBe(b.hash);
  });

  it("returned object is frozen (immutable)", async () => {
    const schemas = await loadSchemas();
    expect(Object.isFrozen(schemas)).toBe(true);
    expect(Object.isFrozen(schemas.templates)).toBe(true);
  });
});

describe("loadSchemas — temp directory isolation", () => {
  let tmpDir: string;
  let schemaDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-schema-"));
    schemaDir = await makeSchemaDir(tmpDir);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("accepts a custom schemaDir and reads files from it", async () => {
    const schemas = await loadSchemas(schemaDir);
    expect(schemas.system).toContain("# System");
    expect(schemas.templates.entity).toContain("# Entity");
  });

  it("hash changes when a file content changes", async () => {
    const schemas1 = await loadSchemas(schemaDir);
    await fs.writeFile(path.join(schemaDir, "system.md"), "# System\nmodified.", "utf-8");
    const schemas2 = await loadSchemas(schemaDir);
    expect(schemas1.hash).not.toBe(schemas2.hash);
  });

  it("throws when a required file is missing", async () => {
    await fs.rm(path.join(schemaDir, "system.md"));
    await expect(loadSchemas(schemaDir)).rejects.toThrow();
  });
});

const validPage = {
  path: "wiki/entities/qwen-model.md",
  action: "create" as const,
  title: "Qwen Model",
  kind: "entity" as const,
  summary: "A language model by Alibaba.",
  content: "# Qwen\n\nContent.",
  sources: ["[[raw/source]]"],
  tags: ["llm"],
};

describe("IngestPlanSchema", () => {
  it("accepts a valid ingest plan", () => {
    const result = IngestPlanSchema.safeParse({ pages: [validPage], contradictions: [] });
    expect(result.success).toBe(true);
  });

  it("accepts an empty pages array", () => {
    const result = IngestPlanSchema.safeParse({ pages: [], contradictions: [] });
    expect(result.success).toBe(true);
  });

  it("accepts optional fields absent", () => {
    const pageWithoutOptionals = {
      path: validPage.path,
      action: validPage.action,
      title: validPage.title,
      kind: validPage.kind,
      summary: validPage.summary,
      content: validPage.content,
    };
    const result = IngestPlanSchema.safeParse({ pages: [pageWithoutOptionals], contradictions: [] });
    expect(result.success).toBe(true);
  });

  it("rejects when path does not start with wiki/", () => {
    const bad = { ...validPage, path: "raw/entity.md" };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects invalid action value", () => {
    const bad = { ...validPage, action: "delete" as never };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects invalid kind value", () => {
    const bad = { ...validPage, kind: "index" as never };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects path with traversal segments", () => {
    const bad = { ...validPage, path: "wiki/../raw/secret.md" };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects empty content string", () => {
    const bad = { ...validPage, content: "" };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects empty summary string", () => {
    const bad = { ...validPage, summary: "" };
    const result = IngestPlanSchema.safeParse({ pages: [bad], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects missing required field (title)", () => {
    const noTitle = {
      path: validPage.path,
      action: validPage.action,
      kind: validPage.kind,
      summary: validPage.summary,
      content: validPage.content,
    };
    const result = IngestPlanSchema.safeParse({ pages: [noTitle], contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("rejects >20 pages (hard limit)", () => {
    const pages = Array.from({ length: 21 }, (_, i) => ({
      ...validPage,
      path: `wiki/entities/entity-${i}.md`,
      title: `Entity ${i}`,
    }));
    const result = IngestPlanSchema.safeParse({ pages, contradictions: [] });
    expect(result.success).toBe(false);
  });

  it("accepts exactly 20 pages (boundary)", () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({
      ...validPage,
      path: `wiki/entities/entity-${i}.md`,
      title: `Entity ${i}`,
    }));
    const result = IngestPlanSchema.safeParse({ pages, contradictions: [] });
    expect(result.success).toBe(true);
  });
});

describe("QueryResultSchema", () => {
  it("accepts a valid query result", () => {
    const result = QueryResultSchema.safeParse({
      answer: "The answer is [[wiki/entities/qwen-model]].",
      citations: ["[[wiki/entities/qwen-model]]"],
      confidence: 0.85,
    });
    expect(result.success).toBe(true);
  });

  it("accepts confidence of 0.0 (minimum)", () => {
    const result = QueryResultSchema.safeParse({ answer: "Unknown.", citations: [], confidence: 0.0 });
    expect(result.success).toBe(true);
  });

  it("accepts confidence of 1.0 (maximum)", () => {
    const result = QueryResultSchema.safeParse({ answer: "Certain.", citations: [], confidence: 1.0 });
    expect(result.success).toBe(true);
  });

  it("rejects confidence below 0", () => {
    const result = QueryResultSchema.safeParse({ answer: "x", citations: [], confidence: -0.1 });
    expect(result.success).toBe(false);
  });

  it("rejects confidence above 1", () => {
    const result = QueryResultSchema.safeParse({ answer: "x", citations: [], confidence: 1.1 });
    expect(result.success).toBe(false);
  });

  it("rejects empty answer string", () => {
    const result = QueryResultSchema.safeParse({ answer: "", citations: [], confidence: 0.5 });
    expect(result.success).toBe(false);
  });
});

describe("LintReportSchema", () => {
  it("accepts a clean report (all empty arrays)", () => {
    const result = LintReportSchema.safeParse({
      orphaned: [],
      missing_concepts: [],
      contradictions: [],
      unsourced_syntheses: [],
    });
    expect(result.success).toBe(true);
  });

  it("accepts a report with entries in every array", () => {
    const result = LintReportSchema.safeParse({
      orphaned: ["wiki/entities/orphan.md"],
      missing_concepts: ["attention mechanism"],
      contradictions: ["Entity A vs Entity B on parameter count"],
      unsourced_syntheses: ["wiki/syntheses/unsourced.md"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a missing required key (orphaned)", () => {
    const result = LintReportSchema.safeParse({
      missing_concepts: [],
      contradictions: [],
      unsourced_syntheses: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-string entries in orphaned array", () => {
    const result = LintReportSchema.safeParse({
      orphaned: [123],
      missing_concepts: [],
      contradictions: [],
      unsourced_syntheses: [],
    });
    expect(result.success).toBe(false);
  });
});
