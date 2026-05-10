import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { writePage, WriteOutsideWikiError } from "../../src/wiki/io.js";
import type { WikiRoots } from "../../src/wiki/paths.js";

let tmpDir: string;
let roots: WikiRoots;

const sampleFm = {
  title: "Test",
  kind: "entity",
  created: "2026-05-10",
  updated: "2026-05-10",
};

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-boundary-"));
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

describe("write boundary enforcement", () => {
  it("throws WriteOutsideWikiError when writing to raw/", async () => {
    const target = path.join(roots.rawRoot, "should-not-write.md");
    await expect(writePage(target, "content", sampleFm, roots)).rejects.toThrow(
      WriteOutsideWikiError
    );
  });

  it("throws WriteOutsideWikiError when writing outside project", async () => {
    const target = path.join(os.tmpdir(), "outside.md");
    await expect(writePage(target, "content", sampleFm, roots)).rejects.toThrow(
      WriteOutsideWikiError
    );
  });

  it("throws WriteOutsideWikiError on path traversal attack (../raw/)", async () => {
    const target = path.join(roots.wikiRoot, "..", "raw", "escaped.md");
    await expect(writePage(target, "content", sampleFm, roots)).rejects.toThrow(
      WriteOutsideWikiError
    );
  });

  it("throws WriteOutsideWikiError on path traversal (../../)", async () => {
    const target = path.join(roots.wikiRoot, "..", "..", "escaped.md");
    await expect(writePage(target, "content", sampleFm, roots)).rejects.toThrow(
      WriteOutsideWikiError
    );
  });

  it("allows writing inside wiki/ subdirectories", async () => {
    const target = path.join(roots.wikiRoot, "entities", "valid.md");
    await expect(writePage(target, "content", sampleFm, roots)).resolves.toBeUndefined();
  });

  it("does not write to raw/ — raw remains unmodified", async () => {
    const target = path.join(roots.rawRoot, "blocked.md");
    await expect(writePage(target, "content", sampleFm, roots)).rejects.toThrow(
      WriteOutsideWikiError
    );
    await expect(fs.access(target)).rejects.toThrow();
  });
});
