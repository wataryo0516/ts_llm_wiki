import path from "node:path";
import { Command } from "commander";
import { runIngest } from "./ops/ingest.js";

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
  .description("Query the wiki (not yet implemented — Phase 8)")
  .action(() => {
    process.stderr.write("query: not yet implemented (Phase 8)\n");
    process.exit(1);
  });

program
  .command("lint")
  .description("Lint the wiki (not yet implemented — Phase 8)")
  .action(() => {
    process.stderr.write("lint: not yet implemented (Phase 8)\n");
    process.exit(1);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`${String(err)}\n`);
  process.exit(1);
});
