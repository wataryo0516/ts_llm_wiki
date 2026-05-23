---
created: '2026-05-21'
kind: concept
sources:
  - '[[raw/research/qwen35の技術的特徴/9bなのに120b超え-qwen35-9bがローカルaiの常識を変えた-15]]'
summary: >-
  Updated to describe Gated DeltaNet as a hybrid alternative to standard Softmax
  Attention found in Qwen3.5.
tags:
  - attention
  - transformer
  - gated-deltanet
title: Attention Mechanisms
updated: '2026-05-21'
---
# Attention Mechanisms

**Attention** mechanisms allow LLMs to weigh the importance of different tokens when generating text, facilitating context awareness.

## Traditional Approach: Softmax Attention

*   **Mechanism**: Computes relevance scores between *every pair* of tokens in the sequence simultaneously.
*   **Drawback**: Scales quadratically with sequence length ($O(n^2)$). As text gets longer, memory and compute requirements explode.
*   **Result**: Limits context windows and makes long-form processing expensive on local hardware.

## Hybrid Approach: Gated DeltaNet (Qwen3.5)

To mitigate Softmax Attention's costs, Qwen3.5 introduces **Gated DeltaNet**:

*   **Mechanism**: A lightweight sequential processing unit that compresses information into a fixed-size state, updating it as the sequence progresses.
*   **Adoption**: Replaces 4 out of 6 blocks in the Qwen3.5 architecture (retaining Softmax Attention for only the most critical interactions).
*   **Benefit**: Drastically reduces memory consumption during long-context processing while maintaining high accuracy.
