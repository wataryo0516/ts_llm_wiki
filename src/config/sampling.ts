export const DEFAULT_SAMPLING = {
  temperature: 1.0,
  top_p: 0.95,
  presence_penalty: 1.5,
} as const;

// llama.cpp 拡張フィールド（RequestOptions.body にマージして送る — options.body が create() 第1引数を上書きする SDK 仕様を利用）
export const DEFAULT_SAMPLING_EXTRA = {
  top_k: 20,
  min_p: 0.0,
  repetition_penalty: 1.0,
} as const;
