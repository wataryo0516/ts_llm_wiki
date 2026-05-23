# ts-llm-wiki CLI Reference

`wiki` コマンドの使い方と事例集。**仕様の Single Source of Truth は [src/cli.ts](cli.ts)** であり、本ドキュメントとの差異があった場合はコード側が優先される。

セットアップ・Docker・Obsidian 設定はルート [../README.md](../README.md) を参照。

- 対象バージョン: `0.1.0`（[package.json](../package.json)）
- CLI フレームワーク: Commander.js v12
- サブコマンド: `ingest` / `query` / `lint` / `research` / `mcp`

---

## 1. 起動方法

3 通りの起動方法がある。挙動はすべて同じ。

```bash
# (A) インストール後の bin（推奨）
wiki <cmd> [options]

# (B) npm script 経由（開発時。-- の後にサブコマンドを置く）
npm run wiki -- <cmd> [options]

# (B') --apply 用ショートカット（npm script 経由で --apply が消える問題の回避）
npm run wiki:ingest:apply   -- <rawFile>
npm run wiki:research:apply -- <theme>

# (C) 直接実行（IDE デバッグ等。--queries 等のフラグも確実に通る）
node --env-file-if-exists=.env --import tsx src/cli.ts <cmd> [options]
```

> **注意**: 現在の npm (v11 系) は `npm run wiki -- ... --foo` の `--foo` を「npm 自身の CLI コンフィグ」として解釈・消費してしまう挙動が残っており、`--apply` / `--queries` / `--results-per-query` 等の CLI フラグが子プロセスに届かない。`--apply` だけなら (B') の専用スクリプトを使えば回避できる。それ以外のフラグを指定するときは (A) の bin か (C) の直接実行を使うこと。

ヘルプ:

```bash
wiki --help                # 全サブコマンド一覧
wiki ingest --help         # サブコマンド別オプション
```

---

## 2. 共通オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--schema-dir <dir>` | `./schema` を自動検出 | プロンプトスキーマのディレクトリを上書き。指定すると `schema_hash`（観測性メトリクスに記録される値）が変わる。実験中のプロンプトと本番運用を切り分けるときに使う。|

---

## 3. `wiki ingest <rawFile>`

`raw/` 配下の Markdown を LLM に渡し、`wiki/` 配下の entity / concept / synthesis ページを生成・更新する。**デフォルトは dry-run**（書込まれない）。書込むには `--apply` を明示する。

### オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--apply` | `false` | 実ファイルに書込む。未指定なら計画のみ表示。|
| `--schema-dir <dir>` | 自動検出 | §2 参照。|

### 引数

- `<rawFile>` (必須): `raw/` 配下の md ファイルパス。相対・絶対どちらでも可（内部で `path.resolve` される）。

### 基本例（dry-run）

```bash
wiki ingest raw/llama-cpp-intro.md
```

期待 stdout:

```
[DRY RUN] 3 page(s) planned (use --apply to write):
  create wiki/entities/llama-cpp.md  "llama.cpp"
  create wiki/concepts/gguf.md  "GGUF"
  update wiki/syntheses/local-inference.md  "Local inference summary"
```

### 応用例 1: 書込み実行

```bash
wiki ingest raw/llama-cpp-intro.md --apply
```

期待 stdout:

```
[APPLIED] 3 page(s) written:
  create  wiki/entities/llama-cpp.md
  create  wiki/concepts/gguf.md
  update  wiki/syntheses/local-inference.md
```

### 応用例 2: 実験スキーマで試す

```bash
wiki ingest raw/llama-cpp-intro.md --schema-dir ./schema-experimental
```

### 応用例 3: 矛盾検出時

矛盾が検出されると stderr に警告が出る（exit code は 0）。

```
[WARN] Contradictions detected:
  - Entity "llama.cpp" claims GPL license but raw/license.md states MIT
  - Concept "GGUF" conflicts with existing synthesis "Local inference summary"
```

### 制約

- 1 回の ingest あたり最大 **20 ページ**まで（超過するとエラー）。
- 書込み先は `wiki/` 配下のみ。パストラバーサル（`../` 等）は拒否。
- 途中失敗時は事前バックアップから自動ロールバック。

### 終了コード

| Code | 意味 |
|---|---|
| 0 | 成功（dry-run / apply いずれも） |
| 1 | エラー（無効パス・LLM 失敗・FS 書込み失敗等） |

---

## 4. `wiki query <question>`

wiki に自然言語で問い合わせ、citation 付きで回答する。

### オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--file-back` | `false` | `confidence >= 0.7` なら回答を `wiki/syntheses/` に保存。|
| `--top-k <n>` | `0`（全件） | 文脈に含める wiki ページ数の上限。`0` または非整数なら全件。|
| `--schema-dir <dir>` | 自動検出 | §2 参照。|

### 引数

- `<question>` (必須): 自然言語の質問文。**必ずクォートする**（特に PowerShell では `"..."` 推奨、シングルクォートは展開挙動が異なる）。

### 基本例

```bash
wiki query "GGUF と GGML の違いは？"
```

期待 stdout:

```

GGUF は GGML の後継フォーマットで、メタデータ拡張性と互換性管理が改善されている。

Confidence: 0.82

Citations (3):
  [[entities/gguf]]
  [[entities/ggml]]
  [[syntheses/quantization-formats]]
```

### 応用例 1: 高信頼回答を synthesis に保存

```bash
wiki query "ローカル推論のメモリ要件は？" --file-back
```

`Confidence: 0.78` で保存された場合、末尾に次が追加される:

```
[FILE-BACK] Saved to: wiki/syntheses/local-inference-memory-requirements.md
```

`confidence < 0.7` のときは保存されない（メッセージも出ない）。

### 応用例 2: コンテキスト縮小

ページ数が多い wiki で LLM のトークン上限が厳しいとき:

```bash
wiki query "RoPE スケーリングの効果は？" --top-k 5
```

`--top-k` に非整数を渡した場合は警告のうえ全件にフォールバック:

```
[WARN] --top-k "abc" is not a valid integer; using all pages.
```

### 応用例 3: PowerShell でのクォート

```powershell
# OK: ダブルクォート（推奨）
wiki query "Qwen3.5-9B の推奨量子化は？"

# 内部に " を含めるならエスケープ
wiki query "what is `"low-bit`" quantization?"
```

### 終了コード

| Code | 意味 |
|---|---|
| 0 | 成功 |
| 1 | エラー（LLM 応答 JSON 不正・該当ページなし等） |

---

## 5. `wiki lint`

wiki の構造的問題を検出する。チェック項目は 4 種:

- **orphaned**: どこからもリンクされていないページ
- **missing_concepts**: LLM が「あるはず」と判定した未作成 concept
- **contradictions**: ページ間の矛盾
- **unsourced_syntheses**: 出典のない synthesis ページ

### オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--strict` | `false` | issue が 1 件でもあれば exit 1。CI で使う。|
| `--schema-dir <dir>` | 自動検出 | §2 参照。|

### 基本例

```bash
wiki lint
```

期待 stdout:

```

Lint report: wiki/_lint-report.md

Summary:
  Orphaned pages:      2
  Missing concepts:    1
  Contradictions:      0
  Unsourced syntheses: 3
```

詳細は `wiki/_lint-report.md` に書き出される（毎回上書き）。

### 応用例 1: CI で品質ゲート

```bash
wiki lint --strict
```

issue があると stderr に出して exit 1:

```
[STRICT] 6 issue(s) found.
```

GitHub Actions 例:

```yaml
- name: Wiki lint
  run: npm run wiki -- lint --strict
```

### 終了コード

| Code | 条件 |
|---|---|
| 0 | 成功（`--strict` 未指定、または `--strict` かつ issue 0 件） |
| 1 | 内部エラー、または `--strict` 指定時に issue > 0 |

---

## 6. `wiki research <theme>`

テーマを LLM で複数検索クエリに拡張 → [Tavily](https://tavily.com) Web 検索 → 各結果を md 化して `raw/research/<theme-slug>/` に保存 → `--apply` 指定なら各 raw を即座に `ingest --apply` で wiki/ に反映、という連鎖を行う。

### オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--apply` | `false` | 未指定なら raw 計画表示のみ (FS への書込みも ingest 実行もなし)。指定すると raw 書込み + 各 raw を `runIngest({apply: true})` で順次処理。|
| `--queries <n>` | `3` | LLM に生成させる検索クエリ数。重複は内部で除外。|
| `--results-per-query <n>` | `5` | Tavily 1 クエリあたりの最大結果数。合計が `ingest` の 20 ページ上限を超える場合は上位 20 件にクランプ。|
| `--schema-dir <dir>` | 自動検出 | §2 参照。|

### 引数

- `<theme>` (必須): 自然言語のテーマ文字列。**必ずクォートする**。PowerShell では `"..."`、Bash では `'...'` 推奨。

### 前提

- 環境変数 `TAVILY_API_KEY` が設定されていること (未設定だと即エラー)。`.env.example` 参照。
- llama.cpp 経由の LLM サーバが起動していること (`docker compose -f docker/compose.yaml up -d`)。

### 基本例 (dry-run)

```bash
wiki research "GGUF 量子化フォーマット"
```

期待 stdout:

```
[RESEARCH] theme: "GGUF 量子化フォーマット"
[1/3] Generated query: "GGUF format overview"
[2/3] Generated query: "GGUF vs GGML comparison"
[3/3] Generated query: "GGUF quantization Q4_K_M performance"
[TAVILY] "GGUF format overview" -> 5 results
[TAVILY] "GGUF vs GGML comparison" -> 5 results
[TAVILY] "GGUF quantization Q4_K_M performance" -> 5 results
[DEDUP] 15 -> 13 unique results

[DRY RUN] 13 raw page(s) planned (use --apply to write + ingest):
  /abs/path/raw/research/gguf/ggml-org-introduces-gguf.md  "ggml.org introduces GGUF"
  /abs/path/raw/research/gguf/huggingface-gguf-spec.md  "HuggingFace GGUF spec"
  ...
```

### 応用例 1: 一気通貫で wiki 反映

```bash
wiki research "GGUF 量子化フォーマット" --apply
```

期待 stdout (一部):

```
[APPLIED] 13 raw page(s) written to raw/research/gguf/
[INGEST] processing 13 raw page(s)...
  ingest /abs/path/raw/research/gguf/ggml-org-introduces-gguf.md -> 2 wiki page(s)
  ingest /abs/path/raw/research/gguf/huggingface-gguf-spec.md -> 1 wiki page(s)
  ...
[DONE] research complete: 13 raw, 18 wiki page(s)
```

### 応用例 2: 規模を絞る (試走)

```bash
wiki research "RoPE scaling" --queries 2 --results-per-query 3
```

LLM コール 1 回 + Tavily 2 回 + (apply 時) ingest 最大 6 回 で済む。試運用や API レート節約に。

### 応用例 3: 個別 ingest 失敗時の動作

ある raw に対する ingest が失敗するとその時点で `ResearchError` で停止する (既書込み raw は raw/ に残置)。残りを処理したい場合は、失敗した raw を手動で削除/修正してから個別に `wiki ingest <path> --apply` を再実行する。

### 制約・既知事項

- 1 回の research で raw 化されるのは **最大 20 件** (ingest の 20 ページ上限と整合)。
- raw 書込みは `raw/research/<theme-slug>/` に限定 (パス traversal ガードあり)。既存 raw を上書きする可能性あり (同テーマ再実行時の slug 衝突は `-2`, `-3` 接尾辞で回避)。
- 個別クエリの Tavily 失敗 (auth 以外) はログ警告のうえスキップして続行する。auth エラーは致命的として全体を停止。
- raw 保存後の ingest は 1 件ずつ順次実行。並列化していない (LLM サーバ負荷を考慮)。

### 終了コード

| Code | 意味 |
|---|---|
| 0 | 成功 (dry-run / apply いずれも) |
| 1 | エラー (TAVILY_API_KEY 未設定、LLM 失敗、Tavily auth 失敗、ingest 失敗、ファイル書込み失敗等) |

---

## 7. `wiki mcp`

`wiki.ingest` / `wiki.query` / `wiki.lint` を MCP（Model Context Protocol）ツールとして stdio で公開する。Claude Code / OpenCode 等から接続して、Claude 側から直接 wiki を操作させたいときに使う。

### オプション

| オプション | 既定値 | 説明 |
|---|---|---|
| `--schema-dir <dir>` | 自動検出 | §2 参照。|

### 基本起動

```bash
npm run wiki -- mcp
```

stdio サーバとして起動。標準出力には MCP プロトコル（JSON-RPC）のみ流れ、人間向けログは出ない。`Ctrl+C`（SIGINT）または SIGTERM で graceful shutdown。

### Claude Code 設定例

`config.json` の `mcpServers` に登録（**絶対パス必須**）:

```json
{
  "mcpServers": {
    "ts-llm-wiki": {
      "command": "node",
      "args": ["--import", "tsx", "C:/Users/watar/ts_llm_wiki/src/cli.ts", "mcp"]
    }
  }
}
```

### 公開ツール仕様

定義は [src/mcp/tools.ts](mcp/tools.ts)。

| Tool | 必須入力 | 任意入力 | 出力 |
|---|---|---|---|
| `wiki.ingest` | `rawPath: string` | `apply: boolean (default false)`, `schemaDir: string` | JSON: `{dryRun, plannedPages, pages[], written[], contradictions[], schemaHash}` |
| `wiki.query` | `question: string` | `fileBack: boolean (default false)`, `topK: integer ≥1`, `schemaDir` | JSON: `{answer, citations[], confidence, savedTo?, schemaHash}` |
| `wiki.lint` | （なし） | `strict: boolean`, `schemaDir` | JSON: `{reportPath, report, schemaHash}` |

> `wiki.lint` の `strict` は MCP 出力には影響しない（CLI フラグのみ意味を持つ）。

### 注意事項

- **cwd**: MCP サーバは起動時の `cwd` を `wiki/` / `raw/` の親（プロジェクトルート）とみなす。Claude Code 等から起動する場合は cwd をプロジェクトルートに固定するか、`rawPath` を絶対パスで渡す。詳細はルート [../README.md#mcp-server-phase-9](../README.md) 参照。
- **dry-run 既定**: `wiki.ingest` の `apply` は既定 `false`。書込むには `{"apply": true}` を明示。
- **シャットダウン**: SIGINT/SIGTERM で `AbortController` 経由の停止。

### 終了コード

| Code | 意味 |
|---|---|
| 0 | 正常シャットダウン |
| 1 | 起動失敗（schema 読込失敗、stdio エラー等） |

---

## 8. 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `LLAMA_BASE_URL` | `http://localhost:8080/v1` | LLM サーバ（llama.cpp / OpenAI 互換）のベース URL。|
| `LLAMA_TIMEOUT_MS` | `60000` | 1 リクエストのタイムアウト（ms）。長文 ingest で逼迫するなら増やす。|
| `WIKI_METRICS_PATH` | （未設定 = no-op） | 観測メトリクスの jsonl 追記先。詳細は §9。|
| `TAVILY_API_KEY` | （未設定 = research 不可） | `wiki research` の Web 検索バックエンド。詳細は §6。|

定義: [src/config/env.ts](config/env.ts)。

PowerShell 例:

```powershell
$env:LLAMA_BASE_URL = "http://192.168.1.10:8080/v1"
$env:LLAMA_TIMEOUT_MS = "180000"
wiki ingest raw/large-article.md --apply
```

Bash 例:

```bash
LLAMA_BASE_URL=http://localhost:8080/v1 LLAMA_TIMEOUT_MS=180000 \
  npm run wiki:ingest:apply -- raw/large-article.md
```

---

## 9. 観測性 & Bench

`WIKI_METRICS_PATH` を設定すると、各 LLM 呼出の結果が jsonl で追記される。raw 本文・messages 内容は記録されない（プライバシー考慮）。

### 計測しながら実行

```bash
# Bash
WIKI_METRICS_PATH=.wiki-metrics.jsonl npm run wiki:ingest:apply -- raw/sample.md

# PowerShell
$env:WIKI_METRICS_PATH = ".wiki-metrics.jsonl"
wiki ingest raw/sample.md --apply
```

1 行サンプル（jsonl）:

```json
{"ts":"2026-05-17T12:34:56.789Z","op":"ingest","model":"qwen3.5-9b-gguf","schema_hash":"a1b2c3...","tokens_in":2450,"tokens_out":340,"latency_ms":3200,"status":"ok","retries":0}
```

### Bench で集計

```bash
npm run bench -- --metrics-path .wiki-metrics.jsonl
```

出力例:

```
op=ingest n=5 ok=5 err=0 err_rate=0.0% p50=2143ms p95=3801ms tok_in/s=412.3 tok_out/s=78.5
op=query  n=8 ok=7 err=1 err_rate=12.5% p50=1890ms p95=2950ms tok_in/s=384.2 tok_out/s=65.1
op=lint   n=3 ok=3 err=0 err_rate=0.0% p50=1420ms p95=1650ms tok_in/s=298.5 tok_out/s=52.3
```

> **並行運用時の注意**: 観測ロガーは同一プロセス連続追記前提。複数プロセスで同じ `WIKI_METRICS_PATH` を共有すると行が混ざる可能性があるため、`WIKI_METRICS_PATH=.metrics/$PID.jsonl` のようにプロセス別に分けること。

---

## 10. 典型ワークフロー

新規記事を取り込んで品質確認・質問するまでの 4 ステップ:

```bash
# 1. dry-run で生成計画を確認
wiki ingest raw/new-article.md

# 2. 問題なければ書込み
wiki ingest raw/new-article.md --apply

# 3. 構造チェック（orphaned / unsourced / contradictions）
wiki lint --strict

# 4. 取り込んだ内容を質問して検証
wiki query "新しく追加した記事のキー概念は？" --file-back
```

CI に組み込むなら 3 のみで十分。1〜2 は raw 追加時にローカルで実行する想定。

---

## 11. トラブルシューティング

| 症状 | 確認ポイント |
|---|---|
| `ECONNREFUSED` / LLM タイムアウト | `docker compose -f docker/compose.yaml ps` で llama.cpp が起動しているか。`LLAMA_BASE_URL` がコンテナの公開ポートと一致しているか。|
| `ingest` で「path is outside wiki/」エラー | LLM が生成した `path` が `wiki/` 配下になっているか。スキーマ（`schema/ingest.md`）の指示を見直す。|
| MCP 起動後 `rawPath not found` | クライアント側 `cwd` がプロジェクトルートになっていない。絶対パスで `rawPath` を渡すか、`cwd` を固定する。|
| `lint --strict` が常に失敗する | `wiki/_lint-report.md` の中身を見て、orphaned / unsourced を実際に解消する。|
| `--top-k` 警告が出る | 整数を渡しているか確認（`--top-k 5` など）。|
| `research` が `TAVILY_API_KEY is not set` で停止 | `.env` に `TAVILY_API_KEY=tvly-...` を設定し、シェルにロードしてから再実行。|
| `research` の Tavily 認証エラー (HTTP 401/403) | API キーが正しいか・期限切れでないか確認。Tavily ダッシュボードでキーを再発行。|

---

## 12. 関連ドキュメント

- [プロジェクト概要・セットアップ](../README.md)
- [スキーマ仕様](../schema/README.md)
- [Docker セットアップ](../docker/README.md)
- [実装履歴](../IMPLEMENT_TRACE.md)
