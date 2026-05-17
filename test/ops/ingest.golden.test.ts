import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

vi.mock("../../src/llm/client.js", () => ({ chatWithUsage: vi.fn() }));
vi.mock("../../src/schema/loader.js", () => ({ loadSchemas: vi.fn() }));

import { chatWithUsage } from "../../src/llm/client.js";
import { loadSchemas } from "../../src/schema/loader.js";
import { runIngest } from "../../src/ops/ingest.js";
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
  system: "# System",
  ingest: "# Ingest",
  query: "# Query",
  lint: "# Lint",
  augment: "# Augment",
  templates: Object.freeze({ entity: "# Entity", concept: "# Concept", synthesis: "# Synthesis" }),
  hash: "golden-hash",
});

const FIXED_DATE = "2026-05-16";

let tmpDir: string;
let roots: WikiRoots;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-golden-"));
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
    path.join(roots.rawRoot, "source.md"),
    "---\ntitle: Source Document\nkind: raw\ncreated: 2026-05-16\nupdated: 2026-05-16\n---\n# Source\n\nContent.",
    "utf-8",
  );

  mockLoadSchemas.mockResolvedValue(FAKE_SCHEMAS);
});

afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

const rawPath = () => path.join(roots.rawRoot, "source.md");

describe("golden snapshots", () => {
  it("G1: entity page with all optional fields matches snapshot", async () => {
    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "wiki/entities/llama-cpp.md",
            action: "create",
            title: "llama.cpp",
            kind: "entity",
            summary: "A C++ inference engine for GGUF models.",
            content: "# llama.cpp\n\nA fast local inference engine.",
            sources: ["[[raw/source]]"],
            tags: ["inference", "gguf"],
          },
        ],
        contradictions: [],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: FIXED_DATE });

    const text = await fs.readFile(path.join(roots.wikiRoot, "entities", "llama-cpp.md"), "utf-8");
    expect(text).toMatchSnapshot();
  });

  it("G2: update action preserves original created date in snapshot", async () => {
    const existingPath = path.join(roots.wikiRoot, "entities", "existing.md");
    await fs.mkdir(path.dirname(existingPath), { recursive: true });
    await fs.writeFile(
      existingPath,
      "---\ncreated: '2026-01-01'\nkind: entity\ntitle: Old Title\nupdated: '2026-01-01'\n---\n# Old\n",
      "utf-8",
    );

    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "wiki/entities/existing.md",
            action: "update",
            title: "Updated Title",
            kind: "entity",
            summary: "Updated summary.",
            content: "# Updated Title\n\nNew content.",
            sources: ["[[raw/source]]"],
          },
        ],
        contradictions: [],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: FIXED_DATE });

    const text = await fs.readFile(existingPath, "utf-8");
    expect(text).toMatchSnapshot();
  });

  it("G3: page without optional tags and sources matches snapshot", async () => {
    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "wiki/concepts/quantization.md",
            action: "create",
            title: "Quantization",
            kind: "concept",
            summary: "Reducing model precision to decrease memory usage.",
            content: "# Quantization\n\nReduces memory footprint.",
          },
        ],
        contradictions: [],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: FIXED_DATE });

    const text = await fs.readFile(
      path.join(roots.wikiRoot, "concepts", "quantization.md"),
      "utf-8",
    );
    expect(text).toMatchSnapshot();
  });

  it("G4: concept kind page matches snapshot", async () => {
    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "wiki/concepts/rag.md",
            action: "create",
            title: "Retrieval-Augmented Generation",
            kind: "concept",
            summary: "Combining retrieval with generation for grounded answers.",
            content: "# Retrieval-Augmented Generation\n\nRAG augments LLMs with external knowledge.",
            sources: ["[[raw/source]]"],
            tags: ["rag", "retrieval"],
          },
        ],
        contradictions: [],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: FIXED_DATE });

    const text = await fs.readFile(path.join(roots.wikiRoot, "concepts", "rag.md"), "utf-8");
    expect(text).toMatchSnapshot();
  });

  it("G5: synthesis page with multiple sources matches snapshot", async () => {
    mockChat.mockResolvedValueOnce(
      JSON.stringify({
        pages: [
          {
            path: "wiki/syntheses/local-llm-setup.md",
            action: "create",
            title: "Local LLM Setup Guide",
            kind: "synthesis",
            summary: "A synthesis of local LLM deployment considerations.",
            content:
              "# Local LLM Setup Guide\n\nRunning LLMs locally requires careful hardware selection.",
            sources: ["[[raw/source]]", "[[wiki/entities/llama-cpp]]"],
            tags: ["local-llm", "deployment"],
          },
        ],
        contradictions: [],
      }),
    );

    await runIngest({ rawPath: rawPath(), apply: true, roots, date: FIXED_DATE });

    const text = await fs.readFile(
      path.join(roots.wikiRoot, "syntheses", "local-llm-setup.md"),
      "utf-8",
    );
    expect(text).toMatchSnapshot();
  });
});
