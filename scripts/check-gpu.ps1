# check-gpu.ps1 — Verify NVIDIA GPU pass-through inside Docker
# Usage: .\scripts\check-gpu.ps1

Write-Host "Checking NVIDIA GPU availability inside Docker..." -ForegroundColor Cyan

$result = docker run --rm --gpus all nvidia/cuda:12.9.0-base-ubuntu22.04 nvidia-smi 2>&1

if ($LASTEXITCODE -eq 0) {
    Write-Host "GPU pass-through OK" -ForegroundColor Green
    Write-Host $result
} else {
    Write-Host "GPU pass-through FAILED" -ForegroundColor Red
    Write-Host $result
    Write-Host ""
    Write-Host "Ensure NVIDIA Container Toolkit is installed:" -ForegroundColor Yellow
    Write-Host "  https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html"
    exit 1
}
