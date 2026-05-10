# download-model.ps1 — Download Qwen3.5-9B-GGUF from Hugging Face
# Usage: .\scripts\download-model.ps1 [-Quantization Q4_K_M]
# Requires: hf CLI from huggingface-hub >= 0.34  (pip install -U huggingface-hub)

param(
    [string]$Quantization = "Q4_K_M"
)

$allowed = @("Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0")
if ($Quantization -notin $allowed) {
    Write-Error "Invalid quantization: '$Quantization'. Allowed: $($allowed -join ', ')"
    exit 1
}

$repo = "unsloth/Qwen3.5-9B-GGUF"
$filename = "Qwen3.5-9B-${Quantization}.gguf"

# Resolve absolute path without requiring the directory to exist
$localDir = [IO.Path]::GetFullPath((Join-Path (Join-Path $PSScriptRoot "..") "models"))
New-Item -ItemType Directory -Force $localDir | Out-Null

Write-Host "Downloading $filename from $repo ..." -ForegroundColor Cyan
Write-Host "Destination: $localDir"

hf download $repo $filename --local-dir $localDir

if ($LASTEXITCODE -eq 0) {
    Write-Host "Download complete: $localDir\$filename" -ForegroundColor Green
} else {
    Write-Host "Download failed. Install/upgrade huggingface-hub: pip install -U huggingface-hub" -ForegroundColor Red
    exit 1
}
