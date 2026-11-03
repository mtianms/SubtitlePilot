/**
 * SubtitlePilot - Transcription Engine
 * Runs Whisper.cpp directly using child_process
 * Works directly in CEP panel (no server needed)
 * Refactored to use centralized utilities and constants
 */

const { spawn, exec } = require("child_process");
const fs = require("fs");
const path = require("path");
const paths = require("./paths");
const { getBestWhisperBinary } = require("./gpu-detect");
const {
  cancelModelDownload,
  cancelAllDownloads,
} = require("./downloader");
const {
  withModelStorageLock,
  isModelDownloadedUnlocked,
} = require("./model-storage");
const logger = require("./logger");
const {
  validateTranscribeOptions,
  estimateAudioDuration,
  estimateProcessingTime,
  TRANSCRIBE_CONFIG,
  writeFileAtomic,
  normalizeFormatterOptions,
  MODEL_INFO,
} = require("./utils");
const {
  processSrtCaptions,
  normalizeSrtTextLines,
  trimSrtToMaxEndTime,
  removeDuplicateCaptions,
  countSrtCaptions,
  countSrtFile,
} = require("./srt");

// Active transcription processes
const activeProcesses = new Map();
const modelReadiness = new Map();

function appendLimited(buffer, chunk, maxBytes) {
  const next = buffer + chunk;
  if (next.length <= maxBytes) return next;
  return next.slice(next.length - maxBytes);
}

function getModelFingerprint(model) {
  try {
    const stats = fs.statSync(paths.getModelPath(model));
    return `${stats.size}:${stats.mtimeMs}`;
  } catch (error) {
    return "missing";
  }
}

/**
 * Generate unique job ID
 * @returns {string} Unique job ID
 */
function generateJobId() {
  return `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Check model readiness without downloading it; checksum verification is optional.
 * @param {string} model - Model name
 * @param {function|null} onProgress - Progress callback
 * @param {function|null} onStatus - Status callback
 * @param {function} shouldCancel - Cancellation predicate
 * @param {object} [options] - Verification options
 * @returns {Promise<object>} Model readiness result
 */
async function prepareModel(
  model,
  onProgress = null,
  onStatus = null,
  shouldCancel = () => false,
  options = {},
) {
  return withModelStorageLock(paths.MODELS_DIR, () =>
    prepareModelUnlocked(model, onProgress, onStatus, shouldCancel, options),
  );
}

async function prepareModelUnlocked(model, onProgress, onStatus, shouldCancel, options) {
  if (!MODEL_INFO[model]) {
    throw new Error(`Invalid model name: ${model}`);
  }
  if (shouldCancel()) throw new Error("Transcription cancelled");

  const requireVerification = options.verifyChecksum !== false;
  const fingerprint = getModelFingerprint(model);
  const cached = modelReadiness.get(model);
  if (
    cached &&
    cached.fingerprint === fingerprint &&
    (!requireVerification || cached.verified)
  ) {
    if (onProgress) {
      onProgress(40, cached.ready ? "Model ready" : "Model unavailable");
    }
    return { ...cached, cached: true };
  }

  if (onStatus) onStatus(`Checking model: ${model}`);
  if (onProgress) onProgress(5, "Checking model...");

  const ready = await isModelDownloadedUnlocked(model, paths.MODELS_DIR, {
    verifyChecksum: requireVerification,
  });
  if (shouldCancel()) throw new Error("Transcription cancelled");
  const currentFingerprint = getModelFingerprint(model);
  const result = {
    success: ready,
    ready,
    model,
    verified: ready && requireVerification,
    fingerprint: currentFingerprint,
  };
  modelReadiness.set(model, result);

  if (!ready) {
    if (onStatus) onStatus(`Model not downloaded: ${model}`);
    if (onProgress) onProgress(40, "Model unavailable");
    return result;
  }

  if (onStatus) {
    onStatus(`${requireVerification ? "Model verified" : "Model ready"}: ${model}`);
  }
  if (onProgress) onProgress(40, "Model ready");
  return result;
}

/**
 * Run Whisper transcription
 * @param {object} options - Transcription options
 * @param {string} options.audioPath - Path to audio file
 * @param {string} options.outputPath - Path for output SRT file
 * @param {string} [options.model='base'] - Whisper model to use
 * @param {string} [options.language='auto'] - Language code or 'auto'
 * @param {boolean} [options.useGpu=true] - Whether to use GPU if available
 * @param {number} [options.maxWords=7] - Maximum words per caption
 * @param {number} [options.maxSubtitleEndTime] - Maximum valid subtitle end time in seconds
 * @param {function} onProgress - Progress callback (percent, message)
 * @param {function} onStatus - Status message callback
 * @returns {Promise<object>} - Transcription result
 */
async function transcribe(options, onProgress = null, onStatus = null) {
  return withModelStorageLock(paths.MODELS_DIR, () =>
    transcribeUnlocked(options, onProgress, onStatus),
  );
}

async function transcribeUnlocked(options, onProgress, onStatus) {
  // Validate input options
  const validation = validateTranscribeOptions(options);
  if (!validation.valid) {
    const errorMsg = `Invalid transcription options: ${validation.errors.join(", ")}`;
    logger.error(errorMsg);
    throw new Error(errorMsg);
  }

  const {
    audioPath,
    outputPath,
    model = "base",
    language = "auto",
    useGpu = true,
    maxWords = 7,
    formatterOptions = {},
    maxSubtitleEndTime = null,
  } = options;
  const formatter = normalizeFormatterOptions(formatterOptions);

  const status = onStatus || ((msg) => logger.info(msg));
  const progress = onProgress || (() => {});
  const reportProgress = (...args) => progress(...args);
  const jobId = generateJobId();

  // ponytail: one transcription at a time; Whisper/model files are shared and
  // parallel jobs otherwise race on downloads, GPU memory, and output paths.
  if (activeProcesses.size > 0) {
    throw new Error("Another transcription is already running. Please wait.");
  }
  const jobState = {
    proc: null,
    cancelled: false,
    model,
    phase: "preparing",
  };
  activeProcesses.set(jobId, jobState);

  logger.info(`Starting transcription job: ${jobId}`);
  logger.debug(`Audio: ${audioPath}, Model: ${model}, Language: ${language}`);

  try {
    paths.ensureDirectories();

    if (jobState.cancelled) throw new Error("Transcription cancelled");

    const runtime = paths.getRuntimeStatus();
    if (!runtime.complete) {
      const detail = runtime.missingFiles.length
        ? ` Missing: ${runtime.missingFiles.join(", ")}.`
        : "";
      throw new Error(`Whisper runtime is incomplete.${detail}`);
    }

    // Step 1: Verify the model before Whisper starts; this is the integrity gate.
    const modelResult = await prepareModelUnlocked(
      model,
      reportProgress,
      status,
      () => jobState.cancelled,
      { verifyChecksum: true },
    );
    if (!modelResult.ready) {
      throw new Error(
        `Model "${model}" is not downloaded. Use the model dropdown to download it first.`,
      );
    }

    // Step 2: Get whisper binary
    status("Preparing transcription...");
    const whisperBinary = getBestWhisperBinary(paths.BIN_DIR, useGpu);
    if (!whisperBinary) {
      throw new Error("Whisper binary not found. Plugin may be corrupted.");
    }

    status(`Using ${whisperBinary.type.toUpperCase()} mode`);
    logger.info(`Processing mode: ${whisperBinary.type.toUpperCase()}`);
    if (whisperBinary.gpuInfo) {
      status(`GPU: ${whisperBinary.gpuInfo.name}`);
      logger.debug(
        `GPU: ${whisperBinary.gpuInfo.name} (${whisperBinary.gpuInfo.vram}MB)`,
      );
    }

    // Step 3: Run Whisper
    const modelPath = paths.getModelPath(model);
    const srtOutputPath = outputPath.replace(/\.[^/.]+$/, "");

    // Read exported audio duration before building args so timeline metadata can
    // be validated. Premiere may expose ticks as numeric strings on some hosts.
    const audioDuration = await estimateAudioDuration(audioPath);
    let effectiveMaxSubtitleEndTime =
      maxSubtitleEndTime && maxSubtitleEndTime > 0 ? maxSubtitleEndTime : null;

    if (
      effectiveMaxSubtitleEndTime &&
      audioDuration > 0 &&
      effectiveMaxSubtitleEndTime > audioDuration + 1
    ) {
      logger.warn(
        `Ignoring oversized timeline duration ${effectiveMaxSubtitleEndTime.toFixed(3)}s; exported audio is ${audioDuration.toFixed(3)}s`,
      );
      effectiveMaxSubtitleEndTime = audioDuration;
    }

    const args = [
      "-m",
      modelPath,
      "-f",
      audioPath,
      "-osrt",
      "-of",
      srtOutputPath,
      "-pp",
      "-t",
      String(TRANSCRIBE_CONFIG.DEFAULT_THREADS),
      "--max-context",
      "0",
      "--no-speech-thold",
      "0.6",
      "--entropy-thold",
      "2.4",
      "--suppress-nst",
    ];

    // Force CPU mode if not using GPU (whisper.cpp will use CUDA by default if available)
    if (whisperBinary.type === "cpu") {
      args.push("-ng"); // --no-gpu flag
    }

    if (effectiveMaxSubtitleEndTime && effectiveMaxSubtitleEndTime > 0) {
      args.push("-d", String(Math.ceil(effectiveMaxSubtitleEndTime * 1000)));
    }

    if (language) {
      args.push("-l", language);
    }

    logger.debug(`Whisper args: ${args.join(" ")}`);

    const estimatedMs = estimateProcessingTime(
      audioDuration,
      whisperBinary.type,
    );

    logger.debug(
      `Audio duration estimate: ${audioDuration.toFixed(1)}s, Processing estimate: ${(estimatedMs / 1000).toFixed(1)}s`,
    );

    reportProgress(45, "Transcribing: 0%", {
      phase: "transcribing",
      progress: 0,
      elapsedMs: 0,
      estimatedTotalMs: estimatedMs,
      remainingMs: null,
      processingMode: whisperBinary.type,
      audioDuration,
    });
    status("Starting transcription...");
    if (jobState.cancelled) throw new Error("Transcription cancelled");

    await new Promise((resolve, reject) => {
      const proc = spawn(whisperBinary.path, args, {
        windowsHide: true,
        cwd: paths.BIN_DIR,
      });

      jobState.proc = proc;
      jobState.phase = "transcribing";

      let stdout = "";
      let stderr = "";
      let currentProgress = 0;
      let whisperProgress = 0;
      let smoothedTotalMs = estimatedMs;
      let progressInterval = null;
      let settled = false;
      let processError = null;

      const settleReject = (err) => {
        if (settled) return;
        settled = true;
        clearInterval(progressInterval);
        reject(err);
      };

      const settleResolve = (value) => {
        if (settled) return;
        settled = true;
        clearInterval(progressInterval);
        resolve(value);
      };

      const failFromCallback = (err) => {
        processError = err;
        jobState.cancelled = true;
        logger.error(`Progress callback failed: ${err.message}`, err);
        clearInterval(progressInterval);
        killProcess(proc);
      };

      const startTime = Date.now();

      progressInterval = setInterval(() => {
        if (jobState.cancelled) {
          clearInterval(progressInterval);
          return;
        }

        const elapsed = Date.now() - startTime;
        const timeBasedProgress = Math.min(
          95,
          Math.round((elapsed / estimatedMs) * 100),
        );
        const targetProgress = Math.max(timeBasedProgress, whisperProgress);

        if (currentProgress < targetProgress) {
          currentProgress = Math.min(
            targetProgress,
            currentProgress + TRANSCRIBE_CONFIG.MAX_PROGRESS_STEP,
          );
        }

        if (currentProgress > 0) {
          const adjustedPercent = 45 + Math.round(currentProgress * 0.5);
          const elapsedMs = Date.now() - startTime;
          const measuredTotalMs = Math.max(
            elapsedMs,
            elapsedMs / (currentProgress / 100),
          );
          smoothedTotalMs =
            smoothedTotalMs > 0
              ? smoothedTotalMs * 0.75 + measuredTotalMs * 0.25
              : measuredTotalMs;
          const remainingMs = Math.max(0, smoothedTotalMs - elapsedMs);

          try {
            progress(adjustedPercent, `Transcribing: ${currentProgress}%`, {
              phase: "transcribing",
              progress: currentProgress,
              elapsedMs,
              estimatedTotalMs: Math.round(smoothedTotalMs),
              remainingMs: Math.round(remainingMs),
              processingMode: whisperBinary.type,
              audioDuration,
            });
          } catch (e) {
            failFromCallback(e);
          }
        }
      }, TRANSCRIBE_CONFIG.PROGRESS_INTERVAL_MS);

      const parseOutput = (output) => {
        if (jobState.cancelled) return;
        const progressMatch = output.match(/(\d+)\s*%/);
        if (progressMatch) {
          const parsed = parseInt(progressMatch[1], 10);
          if (parsed >= 0 && parsed <= 100 && parsed > whisperProgress) {
            whisperProgress = parsed;
            if (parsed > currentProgress) {
              currentProgress = parsed;
            }
          }
        }
      };

      proc.stdout.on("data", (data) => {
        if (jobState.cancelled) return;
        const chunk = data.toString();
        stdout = appendLimited(
          stdout,
          chunk,
          TRANSCRIBE_CONFIG.MAX_PROCESS_OUTPUT_BYTES,
        );
        parseOutput(chunk);
      });

      proc.stderr.on("data", (data) => {
        if (jobState.cancelled) return;
        const chunk = data.toString();
        stderr = appendLimited(
          stderr,
          chunk,
          TRANSCRIBE_CONFIG.MAX_PROCESS_OUTPUT_BYTES,
        );
        parseOutput(chunk);
      });

      proc.on("close", (code) => {
        if (settled) {
          return;
        }

        if (processError) {
          settleReject(processError);
          return;
        }

        if (jobState.cancelled) {
          logger.info(`Transcription cancelled: ${jobId}`);
          settleReject(new Error("Transcription cancelled"));
          return;
        }

        if (code === 0) {
          logger.info(`Transcription completed successfully: ${jobId}`);
          settleResolve({ success: true, stdout, stderr });
        } else {
          // Extract short error message with context
          let shortError = "Transcription error";
          if (stderr.includes("out of memory")) {
            shortError = "GPU out of memory - try CPU mode or smaller model";
          } else if (stderr.includes("model")) {
            shortError = "Model loading failed";
          } else if (stderr.includes("audio")) {
            shortError = "Audio processing failed";
          }
          logger.error(
            `Transcription failed: ${shortError}`,
            new Error(stderr.slice(0, 500)),
          );
          settleReject(new Error(shortError));
        }
      });

      proc.on("error", (err) => {
        logger.error(`Whisper process error: ${err.message}`, err);
        processError = err;
      });
    });

    // Step 4: Verify output
    const finalSrtPath = srtOutputPath + ".srt";
    if (!fs.existsSync(finalSrtPath)) {
      throw new Error("SRT file was not created");
    }

    reportProgress(100, "Complete!", {
      phase: "complete",
      progress: 100,
      remainingMs: 0,
      processingMode: whisperBinary.type,
      audioDuration,
    });
    status("Transcription complete!");

    // Check file size before reading to avoid OOM on massive files
    const srtStats = fs.statSync(finalSrtPath);
    const MAX_SRT_SIZE = 10 * 1024 * 1024; // 10MB limit for in-memory processing

    let srtContent = "";
    let subtitleCount;
    if (srtStats.size > MAX_SRT_SIZE) {
      logger.warn(
        `SRT file too large (${(srtStats.size / 1024 / 1024).toFixed(2)} MB). Skipping post-processing to avoid memory issues.`,
      );
      srtContent = `[File too large to display: ${finalSrtPath}]`;
      subtitleCount = await countSrtFile(finalSrtPath);
    } else {
      srtContent = fs.readFileSync(finalSrtPath, "utf8");
      const originalSrtContent = srtContent;
      let shouldWriteSrt = false;

      // Remove only identical timed records before formatting can erase text differences.
      try {
        const dedupedSrtContent = removeDuplicateCaptions(srtContent);
        if (dedupedSrtContent !== srtContent) {
          srtContent = dedupedSrtContent;
          shouldWriteSrt = true;
          logger.debug("Duplicate captions removed");
        }
      } catch (dedupeErr) {
        logger.warn(`Duplicate cleanup failed: ${dedupeErr.message}`);
      }

      // POST-PROCESSING: Clean text lines in a single pass to reduce memory churn.
      try {
        srtContent = normalizeSrtTextLines(srtContent, formatter);
        shouldWriteSrt = true;
        logger.debug("SRT text lines normalized");
      } catch (cleanErr) {
        logger.warn(`SRT text cleanup failed: ${cleanErr.message}`);
      }

      // POST-PROCESSING: Never keep captions beyond the exported timeline range.
      if (effectiveMaxSubtitleEndTime && effectiveMaxSubtitleEndTime > 0) {
        try {
          const boundedSrtContent = trimSrtToMaxEndTime(
            srtContent,
            effectiveMaxSubtitleEndTime,
          );
          if (boundedSrtContent !== srtContent) {
            srtContent = boundedSrtContent;
            shouldWriteSrt = true;
            logger.debug(
              `SRT trimmed to timeline end: ${effectiveMaxSubtitleEndTime.toFixed(3)}s`,
            );
          }
        } catch (timeTrimErr) {
          logger.warn(`Timeline trim failed: ${timeTrimErr.message}`);
        }
      }

      if (maxWords && maxWords > 0) {
        try {
          status("Refining captions...");
          srtContent = processSrtCaptions(srtContent, maxWords, formatter);
          shouldWriteSrt = true;
          status("Captions optimized!");
          logger.debug(`Captions split with maxWords: ${maxWords}`);
        } catch (ppErr) {
          logger.warn(`Post-processing failed: ${ppErr.message}`);
          // Continue with original content if fails
        }
      }

      if (shouldWriteSrt && srtContent !== originalSrtContent) {
        writeFileAtomic(finalSrtPath, srtContent, "utf8");
      }
      subtitleCount = countSrtCaptions(srtContent);
    }

    logger.info(`Transcription complete: ${subtitleCount} subtitles generated`);

    activeProcesses.delete(jobId);
    return {
      success: true,
      jobId,
      srtPath: finalSrtPath,
      srtContent,
      subtitleCount,
      model,
      language,
      processingMode: whisperBinary.type,
    };
  } catch (error) {
    activeProcesses.delete(jobId);
    reportProgress(0, "Error", {
      phase: "error",
      remainingMs: null,
    });
    logger.error(`Transcription job failed: ${jobId}`, error);
    throw error;
  }
}

/**
 * Force kill a process
 * @param {ChildProcess} proc - Process to kill
 */
function killProcess(proc) {
  if (!proc || proc.killed) return;

  // Windows Taskkill
  try {
    exec(`taskkill /pid ${proc.pid} /f /t`, () => {});
  } catch (e) {
    logger.debug(`Taskkill failed: ${e.message}`);
  }

  try {
    proc.kill("SIGKILL");
  } catch (e) {
    logger.debug(`SIGKILL failed: ${e.message}`);
  }
}

/**
 * Cancel transcription
 * @param {string} jobId - Job ID to cancel
 * @returns {boolean} True if cancelled
 */
function cancelTranscription(jobId) {
  const jobState = activeProcesses.get(jobId);
  if (jobState) {
    jobState.cancelled = true;
    if (!jobState.proc) cancelModelDownload(jobState.model);
    killProcess(jobState.proc);
    logger.info(`Transcription cancelled: ${jobId}`);
    return true;
  }
  return false;
}

/**
 * Cancel all active processes
 */
function cancelAll() {
  cancelAllDownloads();
  const count = activeProcesses.size;
  for (const [jobId, jobState] of activeProcesses) {
    jobState.cancelled = true;
    killProcess(jobState.proc);
  }
  if (count > 0) {
    logger.info(`Cancelled ${count} active transcription(s)`);
  }
}

/**
 * Get active jobs
 * @returns {string[]} Array of active job IDs
 */
function getActiveJobs() {
  return Array.from(activeProcesses.keys());
}

function isModelActive(modelName) {
  for (const jobState of activeProcesses.values()) {
    if (jobState.model === modelName) return true;
  }
  return false;
}

function markModelReady(modelName) {
  if (MODEL_INFO[modelName]) {
    modelReadiness.set(modelName, {
      success: true,
      ready: true,
      model: modelName,
      verified: true,
      fingerprint: getModelFingerprint(modelName),
    });
  }
}

function invalidatePreparedModel(modelName) {
  modelReadiness.delete(modelName);
}

function clearPreparedModels() {
  modelReadiness.clear();
}

module.exports = {
  transcribe,
  prepareModel,
  markModelReady,
  invalidatePreparedModel,
  clearPreparedModels,
  cancelTranscription,
  cancelAll,
  getActiveJobs,
  isModelActive,
  generateJobId,
};
