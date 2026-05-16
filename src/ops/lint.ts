import path from "node:path";
import { z } from "zod";
import { loadSchemas } from "../schema/loader.js";
import { LintReportSchema, type LintReport } from "../schema/contracts.js";
import { listPages, writePage, type WikiPage, type WikiRoots } from "../wiki/io.js";
import { defaultRoots } from "../wiki/paths.js";
import { buildInboundGraph, findOrphaned, findUnsourcedSyntheses } from "../wiki/links.js";
import type { Message } from "../llm/types.js";
import { instrumentChat } from "../obs/instrument.js";

const LlmLintFieldsSchema = z.object({
  missing_concepts: z.array(z.string()),
  contradictions: z.array(z.string()),
});

export interface LintOptions {
  strict?: boolean;
  roots?: WikiRoots;
  schemaDir?: string;
}

export interface LintOutput {
  report: LintReport;
  reportPath: string;
  schemaHash: string;
}

export class LintError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "LintError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const LINT_REPORT_REL = "_lint-report.md";
const MARKER_START = "<!-- AUTO-LINT:START -->";
const MARKER_END = "<!-- AUTO-LINT:END -->";

function stripFence(raw: string): string {
  const m = raw.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1].trim() : raw.trim();
}

function parseLlmLintFields(
  llmResponse: string,
): Pick<LintReport, "missing_concepts" | "contradictions"> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(llmResponse));
  } catch (err) {
    throw new LintError(
      `LLM response is not valid JSON: ${llmResponse.slice(0, 200)}`,
      err,
    );
  }
  const r = LlmLintFieldsSchema.safeParse(parsed);
  if (!r.success) {
    throw new LintError(`LLM lint fields validation failed: ${r.error.message}`, r.error);
  }
  return { missing_concepts: r.data.missing_concepts, contradictions: r.data.contradictions };
}

function pageEntry(page: WikiPage, wikiRoot: string): string {
  const slug = path.relative(wikiRoot, page.filePath).replace(/\\/g, "/").replace(/\.md$/, "");
  const title = String(page.matter["title"] ?? path.basename(page.filePath, ".md"));
  const kind = String(page.matter["kind"] ?? "");
  const sources = Array.isArray(page.matter["sources"])
    ? (page.matter["sources"] as string[]).join(", ")
    : "(none)";
  const summary = String(page.matter["summary"] ?? "(none)");
  const body = page.content.slice(0, 300);
  return [
    `### [[${slug}|${title}]]`,
    `Kind: ${kind}  Sources: ${sources}`,
    `Summary: ${summary}`,
    `Body excerpt: ${body}`,
  ].join("\n");
}

function buildLintUserMessage(
  lintPrompt: string,
  pages: WikiPage[],
  graph: Map<string, Set<string>>,
  wikiRoot: string,
): string {
  const contentPages = pages.filter(
    (p) =>
      !["index", "log"].includes(String(p.matter["kind"] ?? "")) &&
      !path.basename(p.filePath).startsWith("_"),
  );
  const entries = contentPages.map((p) => pageEntry(p, wikiRoot)).join("\n\n");

  const graphLines: string[] = [];
  for (const [slug, froms] of graph) {
    if (froms.size > 0) graphLines.push(`${slug}: [${[...froms].join(", ")}]`);
  }

  return [
    "[SYSTEM RESTATEMENT]",
    lintPrompt,
    "",
    `## Wiki State (${contentPages.length} pages)`,
    entries || "(empty)",
    "",
    "## Inbound Links",
    graphLines.join("\n") || "(none)",
    "",
    "## Task",
    "Report ONLY `missing_concepts` and `contradictions`.",
    'Set `orphaned` to [] and `unsourced_syntheses` to [] (computed structurally by the caller).',
    "",
    "Return only JSON:",
    '{"orphaned":[],"missing_concepts":[...],"contradictions":[],"unsourced_syntheses":[]}',
  ].join("\n");
}

function buildReportContent(report: LintReport, today: string): string {
  const lines = (items: string[]) =>
    items.length === 0 ? "(none)" : items.map((i) => `- ${i}`).join("\n");

  return [
    MARKER_START,
    "",
    `_Generated: ${today}_`,
    "",
    "## Orphaned Pages",
    lines(report.orphaned),
    "",
    "## Missing Concepts",
    lines(report.missing_concepts),
    "",
    "## Contradictions",
    lines(report.contradictions),
    "",
    "## Unsourced Syntheses",
    lines(report.unsourced_syntheses),
    "",
    MARKER_END,
  ].join("\n");
}

export async function runLint(opts: LintOptions): Promise<LintOutput> {
  const roots = opts.roots ?? defaultRoots;
  const today = new Date().toLocaleDateString("sv-SE");

  const schemas = await loadSchemas(opts.schemaDir);
  const pages = await listPages(roots);

  // structural analysis
  const graph = buildInboundGraph(pages, roots.wikiRoot);
  const orphaned = findOrphaned(pages, graph, roots.wikiRoot);
  const unsourced_syntheses = findUnsourcedSyntheses(pages, roots.wikiRoot);

  // LLM analysis for missing_concepts and contradictions
  const messages: Message[] = [
    { role: "system", content: schemas.system },
    { role: "user", content: buildLintUserMessage(schemas.lint, pages, graph, roots.wikiRoot) },
  ];
  const { content: llmResponse } = await instrumentChat(
    { op: "lint", schemaHash: schemas.hash },
    messages,
  );

  let llmFields: Pick<LintReport, "missing_concepts" | "contradictions">;
  try {
    llmFields = parseLlmLintFields(llmResponse);
  } catch (err) {
    throw new LintError(`Failed to parse lint result: ${String(err)}`, err);
  }

  const report: LintReport = LintReportSchema.parse({
    orphaned,
    missing_concepts: llmFields.missing_concepts,
    contradictions: llmFields.contradictions,
    unsourced_syntheses,
  });

  // write _lint-report.md
  const reportPath = path.join(roots.wikiRoot, LINT_REPORT_REL);
  const fm: Record<string, unknown> = {
    title: "Lint Report",
    kind: "log",
    created: today,
    updated: today,
  };
  await writePage(reportPath, buildReportContent(report, today), fm, roots);

  return { report, reportPath, schemaHash: schemas.hash };
}
