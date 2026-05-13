import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { rebuildIndex, MissingIndexMarkerError } from "../../src/wiki/index.js";
import { writePage } from "../../src/wiki/io.js";
import type { WikiRoots } from "../../src/wiki/paths.js";

let tmpDir: string;
let roots: WikiRoots;

const MARKER_START = "<!-- AUTO-INDEX:START -->";
const MARKER_END = "<!-- AUTO-INDEX:END -->";

const indexFm = {
  title: "Wiki Index",
  kind: "index",
  created: "2026-05-13",
  updated: "2026-05-13",
};

async function writeIndex(content: string): Promise<void> {
  await writePage(path.join(roots.wikiRoot, "index.md"), content, indexFm, roots);
}

async function readIndexRaw(): Promise<string> {
  return fs.readFile(path.join(roots.wikiRoot, "index.md"), "utf-8");
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-index-"));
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

describe("rebuildIndex", () => {
  it("throws when index.md does not exist", async () => {
    await expect(rebuildIndex(roots)).rejects.toThrow();
  });

  it("throws MissingIndexMarkerError when START marker is absent", async () => {
    await writeIndex(`no markers here\n${MARKER_END}`);
    await expect(rebuildIndex(roots)).rejects.toThrow(MissingIndexMarkerError);
    await expect(rebuildIndex(roots)).rejects.toThrow("AUTO-INDEX:START");
  });

  it("throws MissingIndexMarkerError when END marker is absent", async () => {
    await writeIndex(`${MARKER_START}\nno end`);
    await expect(rebuildIndex(roots)).rejects.toThrow(MissingIndexMarkerError);
    await expect(rebuildIndex(roots)).rejects.toThrow("AUTO-INDEX:END");
  });

  it("throws MissingIndexMarkerError when END comes before START", async () => {
    await writeIndex(`${MARKER_END}\n${MARKER_START}`);
    await expect(rebuildIndex(roots)).rejects.toThrow(MissingIndexMarkerError);
  });

  it("writes back with markers intact when no content pages exist", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain(MARKER_START);
    expect(raw).toContain(MARKER_END);
  });

  it("preserves text outside the markers", async () => {
    const preamble = "# Wiki Index\n\nThis is a hand-written intro.";
    const postamble = "\n\nSome footer text.";
    await writeIndex(`${preamble}\n\n${MARKER_START}\n${MARKER_END}${postamble}`);
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("hand-written intro");
    expect(raw).toContain("Some footer text");
  });

  it("lists entity pages under ### Entities sorted by title", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    const fm = (title: string) => ({
      title,
      kind: "entity",
      created: "2026-05-13",
      updated: "2026-05-13",
    });
    await writePage(path.join(roots.wikiRoot, "entities", "zebra.md"), "", fm("Zebra"), roots);
    await writePage(path.join(roots.wikiRoot, "entities", "apple.md"), "", fm("Apple"), roots);
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("### Entities");
    const applePos = raw.indexOf("Apple");
    const zebraPos = raw.indexOf("Zebra");
    expect(applePos).toBeLessThan(zebraPos);
  });

  it("generates wikilinks with forward-slash relative paths", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "entities", "test-entity.md"),
      "",
      { title: "Test Entity", kind: "entity", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toMatch(/\[\[entities\/test-entity\|Test Entity\]\]/);
  });

  it("appends summary with em-dash when frontmatter summary is present", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "entities", "summarized.md"),
      "",
      {
        title: "Summarized",
        kind: "entity",
        created: "2026-05-13",
        updated: "2026-05-13",
        summary: "A short summary.",
      },
      roots
    );
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("[[entities/summarized|Summarized]] — A short summary.");
  });

  it("omits summary suffix when frontmatter summary is absent", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "entities", "no-summary.md"),
      "",
      { title: "No Summary", kind: "entity", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("[[entities/no-summary|No Summary]]");
    expect(raw).not.toContain(" — ");
  });

  it("excludes index and log pages from the listing", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "log.md"),
      "",
      { title: "Wiki Log", kind: "log", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await writePage(
      path.join(roots.wikiRoot, "entities", "real.md"),
      "",
      { title: "Real", kind: "entity", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("Real");
    expect(raw).not.toContain("Wiki Log");
  });

  it("groups pages in deterministic order: entity → concept → synthesis → raw", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    const kinds = ["synthesis", "concept", "entity"] as const;
    for (const kind of kinds) {
      await writePage(
        path.join(roots.wikiRoot, `${kind}s`, "a.md"),
        "",
        { title: `A ${kind}`, kind, created: "2026-05-13", updated: "2026-05-13" },
        roots
      );
    }
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    const entityPos = raw.indexOf("### Entities");
    const conceptPos = raw.indexOf("### Concepts");
    const synthesisPos = raw.indexOf("### Syntheses");
    expect(entityPos).toBeLessThan(conceptPos);
    expect(conceptPos).toBeLessThan(synthesisPos);
  });

  it("updates matter.updated to today's date", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    const today = new Date().toLocaleDateString("sv-SE");
    expect(raw).toMatch(new RegExp(`updated: '?${today}'?`));
  });

  it("is deterministic: same pages produce same output on second call", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "entities", "alpha.md"),
      "",
      { title: "Alpha", kind: "entity", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await rebuildIndex(roots);
    const raw1 = await readIndexRaw();
    await rebuildIndex(roots);
    const raw2 = await readIndexRaw();
    expect(raw1).toBe(raw2);
  });

  it("handles pages in nested subdirectories with correct relative path", async () => {
    await writeIndex(`${MARKER_START}\n${MARKER_END}`);
    await writePage(
      path.join(roots.wikiRoot, "entities", "subdir", "deep.md"),
      "",
      { title: "Deep Page", kind: "entity", created: "2026-05-13", updated: "2026-05-13" },
      roots
    );
    await rebuildIndex(roots);
    const raw = await readIndexRaw();
    expect(raw).toContain("[[entities/subdir/deep|Deep Page]]");
  });
});
