import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { appendLog } from "../../src/wiki/log.js";
import type { WikiRoots } from "../../src/wiki/paths.js";

let tmpDir: string;
let roots: WikiRoots;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-log-"));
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

async function readLog(): Promise<string> {
  return fs.readFile(path.join(roots.wikiRoot, "log.md"), "utf-8");
}

describe("appendLog", () => {
  it("creates log.md if it does not exist", async () => {
    await appendLog("ingest", "My Page", "2026-05-13", roots);
    await expect(fs.access(path.join(roots.wikiRoot, "log.md"))).resolves.toBeUndefined();
  });

  it("newly created log.md has valid frontmatter with kind: log", async () => {
    await appendLog("ingest", "My Page", "2026-05-13", roots);
    const text = await readLog();
    expect(text).toContain("kind: log");
    expect(text).toContain("title: Wiki Log");
  });

  it("appends entry in ## [YYYY-MM-DD] op | title format", async () => {
    await appendLog("ingest", "My Page", "2026-05-13", roots);
    const text = await readLog();
    expect(text).toContain("## [2026-05-13] ingest | My Page");
  });

  it("uses today's local date when date is omitted", async () => {
    await appendLog("ingest", "My Page", undefined, roots);
    const today = new Date().toLocaleDateString("sv-SE");
    const text = await readLog();
    expect(text).toContain(`## [${today}] ingest | My Page`);
  });

  it("is idempotent: calling twice with same args does not duplicate the entry", async () => {
    await appendLog("ingest", "My Page", "2026-05-13", roots);
    await appendLog("ingest", "My Page", "2026-05-13", roots);
    const text = await readLog();
    const count = (text.match(/## \[2026-05-13\] ingest \| My Page/g) ?? []).length;
    expect(count).toBe(1);
  });

  it("appends a second distinct entry after the first", async () => {
    await appendLog("ingest", "Page A", "2026-05-13", roots);
    await appendLog("query", "Page B", "2026-05-14", roots);
    const text = await readLog();
    expect(text).toContain("## [2026-05-13] ingest | Page A");
    expect(text).toContain("## [2026-05-14] query | Page B");
    const posA = text.indexOf("Page A");
    const posB = text.indexOf("Page B");
    expect(posA).toBeLessThan(posB);
  });

  it("appends to existing log.md without disturbing prior entries", async () => {
    await appendLog("ingest", "First", "2026-05-10", roots);
    await appendLog("ingest", "Second", "2026-05-11", roots);
    await appendLog("ingest", "Third", "2026-05-12", roots);
    const text = await readLog();
    expect(text).toContain("## [2026-05-10] ingest | First");
    expect(text).toContain("## [2026-05-11] ingest | Second");
    expect(text).toContain("## [2026-05-12] ingest | Third");
  });

  it("updates matter.updated to the entry date", async () => {
    await appendLog("ingest", "Page", "2026-05-15", roots);
    const text = await readLog();
    expect(text).toMatch(/updated: '?2026-05-15'?/);
  });

  it("treats entries with different ops as distinct", async () => {
    await appendLog("ingest", "Same Title", "2026-05-13", roots);
    await appendLog("query", "Same Title", "2026-05-13", roots);
    const text = await readLog();
    expect(text).toContain("## [2026-05-13] ingest | Same Title");
    expect(text).toContain("## [2026-05-13] query | Same Title");
  });

  it("treats entries with different dates as distinct", async () => {
    await appendLog("ingest", "Same Title", "2026-05-13", roots);
    await appendLog("ingest", "Same Title", "2026-05-14", roots);
    const text = await readLog();
    const count = (text.match(/## \[2026-05-1[34]\] ingest \| Same Title/g) ?? []).length;
    expect(count).toBe(2);
  });

  it("separates entries with a blank line", async () => {
    await appendLog("ingest", "Page A", "2026-05-13", roots);
    await appendLog("query", "Page B", "2026-05-14", roots);
    const text = await readLog();
    expect(text).toMatch(/Page A\n\n## \[/);
  });

  it("does not start with a blank line when log body is initially empty", async () => {
    await appendLog("ingest", "First Entry", "2026-05-13", roots);
    const text = await readLog();
    // The body after frontmatter should not start with a newline
    const body = text.replace(/^---[\s\S]*?---\n/, "").trimStart();
    expect(body).not.toMatch(/^\n/);
  });
});
