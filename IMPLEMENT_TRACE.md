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
- `scripts/download-model.ps1`: `huggingface-cli` 経由で GGUF モデルを `models/` に取得。(2026-05-10 fix で `hf` CLI に置換)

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

## [2026-05-10] fix | download-model.ps1 PS5.1/hf-cli

- `scripts/download-model.ps1`: Windows PowerShell 5.1 で `Join-Path` の 3 引数呼び出しが `PositionalParameterNotFound` になる不具合を修正(2 段ネストへ変更)。併せて `huggingface_hub` v1.x で削除された `huggingface-cli` を新名 `hf` に置き換え。
- `docker/README.md`, `PLAN.md`: 上記に合わせ `huggingface-cli` 表記を `hf` CLI に整合(歴史記録 `report/llm-wiki-summary.md` は変更せず)。
- 検証: PS 5.1 Desktop で `Join-Path` 解決が `...\models` を返すこと、`Get-Command hf` が PATH 解決することを確認。実ダウンロードは未実走(約 5.5 GB のため任意手動)。

## [2026-05-12] phase-3 | LLM client and config layer

- `src/config/env.ts`: zod で `LLAMA_BASE_URL` / `LLAMA_TIMEOUT_MS` を検証。未設定時はデフォルト値を適用。
- `src/config/sampling.ts`: 6 つのサンプリング値の単一ソース。OpenAI 標準フィールド (`temperature`, `top_p`, `presence_penalty`) と llama.cpp 拡張フィールド (`top_k`, `min_p`, `repetition_penalty`) を分けて管理。
- `src/llm/types.ts`: `Message`, `ChatOptions`, `LlmError`（`kind: "network"|"client"|"server"|"parse"`）を定義。
- `src/llm/client.ts`: `chat(messages, opts?)` を export。`openai` SDK で llama.cpp の `/v1` を叩く。拡張フィールドは `RequestOptions.body` にマージして送信。指数バックオフ最大 3 回リトライ（5xx・ネットワークエラーのみ、4xx は即例外）。SDK 組み込みリトライは `maxRetries:0` で無効化。
- `test/llm/client.test.ts`: `vi.mock` のファクトリでエラークラスを実物保持しつつ OpenAI コンストラクタのみモック。6 サンプリング値の送信確認・上書き優先度・4xx 即例外・5xx/ネットワークの 3 回リトライ・content null の parse エラーを検証（計 10 テスト）。
- `test/llm/client.integration.test.ts`: `SKIP_LLM=false` 時のみ実行。`npm run test:llm` 専用（通常の `npm test` では完全スキップ）。
- 依存追加: `openai`。
- 発覚事項: openai SDK v4.x に `APIStatusError` は存在しない。`APIError`（HTTP ステータス付き基底クラス）と `APIConnectionError`（ネットワーク障害）に分けて instanceof 判定。

## [2026-05-13] phase-5 | Index and log management

- `src/wiki/categories.ts`: `groupByKind()` で `WikiPage[]` を `KnownKind`（entity/concept/synthesis/raw）でグループ化。`"index"` / `"log"` は `KIND_ORDER` 外なので自動除外。
- `src/wiki/index.ts`: `rebuildIndex(roots?)` を export。`wiki/index.md` の `<!-- AUTO-INDEX:START -->` ～ `<!-- AUTO-INDEX:END -->` 間を差し替え。マーカー欠落時は `MissingIndexMarkerError`。Obsidian wikilink フォーマット `[[relPath|title]]` + optional ` — summary`。Windows パス区切りを `/` に変換。
- `src/wiki/log.ts`: `appendLog(op, title, date?, roots?)` を export。フォーマット `## [YYYY-MM-DD] op | title`。同一エントリの重複チェックで冪等性を保証。`log.md` 未存在時は ENOENT をキャッチして新規作成。日付は `new Date().toLocaleDateString("sv-SE")` で外部依存なし。
- `wiki/index.md`: AUTO-INDEX マーカー入りスケルトン（kind: index）。
- `wiki/log.md`: 空ログスケルトン（kind: log）。
- `test/wiki/index.test.ts`: `rebuildIndex` の 15 テスト（マーカーエラー・除外・ソート・wikilink・summary・冪等性・ネストパス）。
- `test/wiki/log.test.ts`: `appendLog` の 12 テスト（作成・フォーマット・冪等性・追記・日付省略・空行区切り）。
- 全 58 テスト通過（llm 統合テスト 1 件は SKIP_LLM 未設定でスキップ）。
- 発覚事項: `serializePage` (gray-matter/js-yaml) が YYYY-MM-DD 日付値をクォートして出力するため、テストアサーションは `/updated: '?YYYY-MM-DD'?/` の regex マッチで吸収。

## [2026-05-10] fix | docker compose .env interpolation

- 症状: `docker compose -f docker/compose.yaml up` がリポルートからでも `LLAMA_MODEL_FILE is missing a value` で失敗。
- 原因: Compose v2 は `-f` の compose ファイル所在ディレクトリを project directory と解釈し、`.env` をそこから探す。リポルートの `.env` は無視される。
- 対策:
  - `docker/README.md`: Quick Start と Troubleshooting に `--project-directory .` を明示。
  - `docker/compose.yaml`: `${LLAMA_MODEL_FILE:?...}` のエラーメッセージに具体例とローカルファイル名であることを明記。
  - `.env.example`: コメントで「ローカルファイル名であって repo ID ではない」を明示。
- 検証: `docker compose --project-directory . -f docker/compose.yaml config` が `command: -m /models/Qwen3.5-9B-Q4_K_M.gguf` を出力することを確認。

## [2026-05-15] phase-6 | スキーマ層とプロンプト

- `schema/` 配下に system/ingest/query/lint プロンプトと page-templates を作成。
- `src/schema/loader.ts`: 7 スキーマファイルを並列読込し SHA-256 ハッシュを生成する不変オブジェクトを返す。
- `src/schema/contracts.ts`: `IngestPlanSchema` (上限 20 ページ) / `QueryResultSchema` / `LintReportSchema` を zod で定義。
- テスト 26 件追加、総計 84 件グリーン。

## [2026-05-16] phase-8 | Query と Lint コマンド

- `src/wiki/links.ts`: `extractLinks()` (Obsidian `[[slug]]` / エイリアス / wiki/ プレフィックス対応) / `buildInboundGraph()` (全ページ事前登録、自己リンク除外) / `findOrphaned()` (index・log・_lint-report 除外) / `findUnsourcedSyntheses()` を新規実装。
- `src/ops/query.ts`: `runQuery()` を export。loadSchemas → listPages → chat → parseQueryResult の E2E。`--file-back` かつ confidence ≥ 0.7 で syntheses/ に保存 → rebuildIndex → appendLog。`QueryError` で JSON/zod 失敗を区別。
- `src/ops/lint.ts`: `runLint()` を export。構造解析 (links.ts) で orphaned/unsourced を確定 → LLM で missing_concepts/contradictions を取得 → 統合 → `_lint-report.md` に書込み。`--strict` 時は issues > 0 で exit(1)。`LintError` で失敗種別を区別。
- `src/cli.ts`: `wiki query <question> [--file-back] [--top-k] [--schema-dir]` と `wiki lint [--strict] [--schema-dir]` を Phase 8 スタブから完全実装に置換。
- テスト 41 件追加 (links 18 件 + query 12 件 + lint 11 件)、総計 148 件グリーン。型チェック (src + test) エラーなし。

## [2026-05-16] phase-7 | Ingest パイプライン (MVP)

- `src/ops/ingest-plan.ts`: `parseIngestPlan()` で LLM レスポンスを JSON パース → `IngestPlanSchema` (zod) 検証。コードフェンス自動除去。`IngestPlanParseError` で失敗種別を区別。
- `src/ops/ingest.ts`: `runIngest()` を export。loadSchemas → readPage → listPages → chat → parsePlan → apply/dry-run の E2E パイプライン。`--apply` なしはドライラン (FS 変更ゼロ)。update アクションはバックアップ + マージ、create は frontmatter 新規生成。`rebuildIndex` (MissingIndexMarkerError は非致命的) → `appendLog` の順で後処理。エラー時はロールバック (create 削除 / update 復元 / index.md 復元)。
- `src/cli.ts`: `commander` で `wiki ingest <rawFile> [--apply] [--schema-dir]` を実装。`wiki query` / `wiki lint` は Phase 8 スタブ (exit 1)。
- `bin/wiki.mjs`: `node --import tsx src/cli.ts` をサブプロセスで起動するエントリポイント。error イベント・シグナル終了を適切にハンドル。
- 依存追加: `commander ^12.0.0` (prod)。`package.json` に `bin` フィールドと `wiki` スクリプト追加。
- テスト 23 件追加 (unit 15 件 + golden snapshot 5 件 = ingest.test.ts/ingest.golden.test.ts)、総計 107 件グリーン。
- コードレビュー指摘を反映: `pathSafeJoin` でパストラバーサル多層防御 (W-1)、ENOENT 以外のバックアップ失敗を例外化 (W-3)、index.md をロールバック対象に追加 (C-2)、bin/wiki.mjs のシグナル・エラーハンドリング追加 (C-1)。
