---
title: "Karpathy『LLM Wiki』要約と本プロジェクトでのローカル実装方針"
source: "https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f"
author_summarized_by: "ts_llm_wiki maintainer"
date: 2026-05-09
status: draft
---

# Karpathy『LLM Wiki』要約と本プロジェクトでのローカル実装方針

> _Obsidian is the IDE; the LLM is the programmer; the wiki is the codebase._ — Andrej Karpathy

本書は Andrej Karpathy が公開した [LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) を読み解き、**本プロジェクト `ts_llm_wiki` のローカル環境(Win11 + RTX4070 16GB / Node.js + TypeScript / llama.cpp + Qwen3.5-9B-GGUF を Docker で稼働)で実装に着手するための報告書**である。

---

## 1. TL;DR

- **LLM Wiki = RAG ではなく、永続的・累積的に成長する Markdown ナレッジベース**。
- LLM はクエリ時に raw 文書から知識を再合成するのではなく、**取り込み(ingest)時に wiki ページを作成・更新・相互リンク**する。
- 人間の役割: ソースの選定・問いの設計・方向付け。LLM の役割: 要約・相互参照・整合維持(bookkeeping)。
- 構成は **Raw sources / Wiki / Schema** の 3 層。基本操作は **Ingest / Query / Lint** の 3 つ。
- ツールは Obsidian(IDE)+ git(版管理)+ 必要に応じて qmd(ローカル検索)。
- 本プロジェクトでは TypeScript で CLI を実装し、LLM サーバには Docker 上の `llama.cpp` + `unsloth/Qwen3.5-9B-GGUF` を用いる。

---

## 2. 中核アイデア — RAG との決定的な違い

### 2.1 RAG の限界

NotebookLM・ChatGPT のファイルアップロード・大半の RAG 実装は次の流れである。

1. ファイルをアップロード → ベクトル化して索引。
2. クエリ時に関連チャンクを検索 → LLM が都度合成して回答。

この方式では **知識が累積しない**。5 つの文書を統合する必要がある質問が来るたび、LLM はゼロから断片を集め直す。

### 2.2 LLM Wiki の発想

LLM Wiki では、ソースを取り込んだ瞬間に LLM が以下を行う:

- 要点を抽出して **wiki の関連ページに統合**(エンティティ・概念・テーマごとのページを更新)。
- 既存の主張と矛盾する記述があればフラグを立てる。
- index と log を更新する。

結果として **wiki は「合成済みの中間表現」** として常時最新化される。クエリ時には raw を検索し直す必要は薄く、wiki を参照すれば良い。

> **キーポイント**: クロスリファレンスは取り込み時点で済んでいる。矛盾は既にフラグが立っている。シンセシスは読んだ全資料を反映している。1 ソース追加・1 質問のたびに wiki は豊かになる。

### 2.3 役割分担

- **人**: ソーシング・探索・問いの設計。
- **LLM**: 要約・整合・相互参照・ファイル更新・bookkeeping のすべて。

ユーザは Obsidian でグラフビューを眺めながら LLM の更新を眺め、リンクを辿る。

---

## 3. 適用領域(ギストの例)

| ドメイン | 想定例                                                               |
| -------- | -------------------------------------------------------------------- |
| 個人     | 健康・心理・自己改善のジャーナル統合                                 |
| 研究     | 数週間〜数ヶ月の集中調査、進化するテーゼ                             |
| 読書     | 章ごとに登場人物・テーマ・伏線ページを成長させる(Tolkien Gateway 風) |
| ビジネス | Slack ログ・議事録・顧客通話を社内 wiki に反映                       |
| その他   | 競合分析・デューデリ・旅行計画・講義ノート・趣味                     |

---

## 4. 3 層アーキテクチャ

| 層              | 役割                                                                   | 書き込み権限      |
| --------------- | ---------------------------------------------------------------------- | ----------------- |
| **Raw sources** | 原典(記事・論文・画像・データ)。**不変**で唯一の真実                   | LLM は読むのみ    |
| **The wiki**    | LLM が生成・更新する Markdown 群(要約・エンティティ・概念・比較・統合) | LLM が全権        |
| **The schema**  | 構造規約と運用フロー(`CLAUDE.md` / `AGENTS.md` 相当)                   | 人と LLM が共進化 |

スキーマこそが「LLM を一般チャットボットから規律ある wiki メンテナへ変える設定」である。

---

## 5. 3 つの基本オペレーション

### 5.1 Ingest(取り込み)

- raw に新しいソースを置き、LLM に処理を指示。
- 例フロー:
  1. LLM が読む。
  2. ユーザと要点を対話。
  3. 要約ページを wiki に新規作成。
  4. index を更新。
  5. 関連エンティティ・概念ページを更新(1 ソースで 10–15 ページに波及することが普通)。
  6. log に記録を追記。
- 取り込み単位は **1 件ずつ + 監督** が推奨だが、まとめて低監督で流すことも可能。

### 5.2 Query(問い合わせ)

- index → 関連ページ参照 → 引用付き回答。
- 出力は Markdown ページ・比較表・スライド(Marp)・チャート(matplotlib)・キャンバスなど多形式。
- **重要**: 良い回答は wiki に逆書き戻し(file back)して累積させる。チャット履歴に消えさせない。

### 5.3 Lint(健全性検査)

- 矛盾・古い主張・孤立ページ(参照ゼロ)・概念があるのにページが無い・参照不足・データギャップを検出。
- LLM は新しい問いや探すべきソースを提案できる。
- 規模が大きくなるほど **定期実行** が要になる。

---

## 6. ナビゲーション補助ファイル

### 6.1 `index.md`(コンテンツ志向)

- カテゴリ別カタログ(Entities / Concepts / Sources …)。
- 各ページにリンク + 1 行要約 + 任意のメタ(日付・参照ソース数)。
- Ingest のたびに LLM が更新。
- クエリ時は **まず index を読み**、関連ページにドリル。
- 数百ページ規模では埋め込みベース RAG 不要で十分機能する。

### 6.2 `log.md`(時系列)

- 追記専用。
- 規約フォーマット例: `## [2026-04-02] ingest | <Article Title>`。
- `grep "^## \[" log.md | tail -5` のような unix ツールで簡単にパース可能。

---

## 7. 推奨ツールと CLI

### 7.1 Obsidian エコシステム

- **Web Clipper**: Web 記事を Markdown に変換して raw に直行。
- **添付ローカル化**: Settings → Files and links で Attachment folder path を `raw/assets/` に固定し、Hotkeys で「Download attachments for current file」をバインド(例 `Ctrl+Shift+D`)。LLM が画像を直接参照できる。
- **Graph view**: wiki の形を把握する最良の方法(ハブ・孤立ページの可視化)。
- **Marp**: Markdown ベーススライド。プラグインで wiki から直接スライド生成。
- **Dataview**: YAML frontmatter に対するクエリで動的テーブル生成。

### 7.2 検索エンジン: qmd

- [tobi/qmd](https://github.com/tobi/qmd): BM25 + ベクトル + LLM re-rank を **完全ローカル**(node-llama-cpp + GGUF)で実行。
- CLI と MCP サーバの両モードを持つ。MCP として Claude Code / Codex / OpenCode に接続可能。
- 小規模では `index.md` 直読みで十分。**ページ数が膨らんだ段階で導入**。

### 7.3 git

- wiki 全体は git リポジトリ。**版管理・ブランチ・協調が無料**。
- LLM の編集差分は通常コミットとして扱える。

---

## 8. なぜ機能するか

> ナレッジベース維持の本質的コストは「読み・思考」ではなく **bookkeeping**。

- 人間は cross-reference の更新・要約のメンテ・整合維持のコストに耐えられず wiki を放棄する。
- LLM は退屈せず・忘れず・15 ファイルを 1 パスで触れる → 維持コストが実質ゼロに近づく。
- 結果、人間はソーシング・問いの設計・思索という **本質作業に集中**できる。

### 系譜

Vannevar Bush の **Memex (1945)** に近い。「個人がキュレートする・連想で繋がる・連結そのものが価値を持つ」という思想を、当時不可能だった「維持者」を LLM に肩代わりさせて実現する形と言える。

---

## 9. ローカル実装方針(本プロジェクト固有)

本ギストを **Win11 + RTX4070 16GB(CUDA 12.9) + Node.js/TypeScript + llama.cpp Docker + `unsloth/Qwen3.5-9B-GGUF` + Obsidian** に落とし込む実装図を示す。

### 9.1 ディレクトリ構成案

```text
ts_llm_wiki/
├─ raw/                  # 不変ソース置き場(Obsidian Web Clipper の出力先)
│   └─ assets/           # 画像(Hotkey で DL)
├─ wiki/                 # LLM が書く Markdown 群(Obsidian Vault としても開ける)
│   ├─ index.md
│   ├─ log.md
│   ├─ entities/
│   ├─ concepts/
│   └─ syntheses/
├─ src/                  # TypeScript 実装(CLI / MCP / ingest pipeline)
│   ├─ llm/client.ts
│   ├─ wiki/io.ts
│   ├─ wiki/index.ts
│   ├─ wiki/log.ts
│   ├─ ops/ingest.ts
│   ├─ ops/query.ts
│   ├─ ops/lint.ts
│   └─ cli.ts
├─ test/                 # テストコード(規約準拠)
├─ docker/               # llama.cpp 用 Dockerfile / compose.yaml
├─ models/               # GGUF モデルファイル(.gitignore 対象)
├─ schema/               # スキーマ層: 運用規約と prompt
├─ report/llm-wiki-summary.md   # 本書
└─ IMPLEMENT_TRACE.md
```

### 9.2 LLM サーバ(llama.cpp + Qwen3.5-9B-GGUF を Docker 起動)

#### 9.2.1 イメージとコマンド(想定)

- イメージ: `ghcr.io/ggml-org/llama.cpp:server-cuda`(CUDA 対応の `llama-server` 同梱)。
- 公式コマンド形:
  ```bash
  docker run --gpus all \
    -v ./models:/models \
    -p 8080:8080 \
    ghcr.io/ggml-org/llama.cpp:server-cuda \
    -m /models/Qwen3.5-9B-Q4_K_M.gguf \
    --host 0.0.0.0 --port 8080 \
    --n-gpu-layers 99 \
    --ctx-size 8192
  ```
- 参考: [llama.cpp Docker docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/docker.md), [Qwen llama.cpp ガイド](https://qwen.readthedocs.io/en/latest/run_locally/llama.cpp.html)。

#### 9.2.2 量子化の選び方(VRAM 16GB 想定)

| 量子化 | 重み概算   | 推奨用途                                      |
| ------ | ---------- | --------------------------------------------- |
| Q4_K_M | 約 6–7 GB  | 余裕を持って ctx を伸ばしたい場合のデフォルト |
| Q5_K_M | 約 8–9 GB  | 品質寄り                                      |
| Q6_K   | 約 9–10 GB | 品質重視・ctx 控えめ                          |

KV キャッシュはコンテキスト長と層数に比例して増える。`--ctx-size 16384` を狙うなら Q4_K_M を選び、長文 ingest 時に余裕を持たせるのが安全。

#### 9.2.3 サンプリングパラメータ(プロジェクト規約準拠)

- `temperature=1.0`
- `top_p=0.95`
- `top_k=20`
- `min_p=0.0`
- `presence_penalty=1.5`
- `repetition_penalty=1.0`

llama.cpp `/v1/chat/completions` および `/completion` 双方で送出可能。本プロジェクトでは **OpenAI 互換** のチャット形を主とする。

### 9.3 TypeScript 実装ユニット(初期)

| モジュール          | 役割                                                                                   | 主要 I/F                 |
| ------------------- | -------------------------------------------------------------------------------------- | ------------------------ | -------------------- | --- |
| `src/llm/client.ts` | llama-server への薄いラッパ。`openai` SDK を `baseURL=http://localhost:8080/v1` で利用 | `chat(messages, opts)`   |
| `src/wiki/io.ts`    | YAML frontmatter + 本文の Markdown 読み書き                                            | `readPage` / `writePage` |
| `src/wiki/index.ts` | `index.md` のカテゴリ別再生成・リンク補正                                              | `rebuildIndex`           |
| `src/wiki/log.ts`   | `log.md` 追記(`## [YYYY-MM-DD] op                                                      | title`)                  | `appendLog`          |
| `src/ops/ingest.ts` | 取り込みフロー(要約 → 関連ページ更新 → index/log 更新)                                 | `ingest(rawPath)`        |
| `src/ops/query.ts`  | クエリフロー(必要なら回答を wiki にファイルバック)                                     | `query(question)`        |
| `src/ops/lint.ts`   | 健全性検査(矛盾・孤立・欠落概念)                                                       | `lint()`                 |
| `src/cli.ts`        | `wiki ingest                                                                           | query                    | lint` のサブコマンド | —   |

依存候補: `openai`, `gray-matter`(frontmatter), `commander` or `yargs`(CLI), `zod`(I/O 検証), `vitest`(テスト)。

### 9.4 検索の段階導入

- **〜数十ソース**: `index.md` を LLM に直に読ませれば足りる。専用検索基盤は不要。
- **規模が増えた段階**: [qmd](https://github.com/tobi/qmd) を導入して BM25 + ベクトル + LLM re-rank を併用。CLI から呼ぶか、MCP サーバとして起動して Claude Code から直接ツールとして使う。

### 9.5 Obsidian 連携

- `wiki/` を Obsidian Vault として開く(`raw/` ではなく `wiki/`)。グラフビューでハブ・孤立を観察。
- Web Clipper の保存先 = `raw/`、添付フォルダ = `raw/assets/`。
- Marp / Dataview は推奨レベル(無くても可)。
- `wiki/` 直下に Obsidian の `.obsidian/` 設定が出るが、コミット対象に入れるか別管理にするかは運用判断。

### 9.6 ワークフロー(プロジェクト規約整合)

- phase 実装は **git worktree** で分離。完成後に承認を得て main へマージ。
- 変更前: `impact-mapper` で影響範囲を整理。
- 実装: `bounded-implementer` に変更を限定して指示。
- 直後: `code-reviewer` で読み取り専用レビュー。
- 経過: `IMPLEMENT_TRACE.md` に追記(log と同じ日付プレフィックス規約を踏襲すると統一感が出る)。

---

## 10. リスクと留意点(ローカル実装視点)

| 項目               | 内容                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| GPU パススルー     | Docker Desktop + WSL2 環境で `--gpus all` が通るか事前検証(NVIDIA Container Toolkit 必須)。CUDA 12.9 ドライバとイメージの整合確認。    |
| VRAM 設計          | Q4_K_M ≒ 6–7GB、KV-cache を ctx 16K 程度で +数 GB。長文 ingest と並行ジョブを避ける、または ctx を 8K に絞る。                         |
| マルチモーダル     | `Qwen3.5-9B` はテキスト専用。画像理解が要るなら別モデル。当面は Hotkey で画像をローカル DL するに留める。                              |
| 権限境界           | `raw/` は **read-only**、`wiki/` は LLM が write。`src/wiki/io.ts` で書込先を厳格に制限。誤って raw を書き換えないようテストでガード。 |
| 整合性             | Lint を `npm run lint:wiki` などで CI / pre-commit に組込み、ドリフトを継続検出。                                                      |
| 再現性             | wiki は git 管理。LLM の編集を 1 コミット = 1 ingest/lint と紐づけると追跡が容易。                                                     |
| プロンプトドリフト | スキーマ層の prompt は `schema/` に置きバージョン管理。モデル変更時の影響を限定化。                                                    |
| データ機密         | 完全ローカル運用のため外部 API 不使用。Web Clipper 元 URL は raw に残る。秘匿情報を `wiki/` に転記する場合は手動レビュー。             |
| ライセンス         | `unsloth/Qwen3.5-9B-GGUF` のライセンス条件と Obsidian の利用条件(個人利用範囲)を再確認。                                               |
| 観測性             | llama-server のログとレイテンシを Prometheus / 単純 jsonl で記録。トークン量 / VRAM 使用率 / 失敗率を初期から可視化。                  |

---

## 11. 次のアクション

1. **`docker/compose.yaml` の作成** — `ghcr.io/ggml-org/llama.cpp:server-cuda` を起動、`models/` をマウント、ポート 8080 を公開。`docker compose up` で稼働確認。
2. **モデル取得** — `huggingface-cli download unsloth/Qwen3.5-9B-GGUF Qwen3.5-9B-Q4_K_M.gguf --local-dir ./models`(本プロジェクトの環境では一度きり)。
3. **`src/llm/client.ts` 疎通テスト** — `test/llm.client.test.ts` で `chat([{role:"user", content:"ping"}])` が応答を返すこと、規約のサンプリング値が透過的に渡ること。
4. **wiki ひな型** — `wiki/index.md` と `wiki/log.md` の最小骨格(セクション見出し + 空のカテゴリ)を作成。
5. **Ingest E2E** — 適当な記事 1 本(自前の `.md`)を `raw/` に置き、`wiki ingest` 一発で要約 + index + log の 3 反映が出ることを確認。
6. **段階拡張** — エンティティ抽出の精度向上 → Lint → qmd 導入(50 ページ前後)→ MCP 化。

phase ごとに worktree を切り、`impact-mapper → bounded-implementer → code-reviewer` を回す。

---

## 12. 開発前チェックリスト

- [ ] WSL2 + NVIDIA Container Toolkit が `docker run --gpus all` で GPU 認識する。
- [ ] `models/` を `.gitignore` に登録。
- [ ] `wiki/.obsidian/` の取扱いを決定(コミットする / しない)。
- [ ] サンプリング値を環境変数 or 設定ファイル化(規約値をデフォルト)。
- [ ] `IMPLEMENT_TRACE.md` を初期化し、本書作成イベントを記録。
- [ ] スキーマ prompt のドラフトを `schema/system.md` に置く(LLM の役割・書込み境界・ファイル更新ポリシー)。

---

## 13. 参照

- Karpathy "LLM Wiki" gist: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>
- llama.cpp 本体: <https://github.com/ggml-org/llama.cpp>
- llama.cpp Docker docs: <https://github.com/ggml-org/llama.cpp/blob/master/docs/docker.md>
- Qwen llama.cpp ガイド: <https://qwen.readthedocs.io/en/latest/run_locally/llama.cpp.html>
- Unsloth Qwen3.5: <https://unsloth.ai/docs/models/qwen3.5>
- qmd(ローカル検索): <https://github.com/tobi/qmd>
- Tolkien Gateway(ファン wiki 参考): <https://tolkiengateway.net/wiki/Main_Page>
- Vannevar Bush "As We May Think"(1945, Memex): <https://www.theatlantic.com/magazine/archive/1945/07/as-we-may-think/303881/>
