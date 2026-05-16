import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { buildToolHandlers, type ToolDef, type ToolDeps } from "./tools.js";
import type { WikiRoots } from "../wiki/io.js";
import { runIngest } from "../ops/ingest.js";
import { runQuery } from "../ops/query.js";
import { runLint } from "../ops/lint.js";

const SERVER_NAME = "ts-llm-wiki";
const SERVER_VERSION = "0.1.0";

export interface StartMcpOptions {
  schemaDir?: string;
  /** wiki/raw root を MCP サーバレベルで固定する (cwd 依存を回避) */
  roots?: WikiRoots;
  signal?: AbortSignal;
  /** テスト用に transport を差し替え可能 */
  transport?: Transport;
  /** テスト用に ops を差し替え可能 */
  deps?: ToolDeps;
}

/**
 * MCP サーバ層で roots を ops 呼出に固定するためのラッパ群を作る。
 * roots が未指定なら ops 標準の `defaultRoots` (cwd 依存) を使う。
 */
function buildRootBoundDeps(roots: WikiRoots | undefined, base: ToolDeps): ToolDeps {
  if (roots === undefined) return base;
  const _ingest = base.runIngest ?? runIngest;
  const _query = base.runQuery ?? runQuery;
  const _lint = base.runLint ?? runLint;
  return {
    runIngest: (opts) => _ingest({ ...opts, roots: opts.roots ?? roots }),
    runQuery: (opts) => _query({ ...opts, roots: opts.roots ?? roots }),
    runLint: (opts) => _lint({ ...opts, roots: opts.roots ?? roots }),
  };
}

export async function startMcpServer(opts: StartMcpOptions = {}): Promise<Server> {
  const deps = buildRootBoundDeps(opts.roots, opts.deps ?? {});
  const tools = buildToolHandlers(deps);
  const byName = new Map<string, ToolDef<unknown>>();
  for (const t of tools.all) byName.set(t.name, t);

  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => {
    return {
      tools: tools.all.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.jsonSchema,
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const { name, arguments: args } = req.params;
    const def = byName.get(name);
    if (!def) {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
    }
    const parsed = def.inputSchema.safeParse(args ?? {});
    if (!parsed.success) {
      return {
        isError: true,
        content: [{ type: "text", text: `Invalid input: ${parsed.error.message}` }],
      };
    }
    // schemaDir のフォローアップ: 副作用なしで新オブジェクトを作る
    const baseData = parsed.data as { schemaDir?: string } & Record<string, unknown>;
    const data =
      baseData.schemaDir === undefined && opts.schemaDir !== undefined
        ? { ...baseData, schemaDir: opts.schemaDir }
        : baseData;
    const result = await def.handler(data);
    return result as CallToolResult;
  });

  const transport = opts.transport ?? new StdioServerTransport();
  await server.connect(transport);

  if (opts.signal) {
    opts.signal.addEventListener(
      "abort",
      () => {
        void server.close();
      },
      { once: true },
    );
  }

  return server;
}
