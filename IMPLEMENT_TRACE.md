# IMPLEMENT_TRACE

本ファイルは `ts_llm_wiki` の実装経過を時系列で記録する。`wiki/log.md` と同じ日付プレフィックス規約 `## [YYYY-MM-DD] <op> | <title>` を踏襲する。

## [2026-05-09] report | LLM Wiki summary

- Karpathy 公開の [LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) を読解。
- 本プロジェクト環境(Win11 + RTX4070 / TS / llama.cpp Docker / `unsloth/Qwen3.5-9B-GGUF`)に落とし込んだ報告書を作成。
- 成果物: [report/llm-wiki-summary.md](report/llm-wiki-summary.md)
- 次アクション: `docker/compose.yaml` 作成 → モデル取得 → `src/llm/client.ts` 疎通テスト。

## [2026-05-10] phase-2 | LLM server Docker setup

- `docker/compose.yaml`: NVIDIA GPU pass-through, `LLAMA_*` 環境変数、healthcheck 付き。
- `docker/README.md`: 量子化選定表・セットアップ手順・トラブルシューティング。
- `.env.example`: `LLAMA_MODEL_FILE`, `LLAMA_PORT`, `LLAMA_CTX_SIZE`, `LLAMA_NGL` を定義。
- `scripts/check-gpu.ps1`: Docker 内で nvidia-smi を叩いて GPU パススルー確認。
- `scripts/download-model.ps1`: `huggingface-cli` 経由で GGUF モデルを `models/` に取得。

## [2026-05-10] phase-1 | Project base initialization

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.editorconfig` 作成。
- `.gitattributes` で LF 統一、`.gitignore` を完全版(Obsidian 除外含む)に更新。
- `README.md` にセットアップ手順・worktree 運用・Obsidian 設定を記載。
- `wiki/`, `raw/`, `models/`, `schema/`, `docker/` のディレクトリ予約(`.gitkeep`)。
- `src/index.ts`(プレースホルダ) + `test/smoke.test.ts`(疎通テスト) 作成。

## [2026-05-10] phase-4 | Wiki I/O and write boundary

- `src/wiki/paths.ts`: プロジェクトルート解決、`WikiRoots` 型、`isInsideDir()` 境界判定。
- `src/wiki/frontmatter.ts`: `gray-matter` ラッパ、`zod` で frontmatter スキーマ検証、キーソート・LF 末尾の安定シリアライズ。
- `src/wiki/io.ts`: `readPage`, `writePage`, `listPages`, `pathSafeJoin`。`raw/` 不変・`wiki/` 書込みを型と実行時で強制。
- `test/wiki/io.test.ts`: 読み書き・再帰列挙・除外フィルタを検証。
- `test/wiki/io.boundary.test.ts`: `raw/` 書込み・パストラバーサル・プロジェクト外書込みを全拒否。
- 依存追加: `gray-matter`, `zod`。
