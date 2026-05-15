import { IngestPlanSchema, type IngestPlan } from "../schema/contracts.js";

export class IngestPlanParseError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "IngestPlanParseError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function parseIngestPlan(llmResponse: string): IngestPlan {
  // 1. コードフェンスを除去 (```json ... ``` または ``` ... ```)
  let jsonStr = llmResponse.trim();
  const fenced = jsonStr.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  if (fenced) {
    jsonStr = fenced[1].trim();
  }

  // 2. JSON パース
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    const preview = llmResponse.slice(0, 200);
    throw new IngestPlanParseError(`LLM response is not valid JSON: ${preview}`, err);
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
