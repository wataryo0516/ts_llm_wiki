import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

vi.mock("../../src/llm/client.js", () => ({ chatWithUsage: vi.fn() }));
vi.mock("../../src/schema/loader.js", () => ({ loadSchemas: vi.fn() }));

import { chatWithUsage } from "../../src/llm/client.js";
import { loadSchemas } from "../../src/schema/loader.js";
import { runLint, LintError } from "../../src/ops/lint.js";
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
  query: "# Query",
  lint: "# Lint\nAnalyze the wiki for issues.",
  augment: "# Augment",
  templates: Object.freeze({ entity: "# Entity", concept: "# Concept", synthesis: "# Synthesis" }),
  hash: "abc123",
});

function makeLintJson(overrides?: {
  missing_concepts?: string[];
  contradictions?: string[];
}): string {
  return JSON.stringify({
    orphaned: [],
    missing_concepts: overrides?.missing_concepts ?? [],
    contradictions: overrides?.contradictions ?? [],
    unsourced_syntheses: [],
  });
}

let tmpDir: string;
let roots: WikiRoots;

async function writeWikiPage(relPath: string, matter: Record<string, unknown>, body: string): Promise<void> {
  const absPath = path.join(roots.wikiRoot, relPath);
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  const fmLines = Object.entries(matter).map(([k, v]) => {
    if (Array.isArray(v)) return `${k}:\n${v.map((i) => `  - ${i}`).join("\n")}`;
    return `${k}: ${v}`;
  });
  await fs.writeFile(absPath, `---\n${fmLines.join("\n")}\n---\n${body}`, "utf-8");
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-lint-"));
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

  mockLoadSchemas.mockResolvedValue(FAKE_SCHEMAS);
});

afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("runLint — report structure", () => {
  it("LT1: returns report and reportPath in output", async () => {
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    expect(result.report).toBeDefined();
    expect(result.reportPath).toContain("_lint-report.md");
    expect(result.schemaHash).toBe("abc123");
  });

  it("LT2: writes _lint-report.md to wiki root", async () => {
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    const text = await fs.readFile(result.reportPath, "utf-8");
    expect(text).toContain("<!-- AUTO-LINT:START -->");
    expect(text).toContain("<!-- AUTO-LINT:END -->");
  });

  it("LT3: report contains all four sections", async () => {
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    const text = await fs.readFile(result.reportPath, "utf-8");
    expect(text).toContain("## Orphaned Pages");
    expect(text).toContain("## Missing Concepts");
    expect(text).toContain("## Contradictions");
    expect(text).toContain("## Unsourced Syntheses");
  });
});

describe("runLint — structural analysis", () => {
  it("LT4: orphaned page detected structurally", async () => {
    await writeWikiPage("entities/lone.md", { title: "Lone", kind: "entity", created: "2026-05-16", updated: "2026-05-16" }, "No inbound links here.");
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    expect(result.report.orphaned).toContain("wiki/entities/lone.md");
  });

  it("LT5: linked page is not orphaned", async () => {
    await writeWikiPage("entities/foo.md", { title: "Foo", kind: "entity", created: "2026-05-16", updated: "2026-05-16" }, "See [[concepts/bar]].");
    await writeWikiPage("concepts/bar.md", { title: "Bar", kind: "concept", created: "2026-05-16", updated: "2026-05-16" }, "Bar concept.");
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    expect(result.report.orphaned).not.toContain("wiki/concepts/bar.md");
  });

  it("LT6: unsourced synthesis detected structurally", async () => {
    await writeWikiPage("syntheses/unsourced.md", { title: "Unsourced", kind: "synthesis", sources: [], created: "2026-05-16", updated: "2026-05-16" }, "Body.");
    mockChat.mockResolvedValue(makeLintJson());
    const result = await runLint({ roots });
    expect(result.report.unsourced_syntheses).toContain("wiki/syntheses/unsourced.md");
  });
});

describe("runLint — LLM fields", () => {
  it("LT7: missing_concepts from LLM appear in report", async () => {
    mockChat.mockResolvedValue(makeLintJson({ missing_concepts: ["The concept of X is referenced but not defined."] }));
    const result = await runLint({ roots });
    expect(result.report.missing_concepts).toContain("The concept of X is referenced but not defined.");
  });

  it("LT8: contradictions from LLM appear in report", async () => {
    mockChat.mockResolvedValue(makeLintJson({ contradictions: ["Page A says X; Page B says not X."] }));
    const result = await runLint({ roots });
    expect(result.report.contradictions).toContain("Page A says X; Page B says not X.");
  });

  it("LT9: code fence in LLM response is stripped", async () => {
    const fenced = "```json\n" + makeLintJson({ missing_concepts: ["X is missing."] }) + "\n```";
    mockChat.mockResolvedValue(fenced);
    const result = await runLint({ roots });
    expect(result.report.missing_concepts).toContain("X is missing.");
  });
});

describe("runLint — error handling", () => {
  it("LT10: invalid JSON from LLM throws LintError", async () => {
    mockChat.mockResolvedValue("not json");
    await expect(runLint({ roots })).rejects.toThrow(LintError);
  });

  it("LT11: zod validation failure throws LintError", async () => {
    mockChat.mockResolvedValue(JSON.stringify({ wrong_field: [] }));
    await expect(runLint({ roots })).rejects.toThrow(LintError);
  });
});
