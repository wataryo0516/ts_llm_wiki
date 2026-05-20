/**
 * P1 (thinking 無効化) の E2E 検証スクリプト。
 * 失敗していた raw を dry-run ingest で N 回連続実行し、確率的バグの再現有無を計測する。
 *
 * 使い方:
 *   node --import tsx scripts/verify-p1.ts [N]
 *
 * 既定 N=10。書き込みは行わない（apply: false）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { runIngest } from "../src/ops/ingest.js";
import { chat } from "../src/llm/client.js";
import { loadSchemas } from "../src/schema/loader.js";
import { readPage } from "../src/wiki/io.js";

const FAILED_RAW = "C:/Users/watar/ts_llm_wiki/raw/research/qwen35の技術的特徴/qwen35アリババが発表したフラッグシップ大規模言語モデル.md";
const RAW_ROOT = "C:/Users/watar/ts_llm_wiki/raw";
const WIKI_ROOT = path.resolve(import.meta.dirname, "..", "wiki");

const N = Number(process.argv[2] ?? "10");

interface RunResult {
  i: number;
  ok: boolean;
  ms: number;
  pageCount?: number;
  errorKind?: string;
  errorMessage?: string;
}

async function once(i: number): Promise<RunResult> {
  const t0 = Date.now();
  try {
    const r = await runIngest({
      rawPath: FAILED_RAW,
      apply: false,
      roots: { rawRoot: RAW_ROOT, wikiRoot: WIKI_ROOT },
    });
    return { i, ok: true, ms: Date.now() - t0, pageCount: r.plan.pages.length };
  } catch (err) {
    const e = err as { name?: string; message?: string; cause?: { kind?: string; message?: string } };
    return {
      i,
      ok: false,
      ms: Date.now() - t0,
      errorKind: e.cause?.kind ?? e.name ?? "unknown",
      errorMessage: (e.cause?.message ?? e.message ?? String(err)).slice(0, 200),
    };
  }
}

async function dumpFailureSample(): Promise<void> {
  console.log("Capturing a failure sample (calling LLM directly until parse fails)...");
  const schemas = await loadSchemas();
  const rawPage = await readPage(FAILED_RAW, { rawRoot: RAW_ROOT, wikiRoot: WIKI_ROOT });
  const rawSlug = "raw/research/qwen35の技術的特徴/qwen35アリババが発表したフラッグシップ大規模言語モデル";
  const userMsg = [
    "[SYSTEM RESTATEMENT]", schemas.ingest, "",
    "## Source Document", "Slug: " + rawSlug, "---", rawPage.content, "---", "",
    "## Existing Wiki Pages", "(empty)", "",
    "Return only the JSON ingest plan, no other text.",
  ].join("\n");
  const messages = [
    { role: "system" as const, content: schemas.system },
    { role: "user" as const, content: userMsg },
  ];
  for (let attempt = 1; attempt <= 5; attempt++) {
    const content = await chat(messages, { disableThinking: true });
    let stripped = content.trim();
    const fenced = stripped.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
    if (fenced && fenced[1]) stripped = fenced[1].trim();
    try {
      JSON.parse(stripped);
      console.log(`  attempt ${attempt}: parsed OK (len=${content.length}) — retrying for failure`);
    } catch (e) {
      const out = `C:/Users/watar/ts_llm_wiki/.claude/worktrees/peaceful-varahamihira-75c7a5/verify-p1-failure-sample.txt`;
      await fs.writeFile(out, `parse_error: ${String(e)}\n---raw response (${content.length} chars)---\n${content}\n---stripped (${stripped.length} chars)---\n${stripped}\n`, "utf-8");
      console.log(`  attempt ${attempt}: PARSE FAILED, dumped to ${out}`);
      console.log(`  parse_error: ${String(e)}`);
      console.log(`  raw_head: ${JSON.stringify(content.slice(0, 200))}`);
      console.log(`  raw_tail: ${JSON.stringify(content.slice(-200))}`);
      console.log(`  stripped_tail_around_error: ${JSON.stringify(stripped.slice(-300))}`);
      return;
    }
  }
  console.log("  All 5 attempts parsed OK — no failure to capture.");
}

async function main(): Promise<void> {
  console.log(`P1 verification: ${N} consecutive dry-run ingest calls`);
  console.log(`raw: ${FAILED_RAW}`);
  console.log(`wikiRoot: ${WIKI_ROOT}`);
  console.log("");

  const results: RunResult[] = [];
  for (let i = 1; i <= N; i++) {
    process.stdout.write(`run ${i}/${N}... `);
    const r = await once(i);
    results.push(r);
    if (r.ok) {
      console.log(`OK (${r.ms}ms, ${r.pageCount} pages planned)`);
    } else {
      console.log(`FAIL (${r.ms}ms, kind=${r.errorKind}) ${r.errorMessage}`);
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  const failCount = N - okCount;
  const avgMs = Math.round(results.reduce((a, r) => a + r.ms, 0) / N);
  console.log("");
  console.log(`Summary: ${okCount}/${N} OK, ${failCount} failed, avg ${avgMs}ms`);
  if (failCount > 0) {
    console.log("FAILED runs:");
    for (const r of results.filter((x) => !x.ok)) {
      console.log(`  #${r.i} kind=${r.errorKind} msg=${r.errorMessage}`);
    }
    console.log("");
    await dumpFailureSample();
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Script crashed:", e);
  process.exit(2);
});
