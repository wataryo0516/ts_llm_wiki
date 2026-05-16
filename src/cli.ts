import path from "node:path";
import { Command } from "commander";
import { runIngest } from "./ops/ingest.js";
import { runQuery } from "./ops/query.js";
import { runLint } from "./ops/lint.js";

export const program = new Command();

program.name("wiki").description("ts-llm-wiki CLI — powered by llama.cpp / Qwen").version("0.1.0");

program
  .command("ingest <rawFile>")
  .description("Ingest a raw source file and generate wiki pages")
  .option("--apply", "Write changes to disk (default: dry-run)", false)
  .option("--schema-dir <dir>", "Override schema directory path")
  .action(async (rawFile: string, options: { apply: boolean; schemaDir?: string }) => {
    const rawPath = path.resolve(rawFile);
    try {
      const result = await runIngest({ rawPath, apply: options.apply, schemaDir: options.schemaDir });

      if (result.written.length === 0) {
        process.stdout.write(`[DRY RUN] ${result.plan.pages.length} page(s) planned (use --apply to write):\n`);
        for (const p of result.plan.pages) {
          process.stdout.write(`  ${p.action.padEnd(6)} ${p.path}  "${p.title}"\n`);
        }
      } else {
        process.stdout.write(`[APPLIED] ${result.written.length} page(s) written:\n`);
        for (const p of result.plan.pages) {
          process.stdout.write(`  ${p.action}  ${p.path}\n`);
        }
      }

      if (result.contradictions.length > 0) {
        process.stderr.write(`\n[WARN] Contradictions detected:\n`);
        for (const c of result.contradictions) {
          process.stderr.write(`  - ${c}\n`);
        }
      }
    } catch (err) {
      process.stderr.write(`Error: ${String(err)}\n`);
      process.exit(1);
    }
  });

program
  .command("query <question>")
  .description("Query the wiki with a natural-language question")
  .option("--file-back", "Save answer as synthesis page if confidence >= 0.7", false)
  .option("--top-k <n>", "Max pages in context (0 = all)", "0")
  .option("--schema-dir <dir>", "Override schema directory path")
  .action(async (question: string, options: { fileBack: boolean; topK: string; schemaDir?: string }) => {
    const topK = parseInt(options.topK, 10);
    if (!Number.isFinite(topK)) {
      process.stderr.write(`[WARN] --top-k "${options.topK}" is not a valid integer; using all pages.\n`);
    }
    try {
      const result = await runQuery({
        question,
        fileBack: options.fileBack,
        topK: Number.isFinite(topK) && topK > 0 ? topK : undefined,
        schemaDir: options.schemaDir,
      });

      process.stdout.write(`\n${result.answer}\n`);
      process.stdout.write(`\nConfidence: ${result.confidence.toFixed(2)}\n`);

      if (result.citations.length > 0) {
        process.stdout.write(`\nCitations (${result.citations.length}):\n`);
        for (const c of result.citations) {
          process.stdout.write(`  ${c}\n`);
        }
      }

      if (result.savedTo) {
        process.stdout.write(`\n[FILE-BACK] Saved to: ${result.savedTo}\n`);
      }
    } catch (err) {
      process.stderr.write(`Error: ${String(err)}\n`);
      process.exit(1);
    }
  });

program
  .command("mcp")
  .description("Start MCP stdio server exposing wiki.ingest|query|lint tools")
  .option("--schema-dir <dir>", "Override schema directory path")
  .action(async (options: { schemaDir?: string }) => {
    const ac = new AbortController();
    const onSignal = (): void => ac.abort();
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
    try {
      const { startMcpServer } = await import("./mcp/server.js");
      await startMcpServer({
        ...(options.schemaDir !== undefined && { schemaDir: options.schemaDir }),
        signal: ac.signal,
      });
      // stdio が閉じるまでプロセスは生きる (MCP SDK 側で読み続ける)
    } catch (err) {
      process.stderr.write(`MCP server failed: ${String(err)}\n`);
      process.exit(1);
    }
  });

program
  .command("lint")
  .description("Lint the wiki for structural issues and contradictions")
  .option("--strict", "Exit non-zero if issues are found", false)
  .option("--schema-dir <dir>", "Override schema directory path")
  .action(async (options: { strict: boolean; schemaDir?: string }) => {
    try {
      const result = await runLint({ strict: options.strict, schemaDir: options.schemaDir });
      const { report, reportPath } = result;
      const totalIssues =
        report.orphaned.length +
        report.missing_concepts.length +
        report.contradictions.length +
        report.unsourced_syntheses.length;

      process.stdout.write(`\nLint report: ${reportPath}\n`);
      process.stdout.write(`\nSummary:\n`);
      process.stdout.write(`  Orphaned pages:      ${report.orphaned.length}\n`);
      process.stdout.write(`  Missing concepts:    ${report.missing_concepts.length}\n`);
      process.stdout.write(`  Contradictions:      ${report.contradictions.length}\n`);
      process.stdout.write(`  Unsourced syntheses: ${report.unsourced_syntheses.length}\n`);

      if (options.strict && totalIssues > 0) {
        process.stderr.write(`\n[STRICT] ${totalIssues} issue(s) found.\n`);
        process.exit(1);
      }
    } catch (err) {
      process.stderr.write(`Error: ${String(err)}\n`);
      process.exit(1);
    }
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`${String(err)}\n`);
  process.exit(1);
});
