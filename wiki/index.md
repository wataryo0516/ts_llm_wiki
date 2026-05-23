---
created: 2026-05-13T00:00:00.000Z
kind: index
title: Wiki Index
updated: '2026-05-23'
---
<!-- AUTO-INDEX:START -->
### Entities
- [[entities/qwen3-variants|Qwen 3 Model Variants (Community Benchmarks)]] — Unofficial community benchmarks comparing Qwen3-235B-A22B and Qwen3.5-35B-A3B performance.
- [[models/qwen35|Qwen 3.5 Series]] — A family of open-weight LLMs released by Alibaba in early 2026, notable for hybrid architectures and exceptional performance on consumer hardware.
- [[entities/qwen35-397b|Qwen3.5-397B Model]] — The largest parameter count variant in the Qwen3.5 family, featuring a 262K context window and Gated DeltaNet architecture.
- [[entities/qwen35-4b|Qwen3.5-4B Model]] — A lightweight, efficient variant of the Qwen3.5 family designed for older or less powerful hardware while maintaining core functionalities like 262K context.
- [[entities/qwen35-9b|Qwen3.5-9B Model]] — A high-performance variant of the Qwen3.5 family, optimized for consumer hardware like M4/M5 MacBooks with 262K context window support.

### Concepts
- [[concepts/attention-mechanisms|Attention Mechanisms]] — Updated to describe Gated DeltaNet as a hybrid alternative to standard Softmax Attention found in Qwen3.5.
- [[concepts/context-window|Context Window Limits]] — Qwen3.5-9B achieves a native 262K token context window using Gated DeltaNet architecture, enabling long conversations and document processing on consumer hardware.
- [[concepts/gated-deltanet|Gated DeltaNet]] — A hybrid attention mechanism introduced in Qwen3.5 that replaces Transformer blocks to enable long-context processing (up to 262K tokens) with reduced computational cost.
- [[concepts/quantization-strategies|Quantization Strategies and Critiques]] — Discussion on the reliability of INT8 vs FP8 quantization and model density impact.
- [[concepts/qwen3-quantization|Qwen3 Official Quantized Models]] — Official quantized model releases from the Qwen project for Qwen3, enabling local deployment via Ollama, LM Studio, and SGLang.
<!-- AUTO-INDEX:END -->
