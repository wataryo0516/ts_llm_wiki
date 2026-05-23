import fs from "node:fs/promises";
import path from "node:path";
import { loadSchemas } from "../schema/loader.js";
import { readPage, writePage, listPages, type WikiPage, type WikiRoots } from "../wiki/io.js";
import { rebuildIndex, MissingIndexMarkerError } from "../wiki/index.js";
import { appendLog } from "../wiki/log.js";
import { defaultRoots, pathSafeJoin } from "../wiki/paths.js";
import { parseIngestPlan } from "./ingest-plan.js";
import { type IngestPlan } from "../schema/contracts.js";
import type { Message } from "../llm/types.js";
import { instrumentChat } from "../obs/instrument.js";
import { loadEnv } from "../config/env.js";

export interface IngestOptions {
  rawPath: string;
  apply: boolean;
  roots?: WikiRoots;
  schemaDir?: string;
  date?: string;
}

export interface IngestResult {
  plan: IngestPlan;
  written: string[];
  contradictions: string[];
  schemaHash: string;
}

export class IngestError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "IngestError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function buildUserMessage(
  ingestPrompt: string,
  rawSlug: string,
  rawContent: string,
  existingPages: WikiPage[],
  maxRawChars: number,
): string {
  // raw 本文が長すぎると LLM プロンプトが膨らみタイムアウトする (LLAMA_INGEST_MAX_RAW_CHARS, 既定 40000 chars)。
  // 先頭 maxRawChars 文字のみ残し、末尾を切り詰める。切り詰めた場合はマーカを追記する。
  // 単位は code point (Unicode 文字数)。`String.prototype.slice` は UTF-16 unit 単位で切るため、
  // 絵文字や補助漢字 (surrogate pair) の境界で孤立 high surrogate を残し得る。
  // `Array.from(s)` は code point 単位で分割するためサロゲートペアを保護する。
  const codepoints = Array.from(rawContent);
  let effectiveRaw = rawContent;
  if (codepoints.length > maxRawChars) {
    effectiveRaw =
      codepoints.slice(0, maxRawChars).join("") +
      `\n\n[TRUNCATED: original ${codepoints.length} chars, kept first ${maxRawChars} chars]`;
  }

  const context = existingPages
    .map((p) => {
      const title = String(p.matter["title"] ?? path.basename(p.filePath, ".md"));
      const summary = String(p.matter["summary"] ?? "");
      return `- [[${p.filePath}|${title}]]${summary ? ` — ${summary}` : ""}`;
    })
    .join("\n");

  return [
    "[SYSTEM RESTATEMENT]",
    ingestPrompt,
    "",
    "## Source Document",
    `Slug: ${rawSlug}`,
    "---",
    effectiveRaw,
    "---",
    "",
    "## Existing Wiki Pages",
    context || "(empty — no existing wiki pages yet)",
    "",
    "Return only the JSON ingest plan, no other text.",
  ].join("\n");
}

export async function runIngest(opts: IngestOptions): Promise<IngestResult> {
  const roots = opts.roots ?? defaultRoots;
  const today = opts.date ?? new Date().toLocaleDateString("sv-SE");

  // 1. スキーマロード
  const schemas = await loadSchemas(opts.schemaDir);

  // 2. raw ソース読込
  const rawPage = await readPage(opts.rawPath, roots);
  if (rawPage.kind !== "raw") {
    throw new IngestError(`Expected a raw/ file, got: ${opts.rawPath}`);
  }
  const rawSlug =
    "raw/" +
    path.relative(roots.rawRoot, rawPage.filePath).replace(/\\/g, "/").replace(/\.md$/, "");
  const rawTitle = String(rawPage.matter["title"] ?? path.basename(opts.rawPath, ".md"));

  // 3. 既存 wiki ページ一覧
  const existingPages = await listPages(roots);

  // 4. メッセージ構築
  // raw 本文の文字数上限を env から取得し、超過時のみ警告を stderr に出す (サイレント切り詰め回避)。
  // 文字数カウントは buildUserMessage と揃えて code point (Array.from の長さ) で測る。
  const env = loadEnv();
  const maxRawChars = env.LLAMA_INGEST_MAX_RAW_CHARS;
  const rawCodepointLen = Array.from(rawPage.content).length;
  if (rawCodepointLen > maxRawChars) {
    process.stderr.write(
      `[ingest] WARN: raw content truncated ${rawCodepointLen} -> ${maxRawChars} chars (LLAMA_INGEST_MAX_RAW_CHARS=${maxRawChars})\n`,
    );
  }
  const messages: Message[] = [
    { role: "system", content: schemas.system },
    {
      role: "user",
      content: buildUserMessage(schemas.ingest, rawSlug, rawPage.content, existingPages, maxRawChars),
    },
  ];

  // 5. LLM 呼び出し (計装)
  // disableThinking: Qwen3.5 thinking モデルの reasoning が出力枠を使い切って
  // 空 content を返す事象を防ぐため、ingest 経路では thinking を抑止する。
  const { content: llmResponse } = await instrumentChat(
    { op: "ingest", schemaHash: schemas.hash },
    messages,
    { disableThinking: true },
  );

  // 6. プランパース・バリデーション
  let plan: IngestPlan;
  try {
    plan = parseIngestPlan(llmResponse);
  } catch (err) {
    throw new IngestError(`Failed to parse ingest plan: ${String(err)}`, err);
  }

  // 7. ドライラン
  if (!opts.apply) {
    return { plan, written: [], contradictions: plan.contradictions, schemaHash: schemas.hash };
  }

  // 8. 適用フロー
  // 8a. update アクションの既存ファイルをバックアップ
  const backups = new Map<string, string>();
  for (const page of plan.pages) {
    if (page.action !== "update") continue;
    const absPath = path.join(roots.wikiRoot, page.path.slice("wiki/".length));
    try {
      const original = await fs.readFile(absPath, "utf-8");
      backups.set(absPath, original);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new IngestError(`Failed to backup ${absPath} for rollback`, err);
      }
      // ENOENT: file does not exist yet, treat as create on rollback
    }
  }

  // 8b. ページ書き込み
  const written: string[] = [];
  // Backup index.md so it can be restored if post-write steps fail
  const indexPath = path.join(roots.wikiRoot, "index.md");
  let indexBackup: string | undefined;
  try {
    indexBackup = await fs.readFile(indexPath, "utf-8");
  } catch {
    // index.md absent — no backup needed
  }

  try {
    for (const page of plan.pages) {
      const absPath = pathSafeJoin(roots.wikiRoot, page.path.slice("wiki/".length));

      let fm: Record<string, unknown>;
      if (page.action === "update" && backups.has(absPath)) {
        const existing = await readPage(absPath, roots);
        fm = {
          ...existing.matter,
          title: page.title,
          kind: page.kind,
          updated: today,
          summary: page.summary,
          ...(page.sources !== undefined && { sources: page.sources }),
          ...(page.tags !== undefined && { tags: page.tags }),
        };
      } else {
        fm = {
          title: page.title,
          kind: page.kind,
          created: today,
          updated: today,
          summary: page.summary,
          ...(page.sources !== undefined && { sources: page.sources }),
          ...(page.tags !== undefined && { tags: page.tags }),
        };
      }

      await writePage(absPath, page.content, fm, roots);
      written.push(absPath);
    }

    // 8c. インデックス再構築
    try {
      await rebuildIndex(roots);
    } catch (err) {
      if (err instanceof MissingIndexMarkerError) {
        console.warn(`[ingest] Warning: ${String(err)}`);
      } else {
        throw err;
      }
    }

    // 8d. ログ追記
    await appendLog("ingest", rawTitle, opts.date, roots);
  } catch (err) {
    // ロールバック
    const rollbackErrors: string[] = [];
    // Restore index.md if it was modified by rebuildIndex
    if (indexBackup !== undefined) {
      try {
        await fs.writeFile(indexPath, indexBackup, "utf-8");
      } catch (rbErr) {
        rollbackErrors.push(`index.md: ${String(rbErr)}`);
      }
    }
    for (const p of written) {
      const wasCreate = !backups.has(p);
      try {
        if (wasCreate) {
          await fs.rm(p, { force: true });
        } else {
          const original = backups.get(p);
          if (original !== undefined) {
            await fs.writeFile(p, original, "utf-8");
          }
        }
      } catch (rbErr) {
        rollbackErrors.push(`${p}: ${String(rbErr)}`);
      }
    }
    const suffix =
      rollbackErrors.length > 0
        ? ` (rollback errors: ${rollbackErrors.join(", ")})`
        : "";
    throw new IngestError(`Failed to apply ingest plan: ${String(err)}${suffix}`, err);
  }

  return { plan, written, contradictions: plan.contradictions, schemaHash: schemas.hash };
}
