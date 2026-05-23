# IMPLEMENT_TRACE

本ファイルは `ts_llm_wiki` の実装経過を時系列で記録する。`wiki/log.md` と同じ日付プレフィックス規約 `## [YYYY-MM-DD] <op> | <title>` を踏襲する。

## [2026-05-09] report | LLM Wiki summary

- Karpathy 公開の [LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) を読解。
- 本プロジェクト環境(Win11 + RTX4070 / TS / llama.cpp Docker / `unsloth/Qwen3.5-9B-GGUF`)に落とし込んだ報告書を作成。
- 成果物: [report/llm-wiki-summary.md](report/llm-wiki-summary.md)
- 次アクション: `docker/compose.yaml` 作成 → モデル取得 → `src/llm/client.ts` 疎通テスト。

## [2026-05-10] phase-1 | Project base initialization

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.editorconfig` 作成。
- `.gitattributes` で LF 統一、`.gitignore` を完全版(Obsidian 除外含む)に更新。
- `README.md` にセットアップ手順・worktree 運用・Obsidian 設定を記載。
- `wiki/`, `raw/`, `models/`, `schema/`, `docker/` のディレクトリ予約(`.gitkeep`)。
- `src/index.ts`(プレースホルダ) + `test/smoke.test.ts`(疎通テスト) 作成。

## [2026-05-10] phase-2 | LLM server Docker setup

- `docker/compose.yaml`: NVIDIA GPU pass-through, `LLAMA_*` 環境変数、healthcheck 付き。
- `docker/README.md`: 量子化選定表・セットアップ手順・トラブルシューティング。
- `.env.example`: `LLAMA_MODEL_FILE`, `LLAMA_PORT`, `LLAMA_CTX_SIZE`, `LLAMA_NGL` を定義。
- `scripts/check-gpu.ps1`: Docker 内で nvidia-smi を叩いて GPU パススルー確認。
- `scripts/download-model.ps1`: `huggingface-cli` 経由で GGUF モデルを `models/` に取得。(2026-05-10 fix で `hf` CLI に置換)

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

## [2026-05-10] fix | docker compose .env interpolation

- 症状: `docker compose -f docker/compose.yaml up` がリポルートからでも `LLAMA_MODEL_FILE is missing a value` で失敗。
- 原因: Compose v2 は `-f` の compose ファイル所在ディレクトリを project directory と解釈し、`.env` をそこから探す。リポルートの `.env` は無視される。
- 対策:
  - `docker/README.md`: Quick Start と Troubleshooting に `--project-directory .` を明示。
  - `docker/compose.yaml`: `${LLAMA_MODEL_FILE:?...}` のエラーメッセージに具体例とローカルファイル名であることを明記。
  - `.env.example`: コメントで「ローカルファイル名であって repo ID ではない」を明示。
- 検証: `docker compose --project-directory . -f docker/compose.yaml config` が `command: -m /models/Qwen3.5-9B-Q4_K_M.gguf` を出力することを確認。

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

## [2026-05-15] phase-6 | スキーマ層とプロンプト

- `schema/` 配下に system/ingest/query/lint プロンプトと page-templates を作成。
- `src/schema/loader.ts`: 7 スキーマファイルを並列読込し SHA-256 ハッシュを生成する不変オブジェクトを返す。
- `src/schema/contracts.ts`: `IngestPlanSchema` (上限 20 ページ) / `QueryResultSchema` / `LintReportSchema` を zod で定義。
- テスト 26 件追加、総計 84 件グリーン。

## [2026-05-16] phase-7 | Ingest パイプライン (MVP)

- `src/ops/ingest-plan.ts`: `parseIngestPlan()` で LLM レスポンスを JSON パース → `IngestPlanSchema` (zod) 検証。コードフェンス自動除去。`IngestPlanParseError` で失敗種別を区別。
- `src/ops/ingest.ts`: `runIngest()` を export。loadSchemas → readPage → listPages → chat → parsePlan → apply/dry-run の E2E パイプライン。`--apply` なしはドライラン (FS 変更ゼロ)。update アクションはバックアップ + マージ、create は frontmatter 新規生成。`rebuildIndex` (MissingIndexMarkerError は非致命的) → `appendLog` の順で後処理。エラー時はロールバック (create 削除 / update 復元 / index.md 復元)。
- `src/cli.ts`: `commander` で `wiki ingest <rawFile> [--apply] [--schema-dir]` を実装。`wiki query` / `wiki lint` は Phase 8 スタブ (exit 1)。
- `bin/wiki.mjs`: `node --import tsx src/cli.ts` をサブプロセスで起動するエントリポイント。error イベント・シグナル終了を適切にハンドル。
- 依存追加: `commander ^12.0.0` (prod)。`package.json` に `bin` フィールドと `wiki` スクリプト追加。
- テスト 23 件追加 (unit 15 件 + golden snapshot 5 件 = ingest.test.ts/ingest.golden.test.ts)、総計 107 件グリーン。
- コードレビュー指摘を反映: `pathSafeJoin` でパストラバーサル多層防御 (W-1)、ENOENT 以外のバックアップ失敗を例外化 (W-3)、index.md をロールバック対象に追加 (C-2)、bin/wiki.mjs のシグナル・エラーハンドリング追加 (C-1)。

## [2026-05-16] phase-8 | Query と Lint コマンド

- `src/wiki/links.ts`: `extractLinks()` (Obsidian `[[slug]]` / エイリアス / wiki/ プレフィックス対応) / `buildInboundGraph()` (全ページ事前登録、自己リンク除外) / `findOrphaned()` (index・log・_lint-report 除外) / `findUnsourcedSyntheses()` を新規実装。
- `src/ops/query.ts`: `runQuery()` を export。loadSchemas → listPages → chat → parseQueryResult の E2E。`--file-back` かつ confidence ≥ 0.7 で syntheses/ に保存 → rebuildIndex → appendLog。`QueryError` で JSON/zod 失敗を区別。
- `src/ops/lint.ts`: `runLint()` を export。構造解析 (links.ts) で orphaned/unsourced を確定 → LLM で missing_concepts/contradictions を取得 → 統合 → `_lint-report.md` に書込み。`--strict` 時は issues > 0 で exit(1)。`LintError` で失敗種別を区別。
- `src/cli.ts`: `wiki query <question> [--file-back] [--top-k] [--schema-dir]` と `wiki lint [--strict] [--schema-dir]` を Phase 8 スタブから完全実装に置換。
- テスト 41 件追加 (links 18 件 + query 12 件 + lint 11 件)、総計 148 件グリーン。型チェック (src + test) エラーなし。

## [2026-05-16] phase-9 | 観測性 + MCP 公開 (qmd 保留)

- `src/llm/types.ts` に `ChatResult` / `ChatUsage` を追加。`src/llm/client.ts` に `chatWithUsage()` を新設し、`response.usage` (OpenAI 互換) から `prompt_tokens` / `completion_tokens` を抽出 (欠落時 null)。既存 `chat()` は `chatWithUsage().content` を返す薄ラッパに置換し後方互換を維持。
- `src/config/env.ts` に `WIKI_METRICS_PATH` (optional) を追加。
- `src/obs/types.ts` + `src/obs/metrics.ts` を新設。`MetricEvent` (ts/op/model/schema_hash/tokens_in/out/latency_ms/status/error_kind/retries) を jsonl で `fs.appendFile` 追記。env 未設定なら no-op、失敗は `console.warn` で吸収し業務処理を壊さない。raw 本文・messages は記録しない (秘匿性)。
- `src/ops/ingest.ts` / `src/ops/query.ts` / `src/ops/lint.ts` で `chat` → `chatWithUsage` 切替 + `logMetric` 計装 (成功/失敗双方)。`schemaHash` は `loadSchemas().hash` を使用。既存 ops テストの `vi.mock` を `chatWithUsage` 対応に修正 (string を `ChatResult` shape に自動ラップする adapter で全 call site 無変更)。
- `scripts/bench.ts` を新設。`--mode jsonl --metrics-path` で既存 jsonl を集計し、op 別に n/ok/err/p50/p95/tokens-per-second を出力。`computeStats()` / `quantile()` / `formatStats()` を分離 export し `test/scripts/bench.test.ts` でユニット (11 件)。`package.json` に `bench` スクリプト追加。
- `@modelcontextprotocol/sdk ^1.29.0` を `dependencies` に追加。
- `src/mcp/tools.ts` を新設。3 ツール (`wiki.ingest|query|lint`) の zod 入力スキーマ + JSON Schema (手書き) + ハンドラを `buildToolHandlers({ runIngest?, runQuery?, runLint? })` で DI 可能に構成。`apply` は `z.boolean().default(false)` で暴走防止、description にも明記。ops エラーは `isError:true` の content にマッピング。`test/mcp/tools.test.ts` 13 件で zod default / 引数転送 / エラーマッピング / jsonSchema を検証。
- `src/mcp/server.ts` を新設。`Server` + `StdioServerTransport` で `tools/list` / `tools/call` を公開。`startMcpServer({ schemaDir?, signal?, transport? })` で AbortSignal による graceful shutdown と transport 差し替え (テスト用) をサポート。`test/mcp/server.test.ts` 3 件は `InMemoryTransport` 経由で SDK `Client` ↔ サーバの往復を検証 (実 stdio 不要)。
- `src/cli.ts` に `wiki mcp [--schema-dir]` サブコマンドを追加。`@modelcontextprotocol/sdk` は dynamic import で他コマンドの起動時間に影響させない。
- `README.md` (新規) に MCP 起動・metrics 有効化・bench 使い方を 1 セクション追加 (本コミットには未着手の場合は別途追記予定)。
- qmd 検索強化 (`src/search/qmd.ts` ほか) は本 phase ではスコープ外。将来 `src/ops/query.ts` の retriever 差替えポイントを抽出して導入する余地を残した。
- テスト合計: 既存 148 + 新規 9 (metrics) + 11 (bench) + 13 (tools) + 3 (server) + 3 (chatWithUsage) = 187 件グリーン (typecheck 別途確認)。

## [2026-05-17] phase-10 | Research command (Tavily web search + chained ingest)

- 新規 CLI サブコマンド `wiki research <theme> [--apply] [--queries N] [--results-per-query N] [--schema-dir]` を追加。テーマを LLM (op=`research`) で N 件の検索クエリに拡張 → 各クエリで Tavily Search API を呼ぶ → URL で重複排除し HARD_RAW_LIMIT=20 にクランプ → `raw/research/<theme-slug>/<result-slug>.md` を生成 → `--apply` 時は各 raw を順次 `runIngest({apply:true})` で wiki に反映、という連鎖を 1 コマンドで実行。
- `src/config/env.ts` に `TAVILY_API_KEY: z.string().min(1).optional()` を追加。`.env.example` にも案内行を追加。
- `schema/augment.md` を新規追加 (frontmatter + SYSTEM 再記 + 出力契約 `{"queries": [...]}`)。`src/schema/loader.ts` の `SCHEMA_FILES` にアルファベット順位置で `augment.md` を追加し `SchemaContent.augment` を露出。スキーマハッシュは自動で全 op に伝播 (既存ロジックそのまま)。
- `src/obs/types.ts` の `OpName` ユニオンに `"research"` を追加。`research` 自身も `instrumentChat` 経由で計装され `WIKI_METRICS_PATH` に jsonl 追記される。
- `src/search/types.ts` (`SearchResult`, `SearchError`) と `src/search/tavily.ts` (`tavilySearch`) を新設。`fetch` ベース、`maxRetries=3` の指数バックオフ、401/403=auth/即時 throw、4xx=client/即時 throw、5xx=server/リトライ、タイムアウト 30s 既定、`fetchFn` 注入でテスタブル。
- `src/ops/research.ts` に `runResearch(opts)` を実装。`ResearchError` 型、URL 重複排除 (score 高い側を残す)、slug 衝突 `-2/-3` 接尾辞回避、個別クエリの非 auth 失敗は warn ログで続行・全体停止しない設計。raw 書込みは `pathSafeJoin` 経由で `raw/research/<theme-slug>/` 配下に限定。
- `src/cli.ts` に `research` サブコマンドを追加 (ingest と同等のエラー処理パターン)。dry-run / apply 双方で生成クエリ・Tavily 件数・dedup・ingest 件数を stdout に進捗表示。
- `src/README.md` を更新。`## 6. wiki research` セクションを新設し、以降の章番号を 1 つずつ繰り下げ (`§8` を参照していた env テーブルも修正)。`TAVILY_API_KEY` 行と TROUBLESHOOTING 2 行を追加。
- テスト: `test/search/tavily.test.ts` 10 件 (正常応答 / 入力バリデーション / 401・400・500 リトライ / ネットワーク失敗 / parse 失敗)、`test/ops/research.test.ts` 13 件 (入力バリデーション / augment JSON parse / dedup / clamp / dry-run / apply / ingest 失敗伝播 / 部分クエリ失敗続行)。既存 ops モック (`test/ops/{ingest,ingest.golden,lint,query}.test.ts`) に `augment: "# Augment"` 行を追加し SchemaContent interface 拡張に追従。`test/schema/loader.test.ts` の `makeSchemaDir` にも `augment.md` を追加。

## [2026-05-18] phase-10 | Research raw content quality fix (Tavily raw_content + /extract)

- 症状: `raw/research/qwen35のアーキテクチャ/` 配下 12 本のうち、reddit 系は本文 1 行で切断、note は 1.5 行、Hugging Face はリンク列のみで本文ゼロ、と低品質 raw が大量発生し下流 ingest が事実抽出に必要な材料を欠いていた。
- 原因: `src/search/tavily.ts:84` の `search_depth: "basic"` と `:87` の `include_raw_content: false` で本文取得を抑制していたため、Tavily が snippet (数百字) のみを返却。`src/ops/research.ts:113` の `buildRawMd` がそれを加工せず raw md に埋込。
- `src/search/types.ts`: `SearchResult.raw_content?: string` を追加 (snippet と分離保持)。
- `src/search/tavily.ts`:
  - `tavilySearch` の body を `include_raw_content: "markdown"` に変更。`TavilySearchOptions.excludeDomains?: string[]` を追加 (指定時のみ `exclude_domains` を body に展開)。`parseResults` で `r.raw_content` を `SearchResult.raw_content` に拾う。
  - 新規エクスポート `tavilyExtract` / `TavilyExtractOptions` / `TavilyExtractItem` を追加。`POST https://api.tavily.com/extract` でフォーマット既定 `markdown`、空 urls は `SearchError("client")`。エラー分類 (auth/client/server/network/parse) と指数バックオフは `tavilySearch` と同等。
  - `api_key` を body から外し `Authorization: Bearer <key>` ヘッダに変更 (5xx 応答 text を `console.warn` でログ出力する経路があり、body 同梱では鍵漏洩のリスクがあったため、`tavilySearch`/`tavilyExtract` 両関数で対応)。
- `src/ops/research.ts`:
  - 定数追加: `MAX_EXTRACT_URLS=20`, `MIN_RAW_BYTES=800`, `DEFAULT_EXCLUDE_DOMAINS=["reddit.com","old.reddit.com","quora.com"]`。
  - `tavilySearch` 呼び出しに `excludeDomains: DEFAULT_EXCLUDE_DOMAINS` を渡し、本文取れないノイズ源を検索段で除外。
  - URL dedup + `HARD_RAW_LIMIT` クランプ後、`raw_content` が `MIN_RAW_BYTES` 未満の URL を `tavilyExtract` で一括補完。auth エラーは `ResearchError` で全体停止、その他は `console.warn` で snippet 続行 (ソースを捨てない)。
  - `buildRawMd` を 3 分岐に整理: (1) raw_content 充実 → そのまま使用・Note なし、(2) snippet あり → snippet + `> Note: 本文取得失敗 — snippet のみ`、(3) 両方空 → 空本文 + `> Note: 本文取得失敗 — 空のレスポンス` (奇形 md 回避)。frontmatter キーは無変更で後方互換。
- テスト: `test/search/tavily.test.ts` の既存 assert を Authorization ヘッダ + `include_raw_content="markdown"` の検証に更新。`test/ops/research.test.ts` に 6 件追加 (DEFAULT_EXCLUDE_DOMAINS の引き渡し / extract 呼び出しと本文差替 / rich なら extract を呼ばない / non-auth 失敗時の snippet フォールバック + Note 行 / auth エラーの ResearchError 化 / 両方空時の "空のレスポンス" Note 文言)。research 24 + tavily 11 = 35 件単体グリーン、全 222 件 (1 skip) グリーン。
- 想定リスク: `/extract` API のクレジット追加コスト (1 research 実行あたり最大 20 件)、raw_content 拡大による下流 ingest の LLM トークン消費増。`include_raw_content` 自体は basic search クレジット内で増分なし。
- スコープ外: 環境変数 `RESEARCH_EXCLUDE_DOMAINS` / `RESEARCH_MAX_EXTRACT_URLS` / `RESEARCH_MIN_RAW_BYTES` での運用ツマミ化は今回見送り (定数で固定、運用ログ蓄積後に再検討)。`search_depth: "advanced"` への格上げも見送り (コスト 2 倍、本対策で十分カバー可能と判断)。`augment.md` のクエリ生成プロンプト改善も別 PR とする。
- レビュー指摘 (S-2 abortCtrl 共有 / S-3 MAX_EXTRACT_URLS 切り捨て観測性 / N-1 mutate 慣習) は将来の並列化や運用知見の蓄積後に着手。現状コードでは未発火経路のため許容。

## [2026-05-20] phase-11 | Ingest 空コンテンツ＋JSON 不正出力の根本対策 (P1+P2+P3a+P4)

- 症状: `research --apply` 中 `LlmError: Empty content in LLM response` で 1 件失敗→全体停止。 既存レポート `ERROR_REPORT_EMPTY_RES.md` は「prompt が ctx を埋めた」と推定していた。
- 検証 (read-only): 失敗 raw を `/tokenize` で実測 → 2,855 tokens、chat-template 適用後 `prompt_tokens=3,984` (ctx 8,192 の 49%)。仮説否定。再現実験で `finish_reason=length` × `completion_tokens=4,208` × `reasoning_content` 4,149 字を観測。真因は **Qwen3.5 が thinking モデルで `<think>...</think>` 生成が出力枠を食い潰し `message.content=""` を返すこと**。`ERROR_REPORT_EMPTY_RES.md` に「Addendum (2026-05-20)」を追記し原因再診断を保存。
- P1: thinking 無効化と診断強化
  - `src/llm/types.ts`: `ChatOptions.disableThinking?: boolean` を追加。
  - `src/llm/client.ts`: `disableThinking===true` のとき `fullBody` に `chat_template_kwargs: { enable_thinking: false }` を条件付き付与 (query/research 経路は既定 false で thinking 維持・後方互換)。`content` が null/空のとき `finish_reason` / `usage.prompt_tokens` / `usage.completion_tokens` / `reasoning_content` 長を `LlmError("parse")` メッセージに含めるよう拡張、kind は据え置き。
  - `src/ops/ingest.ts`: `instrumentChat` 呼び出しに `{ disableThinking: true }` を渡す。
- P2: コンテキスト窓拡大
  - `.env` の `LLAMA_CTX_SIZE` を 8192 → 16384 に変更し `docker compose ... up -d --force-recreate llama-server` で反映。VRAM 16GB / Q4_K_M 9B + ctx 16K で総使用 ~8GB に収まることを確認。`/props` で `n_ctx=16384` を確認。
- P3a: JSON 出力の救済パーサ (P3b の temperature=0.3 上書きは E2E 検証で逆効果と判明し撤回)
  - `src/ops/ingest-plan.ts`: `repairJsonControlChars` を export 追加。文字列リテラル内の生 `\n` / `\r` / `\t` をエスケープ済み形に置換し、加えて `\X` (X が `"\\/bfnrtu` 以外) を `\\X` に二重化することで markdown 風バックスラッシュエスケープ (`\_OCR`, `\.`, `\#` 等) を救済。`parseIngestPlan` は素の `JSON.parse` で失敗時に repair 後を試行 (後方互換、通常経路の追加コストなし)。
  - P3b 試行記録: `temperature=0.3` を ingest 経路に適用 → 成功率が 50% → 10% へ悪化。Qwen3.5 は temp=1.0 学習で低温では markdown エスケープ癖が顕在化したため即時リバート。サンプリング既定値は据え置き。
- P4: オーケストレーション層の継続オプション
  - `src/ops/research.ts`: `ResearchOptions.continueOnIngestError?: boolean` と `ResearchResult.ingestErrors: Array<{rawPath,message}>` を追加。ingest ループの catch で true 時は記録して continue、false (既定) は従来通り `ResearchError` で stop。
  - `src/cli.ts`: `research` コマンドに `--continue-on-ingest-error` フラグ追加。失敗一覧を `[INGEST FAIL]` ブロックで stderr にサマリ表示。
- E2E 検証 (`scripts/verify-p1.ts` 新設、`runIngest` を直接 10 連 dry-run 呼び出し):
  - 改修前 (推定): empty content 多発で実質 0%。
  - P1 単独 (ctx 8192): empty content 0/10 ✅、別問題「raw 制御文字 JSON 不正」7 件で 30% 成功。
  - P1+P2 (ctx 16384): empty content 0/10 ✅、同問題 5 件で 50% 成功。
  - P1+P2+P3a+P3b (temp 0.3): empty content 0/10 ✅、温度低下で不正エスケープ 9 件発生し **10% に悪化** → P3b リバート。
  - **P1+P2+P3a 拡張 (最終): empty content 0/10 ✅、80% 成功**。残 2 件は (a) repair 後も別系統で parse 失敗 (低頻度) (b) `contradictions[]` 型違反の zod validation 失敗 (LLM 出力品質問題、parser 範囲外)。
  - P4 を組み合わせることでオーケストレーション層では 1 件失敗が全体停止を引き起こさず、実質 100% に近い完走率を達成可能。
- テスト: `test/llm/client.test.ts` +3 件 (disableThinking 有効時/未指定時、空 content 時の diagnostic 情報)。`test/ops/ingest-plan.test.ts` 新規 +11 件 (raw 制御文字 repair / 不正エスケープ repair / 救済経路の parseIngestPlan)。`test/ops/research.test.ts` +1 件 (continueOnIngestError=true での部分失敗集計)。全 237 件 pass / 1 skip (既存 integration、環境依存)。
- 想定リスク: (1) `chat_template_kwargs` は llama.cpp の OpenAI 互換実装が解釈する独自フィールドで、他バックエンド (本物 OpenAI 等) では無視されるか拒否される可能性がある。本プロジェクトは llama.cpp 専用なので問題なし。(2) repair の `inString` 追跡は素朴な状態機械で、JSON 構造の `\"` を quote 切替と誤判定しないようバックスラッシュ後の 1 文字を一括消費する設計だが、もし LLM が単独 `\` を末尾に残した場合は通過させ JSON.parse 失敗で従来通りエラー化される (安全側)。(3) `continueOnIngestError=true` で全件失敗しても exit 0 を返す。本オプションは「部分成功でも研究結果を捨てない」目的なので意図通りだが、CI 等で fail にしたい用途は別途 exit code 設計が必要。
- スコープ外: schema 違反 (`contradictions` を object 配列で返すケース) への zod 救済、`presence_penalty` 調整、E2E でキャプチャされた未識別の parse 失敗パターン (低頻度)、`scripts/verify-p1.ts` の CI 化、`ERROR_REPORT_EMPTY_RES.md` 原本の書き換え (Addendum 追記のみで履歴保全)。

## [2026-05-23] phase12 | research コマンドを Tavily + Brave Search の 2 本立てに

- 目的: `wiki research <theme>` が Tavily 単一プロバイダで Web 検索しており Brave 独自クロール対象の URL が `raw/research/<theme>/` に降りてこなかった。発見ソースを増やし下流 ingest の事実カバレッジを厚くする。
- 設計判断: `SearchProvider` 抽象は導入せず (2 プロバイダで YAGNI)、`tavily.ts` と同型の `brave.ts` を追加して `research.ts` 内で薄くマージする。両者一致した URL のみ `providers: [tavily, brave]` を持ち、ソート上位に並べることで「2 ソース合致」signal を下流に残す。
- 変更ファイル:
  - `src/config/env.ts`: `BRAVE_SEARCH_API_KEY` を optional で追加。
  - `src/search/types.ts`: `SearchResult` に `provider: SearchProviderName` (必須) と `providers?: SearchProviderName[]` (マージ後のみセット) を追加。
  - `src/search/tavily.ts`: 既存パーサで `provider: "tavily"` を必ずスタンプ。
  - `src/search/brave.ts` (新規): `https://api.search.brave.com/res/v1/web/search` を `X-Subscription-Token` ヘッダで叩く。`description→content`、`age→published_date`、順位ベース合成スコア (`1 - i*0.05`)、HTML タグ除去、`-site:` 演算子による excludeDomains 対応、429 を server 系扱いでバックオフリトライ、tavily.ts と同じ `SearchError` discipline。
  - `src/ops/research.ts`: 両キー読込 (片方欠落は warn のみで継続、両方欠落で `ResearchError`)、各クエリで `tavilySearch` / `braveSearch` を並列実行、URL dedup を「高スコア側を主とし providers を Set マージ、raw_content は長い方、published_date は無い側を補完」に変更、ソートは `providers.length` 降順 → score 降順 → URL 安定化、frontmatter を `providers: [...]` + `source: "<join>"` に拡張。Tavily キー無し (Brave-only 運用) では `tavilyExtract` を skip。`ResearchResult.searchCounts` の型を `Record<string, { tavily; brave }>` へ変更。
  - `src/cli.ts`: description を "Tavily + Brave" に更新、`[TAVILY]` ログを `[SEARCH] "q" -> tavily:N brave:M` に統合。
  - `.env.example`: `BRAVE_SEARCH_API_KEY` のコメント例を追記 (Brave 未取得でも Tavily 単独で動く旨を明記)。
- テスト:
  - `test/search/brave.test.ts` 新規 15 件: ヘッダ検証、description→content + age→published_date + provider="brave" + 合成スコア、`-site:` の付与、count 20 上限クランプ、入力検証 (auth/client)、HTTP 401→auth、400→client、429 と 500 のリトライ成功、3 回失敗で server、network リトライ、`web.results` 欠落→空配列、本文非オブジェクト→parse。
  - `test/search/tavily.test.ts` +2 件アサーション: `provider: "tavily"` がスタンプされていること。
  - `test/ops/research.test.ts`: `vi.mock("../../src/search/brave.js")` 追加、beforeEach で BRAVE キー設定 + `mockBrave.mockResolvedValue([])`、`makeResults` に provider 引数を追加、既存 30 件アサーションを `providers: [tavily]` / `source: "tavily"` の新形式と `searchCounts: {tavily,brave}` 形に追従。新規 5 件: 両プロバイダ同 URL→`providers:[tavily,brave]`、Brave 固有 URL→`providers:[brave]`、マージ済 URL を単独高スコアより優先ソート、Brave キー欠落で Tavily-only にフォールバック (warn)、Tavily キー欠落で Brave-only 運用 (extract skip)。
  - 全 257 pass / 1 skip (既存 LLM integration、環境依存)。`typecheck` / `typecheck:test` clean。lint も修正ファイル全件 clean (既存の pre-existing lint error は不変)。
- 後方互換: 旧 raw md の `source: tavily` フィールドを読むスクリプトが居ても、新形式 `source: "tavily"` / `"brave"` / `"tavily+brave"` で読める。`providers: [...]` は追加フィールドなので前方互換。
- 想定リスク: (1) Brave Free 1 req/s レート — 並列クエリで 429 を踏みうるが、`brave.ts` 内で server 系扱いの指数バックオフ (500ms→1500ms→4500ms) で吸収。本格的なクライアントスロットリングは別 PR。(2) Brave は本文を返さないので Brave 固有 URL の raw_content は `tavilyExtract` 依存 — Tavily キー無しの純 Brave 運用では snippet のみで `buildRawMd` の既存 fallback note が出る。(3) `searchCounts` の型変更は呼び出し側 (CLI / 戻り値消費者) に影響するが、本リポ内では cli.ts のみが消費しており同 PR で更新済み。
- スコープ外: `SearchProvider` インターフェース化 (3 プロバイダ目で再考)、Brave 専用の本文取得 (Brave Summarizer API 等)、`raw/` 既存ファイルの frontmatter マイグレーション、Brave 検索深度・freshness パラメータの露出。
- 検証: 単体テストはモックベースで完結 (Brave 実キー不要)。E2E (`node --env-file-if-exists=.env --import tsx src/cli.ts research "..." --queries 2 --results-per-query 5 [--apply]`) はユーザーが `BRAVE_SEARCH_API_KEY` を `.env` に設定後に手動で実施する工程として `C:\Users\watar\.claude\plans\research-tavily-brave-search-raw-golden-lark.md` に整理済み。注: `npm run wiki -- ...` 経由だと npm が `--queries` / `--results-per-query` / `--apply` を CLI コンフィグとして食ってしまい子プロセスに渡らないので、E2E は必ず上記の `node` 直接実行で行う。

## [2026-05-23] phase12-fix | .env 読込パスの欠落を修正

- 症状: E2E dry-run 中、`.env` に `BRAVE_SEARCH_API_KEY` を正しく書いても `[research] BRAVE_SEARCH_API_KEY not set — falling back to Tavily-only` 警告が出る。
- 原因解明: 本プロジェクトは `dotenv` を install / import しておらず、Node プロセスは `.env` を一切読み込んでいなかった。`TAVILY_API_KEY` が今まで動いていたのはユーザーがシェル / Windows ユーザー環境変数として export していた偶然による (`.env` 経由ではない)。今回 Brave キーを `.env` にのみ追加したため初めて顕在化。`PLAN.md:187` には devDependency として `dotenv` が予定されていたが実装漏れ。
- 修正: Node 22 標準の `--env-file-if-exists=.env` を `npm run wiki` スクリプトに追加 (`package.json` の `scripts.wiki` を `node --env-file-if-exists=.env --import tsx src/cli.ts` に変更)。新規パッケージ依存を増やさず最小差分。`.env` が無いとき stderr に通知のみで CLI は継続するため、`ingest` / `query` / `lint` など key 不要コマンドへの副作用なし。`engines.node` を `>=20` → `>=22.6` に bump (フラグの最小サポートバージョン)。
- worktree 運用注意: `--env-file-if-exists` は CWD 相対で解決するため、worktree 内で実行する場合は worktree ルートに `.env` を置く必要がある (本フィックス対応中にメインリポ `C:\Users\watar\ts_llm_wiki\.env` から worktree 内に `.env` をコピー済み、`.gitignore` 対象なので追跡されない)。
- 検証: `node --env-file-if-exists=.env --import tsx -e "...loadEnv()..."` で `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` 両者が長さ込みで取得されることを確認。単体テスト 58/58 green を維持。
- 想定リスク: (1) Node 20.0-22.5 のユーザーが本フラグを解釈できず CLI が起動失敗。`engines` で明示済み、ユーザーは 22.17 で問題なし。(2) `--env-file-if-exists` は `.env` 不在時 stderr に短い notice (`... not found. Continuing without it.`) を出す。情報通知レベルなのでスクリプト連携には影響しない想定。
- スコープ外: `dotenv` パッケージ導入 (今回不要)、`.env` 探索のリポルート遡及 (worktree から自動探索したい場合は dotenv に切替が必要 — 別 PR の判断)。
