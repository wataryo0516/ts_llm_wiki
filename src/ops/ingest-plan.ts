import { IngestPlanSchema, type IngestPlan } from "../schema/contracts.js";

export class IngestPlanParseError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "IngestPlanParseError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * LLM が JSON 文字列リテラル内に生改行/タブや markdown 風の不正バックスラッシュ
 * エスケープ (\_ , \. , \# 等) を混入させて返すことがあるため、パース失敗時の救済として:
 *   - 文字列内の生 \n / \r / \t をエスケープ済み形に置換する
 *   - 文字列内の \X (X が JSON 仕様の有効エスケープ文字 "\\/bfnrtu 以外) を \\X に二重化する
 * バックスラッシュとクォート状態を 1 パスで追跡する素朴な実装。
 */
const VALID_JSON_ESCAPE_CHARS = '"\\/bfnrtu';

export function repairJsonControlChars(s: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\") {
      // バックスラッシュは次の 1 文字と組で判定する
      const next = i + 1 < s.length ? s[i + 1]! : undefined;
      if (inString && next !== undefined && !VALID_JSON_ESCAPE_CHARS.includes(next)) {
        // 文字列内で不正なエスケープ — バックスラッシュを二重化し、次文字をリテラルとして消費
        out += "\\\\" + next;
        i++;
      } else if (inString && next !== undefined) {
        // 文字列内で有効なエスケープ — \X をそのまま出力して次文字も消費
        // (次の反復で next を quote 切替や別の \ として再処理させないため)
        out += "\\" + next;
        i++;
      } else {
        // 文字列外、または末尾の孤立 \ — そのまま通す
        out += ch;
      }
      continue;
    }
    if (ch === "\"") {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === "\n") { out += "\\n"; continue; }
      if (ch === "\r") { out += "\\r"; continue; }
      if (ch === "\t") { out += "\\t"; continue; }
    }
    out += ch;
  }
  return out;
}

export function parseIngestPlan(llmResponse: string): IngestPlan {
  // 1. コードフェンスを除去 (```json ... ``` または ``` ... ```)
  let jsonStr = llmResponse.trim();
  const fenced = jsonStr.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  if (fenced) {
    jsonStr = fenced[1].trim();
  }

  // 2. JSON パース (失敗時は文字列内の生制御文字を補修して再試行)
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (_firstErr) {
    try {
      parsed = JSON.parse(repairJsonControlChars(jsonStr));
    } catch (err) {
      const preview = llmResponse.slice(0, 200);
      throw new IngestPlanParseError(`LLM response is not valid JSON: ${preview}`, err);
    }
  }

  // 3. zod バリデーション
  const result = IngestPlanSchema.safeParse(parsed);
  if (!result.success) {
    throw new IngestPlanParseError(
      `IngestPlan validation failed: ${result.error.message}`,
      result.error,
    );
  }

  return result.data;
}
