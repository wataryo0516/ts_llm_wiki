import path from "node:path";
import { Command } from "commander";
import { runIngest } from "./ops/ingest.js";
import { runQuery } from "./ops/query.js";
import { runLint } from "./ops/lint.js";
import { runResearch } from "./ops/research.js";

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
  .command("research <theme>")
  .description("Augment a theme with LLM, web-search via Tavily + Brave, save results to raw/, and optionally ingest")
  .option("--apply", "Write raw/ files and chain ingest --apply (default: dry-run)", false)
  .option("--queries <n>", "Number of LLM-generated search queries", "3")
  .option("--results-per-query <n>", "Max results per query per provider", "5")
  .option("--schema-dir <dir>", "Override schema directory path")
  .option("--continue-on-ingest-error", "Skip and report individual ingest failures instead of aborting", false)
  .action(
    async (
      theme: string,
      options: { apply: boolean; queries: string; resultsPerQuery: string; schemaDir?: string; continueOnIngestError: boolean },
    ) => {
      const queries = parseInt(options.queries, 10);
      const resultsPerQuery = parseInt(options.resultsPerQuery, 10);
      if (!Number.isFinite(queries) || queries <= 0) {
        process.stderr.write(`Error: --queries must be a positive integer (got "${options.queries}")\n`);
        process.exit(1);
      }
      if (!Number.isFinite(resultsPerQuery) || resultsPerQuery <= 0) {
        process.stderr.write(`Error: --results-per-query must be a positive integer (got "${options.resultsPerQuery}")\n`);
        process.exit(1);
      }
      try {
        process.stdout.write(`[RESEARCH] theme: ${JSON.stringify(theme)}\n`);
        const result = await runResearch({
          theme,
          apply: options.apply,
          queries,
          resultsPerQuery,
          ...(options.schemaDir !== undefined && { schemaDir: options.schemaDir }),
          continueOnIngestError: options.continueOnIngestError,
        });

        result.generatedQueries.forEach((q, i) => {
          process.stdout.write(`[${i + 1}/${result.generatedQueries.length}] Generated query: ${JSON.stringify(q)}\n`);
        });
        for (const [q, c] of Object.entries(result.searchCounts)) {
          process.stdout.write(
            `[SEARCH] ${JSON.stringify(q)} -> tavily:${c.tavily} brave:${c.brave}\n`,
          );
        }
        process.stdout.write(`[DEDUP] ${result.totalFetched} -> ${result.uniqueCount} unique results\n`);

        if (result.written.length === 0) {
          process.stdout.write(`\n[DRY RUN] ${result.planned.length} raw page(s) planned (use --apply to write + ingest):\n`);
          for (const p of result.planned) {
            process.stdout.write(`  ${p.rawPath}  ${JSON.stringify(p.title)}\n`);
          }
        } else {
          process.stdout.write(`\n[APPLIED] ${result.written.length} raw page(s) written to raw/research/${result.themeSlug}/\n`);
          process.stdout.write(`[INGEST] processing ${result.ingested.length} raw page(s)...\n`);
          let totalWiki = 0;
          for (const ing of result.ingested) {
            process.stdout.write(`  ingest ${ing.rawPath} -> ${ing.written.length} wiki page(s)\n`);
            totalWiki += ing.written.length;
            if (ing.contradictions.length > 0) {
              process.stderr.write(`    [WARN] ${ing.contradictions.length} contradiction(s) in ${ing.rawPath}\n`);
            }
          }
          if (result.ingestErrors.length > 0) {
            process.stderr.write(`\n[INGEST FAIL] ${result.ingestErrors.length} raw(s) failed to ingest:\n`);
            for (const e of result.ingestErrors) {
              process.stderr.write(`  ${e.rawPath}\n    ${e.message.slice(0, 200)}\n`);
            }
          }
          process.stdout.write(`[DONE] research complete: ${result.written.length} raw, ${totalWiki} wiki page(s)\n`);
        }
      } catch (err) {
        process.stderr.write(`Error: ${String(err)}\n`);
        process.exit(1);
      }
    },
  );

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
