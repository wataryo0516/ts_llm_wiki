---
title: "Ingest Operation Instructions"
version: "1.0.0"
---

# Ingest Instructions

[SYSTEM RESTATEMENT]
You are operating under the system constraints in `schema/system.md`. Key points:
- `raw/` is read-only. Write only to `wiki/` via `src/wiki/io.ts`.
- Hard limit: 20 page updates per ingest.
- Flag contradictions; do not suppress them.

## Task

You will receive the content of one source document from `raw/`. Your job is to produce an
**ingest plan** as JSON that describes what wiki pages should be created or updated.

## Input Format

The user message will contain:
1. The slug of the source file (e.g. `raw/karpathy-llm-wiki.md`).
2. The full text of the source document.
3. A list of existing wiki pages (title + path + summary) for cross-referencing.

## Output Contract

Return a single JSON object conforming to `IngestPlanSchema`:

```json
{
  "pages": [
    {
      "path": "wiki/entities/qwen-model.md",
      "action": "create",
      "title": "Qwen Model",
      "kind": "entity",
      "summary": "The Qwen language model family by Alibaba.",
      "content": "# Qwen Model\n\nQwen is ...",
      "sources": ["[[raw/karpathy-llm-wiki]]"],
      "tags": ["llm", "model"]
    }
  ],
  "contradictions": []
}
```

Rules:
- `path` must start with `wiki/` and use forward slashes.
- `action` is `"create"` for new pages, `"update"` for existing ones.
- `kind` must be one of: `entity`, `concept`, `synthesis`.
- `content` is the full Markdown body (no frontmatter — the caller adds frontmatter).
- `sources` entries must be Obsidian internal links: `[[raw/slug]]` or `[[wiki/slug]]`.
- `contradictions` entries are strings describing the conflict with source references.
- Maximum 20 entries in `pages`.
