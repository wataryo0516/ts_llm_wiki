# 開発環境

- Node.js環境でtypescriptを使って開発する。

# マッピング

- 実装経過に関する情報: `IMPLEMENT_TRACE.md`

# テストコード

- テストコードは`test/`内に保存する。

# LLM実装

- `llama.cpp`を使い、モデル`unsloth/Qwen3.5-9B-GGUF`を稼働する。
- `llama.cpp`の環境設定にはDockerを用いる。
- temperature=1.0, top_p=0.95, top_k=20, min_p=0.0, presence_penalty=1.5, repetition_penalty=1.0

# phase実装

- phase実装の作業はworktreeを用いて行い、作業終了後に承認を得てmain又はmasterにマージする。

# 連携

- Obsidian及びgitとの連携を意識する。

# 一般事項

- まず、`impact-mapper`を使って影響範囲を整理する。
- 実装後は、`code-reviewer`を使って変更をレビューする。
- バグ修正と機能変更は`bounded-implementer`に行わせる。
