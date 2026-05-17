import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

vi.mock("../../src/llm/client.js", () => ({ chatWithUsage: vi.fn() }));
vi.mock("../../src/schema/loader.js", () => ({ loadSchemas: vi.fn() }));

import { chatWithUsage } from "../../src/llm/client.js";
import { loadSchemas } from "../../src/schema/loader.js";
import { runIngest, IngestError } from "../../src/ops/ingest.js";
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
  ingest: "# Ingest\nProduce an ingest plan.",
  query: "# Query",
  lint: "# Lint",
  augment: "# Augment",
  templates: Object.freeze({ entity: "# Entity", concept: "# Concept", synthesis: "# Synthesis" }),
  hash: "abc123",
});

function makePlanJson(overrides?: {
  pages?: unknown[];
  contradictions?: string[];
}): string {
  const pages = overrides?.pages ?? [
    {
      path: "wiki/entities/test-entity.md",
      action: "create",
      title: "Test Entity",
      kind: "entity",
      summary: "A test entity.",
      content: "# Test Entity\n\nThis is a test entity.",
      sources: ["[[raw/test-source]]"],
      tags: ["test"],
    },
  ];
  return JSON.stringify({ pages, contradictions: overrides?.contradictions ?? [] });
}

let tmpDir: string;
let roots: WikiRoots;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-ingest-"));
  roots = {
    wikiRoot: path.join(tmpDir, "wiki"),
    rawRoot: path.join(tmpDir, "raw"),
  };
  await fs.mkdir(roots.wikiRoot, { recursive: true });
  await fs.mkdir(roots.rawRoot, { recursive: true });

  // wiki/index.md with AUTO-INDEX markers
  await fs.writeFile(
    path.join(roots.wikiRoot, "index.md"),
    "---\ntitle: Index\nkind: index\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n<!-- AUTO-INDEX:START -->\n<!-- AUTO-INDEX:END -->\n",
    "utf-8",
  );

  // raw/test-source.md
  await fs.writeFile(
    path.join(roots.rawRoot, "test-source.md"),
    "---\ntitle: Test Source\nkind: raw\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n# Test Source\n\nThis is the raw source content.",
    "utf-8",
  );

  mockLoadSchemas.mockResolvedValue(FAKE_SCHEMAS);
});

afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

const rawPath = () => path.join(roots.rawRoot, "test-source.md");

describe("dry-run (apply: false)", () => {
  it("returns empty written array without touching FS", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    const result = await runIngest({ rawPath: rawPath(), apply: false, roots });

    expect(result.written).toHaveLength(0);
    // entity page must not exist
    const entityPath = path.join(roots.wikiRoot, "entities", "test-entity.md");
    await expect(fs.access(entityPath)).rejects.toThrow();
  });

  it("returns validated plan with schemaHash", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    const result = await runIngest({ rawPath: rawPath(), apply: false, roots });

    expect(result.plan.pages).toHaveLength(1);
    expect(result.schemaHash).toBe("abc123");
  });

  it("strips json code fences from LLM response", async () => {
    mockChat.mockResolvedValueOnce("```json\n" + makePlanJson() + "\n```");

    const result = await runIngest({ rawPath: rawPath(), apply: false, roots });

    expect(result.plan.pages).toHaveLength(1);
  });

  it("contradictions from plan are returned in result", async () => {
    mockChat.mockResolvedValueOnce(
      makePlanJson({ pages: [], contradictions: ["Entity X says A but source says B"] }),
    );

    const result = await runIngest({ rawPath: rawPath(), apply: false, roots });

    expect(result.contradictions).toEqual(["Entity X says A but source says B"]);
  });
});

describe("apply mode (apply: true)", () => {
  it("writes page to disk and returns written paths", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    const result = await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    expect(result.written).toHaveLength(1);
    const entityPath = path.join(roots.wikiRoot, "entities", "test-entity.md");
    await expect(fs.access(entityPath)).resolves.toBeUndefined();
  });

  it("written page frontmatter contains required fields", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    const entityPath = path.join(roots.wikiRoot, "entities", "test-entity.md");
    const text = await fs.readFile(entityPath, "utf-8");
    expect(text).toContain("title: Test Entity");
    expect(text).toContain("kind: entity");
    expect(text).toContain("created:");
    expect(text).toContain("updated:");
    expect(text).toContain("summary: A test entity.");
  });

  it("update action preserves original created date", async () => {
    // pre-write a wiki page
    const preexistingPath = path.join(roots.wikiRoot, "entities", "test-entity.md");
    await fs.mkdir(path.dirname(preexistingPath), { recursive: true });
    await fs.writeFile(
      preexistingPath,
      "---\ncreated: '2026-01-01'\nkind: entity\ntitle: Old Title\nupdated: '2026-01-01'\n---\n# Old\n",
      "utf-8",
    );

    mockChat.mockResolvedValueOnce(
      makePlanJson({
        pages: [
          {
            path: "wiki/entities/test-entity.md",
            action: "update",
            title: "Test Entity Updated",
            kind: "entity",
            summary: "Updated summary.",
            content: "# Test Entity Updated\n\nNew content.",
          },
        ],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    const text = await fs.readFile(preexistingPath, "utf-8");
    expect(text).toMatch(/created: '?2026-01-01'?/);
    expect(text).toMatch(/updated: '?2026-05-16'?/);
  });

  it("rebuilds index after apply", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    const indexText = await fs.readFile(path.join(roots.wikiRoot, "index.md"), "utf-8");
    expect(indexText).toContain("Test Entity");
  });

  it("appends log entry after apply", async () => {
    mockChat.mockResolvedValueOnce(makePlanJson());

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    const logText = await fs.readFile(path.join(roots.wikiRoot, "log.md"), "utf-8");
    expect(logText).toContain("ingest | Test Source");
  });

  it("apply succeeds even when index.md has no AUTO-INDEX markers", async () => {
    await fs.writeFile(
      path.join(roots.wikiRoot, "index.md"),
      "---\ntitle: Index\nkind: index\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n# No markers here\n",
      "utf-8",
    );
    mockChat.mockResolvedValueOnce(makePlanJson());

    const result = await runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" });

    expect(result.written).toHaveLength(1);
  });

  it("accepts plan with exactly 20 pages (boundary)", async () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({
      path: `wiki/entities/entity-${i}.md`,
      action: "create",
      title: `Entity ${i}`,
      kind: "entity",
      summary: `Summary ${i}`,
      content: `# Entity ${i}`,
    }));
    mockChat.mockResolvedValueOnce(makePlanJson({ pages }));

    const result = await runIngest({ rawPath: rawPath(), apply: false, roots });

    expect(result.plan.pages).toHaveLength(20);
  });
});

describe("error handling", () => {
  it("throws IngestError on invalid JSON", async () => {
    mockChat.mockResolvedValueOnce("this is not json");

    await expect(runIngest({ rawPath: rawPath(), apply: false, roots })).rejects.toSatisfy(
      (err: unknown) => err instanceof IngestError,
    );
  });

  it("throws IngestError when path does not start with wiki/", async () => {
    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "raw/bad-path.md",
            action: "create",
            title: "Bad",
            kind: "entity",
            summary: "Bad path.",
            content: "# Bad",
          },
        ],
        contradictions: [],
      }),
    );

    await expect(runIngest({ rawPath: rawPath(), apply: false, roots })).rejects.toSatisfy(
      (err: unknown) => err instanceof IngestError,
    );
  });

  it("throws IngestError when plan exceeds 20 page limit", async () => {
    const pages = Array.from({ length: 21 }, (_, i) => ({
      path: `wiki/entities/entity-${i}.md`,
      action: "create",
      title: `Entity ${i}`,
      kind: "entity",
      summary: `Summary ${i}`,
      content: `# Entity ${i}`,
    }));
    mockChat.mockResolvedValueOnce(makePlanJson({ pages }));

    await expect(runIngest({ rawPath: rawPath(), apply: false, roots })).rejects.toSatisfy(
      (err: unknown) => err instanceof IngestError,
    );
  });

  it("rolls back created files on write failure mid-plan", async () => {
    // create a file at the parent path of the second page so that mkdir fails with ENOTDIR
    const entityDir = path.join(roots.wikiRoot, "entities");
    await fs.writeFile(entityDir, "I am a file, not a dir"); // make entities a file

    mockChat.mockResolvedValueOnce(
      makePlanJson({
        pages: [
          {
            path: "wiki/concepts/concept-a.md",
            action: "create",
            title: "Concept A",
            kind: "concept",
            summary: "A concept.",
            content: "# Concept A",
          },
          {
            path: "wiki/entities/will-fail.md",
            action: "create",
            title: "Will Fail",
            kind: "entity",
            summary: "Fails.",
            content: "# Will Fail",
          },
        ],
      }),
    );

    await expect(
      runIngest({ rawPath: rawPath(), apply: true, roots, date: "2026-05-16" }),
    ).rejects.toSatisfy((err: unknown) => err instanceof IngestError);

    // concept-a should have been rolled back
    const conceptPath = path.join(roots.wikiRoot, "concepts", "concept-a.md");
    await expect(fs.access(conceptPath)).rejects.toThrow();
  });
});
