import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_SCHEMA_DIR = path.resolve(__dirname, "../../schema");

export interface SchemaContent {
  readonly system: string;
  readonly ingest: string;
  readonly query: string;
  readonly lint: string;
  readonly augment: string;
  readonly templates: {
    readonly entity: string;
    readonly concept: string;
    readonly synthesis: string;
  };
  /** SHA-256 hex digest of all schema file contents in stable alphabetical path order. */
  readonly hash: string;
}

function computeHash(entries: [string, string][]): string {
  const h = createHash("sha256");
  for (const [relPath, content] of entries) {
    h.update(relPath);
    h.update("\0");
    h.update(content);
    h.update("\0");
  }
  return h.digest("hex");
}

// Sorted alphabetically — drives both Promise.all and SHA-256 hash input.
const SCHEMA_FILES = [
  "augment.md",
  "ingest.md",
  "lint.md",
  "page-templates/concept.md",
  "page-templates/entity.md",
  "page-templates/synthesis.md",
  "query.md",
  "system.md",
] as const;

export async function loadSchemas(schemaDir?: string): Promise<Readonly<SchemaContent>> {
  const dir = schemaDir ?? DEFAULT_SCHEMA_DIR;

  let contents: string[];
  try {
    contents = await Promise.all(
      SCHEMA_FILES.map((f) => fs.readFile(path.join(dir, f), "utf-8")),
    );
  } catch (err) {
    throw new Error(`Failed to load schema files from "${dir}": ${String(err)}`);
  }

  const entries = SCHEMA_FILES.map((f, i) => [f, contents[i]] as [string, string]);
  const hash = computeHash(entries);

  const [augment, ingest, lint, concept, entity, synthesis, query, system] = contents;

  return Object.freeze({
    system,
    ingest,
    query,
    lint,
    augment,
    templates: Object.freeze({ entity, concept, synthesis }),
    hash,
  });
}
