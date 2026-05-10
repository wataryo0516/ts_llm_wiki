---
title: "ts_llm_wiki 実装プラン"
based_on: "report/llm-wiki-summary.md"
status: draft
phases: 9
created: 2026-05-10
---

# ts_llm_wiki 実装プラン

> 本計画は [report/llm-wiki-summary.md](report/llm-wiki-summary.md) の §9(ローカル実装方針)・§10(リスク)・§11(次のアクション)・§12(開発前チェックリスト)を骨格とする。
> 各フェーズは git worktree で独立完結し、`impact-mapper` → `bounded-implementer` → `code-reviewer` の順で進行する。完了時に `IMPLEMENT_TRACE.md` に `## [YYYY-MM-DD] phase-N | <title>` 形式で追記し、承認後に main へマージする。

## 全体マップ

| Phase | 名称                                 | 主目的                                           | 直前依存   |
| ----- | ------------------------------------ | ------------------------------------------------ | ---------- |
| 1     | プロジェクト基盤の初期化             | git/TS/Vitest/Lint/Format/Obsidian 境界の確立    | —          |
| 2     | LLM サーバ(Docker llama.cpp)起動基盤 | Qwen3.5-9B を OpenAI 互換で常用                  | 1          |
| 3     | LLM クライアントと設定層             | `src/llm/client.ts` + サンプリング規約の集中管理 | 2          |
| 4     | Wiki I/O と書込み境界                | `raw/` 不変 / `wiki/` 書込みの強制               | 1          |
| 5     | Index と Log の管理                  | `index.md` 再生成・`log.md` 追記                 | 4          |
| 6     | スキーマ層とプロンプト               | `schema/system.md` の役割・境界・更新ポリシー    | 3, 5       |
| 7     | Ingest パイプライン(MVP)             | 1 ソース投入 → 要約 + 関連 + index/log の E2E    | 3, 4, 5, 6 |
| 8     | Query と Lint                        | 引用付き回答 + ファイルバック + 健全性検査       | 7          |
| 9     | 段階拡張(qmd / MCP / 観測性)         | 規模拡張時の検索・ツール公開・計測               | 8          |

### 並行可能性

```
Phase 1 ──┬── Phase 2 ──────────────┐
          ├── Phase 4 ── Phase 5 ──┤
          └── Phase 3 ─────────────┼── Phase 6 ── Phase 7 ── Phase 8 ── Phase 9
```

- Phase 2 と Phase 3/4/5 は worktree を分けて並行可能。
- Phase 6 は 3 と 5 の合流ポイント。
- Phase 7 以降は直列推奨(機能の積み上げによるマージ衝突を避ける)。

### 各フェーズ共通の運用規約

- 着手前: `impact-mapper` で影響範囲(変更ファイル・テスト・I/F・外部 I/O)を整理。
- 実装: `bounded-implementer` に変更スコープを限定して指示。
- 直後: `code-reviewer` で読み取り専用レビュー、指摘反映。
- 完了時: `IMPLEMENT_TRACE.md` に追記、worktree から main へ承認後マージ。
- `raw/` は **常に読取専用**、書込みは必ず `src/wiki/io.ts` 経由で `wiki/` 配下のみ。
- サンプリング規約値は `src/config/sampling.ts` を単一情報源とする。

---

## Phase 1: プロジェクト基盤の初期化

**目的**
ほぼ空のディレクトリを Node.js + TypeScript プロジェクトとして起動可能にし、テスト・整形・lint・git・Obsidian 境界の規約を固定する。

**作成・変更するファイル**

- `package.json`
- `tsconfig.json`
- `vitest.config.ts`
- `eslint.config.js`(または `.eslintrc.cjs`、採用バージョンに合わせる)
- `.prettierrc`
- `.editorconfig`
- `.gitignore`
- `.gitattributes`
- `README.md`(セットアップ手順と Obsidian/`.obsidian/` 取扱方針)
- `src/index.ts`(プレースホルダ)
- `test/smoke.test.ts`(ビルド・テスト疎通用)
- `wiki/.gitkeep`、`raw/.gitkeep`、`models/.gitkeep`、`schema/.gitkeep`、`docker/.gitkeep`
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- リポジトリ初期化(`git init`、`main` ブランチ採用、phase worktree 運用ルールを README に明記)。
- `package.json` の `scripts`: `build` / `test` / `test:watch` / `lint` / `format` / `typecheck`。
- `tsconfig.json` は `strict: true`, `module: NodeNext`, `target: ES2022`, `outDir: dist`。
- `.gitignore` に `node_modules/`, `dist/`, `models/`, `.env`, `.env.local`, OS 系。
- `wiki/.obsidian/workspace*` は除外、共有設定は包含する方針を README で明示。
- `.gitattributes` で `* text=auto eol=lf`、Prettier の `endOfLine: "lf"`。
- `IMPLEMENT_TRACE.md` の追記規約(`## [YYYY-MM-DD] <op> | <title>`)を README に明文化。

**依存パッケージ追加(devDependencies)**

- `typescript`, `@types/node`, `tsx`
- `vitest`, `@vitest/coverage-v8`
- `eslint`, `@typescript-eslint/parser`, `@typescript-eslint/eslint-plugin`, `eslint-config-prettier`, `prettier`

**検証方法**

- `npm run typecheck` がエラー 0。
- `npm test` で `test/smoke.test.ts` が緑。
- `npm run lint` / `npm run format -- --check` が成功。
- `git status` で `models/` 等が無視対象になっている。

**完了条件**

- [ ] `git init` 済 / 初回コミット済
- [ ] `npm test` で 1 件以上の緑テスト
- [ ] `npm run lint` がクリーン
- [ ] `tsconfig.json` が `strict: true`
- [ ] `models/` が `.gitignore`
- [ ] `IMPLEMENT_TRACE.md` に Phase 1 完了記録

**想定リスク・留意点**

- Windows の改行差 → `.gitattributes` + Prettier `endOfLine: "lf"` で抑止。
- ESLint v8/v9 で設定形式が異なる → 採用バージョンに合わせ統一。
- `.obsidian/` の取扱を README で明記しないと、後段でコミットノイズが発生。

---

## Phase 2: LLM サーバ(Docker llama.cpp)起動基盤

**目的**
`ghcr.io/ggml-org/llama.cpp:server-cuda` で `unsloth/Qwen3.5-9B-GGUF` を起動し、`http://localhost:8080/v1` を OpenAI 互換のエンドポイントとして常用可能にする。

**作成・変更するファイル**

- `docker/compose.yaml`
- `docker/README.md`(起動・停止・GPU 確認・量子化選定)
- `.env.example`(`LLAMA_MODEL_FILE`, `LLAMA_PORT`, `LLAMA_CTX_SIZE`, `LLAMA_NGL`)
- `scripts/check-gpu.ps1`(NVIDIA Container Toolkit 経由で `nvidia-smi` を叩く確認用)
- `scripts/download-model.ps1`(`hf` ラッパ。実行は手動)
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- `compose.yaml` で `deploy.resources.reservations.devices` に NVIDIA を指定。
- ポート 8080 を `LLAMA_PORT` で可変化、`./models:/models` をマウント。
- 起動引数: `-m /models/${LLAMA_MODEL_FILE}`、`--n-gpu-layers ${LLAMA_NGL:-99}`、`--ctx-size ${LLAMA_CTX_SIZE:-8192}`、`--host 0.0.0.0 --port 8080`。
- `healthcheck` で `/health` を 5s 間隔監視。
- `docker/README.md` に量子化表(報告書 §9.2.2)を再掲。Q4_K_M 既定、必要時のみ Q5_K_M / Q6_K。
- モデルファイルは本フェーズではドキュメント化のみ、実 DL は手動運用。

**検証方法**

- `docker compose --project-directory . -f docker/compose.yaml up -d` 後、`curl http://localhost:8080/health` が 200。
- `curl -s http://localhost:8080/v1/models` でモデル列挙。
- `curl -X POST .../v1/chat/completions` で `{"messages":[{"role":"user","content":"ping"}]}` が応答。
- `nvidia-smi` で VRAM 利用が 8GB 程度以下(Q4_K_M)。

**完了条件**

- [ ] `docker compose --project-directory . -f docker/compose.yaml up -d` で healthy
- [ ] `/v1/chat/completions` が 200
- [ ] GPU 利用が `nvidia-smi` で確認可能
- [ ] `models/` がコミット対象外
- [ ] `.env.example` が起動に必要な全変数を網羅

**想定リスク・留意点**

- WSL2 で `--gpus all` が通らない事象 → NVIDIA Container Toolkit 導入を README で明示。
- CUDA 12.9 とイメージタグの整合 → タグを固定し、変更時はメモを残す。
- KV キャッシュで VRAM 膨張 → 既定 ctx は 8192、伸長は明示判断時のみ。
- 大容量モデルの誤コミット防止 → `.gitignore` に `models/` を必ず含める。

---

## Phase 3: LLM クライアントと設定層

**目的**
`src/llm/client.ts` で OpenAI 互換クライアントを薄くラップし、プロジェクト規約のサンプリング値をデフォルト適用する。すべての LLM 呼び出しはここを経由する。

**作成・変更するファイル**

- `src/config/env.ts`(zod による env スキーマ)
- `src/config/sampling.ts`(規約値の単一情報源)
- `src/llm/client.ts`
- `src/llm/types.ts`(`Message`, `ChatOptions`, `LlmError`)
- `test/llm/client.test.ts`(モック)
- `test/llm/client.integration.test.ts`(`SKIP_LLM=1` 既定スキップ)
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- `openai` SDK を `baseURL=http://localhost:8080/v1`, `apiKey="local"` で初期化。
- `chat(messages, opts)` の既定値:
  - `temperature=1.0`, `top_p=0.95`, `presence_penalty=1.5`
  - `top_k=20`, `min_p=0.0`, `repetition_penalty=1.0` は `extra_body` で透過。
- リトライ(指数バックオフ最大 3 回)、`AbortController` によるタイムアウト。
- `LlmError` で原因種別(network / 4xx / 5xx / parse)を区別。
- `env.ts` で `LLAMA_BASE_URL`, `LLAMA_TIMEOUT_MS` 等を検証。

**依存パッケージ追加**

- `openai`, `zod`
- (devDependencies) `dotenv`

**検証方法**

- ユニット: `fetch` をモックし、規約サンプリング値が `body` に含まれることをアサート。
- 上書き値が反映されることをアサート。
- 統合: `npm run test:llm` でローカル llama-server 接続時のみ ping を打って非空応答。

**完了条件**

- [ ] サンプリング 6 値が常に既定送出
- [ ] 上書き優先順位の正常動作
- [ ] 統合テストがローカルで緑(CI では既定スキップ)
- [ ] `LlmError` の種別が網羅

**想定リスク・留意点**

- `extra_body` のキーを llama-server が受理するか実機確認必須。
- `presence_penalty` の意味が OpenAI と llama.cpp で異なる場合あり → 規約値は llama.cpp 側流の penalty として送る旨 README に注記。
- 統合テストは GPU 不在の CI で必ず skip させる。

---

## Phase 4: Wiki I/O と書込み境界

**目的**
`raw/` を読み取り専用、`wiki/` のみ書込み可とする境界を I/O 層で強制し、Markdown(YAML frontmatter)を安全に読み書きできる API を提供する。

**作成・変更するファイル**

- `src/wiki/paths.ts`(プロジェクトルート解決と境界判定)
- `src/wiki/io.ts`(`readPage`, `writePage`, `listPages`, `pathSafeJoin`)
- `src/wiki/frontmatter.ts`(`gray-matter` ラッパ + zod 検証)
- `test/wiki/io.test.ts`
- `test/wiki/io.boundary.test.ts`(raw 書込み拒否)
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- `writePage(target)` は `target` が `wiki/` 配下に正規化解決されることを必ず検証。範囲外なら `WriteOutsideWikiError`。
- `path.relative` で `..` 抜け出しを判定する標準手法を採用(Windows 大文字小文字非区別の罠回避)。
- `readPage` は `raw/` と `wiki/` 双方を許容、戻り値を判別共用体 `kind: "raw"|"wiki"` でタグ付け。`raw` は型レベルで `writePage` に渡せない。
- frontmatter スキーマ:
  - `title: string`
  - `kind: "entity"|"concept"|"synthesis"|"index"|"log"|"raw"`
  - `created: string`(ISO 日付)
  - `updated: string`
  - `sources?: string[]`
  - `tags?: string[]`
- 改行・末尾改行・YAML キー順を安定化(差分ノイズ削減)。
- `.obsidian/` を `listPages` から除外。

**依存パッケージ追加**

- `gray-matter`

**検証方法**

- 一時ディレクトリで `raw/` と `wiki/` を構築し、境界違反が必ず例外。
- frontmatter ラウンドトリップ(read → write → read)で構造保持。

**完了条件**

- [ ] `wiki/` 外への書込みが型・実行時で防がれる
- [ ] `raw/` 書込み試行が必ず失敗
- [ ] frontmatter ラウンドトリップ完全
- [ ] `listPages` が `entities/`, `concepts/`, `syntheses/` を網羅

**想定リスク・留意点**

- Windows の case insensitive FS → `path.relative` 判定で対応、`toLowerCase` 比較は不採用。
- Obsidian 自動生成ファイル(`.obsidian/`、`.trash/`)は無視。

---

## Phase 5: Index と Log の管理

**目的**
`wiki/index.md`(カテゴリ別カタログ)と `wiki/log.md`(時系列追記)を、規約フォーマットで安全に再生成・追記する API を提供する。

**作成・変更するファイル**

- `src/wiki/index.ts`(`rebuildIndex`)
- `src/wiki/log.ts`(`appendLog`)
- `src/wiki/categories.ts`(Entities / Concepts / Sources / Syntheses 集約)
- `wiki/index.md`(初期スケルトン、AUTO-INDEX マーカ込み)
- `wiki/log.md`(初期スケルトン)
- `test/wiki/index.test.ts`
- `test/wiki/log.test.ts`
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- `rebuildIndex`:
  - `listPages` を `kind` でグルーピング、各エントリに 1 行要約(frontmatter `summary` または本文先頭行)を付与しリンク化。
  - 手書き保護: `<!-- AUTO-INDEX:START -->` … `<!-- AUTO-INDEX:END -->` のマーカ間のみ生成。マーカ未設置ファイルはエラー停止。
- `appendLog`:
  - `## [YYYY-MM-DD] <op> | <title>` を末尾に追記。
  - 同日同 op 同 title の重複を抑止(冪等)。
  - 日付はローカル日付(報告書 §6.2 整合)。

**依存パッケージ追加**

- `dayjs`(または `date-fns`)

**検証方法**

- 一時 vault に複数ダミーページを置き、`rebuildIndex` の出力が決定的(同入力で同出力)。
- `appendLog` の冪等・改行整合・不正フォーマット拒否。
- `grep "^## \[" wiki/log.md` でパース可能。

**完了条件**

- [ ] `rebuildIndex` が決定的
- [ ] AUTO-INDEX マーカ外の手書きが保持
- [ ] `appendLog` が冪等
- [ ] スケルトン `index.md` / `log.md` が生成済

**想定リスク・留意点**

- 大量ページでの I/O コスト → 数百件規模はナイーブ実装で十分、最適化は Phase 9。
- マーカ未設置ファイルの上書き事故 → 必ずエラー停止。

---

## Phase 6: スキーマ層とプロンプト

**目的**
LLM の役割・書込み境界・更新ポリシー・出力契約をプロンプトとして固定し、`schema/` 配下にバージョン管理する。

**作成・変更するファイル**

- `schema/system.md`(共通システムプロンプト)
- `schema/ingest.md`(取り込みフロー指示)
- `schema/query.md`(問い合わせフロー指示)
- `schema/lint.md`(健全性検査フロー指示)
- `schema/page-templates/{entity,concept,synthesis}.md`
- `schema/README.md`(変更時の影響範囲メモ)
- `src/schema/loader.ts`(`schema/*.md` を読み込む)
- `test/schema/loader.test.ts`
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- `system.md` で次を明文化:
  - `raw/` は読取専用 / `wiki/` のみ書込み。
  - 1 ingest で関連 10〜15 ページの更新を許容、上限を超える場合は要約のみに絞る。
  - 矛盾検出時はフラグ。
  - 引用は `raw/`・`wiki/` への相対 Obsidian リンク。
- 出力契約: ingest/query/lint で必要な JSON 構造を zod スキーマ + サンプル例で示し、ドリフト検出を容易化。
- `loader.ts` は schema を不変オブジェクトで配布、SHA-256 ハッシュをログに残す。
- Qwen の system 解釈差を吸収するため、最終指示を `user` ロールで再掲する二段構え。

**検証方法**

- スキーマファイルの存在・読込・SHA-256 安定性。
- 出力契約 JSON の zod 検証ユニット(成功・失敗ダミー応答)。

**完了条件**

- [ ] `schema/system.md` がプロジェクト規約を明記
- [ ] 各 op のプロンプトが独立ファイル化
- [ ] スキーマ読込ハッシュが記録可能
- [ ] 出力契約スキーマがテストでカバー

**想定リスク・留意点**

- プロンプト変更は Phase 7/8 のテストを必ず再実行する旨を `schema/README.md` に明記。
- モデル変更時は `schema_hash` ログから差分影響を遡及確認。

---

## Phase 7: Ingest パイプライン(MVP)

**目的**
`raw/` の 1 ソースを読ませて、要約 + 関連エンティティ/概念ページの作成・更新 + index/log 反映までを CLI 一発で完了させる。

**作成・変更するファイル**

- `src/ops/ingest.ts`
- `src/ops/ingest-plan.ts`(LLM が返す更新計画の zod 型 + 検証)
- `src/cli.ts`(`commander` で `wiki ingest` / `query` / `lint` を骨組み)
- `bin/wiki.mjs`(エントリ)
- `test/ops/ingest.test.ts`(LLM モック)
- `test/ops/ingest.golden.test.ts`(ゴールデン Markdown スナップショット)
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- ingest フロー(報告書 §5.1 準拠):
  1. `raw` ソース読込、`schema/ingest.md` 適用 → プラン(更新ページ列・要約・矛盾フラグ)生成。
  2. プランを zod 検証、各更新を **ドライラン → 確認 → 適用** の 3 段に分離(`--apply` で適用、既定はドライラン)。
  3. 各 wiki ページの frontmatter `updated` / `sources` を維持しつつ本文の関連節をパッチ。
  4. `rebuildIndex` 実行 → `appendLog("ingest | <title>")`。
- 1 トランザクション = 1 ingest として書込み順序を固定、git diff のクリーンさを担保。
- 異常系(LLM 応答が JSON でない / 範囲外パス / 既存衝突)で全停止 + ロールバック。
- 暴走防止: 1 ingest 上限 20 ページ更新、超過時はプラン段で拒否。
- 大きな raw は章単位でチャンク分割し集約。

**依存パッケージ追加**

- `commander`

**検証方法**

- LLM をモックし、固定プランから期待 Markdown(ゴールデン)が生成。
- `--apply` 無しで FS 変更ゼロ。
- 範囲外パスを返す悪意あるプランで例外停止 + ロールバック。

**完了条件**

- [ ] `wiki ingest <raw>` がドライラン既定で動作
- [ ] `--apply` で実書込み + index/log 反映
- [ ] LLM 応答スキーマ違反が安全に失敗
- [ ] ゴールデンテストが緑

**想定リスク・留意点**

- LLM 幻覚での大量ページ生成 → 上限強制。
- ロールバック漏れ → 仮想 FS 抽象を介し最後にまとめてコミット。
- ctx 不足 → チャンク分割と章別集約。

---

## Phase 8: Query と Lint

**目的**
index と関連ページに基づく引用付き回答を実装し、良回答を `wiki/syntheses/` にファイルバックする。並行して、矛盾・孤立・欠落概念・参照不足を検出する Lint を提供する。

**作成・変更するファイル**

- `src/ops/query.ts`
- `src/ops/lint.ts`
- `src/wiki/links.ts`(双方向リンク・孤立検出)
- `src/cli.ts`(`query`, `lint` 本実装化)
- `test/ops/query.test.ts`
- `test/ops/lint.test.ts`
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- query:
  - `index.md` を読み、関連候補を LLM に top-K 選定させる。
  - 候補ページを取得して引用付き回答(リンクは Obsidian 内部リンク)。
  - `--file-back` 指定時、`wiki/syntheses/<slug>.md` に新規 synthesis を保存し、`appendLog("query | <slug>")`。
  - LLM 自己評価 `confidence >= 0.7` を file-back 条件とする。
- lint:
  - 孤立ページ(被リンク 0)
  - エンティティ/概念名が頻出するのに専用ページが無い欠落概念
  - frontmatter `sources` が空の synthesis
  - 同一エンティティの矛盾記述(LLM pairwise、index カテゴリ内に絞り件数上限)
  - レポートを `wiki/_lint-report.md` に出力(AUTO-LINT マーカ付き)。
  - `wiki lint --strict` で非ゼロ終了(将来の pre-commit で利用)。

**検証方法**

- 既知の壊れた vault フィクスチャ(孤立・矛盾・欠落)で検出件数一致。
- file-back 後の `rebuildIndex` で synthesis が正しく列挙。

**完了条件**

- [ ] `wiki query "..."` が引用付き Markdown を返す
- [ ] `--file-back` で synthesis が追加され index/log に反映
- [ ] `wiki lint` が孤立・欠落・矛盾を各 1 件以上検出
- [ ] `--strict` で非ゼロ終了

**想定リスク・留意点**

- 矛盾検出 pairwise の二乗爆発 → index カテゴリ内に絞り、または LLM に候補抽出を委譲。
- file-back 暴走 → confidence 閾値で抑制。

---

## Phase 9: 段階拡張(qmd / MCP / 観測性)

**目的**
ページ数が数十〜百規模に到達した段階で、検索強化(qmd)・外部連携(MCP)・観測性(レイテンシ/トークン/VRAM 計測)を導入する。本フェーズは小タスクの集合体で、必要時に部分採用してよい。

**作成・変更するファイル**

- `src/search/qmd.ts`(qmd CLI / MCP 呼出ラッパ)
- `src/mcp/server.ts`(`ingest` / `query` / `lint` を MCP ツール公開)
- `src/obs/metrics.ts`(jsonl ロガー)
- `docker/qmd.compose.yaml`(qmd を別コンテナで起動する任意構成)
- `scripts/bench.ts`(1 ingest あたりトークン/秒・所要時間)
- `test/search/qmd.test.ts`
- `test/mcp/server.test.ts`
- `IMPLEMENT_TRACE.md`(追記)

**主要タスク**

- qmd 連携: 数十ページ超で `index.md` 直読みが厳しくなった時点で導入し、query フローのリトリーバとして差し替え可能にする。
- MCP 公開: Claude Code / OpenCode から `wiki.ingest` / `wiki.query` / `wiki.lint` を呼べる stdio サーバ。`--apply` 既定 false を MCP でも維持。
- 観測性: `metrics.ts` で各 LLM 呼出に `op`, `tokens_in/out`, `latency_ms`, `model`, `schema_hash` を jsonl 追記。raw 本文は載せない。
- p95 レイテンシ・失敗率の bench スクリプト。

**依存パッケージ追加**

- `@modelcontextprotocol/sdk`(MCP)
- (qmd は外部バイナリ、Node 依存追加なし)

**検証方法**

- qmd: 既知クエリで上位 K にヒットすべきページが含まれる。
- MCP: ローカルクライアントから `wiki.query` を呼んで結果が返る。
- 観測: 1 ingest 完了で jsonl が成長し、フィールドがスキーマ通り。

**完了条件**

- [ ] qmd 経由 query パスが動く(任意採用)
- [ ] MCP ツール 3 種公開
- [ ] 観測 jsonl が必須フィールドを満たす
- [ ] bench スクリプトが p95 を出せる

**想定リスク・留意点**

- qmd の早期導入は管理コスト増。規模到達まで保留可。
- MCP 公開は ingest 暴走経路 → `--apply` 既定 false 維持と明示フラグ要求。
- 観測ログに raw 本文を載せない(秘匿性)。

---

## 開発前チェックリスト(報告書 §12 ベース)

- [ ] WSL2 + NVIDIA Container Toolkit が `docker run --gpus all` で GPU 認識
- [ ] `models/` を `.gitignore` 登録
- [ ] `wiki/.obsidian/` の取扱を README に明記
- [ ] サンプリング値を `src/config/sampling.ts` に集中
- [ ] `IMPLEMENT_TRACE.md` を Phase ごとに更新
- [ ] `schema/system.md` のドラフトが Phase 6 で完成

## 参照

- [report/llm-wiki-summary.md](report/llm-wiki-summary.md)
- [.claude/CLAUDE.md](.claude/CLAUDE.md)
- [IMPLEMENT_TRACE.md](IMPLEMENT_TRACE.md)
