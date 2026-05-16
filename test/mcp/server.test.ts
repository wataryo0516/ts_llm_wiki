import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startMcpServer } from "../../src/mcp/server.js";

interface CallToolResp {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}

interface ListToolsResp {
  tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
}

async function connectInMemory(): Promise<{ client: Client; close: () => Promise<void> }> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await startMcpServer({ transport: serverTransport });
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
    },
  };
}

describe("startMcpServer — in-memory transport", () => {
  it("tools/list で 3 ツールを列挙する", async () => {
    const { client, close } = await connectInMemory();
    try {
      const resp = (await client.listTools()) as ListToolsResp;
      const names = resp.tools.map((t) => t.name);
      expect(names).toEqual(["wiki.ingest", "wiki.query", "wiki.lint"]);
      const ingest = resp.tools.find((t) => t.name === "wiki.ingest")!;
      expect(ingest.description).toContain("apply defaults to false");
      expect(ingest.inputSchema).toMatchObject({ type: "object" });
    } finally {
      await close();
    }
  });

  it("tools/call で未知ツールは isError:true を返す", async () => {
    const { client, close } = await connectInMemory();
    try {
      const resp = (await client.callTool({
        name: "wiki.unknown",
        arguments: {},
      })) as CallToolResp;
      expect(resp.isError).toBe(true);
      expect(resp.content[0]!.text).toContain("Unknown tool");
    } finally {
      await close();
    }
  });

  it("tools/call で不正入力 (rawPath 空) は isError:true", async () => {
    const { client, close } = await connectInMemory();
    try {
      const resp = (await client.callTool({
        name: "wiki.ingest",
        arguments: { rawPath: "" },
      })) as CallToolResp;
      expect(resp.isError).toBe(true);
      expect(resp.content[0]!.text).toContain("Invalid input");
    } finally {
      await close();
    }
  });
});
