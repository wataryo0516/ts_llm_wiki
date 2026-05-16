import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  extractLinks,
  buildInboundGraph,
  findOrphaned,
  findUnsourcedSyntheses,
} from "../../src/wiki/links.js";
import type { WikiPage } from "../../src/wiki/io.js";

function makePage(filePath: string, content: string, matter: Record<string, unknown> = {}): WikiPage {
  return { kind: "wiki", filePath, content, matter };
}

let tmpDir: string;
let wikiRoot: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ts-llm-wiki-links-"));
  wikiRoot = path.join(tmpDir, "wiki");
  await fs.mkdir(wikiRoot, { recursive: true });
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("extractLinks", () => {
  it("extracts a basic [[slug]] link", () => {
    expect(extractLinks("See [[entities/foo]] for details.")).toEqual(["entities/foo"]);
  });

  it("strips alias after pipe", () => {
    expect(extractLinks("[[entities/foo|Foo Bar]]")).toEqual(["entities/foo"]);
  });

  it("strips leading wiki/ prefix", () => {
    expect(extractLinks("[[wiki/entities/foo]]")).toEqual(["entities/foo"]);
  });

  it("deduplicates repeated links", () => {
    const links = extractLinks("[[entities/foo]] and [[entities/foo]] again.");
    expect(links).toEqual(["entities/foo"]);
  });

  it("ignores regular markdown links", () => {
    expect(extractLinks("[foo](https://example.com)")).toEqual([]);
  });

  it("returns empty array for text with no links", () => {
    expect(extractLinks("No links here.")).toEqual([]);
  });
});

describe("buildInboundGraph", () => {
  it("page with no links has an empty inbound set", () => {
    const page = makePage(path.join(wikiRoot, "entities", "foo.md"), "No links.", { kind: "entity", title: "Foo" });
    const graph = buildInboundGraph([page], wikiRoot);
    expect(graph.get("entities/foo")?.size).toBe(0);
  });

  it("cross-link creates correct inbound entry", () => {
    const foo = makePage(path.join(wikiRoot, "entities", "foo.md"), "See [[concepts/bar]].", { kind: "entity" });
    const bar = makePage(path.join(wikiRoot, "concepts", "bar.md"), "Bar concept.", { kind: "concept" });
    const graph = buildInboundGraph([foo, bar], wikiRoot);
    expect(graph.get("concepts/bar")?.has("entities/foo")).toBe(true);
    expect(graph.get("entities/foo")?.size).toBe(0);
  });

  it("self-links are ignored", () => {
    const foo = makePage(path.join(wikiRoot, "entities", "foo.md"), "Self [[entities/foo]].", { kind: "entity" });
    const graph = buildInboundGraph([foo], wikiRoot);
    expect(graph.get("entities/foo")?.size).toBe(0);
  });
});

describe("findOrphaned", () => {
  it("page with no inbound links is orphaned", () => {
    const foo = makePage(path.join(wikiRoot, "entities", "foo.md"), "No links.", { kind: "entity", title: "Foo" });
    const graph = buildInboundGraph([foo], wikiRoot);
    expect(findOrphaned([foo], graph, wikiRoot)).toContain("wiki/entities/foo.md");
  });

  it("page linked by another page is not orphaned", () => {
    const foo = makePage(path.join(wikiRoot, "entities", "foo.md"), "See [[concepts/bar]].", { kind: "entity" });
    const bar = makePage(path.join(wikiRoot, "concepts", "bar.md"), "Bar.", { kind: "concept" });
    const graph = buildInboundGraph([foo, bar], wikiRoot);
    expect(findOrphaned([foo, bar], graph, wikiRoot)).not.toContain("wiki/concepts/bar.md");
  });

  it("index.md is excluded from orphan detection", () => {
    const index = makePage(path.join(wikiRoot, "index.md"), "Index.", { kind: "index", title: "Index" });
    const graph = buildInboundGraph([index], wikiRoot);
    expect(findOrphaned([index], graph, wikiRoot)).toEqual([]);
  });

  it("log.md is excluded from orphan detection", () => {
    const log = makePage(path.join(wikiRoot, "log.md"), "Log.", { kind: "log", title: "Log" });
    const graph = buildInboundGraph([log], wikiRoot);
    expect(findOrphaned([log], graph, wikiRoot)).toEqual([]);
  });

  it("_lint-report.md is excluded from orphan detection", () => {
    const report = makePage(path.join(wikiRoot, "_lint-report.md"), "Report.", { kind: "log" });
    const graph = buildInboundGraph([report], wikiRoot);
    expect(findOrphaned([report], graph, wikiRoot)).toEqual([]);
  });
});

describe("findUnsourcedSyntheses", () => {
  it("synthesis with empty sources array is flagged", () => {
    const p = makePage(path.join(wikiRoot, "syntheses", "s.md"), "Body.", { kind: "synthesis", sources: [] });
    expect(findUnsourcedSyntheses([p], wikiRoot)).toContain("wiki/syntheses/s.md");
  });

  it("synthesis with no sources field is flagged", () => {
    const p = makePage(path.join(wikiRoot, "syntheses", "s.md"), "Body.", { kind: "synthesis" });
    expect(findUnsourcedSyntheses([p], wikiRoot)).toContain("wiki/syntheses/s.md");
  });

  it("synthesis with sources is not flagged", () => {
    const p = makePage(path.join(wikiRoot, "syntheses", "s.md"), "Body.", { kind: "synthesis", sources: ["[[raw/foo]]"] });
    expect(findUnsourcedSyntheses([p], wikiRoot)).toEqual([]);
  });

  it("entity kind is not flagged regardless of sources", () => {
    const p = makePage(path.join(wikiRoot, "entities", "e.md"), "Body.", { kind: "entity", sources: [] });
    expect(findUnsourcedSyntheses([p], wikiRoot)).toEqual([]);
  });
});
