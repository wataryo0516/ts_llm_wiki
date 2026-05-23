---
created: '2026-05-21'
kind: concept
sources:
  - >-
    [[raw/research/qwen35の技術的特徴/macbookで動くしぶっ壊れ性能いま最強のローカルllmqwen35を解説しちゃうギズモードジャパン-yahooニュー]]
summary: >-
  A hybrid attention mechanism introduced in Qwen3.5 that replaces Transformer
  blocks to enable long-context processing (up to 262K tokens) with reduced
  computational cost.
tags:
  - architecture
  - attention
  - long-context
title: Gated DeltaNet
updated: '2026-05-21'
---
# Gated DeltaNet

Gated DeltaNet is a specialized architecture introduced in the **Qwen3.5** family ([[wiki/entities/qwen35.md]]). It functions as a hybrid alternative to standard Transformer blocks, specifically designed to handle extremely long sequences efficiently.

## Key Characteristics

- **Hybrid Attention**: Unlike traditional Softmax-based attention mechanisms which suffer from quadratic complexity and instability at scale, Gated DeltaNet combines sparse routing with approximate dense computation. [[wiki/concepts/attention-mechanisms.md]]
- **Long-Context Efficiency**: It enables the model to process native context windows of up to **262,000 tokens** ([`~262K`](#)) without the prohibitive computational cost associated with full attention over that span.

## Implementation Details

The architecture achieves this efficiency by decoupling the query-key interactions from the value projections in a way that allows for linear scaling of complexity relative to sequence length, while maintaining high-precision retrieval of relevant information.

This architectural shift is the primary technical differentiator allowing Qwen3.5-9B and Qwen3.5-4B models to maintain state-of-the-art performance on benchmarks like **Artificial Analysis** while running on consumer-grade hardware such as M4/M5 MacBooks.

## Comparison

| Feature | Standard Softmax Attention | Gated DeltaNet (Qwen3.5)
--- | --- | ---
| Quadratic Complexity | Yes ($O(N^2)$) | No (Approximate Linear)
| Max Practical Context | ~100K-200K | 262,000+ tokens
| Hardware Requirement | High-end GPUs | Consumer MacBooks/PCs

## References

- Source: [[raw/research/qwen35の技術的特徴/macbookで動くしぶっ壊れ性能いま最強のローカルllmqwen35を解説しちゃうギズモードジャパン-yahooニュー]]
- Related Concept: [[wiki/concepts/context-window.md]]
