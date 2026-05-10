import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { readPage, writePage, listPages, pathSafeJoin } from "../../src/wiki/io.js";
import type { WikiRoots } from "../../src/wiki/paths.js";

let tmpDir: string;
let roots: WikiRoots;

const sampleFm = {
  title: "Test Page",
  kind: "entity",
  created: "2026-05-10",
  updated: "2026-05-10",
};

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-io-"));
  roots = {
    wikiRoot: path.join(tmpDir, "wiki"),
    rawRoot: path.join(tmpDir, "raw"),
  };
  await fs.mkdir(roots.wikiRoot, { recursive: true });
  await fs.mkdir(roots.rawRoot, { recursive: true });
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("writePage", () => {
  it("writes a page inside wiki/", async () => {
    const target = path.join(roots.wikiRoot, "entities", "test.md");
    await writePage(target, "# Test", sampleFm, roots);
    const text = await fs.readFile(target, "utf-8");
    expect(text).toContain("title: Test Page");
    expect(text).toContain("# Test");
  });

  it("creates parent directories automatically", async () => {
    const target = path.join(roots.wikiRoot, "a", "b", "c.md");
    await writePage(target, "content", sampleFm, roots);
    await expect(fs.access(target)).resolves.toBeUndefined();
  });

  it("produces stable output (sorted keys, LF ending)", async () => {
    const target = path.join(roots.wikiRoot, "stable.md");
    const fm = { updated: "2026-05-10", title: "Z", kind: "entity", created: "2026-05-10" };
    await writePage(target, "body", fm, roots);
    const text = await fs.readFile(target, "utf-8");
    const firstKey = text.split("\n").find((l) => l.includes(":") && !l.startsWith("---"));
    expect(firstKey).toMatch(/^created:/);
    expect(text.endsWith("\n")).toBe(true);
  });
});

describe("readPage", () => {
  it("reads a wiki page tagged kind='wiki'", async () => {
    const target = path.join(roots.wikiRoot, "test.md");
    await writePage(target, "body text", sampleFm, roots);
    const page = await readPage(target, roots);
    expect(page.kind).toBe("wiki");
    expect(page.content).toBe("body text");
    expect(page.matter["title"]).toBe("Test Page");
  });

  it("reads a raw page tagged kind='raw'", async () => {
    const target = path.join(roots.rawRoot, "source.md");
    await fs.writeFile(target, "---\ntitle: Source\n---\nraw content\n", "utf-8");
    const page = await readPage(target, roots);
    expect(page.kind).toBe("raw");
    expect(page.content).toBe("raw content");
  });

  it("throws when path is outside both raw/ and wiki/", async () => {
    const outside = path.join(os.tmpdir(), "outside.md");
    await fs.writeFile(outside, "---\ntitle: X\n---\n", "utf-8");
    await expect(readPage(outside, roots)).rejects.toThrow("outside raw/ and wiki/");
    await fs.rm(outside, { force: true });
  });
});

describe("listPages", () => {
  it("returns wiki pages excluding .obsidian/", async () => {
    await writePage(path.join(roots.wikiRoot, "a.md"), "page a", sampleFm, roots);
    await fs.mkdir(path.join(roots.wikiRoot, ".obsidian"), { recursive: true });
    await fs.writeFile(
      path.join(roots.wikiRoot, ".obsidian", "config.md"),
      "---\ntitle: cfg\n---\n",
      "utf-8"
    );
    const pages = await listPages(roots);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.kind).toBe("wiki");
  });

  it("returns wiki pages excluding .trash/", async () => {
    await writePage(path.join(roots.wikiRoot, "keep.md"), "keep", sampleFm, roots);
    await fs.mkdir(path.join(roots.wikiRoot, ".trash"), { recursive: true });
    await fs.writeFile(
      path.join(roots.wikiRoot, ".trash", "deleted.md"),
      "---\ntitle: del\n---\n",
      "utf-8"
    );
    const pages = await listPages(roots);
    expect(pages).toHaveLength(1);
  });

  it("recurses into subdirectories", async () => {
    await writePage(path.join(roots.wikiRoot, "entities", "e.md"), "e", sampleFm, roots);
    await writePage(path.join(roots.wikiRoot, "concepts", "c.md"), "c", sampleFm, roots);
    const pages = await listPages(roots);
    expect(pages).toHaveLength(2);
  });
});

describe("pathSafeJoin", () => {
  it("joins paths safely", () => {
    const result = pathSafeJoin(roots.wikiRoot, "entities", "test.md");
    expect(result).toBe(path.join(roots.wikiRoot, "entities", "test.md"));
  });

  it("throws on path traversal (..)", () => {
    expect(() => pathSafeJoin(roots.wikiRoot, "..", "outside.md")).toThrow("Path traversal");
  });

  it("allows deeply nested paths", () => {
    const result = pathSafeJoin(roots.wikiRoot, "a", "b", "c", "d.md");
    expect(result).toBe(path.join(roots.wikiRoot, "a", "b", "c", "d.md"));
  });
});
