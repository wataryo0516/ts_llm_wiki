# ts_llm_wiki

LLM-driven knowledge wiki inspired by [Andrej Karpathy's "LLM Wiki"](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f).
Runs fully local on Win11 + RTX4070 16GB using llama.cpp + Qwen3.5-9B-GGUF via Docker.

## Stack

- **Runtime**: Node.js 20+ / TypeScript (strict)
- **LLM**: llama.cpp Docker image + `unsloth/Qwen3.5-9B-GGUF` (Q4_K_M recommended)
- **Sampling defaults**: `temperature=1.0 top_p=0.95 top_k=20 min_p=0.0 presence_penalty=1.5 repetition_penalty=1.0`
- **Wiki viewer**: Obsidian (open `wiki/` as vault)
- **Version control**: git

## Quick Start

> Prerequisites: Phase 2 creates `docker/compose.yaml` + `.env.example`; Phase 7 creates `src/cli.ts`.
> Below is the full setup sequence once all phases are complete.

```bash
# 1. Install dependencies
npm install

# 2. Copy env template (available after Phase 2)
cp .env.example .env

# 3. Start LLM server — requires Docker, GPU, and Phase 2 (docker/compose.yaml)
docker compose -f docker/compose.yaml up -d

# 4. Run CLI — available after Phase 7 (src/cli.ts)
node --import tsx/esm src/cli.ts wiki ingest raw/my-article.md --apply
```

## Phase Worktree Workflow

Each implementation phase runs in a git worktree:

```powershell
# Create worktree for a new phase
git worktree add worktrees/phase-N -b phase/N

# Work in the worktree, then commit
git -C worktrees/phase-N add -p
git -C worktrees/phase-N commit -m "feat(phase-N): ..."

# After approval, merge to main
git merge --no-ff phase/N -m "merge: phase-N complete"
git worktree remove worktrees/phase-N
git branch -d phase/N
```

## Obsidian Setup

- Open `wiki/` as the Obsidian vault (not the project root).
- Web Clipper output → `raw/`; attachments → `raw/assets/`.
- `wiki/.obsidian/workspace*` and `wiki/.obsidian/plugins/` are gitignored (personal state).
  Shared settings (theme, appearance) can be committed if desired.

## Directory Layout

```
ts_llm_wiki/
├─ raw/          # Immutable source material (read-only for LLM)
│   └─ assets/
├─ wiki/         # LLM-authored Markdown (Obsidian vault)
│   ├─ index.md
│   ├─ log.md
│   ├─ entities/
│   ├─ concepts/
│   └─ syntheses/
├─ src/          # TypeScript source
├─ test/         # Vitest tests
├─ docker/       # llama.cpp Docker setup
├─ schema/       # Prompt schema and templates
├─ models/       # GGUF model files (gitignored)
├─ report/       # Design reports
├─ PLAN.md       # Implementation plan
└─ IMPLEMENT_TRACE.md
```

## MCP Server (Phase 9)

`wiki.ingest` / `wiki.query` / `wiki.lint` を MCP (Model Context Protocol) ツールとして公開できる。Claude Code / OpenCode などから stdio で接続する。

```bash
# 起動 (stdio サーバ)
npm run wiki -- mcp

# Claude Code (config.json) などからは次のような mcpServers エントリで接続:
# {
#   "mcpServers": {
#     "ts-llm-wiki": {
#       "command": "node",
#       "args": ["--import", "tsx", "<absolute path>/src/cli.ts", "mcp"]
#     }
#   }
# }
```

`wiki.ingest` は `apply` 既定 `false` (dry-run)。書込みには `{"apply": true}` を明示指定する必要がある。

> **注意**: MCP サーバは起動時の `cwd` を `wiki/` ・ `raw/` の親ディレクトリ (プロジェクトルート) として解釈する。Claude Code 等から起動する場合は `cwd` をプロジェクトルートに固定するか、`rawPath` を絶対パスで渡す。プログラム的に固定したい場合は `startMcpServer({ roots: { wikiRoot, rawRoot } })` を直接呼ぶ。

## Observability (Phase 9)

`WIKI_METRICS_PATH` を設定すると、各 LLM 呼出が jsonl で追記される (未設定なら完全 no-op)。raw 本文・messages 内容は記録されない。

```bash
# 1 ingest を計測しながら実行
WIKI_METRICS_PATH=.wiki-metrics.jsonl npm run wiki -- ingest raw/sample.md --apply
```

各行: `{"ts":"...","op":"ingest","model":"...","schema_hash":"...","tokens_in":N,"tokens_out":N,"latency_ms":N,"status":"ok","retries":0}`

> **注意**: 観測ロガーは同一プロセス内の連続追記前提。複数プロセスから同一 `WIKI_METRICS_PATH` を共有すると行混入の可能性があるため、並行運用時はプロセス別パス (例: `WIKI_METRICS_PATH=.metrics/${PID}.jsonl`) に分けること。

## Bench (Phase 9)

```bash
# jsonl メトリクスを op 別に集計 (p50/p95/トークン/秒/失敗率)
npm run bench -- --metrics-path .wiki-metrics.jsonl
```

出力例: `op=ingest n=5 ok=5 err=0 err_rate=0.0% p50=2143ms p95=3801ms tok_in/s=412.3 tok_out/s=78.5`

## IMPLEMENT_TRACE.md Convention

Each phase completion appends one entry:

```
## [YYYY-MM-DD] <op> | <title>
```

Example: `## [2026-05-10] phase-1 | Project base initialization`
