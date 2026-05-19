# ERROR_REPORT_EMPTY_RES — `research --apply` で `LlmError: Empty content in LLM response`

- 発生日: 2026-05-19
- 再現コマンド: `node --import tsx src/cli.ts research "QWEN3.5の技術的特徴" --apply`
- 失敗 raw: `C:\Users\watar\ts_llm_wiki\raw\research\qwen35の技術的特徴\qwen35アリババが発表したフラッグシップ大規模言語モデル.md`
  - サイズ: **11,015 byte / 129 行**（日本語＋画像URL混在の百度百科記事）
- 出力されたエラー:
  ```
  Error: ResearchError: Ingest failed for ...qwen35アリババが発表したフラッグシップ大規模言語モデル.md:
    LlmError: Empty content in LLM response
  ```

---

## 1. 失敗パスのトレース

| 層 | 場所 | 役割 |
|---|---|---|
| CLI | [src/cli.ts:107-169](src/cli.ts) | `research` サブコマンド → `runResearch()` |
| Research | [src/ops/research.ts:347-363](src/ops/research.ts) | raw 書き出し後、各ファイルに対し `runIngest` を逐次実行。失敗時 line 360 で `ResearchError` を投げる |
| Ingest | [src/ops/ingest.ts:88-100](src/ops/ingest.ts) | `system.md` + `ingest.md` + raw 全文 + 既存 wiki 一覧 を 1 メッセージに連結し `instrumentChat` |
| LLM Client | [src/llm/client.ts:86-89](src/llm/client.ts) | `response.choices[0].message.content` が **null か空文字** の時 `LlmError("parse", "Empty content in LLM response")` |
| Retry | [src/llm/client.ts:97](src/llm/client.ts) | `if (err instanceof LlmError) throw err;` → **空コンテンツはリトライされず即時 throw** |

→ 「llama.cpp が空コンテンツを返した」ことが直接原因。ネットワークエラーや 5xx ではないため、`LlmError("parse", ...)` として例外が伝播し、`research.ts:360` で `ResearchError` にラップされている。

---

## 2. 「空コンテンツ」が返る最有力仮説 — コンテキスト溢れ

### 根拠
- llama.cpp サーバ起動オプション（[docker/compose.yaml:20](docker/compose.yaml)）:
  ```
  --ctx-size ${LLAMA_CTX_SIZE:-8192}
  ```
  **デフォルト 8192 トークン**。`.env` で増やしていなければこの値。
- ingest プロンプト構築（[src/ops/ingest.ts:36-65](src/ops/ingest.ts)）:
  - system: `schema/system.md` (2,324 B)
  - user: `schema/ingest.md` (1,726 B) + raw 全文 (**11,015 B**) + 既存 wiki ページ一覧（タイトル＋summary）
- **日本語は BPE で 1 文字 ≒ 1–2 トークン**。raw だけで概ね 5,000–8,000 トークン規模。system+ingest+wiki 一覧を合わせると **8,192 を超える可能性が高い**。
- リクエストボディに `max_tokens` 指定なし（[src/llm/client.ts:64-74](src/llm/client.ts)）。llama.cpp は「ctx_size − prompt_tokens」を出力上限とするため、prompt が ctx を埋め切ると **出力 0 トークン → `content == ""`** になる。
- OpenAI 互換レスポンスでは `choices[0].message.content` が空文字または null となり、現コードは **`finish_reason` を見ていない**ため「empty content = parse error」と扱われる。

### 補助的観察
- 別の研究テーマでは成功している（`raw/research/qwen35の技術的特徴/` 配下に 13 ファイル存在 → 過去にも `--apply` を回している）。
- 失敗した raw は他より極端に長いタイプ（百度百科の連続テキスト）。長さ依存の失敗と整合的。
- リトライ・サンプリング・ネットワーク要因ではない（`LlmError("parse")` は即 throw、ネット・5xx のみリトライ対象）。

### 代替仮説（要確認・優先度低）
1. **タイムアウト**: `LLAMA_TIMEOUT_MS=60000` 既定。9B モデル＋大入力で 60 秒以内に応答が来ない場合 — ただし `APIConnectionError` 系になるはずで `parse` にはならない。
2. **GPU OOM**: Q4_K_M 9B + ctx 8192 で RTX4070 16GB なら通常余裕。ctx を伸ばしすぎたら OOM の可能性はあるが、今回は逆（足りない側）の問題。
3. **モデル側の異常停止**（EOS 即時生成・presence_penalty=1.5 の影響）: 可能性ゼロではないが、別 raw では成功しているので主因ではない。
4. **non-UTF8 / 制御文字**: raw 冒頭を確認したが正常な UTF-8 日本語＋画像 URL。

---

## 3. 検証手順（破壊的変更なし）

> **すべて読み取り or 起動済み llama.cpp への curl のみ。コード変更は伴わない。**

### 3.1 サーバ稼働とトークン推定の確認
```powershell
# 1) サーバが起きているか
curl http://localhost:8080/health

# 2) 失敗 raw 単独のトークン数を llama.cpp /tokenize で実測
$raw = Get-Content -Raw "C:\Users\watar\ts_llm_wiki\raw\research\qwen35の技術的特徴\qwen35アリババが発表したフラッグシップ大規模言語モデル.md"
$body = @{ content = $raw } | ConvertTo-Json -Compress
Invoke-RestMethod -Uri http://localhost:8080/tokenize -Method Post -Body $body -ContentType "application/json" `
  | Select-Object -ExpandProperty tokens | Measure-Object | Select-Object Count
```
ここで **Count が 6,000 を超えていれば仮説確定**（system/ingest/既存wiki と合算で 8192 を超える）。

### 3.2 同じ入力を直接サーバへ投げて `finish_reason` を確認
- `src/ops/ingest.ts:88-94` と同じメッセージ列を curl で再現し、`/v1/chat/completions` を直接叩く。
- レスポンスの `choices[0].finish_reason` が **`"length"` なら出力枠ゼロ → 仮説確定**。

### 3.3 環境変数の確認
```powershell
Get-Content "C:\Users\watar\ts_llm_wiki\.env" -ErrorAction SilentlyContinue
$env:LLAMA_CTX_SIZE; $env:LLAMA_TIMEOUT_MS
```

---

## 4. 恒久対策（別 phase の実装作業として）

> 本レポートは **原因解明** が目的。コード修正は別 phase（worktree → `bounded-implementer`）で行う想定。優先度順に列挙。

### P1（必須・即効）
1. **llama.cpp のコンテキスト窓を拡大**
   - `.env` で `LLAMA_CTX_SIZE=16384`（または 24576）を設定し `docker compose up -d --force-recreate llama-server`。
   - VRAM 16GB なら Q4_K_M 9B + ctx 16K は十分余裕。
2. **空コンテンツ時の診断情報を強化**（[src/llm/client.ts:86-89](src/llm/client.ts)）
   - 現状: `LlmError("parse", "Empty content in LLM response")` のみ。
   - 改善: `finish_reason`、`usage.prompt_tokens`、`usage.completion_tokens` をエラーメッセージに含める。
   - これにより「ctx 溢れ（length）」「モデル異常停止（stop で 0 トークン）」を区別可能になる。

### P2（推奨）
3. **`max_tokens` を明示**（[src/llm/client.ts:64-74](src/llm/client.ts)）
   - 例: `max_tokens: 2048` を `fullBody` に追加し、ingest 出力枠を保証。
   - prompt が大きすぎる場合は明確に 400/422 等が返るので原因切り分けも容易。
4. **ingest 前に raw を要約／分割**（[src/ops/ingest.ts:36-65](src/ops/ingest.ts)）
   - 長文 raw を chunk 化、または事前要約してから ingest プロンプトに載せる。
   - 1 raw 失敗で `research --apply` 全体が止まる現挙動も合わせて見直し（continue + 集計 report）。

### P3（任意）
5. **失敗 raw のスキップオプション**（[src/ops/research.ts:349-363](src/ops/research.ts)）
   - `--continue-on-ingest-error` 等で 1 件失敗時に全体停止しないモード。
6. **`finish_reason === "length"` のときだけ自動リトライ**（max_tokens を絞って再試行 or 入力短縮）。

---

## 5. クリティカルファイル（改修対象）

- [src/llm/client.ts](src/llm/client.ts) — 空コンテンツ判定、`max_tokens` 追加、診断情報強化
- [src/ops/ingest.ts](src/ops/ingest.ts) — 入力長制御・要約
- [src/ops/research.ts](src/ops/research.ts) — 1 件失敗時の継続オプション
- [docker/compose.yaml](docker/compose.yaml) / `.env` — `LLAMA_CTX_SIZE` 設定
- [src/config/env.ts](src/config/env.ts) — 必要なら新規環境変数追加

## 6. 検証（対策実装後の end-to-end 確認）

1. `.env` で `LLAMA_CTX_SIZE=16384` に上げ、サーバ再起動。
2. 失敗した raw を ingest 単体で再実行:
   ```
   node --import tsx src/cli.ts ingest "raw/research/qwen35の技術的特徴/qwen35アリババが発表したフラッグシップ大規模言語モデル.md" --apply
   ```
   成功すれば仮説確定＋対策有効。
3. 再度 `research "QWEN3.5の技術的特徴" --apply` を流し、全 raw が ingest 成功することを確認。
4. （対策3 実装後）`schema/ingest.md` を意図的に肥大化したケース or わざと ctx を 4096 に下げたケースで `finish_reason="length"` がエラーメッセージに含まれることを確認。
