/**
 * AutoCaption - GPU Detection
 * Detects NVIDIA CUDA availability
 * Works directly in CEP panel (no server needed)
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const GPU_CACHE_TTL_MS = 30000;
const NVIDIA_SMI_TIMEOUT_MS = 1500;
let gpuCache = null;
let gpuCacheTime = 0;
const binaryCache = new Map();

/**
 * Detect NVIDIA GPU with CUDA
 */
function resolveNvidiaSmi() {
  const candidates = [
    process.env.ProgramFiles
      ? path.join(process.env.ProgramFiles, "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")
      : null,
    process.env.SystemRoot
      ? path.join(process.env.SystemRoot, "System32", "nvidia-smi.exe")
      : null,
  ].filter(Boolean);

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function detectGPU() {
  const now = Date.now();
  if (gpuCache && now - gpuCacheTime < GPU_CACHE_TTL_MS) {
    return { ...gpuCache };
  }

  const result = {
    available: false,
    name: null,
    vram: null,
    driverVersion: null,
  };

  try {
    const nvidiaSmi = resolveNvidiaSmi();
    if (!nvidiaSmi) throw new Error("nvidia-smi not found");

    const output = execFileSync(
      nvidiaSmi,
      [
        "--query-gpu=name,memory.total,driver_version",
        "--format=csv,noheader,nounits",
      ],
      {
        encoding: "utf8",
        timeout: NVIDIA_SMI_TIMEOUT_MS,
        windowsHide: true,
      },
    );

    if (output) {
      const parts = output
        .trim()
        .split(",")
        .map((s) => s.trim());
      if (parts.length >= 3) {
        result.available = true;
        result.name = parts[0];
        result.vram = parseInt(parts[1], 10);
        result.driverVersion = parts[2];
      }
    }
  } catch (e) {
    result.available = false;
  }

  gpuCache = result;
  gpuCacheTime = now;
  return { ...result };
}

/**
 * Get GPU status string for display
 */
function getGpuStatusString() {
  const gpu = detectGPU();
  if (gpu.available) {
    return `OK ${gpu.name} (${gpu.vram}MB VRAM)`;
  }
  return "No NVIDIA GPU detected (CPU mode)";
}

/**
 * Get best whisper binary with GPU preference
 */
function getBestWhisperBinary(binDir, preferGpu = true) {
  const cacheKey = path.resolve(binDir);
  let cached = binaryCache.get(cacheKey);
  if (!cached) {
    const binaries = [
      path.join(binDir, "whisper-cli.exe"),
      path.join(binDir, "main.exe"),
      path.join(binDir, "whisper.exe"),
    ];

    let whisperPath = null;
    for (const binary of binaries) {
      if (fs.existsSync(binary)) {
        whisperPath = binary;
        break;
      }
    }

    cached = {
      whisperPath,
      hasCuda: fs.existsSync(path.join(binDir, "ggml-cuda.dll")),
    };
    binaryCache.set(cacheKey, cached);
  }

  if (!cached.whisperPath) {
    return null;
  }

  if (preferGpu && cached.hasCuda) {
    const gpuInfo = detectGPU();
    if (gpuInfo.available) {
      return { path: cached.whisperPath, type: "cuda", gpuInfo };
    }
  }

  return { path: cached.whisperPath, type: "cpu", gpuInfo: null };
}

module.exports = {
  detectGPU,
  resolveNvidiaSmi,
  getGpuStatusString,
  getBestWhisperBinary,
};

