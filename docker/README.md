# Docker llama.cpp Server

Runs `unsloth/Qwen3.5-9B-GGUF` via the official llama.cpp CUDA server image.

## Prerequisites

- Docker Desktop with WSL2 backend
- [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html) installed
- Model file downloaded to `models/` (see [Download model](#download-model))
- `.env` configured (copy `.env.example` → `.env`)

## Quick Start

```powershell
# 1. Copy env template
Copy-Item .env.example .env

# 2. Download model (one-time)
.\scripts\download-model.ps1

# 3. Verify GPU pass-through
.\scripts\check-gpu.ps1

# 4. Start server (run from the repo root; --project-directory . makes Compose load the root .env)
docker compose --project-directory . -f docker/compose.yaml up -d

# 5. Check health
curl http://localhost:8080/health
```

## Quantization Guide

Choose based on available VRAM (RTX 4070 = 16 GB):

| Quantization | Model size | KV-cache (ctx 8K) | Total VRAM est. | Recommended use |
| ------------ | ---------- | ----------------- | --------------- | --------------- |
| Q4_K_M       | ~6–7 GB    | ~1–2 GB           | ~8–9 GB         | **Default** — best balance |
| Q5_K_M       | ~8–9 GB    | ~1–2 GB           | ~9–11 GB        | Higher quality |
| Q6_K         | ~9–10 GB   | ~1–2 GB           | ~10–12 GB       | Quality-focused, ctx 4K |

> **Note**: Extending `LLAMA_CTX_SIZE` to 16384 doubles KV-cache VRAM.
> Start with 8192 and increase only if headroom allows.

## Environment Variables

| Variable          | Default                      | Description |
| ----------------- | ---------------------------- | ----------- |
| `LLAMA_MODEL_FILE`| `Qwen3.5-9B-Q4_K_M.gguf`   | GGUF file inside `models/` |
| `LLAMA_PORT`      | `8080`                       | Host port exposed by the server |
| `LLAMA_CTX_SIZE`  | `8192`                       | Context window in tokens |
| `LLAMA_NGL`       | `99`                         | GPU layers (99 = all) |

## Download Model

```powershell
.\scripts\download-model.ps1
```

Downloads `Qwen3.5-9B-Q4_K_M.gguf` from `unsloth/Qwen3.5-9B-GGUF` via the `hf` CLI (huggingface-hub).
The file lands in `models/` which is gitignored.

## API Endpoints

Once healthy, the server exposes an OpenAI-compatible API:

```bash
# Health check
curl http://localhost:8080/health

# List models
curl http://localhost:8080/v1/models

# Chat completion (with project sampling defaults)
curl -X POST http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local",
    "messages": [{"role": "user", "content": "Hello"}],
    "temperature": 1.0,
    "top_p": 0.95,
    "presence_penalty": 1.5
  }'
```

## Troubleshooting

**`--gpus all` not recognized**
Install NVIDIA Container Toolkit: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html

**CUDA version mismatch**
Pin the image tag in `compose.yaml` to match your driver. Check available tags at
`ghcr.io/ggml-org/llama.cpp`.

**OOM / server crash**
Reduce `LLAMA_CTX_SIZE` (try 4096) or switch to Q4_K_M quantization.
Avoid running multiple inference jobs simultaneously.

**`required variable LLAMA_MODEL_FILE is missing a value`**
Compose v2 reads `.env` from the *project directory*, which defaults to the
directory of the compose file (`docker/`) when you pass `-f docker/compose.yaml`.
Always include `--project-directory .` from the repo root so the root `.env`
is loaded:

```powershell
docker compose --project-directory . -f docker/compose.yaml up -d
```

Also confirm `LLAMA_MODEL_FILE` is a local filename (e.g.
`Qwen3.5-9B-Q4_K_M.gguf`) — not a HuggingFace repo ID like
`unsloth/Qwen3.5-9B-GGUF`.
