import path from "node:path";
import { z } from "zod";
import { runIngest, IngestError } from "../ops/ingest.js";
import { runQuery, QueryError } from "../ops/query.js";
import { runLint, LintError } from "../ops/lint.js";
import { LlmError } from "../llm/types.js";

export const IngestInputSchema = z.object({
  rawPath: z.string().min(1, "rawPath is required"),
  apply: z.boolean().default(false),
  schemaDir: z.string().optional(),
});
export type IngestInput = z.infer<typeof IngestInputSchema>;

export const QueryInputSchema = z.object({
  question: z.string().min(1, "question is required"),
  fileBack: z.boolean().default(false),
  topK: z.number().int().positive().optional(),
  schemaDir: z.string().optional(),
});
export type QueryInput = z.infer<typeof QueryInputSchema>;

export const LintInputSchema = z.object({
  strict: z.boolean().default(false),
  schemaDir: z.string().optional(),
});
export type LintInput = z.infer<typeof LintInputSchema>;

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface ToolDef<I> {
  name: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  /** JSON Schema for MCP `tools/list`. 手書きで保持し依存最小化 */
  jsonSchema: Record<string, unknown>;
  handler: (input: I) => Promise<ToolResult>;
}

export interface ToolDeps {
  runIngest?: typeof runIngest;
  runQuery?: typeof runQuery;
  runLint?: typeof runLint;
}

function errorToResult(err: unknown): ToolResult {
  const name =
    err instanceof IngestError
      ? "IngestError"
      : err instanceof QueryError
        ? "QueryError"
        : err instanceof LintError
          ? "LintError"
          : err instanceof LlmError
            ? `LlmError(${err.kind})`
            : "Error";
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text", text: `${name}: ${msg}` }],
  };
}

export function buildToolHandlers(deps: ToolDeps = {}): {
  ingest: ToolDef<IngestInput>;
  query: ToolDef<QueryInput>;
  lint: ToolDef<LintInput>;
  all: Array<ToolDef<unknown>>;
} {
  const _ingest = deps.runIngest ?? runIngest;
  const _query = deps.runQuery ?? runQuery;
  const _lint = deps.runLint ?? runLint;

  const ingest: ToolDef<IngestInput> = {
    name: "wiki.ingest",
    description:
      "Ingest a raw source file and generate/update wiki pages. apply defaults to false (dry-run). Set apply=true to write changes.",
    inputSchema: IngestInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        rawPath: { type: "string", description: "Path to raw/ source file" },
        apply: {
          type: "boolean",
          default: false,
          description: "Set true to write changes; default is dry-run.",
        },
        schemaDir: { type: "string", description: "Override schema directory path" },
      },
      required: ["rawPath"],
    },
    handler: async (input) => {
      try {
        const result = await _ingest({
          rawPath: path.resolve(input.rawPath),
          apply: input.apply,
          ...(input.schemaDir !== undefined && { schemaDir: input.schemaDir }),
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  dryRun: !input.apply,
                  plannedPages: result.plan.pages.length,
                  pages: result.plan.pages.map((p) => ({
                    action: p.action,
                    path: p.path,
                    title: p.title,
                  })),
                  written: result.written,
                  contradictions: result.contradictions,
                  schemaHash: result.schemaHash,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return errorToResult(err);
      }
    },
  };

  const query: ToolDef<QueryInput> = {
    name: "wiki.query",
    description: "Query the wiki with a natural-language question and get a citation-backed answer.",
    inputSchema: QueryInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "The question to ask the wiki" },
        fileBack: {
          type: "boolean",
          default: false,
          description: "If true and confidence >= 0.7, save the answer as a synthesis page",
        },
        topK: { type: "integer", minimum: 1, description: "Max number of pages in context" },
        schemaDir: { type: "string", description: "Override schema directory path" },
      },
      required: ["question"],
    },
    handler: async (input) => {
      try {
        const result = await _query({
          question: input.question,
          fileBack: input.fileBack,
          ...(input.topK !== undefined && { topK: input.topK }),
          ...(input.schemaDir !== undefined && { schemaDir: input.schemaDir }),
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        return errorToResult(err);
      }
    },
  };

  const lint: ToolDef<LintInput> = {
    name: "wiki.lint",
    description: "Lint the wiki for structural issues (orphaned pages, unsourced syntheses, missing concepts, contradictions).",
    inputSchema: LintInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        strict: {
          type: "boolean",
          default: false,
          description: "Reserved (CLI flag). Has no effect on MCP output content.",
        },
        schemaDir: { type: "string", description: "Override schema directory path" },
      },
    },
    handler: async (input) => {
      try {
        const result = await _lint({
          strict: input.strict,
          ...(input.schemaDir !== undefined && { schemaDir: input.schemaDir }),
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  reportPath: result.reportPath,
                  report: result.report,
                  schemaHash: result.schemaHash,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return errorToResult(err);
      }
    },
  };

  return {
    ingest,
    query,
    lint,
    all: [ingest as ToolDef<unknown>, query as ToolDef<unknown>, lint as ToolDef<unknown>],
  };
}
