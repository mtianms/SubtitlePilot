/**
 * AutoCaption - Transcription Engine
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
  isModelDownloaded,
  cancelModelDownload,
  cancelAllDownloads,
} = require("./downloader");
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
  if (!MODEL_INFO[model]) {
    throw new Error(`Invalid model name: ${model}`);
  }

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

  if (shouldCancel()) throw new Error("Transcription cancelled");
  if (onStatus) onStatus(`Checking model: ${model}`);
  if (onProgress) onProgress(5, "Checking model...");

  const ready = await isModelDownloaded(model, paths.MODELS_DIR, {
    verifyChecksum: requireVerification,
  });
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
    const modelResult = await prepareModel(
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

      const settleReject = (err, removeProcess = true) => {
        if (settled) return;
        settled = true;
        if (progressInterval) clearInterval(progressInterval);
        reject(err);
      };

      const settleResolve = (value) => {
        if (settled) return;
        settled = true;
        if (progressInterval) clearInterval(progressInterval);
        resolve(value);
      };

      const failFromCallback = (err) => {
        jobState.cancelled = true;
        logger.error(`Progress callback failed: ${err.message}`, err);
        killProcess(proc);
        settleReject(err, false);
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
        settleReject(err);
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
    if (srtStats.size > MAX_SRT_SIZE) {
      logger.warn(
        `SRT file too large (${(srtStats.size / 1024 / 1024).toFixed(2)} MB). Skipping post-processing to avoid memory issues.`,
      );
      srtContent = `[File too large to display: ${finalSrtPath}]`;
    } else {
      srtContent = fs.readFileSync(finalSrtPath, "utf8");
      const originalSrtContent = srtContent;
      let shouldWriteSrt = false;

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

      // POST-PROCESSING: Whisper can hallucinate repeated text in silence.
      try {
        const dedupedSrtContent = removeNearDuplicateCaptions(srtContent);
        const trimmedSrtContent = removeTrailingEchoCaptions(
          dedupedSrtContent,
          effectiveMaxSubtitleEndTime,
        );
        if (trimmedSrtContent !== srtContent) {
          srtContent = trimmedSrtContent;
          shouldWriteSrt = true;
          logger.debug("Echo captions removed");
        }
      } catch (trimErr) {
        logger.warn(`Echo cleanup failed: ${trimErr.message}`);
      }

      if (maxWords && maxWords > 0) {
        try {
          status("Refining captions...");
          srtContent = processSrtCaptions(srtContent, maxWords, formatter);
          srtContent = removeNearDuplicateCaptions(srtContent);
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
    }

    const subtitleCount = (srtContent.match(/^\d+$/gm) || []).length;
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
  trimSrtToMaxEndTime,
  removeNearDuplicateCaptions,
  removeTrailingEchoCaptions,
};

// ============================================================================
// Post-Processing Helpers
// ============================================================================

/**
 * Parse SRT timestamp to seconds
 * @param {string} timeStr - Timestamp string (HH:MM:SS,mmm)
 * @returns {number} Time in seconds
 */
function parseTime(timeStr) {
  if (!timeStr) return 0;
  const parts = timeStr.trim().split(":");
  if (parts.length < 3) return 0;
  const [h, m, s] = parts;
  const [sec, ms] = s.split(",");
  return (
    parseInt(h) * 3600 +
    parseInt(m) * 60 +
    parseInt(sec) +
    parseInt(ms || 0) / 1000
  );
}

/**
 * Format seconds to SRT timestamp
 * @param {number} seconds - Time in seconds
 * @returns {string} Timestamp string (HH:MM:SS,mmm)
 */
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

/**
 * Split SRT blocks to respect maxWords per caption
 * @param {string} srtContent - Original SRT content
 * @param {number} maxWords - Maximum words per caption
 * @returns {string} Processed SRT content
 */
function processSrtCaptions(
  srtContent,
  maxWords,
  formatter = normalizeFormatterOptions(),
) {
  // Normalize newlines
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);
  let newBlocks = [];
  let counter = 1;

  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines.length < 3) continue; // Skip invalid blocks

    // Extract ID (ignored, we rebuild counter)
    // Extract Time
    const timeLineIndex = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIndex === -1) continue;

    const timeLine = lines[timeLineIndex];
    // Extract Text (all lines after time)
    const text = lines
      .slice(timeLineIndex + 1)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (!text) continue;

    const timeMatch = timeLine.match(
      /(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})/,
    );
    if (!timeMatch) {
      // Keep as is if time missing (unlikely)
      newBlocks.push(`${counter++}\n${timeLine}\n${text}`);
      continue;
    }

    const startTime = parseTime(timeMatch[1]);
    const endTime = parseTime(timeMatch[2]);
    const duration = endTime - startTime;
    const words = text.split(" ");

    if (words.length <= maxWords) {
      newBlocks.push(
        `${counter++}\n${timeLine}\n${cleanSubtitleText(text, formatter)}`,
      );
    } else {
      // Needs splitting
      // Calculate optimal split to avoid orphans
      const totalWords = words.length;
      const numChunks = Math.ceil(totalWords / maxWords);
      // Re-calculate words per chunk to be balanced (e.g. 10 words / 2 chunks = 5 each, not 7 and 3)
      const balancedCount = Math.ceil(totalWords / numChunks);

      const chunkDuration = duration / numChunks;

      for (let i = 0; i < numChunks; i++) {
        const chunkStart = startTime + i * chunkDuration;
        const chunkEnd = chunkStart + chunkDuration;

        // Text slicing
        const sliceStart = i * balancedCount;
        const sliceEnd = Math.min((i + 1) * balancedCount, totalWords);

        if (sliceStart >= totalWords) break;

        const chunkText = cleanSubtitleText(
          words.slice(sliceStart, sliceEnd).join(" "),
          formatter,
        );
        const timeStr = `${formatTime(chunkStart)} --> ${formatTime(chunkEnd)}`;

        newBlocks.push(`${counter++}\n${timeStr}\n${chunkText}`);
      }
    }
  }

  return newBlocks.join("\n\n");
}

/**
 * Normalize caption text without touching SRT indices or timestamps.
 * Combines period removal, leading trim, and trailing comma cleanup in one pass.
 * @param {string} srtContent - Original SRT content
 * @returns {string} Cleaned SRT content
 */
function normalizeSrtTextLines(srtContent, formatter = normalizeFormatterOptions()) {
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);

  if (blocks.length === 0) return srtContent;

  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return block;

      for (let i = timeLineIndex + 1; i < lines.length; i++) {
        let text = lines[i];
        text = text.trim().replace(/\s+/g, " ");
        if (formatter.removePeriods) {
          text = text.replace(/\./g, "");
        }
        if (formatter.capitalizeSentences) {
          text = capitalizeFirstLetter(text);
        }
        lines[i] = text;
      }

      if (formatter.removeTrailingCommas) {
        for (let i = lines.length - 1; i > timeLineIndex; i--) {
          if (lines[i].trim().length > 0) {
            lines[i] = lines[i].replace(/,+\s*$/, "");
            break;
          }
        }
      }

      return lines.join("\n");
    })
    .join("\n\n");
}

function cleanSubtitleText(text, formatter = normalizeFormatterOptions()) {
  let cleaned = String(text || "").trim().replace(/\s+/g, " ");

  if (formatter.removeTrailingCommas) {
    cleaned = cleaned.replace(/,+\s*$/, "");
  }

  if (formatter.capitalizeSentences) {
    cleaned = capitalizeFirstLetter(cleaned);
  }

  return cleaned;
}

function capitalizeFirstLetter(text) {
  return String(text || "").replace(/^(\s*)([a-zA-ZÀ-ÿ])/, (match, space, char) => {
    return space + char.toUpperCase();
  });
}

function parseSrtBlocks(srtContent) {
  const content = srtContent.replace(/\r\n/g, "\n").trim();
  if (!content) return [];

  return content
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      const timeLine = timeLineIndex >= 0 ? lines[timeLineIndex] : "";
      const timeMatch = timeLine.match(
        /(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})/,
      );
      const text =
        timeLineIndex >= 0
          ? lines
              .slice(timeLineIndex + 1)
              .join(" ")
              .replace(/\s+/g, " ")
              .trim()
          : "";

      return {
        block,
        lines,
        timeLineIndex,
        timeLine,
        startTime: timeMatch ? parseTime(timeMatch[1]) : null,
        endTime: timeMatch ? parseTime(timeMatch[2]) : null,
        text,
      };
    })
    .filter((item) => item.text);
}

function trimSrtToMaxEndTime(srtContent, maxEndTime) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length === 0) return srtContent;

  const boundedBlocks = [];
  let changed = false;

  for (const block of blocks) {
    if (
      typeof block.startTime !== "number" ||
      typeof block.endTime !== "number"
    ) {
      boundedBlocks.push(block);
      continue;
    }

    if (block.startTime >= maxEndTime) {
      changed = true;
      continue;
    }

    if (block.endTime > maxEndTime && block.startTime < maxEndTime) {
      const lines = block.lines.slice();
      lines[block.timeLineIndex] =
        `${formatTime(block.startTime)} --> ${formatTime(maxEndTime)}`;
      boundedBlocks.push(Object.assign({}, block, { block: lines.join("\n") }));
      changed = true;
      continue;
    }

    boundedBlocks.push(block);
  }

  if (!changed && boundedBlocks.length === blocks.length) return srtContent;
  return renumberSrtBlocks(boundedBlocks);
}

function normalizeTextForComparison(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(text) {
  return new Set(normalizeTextForComparison(text).split(" ").filter(Boolean));
}

function getCommonPrefixLength(leftWords, rightWords) {
  const max = Math.min(leftWords.length, rightWords.length);
  let count = 0;

  while (count < max && leftWords[count] === rightWords[count]) {
    count++;
  }

  return count;
}

function isEchoOfEarlierCaption(text, earlierText) {
  const normalizedText = normalizeTextForComparison(text);
  const normalizedEarlier = normalizeTextForComparison(earlierText);
  if (!normalizedText || !normalizedEarlier) return false;

  const words = normalizedText.split(" ");
  const earlierWords = normalizedEarlier.split(" ");
  if (words.length < 5) return false;

  if (normalizedText === normalizedEarlier) return true;

  const shorterLength = Math.min(normalizedText.length, normalizedEarlier.length);
  const longerLength = Math.max(normalizedText.length, normalizedEarlier.length);
  if (
    shorterLength >= 24 &&
    shorterLength / longerLength >= 0.65 &&
    (normalizedText.includes(normalizedEarlier) ||
      normalizedEarlier.includes(normalizedText))
  ) {
    return true;
  }

  const prefixLength = getCommonPrefixLength(words, earlierWords);
  if (prefixLength >= 4 && prefixLength / words.length >= 0.5) {
    return true;
  }

  const currentTokens = tokenSet(normalizedText);
  const earlierTokens = tokenSet(normalizedEarlier);
  let overlap = 0;
  for (const token of currentTokens) {
    if (earlierTokens.has(token)) overlap++;
  }

  const unionSize = new Set([...currentTokens, ...earlierTokens]).size;
  return unionSize > 0 && overlap / unionSize >= 0.72;
}

function hasEarlierEchoMatch(blocks, index) {
  for (let i = 0; i < index; i++) {
    if (isEchoOfEarlierCaption(blocks[index].text, blocks[i].text)) {
      return true;
    }
  }

  return false;
}

function isNearDuplicateCaption(current, previous, maxGapSeconds = 8) {
  if (!current || !previous) return false;
  if (typeof current.startTime !== "number" || typeof previous.endTime !== "number") {
    return false;
  }

  const gap = current.startTime - previous.endTime;
  if (gap < -0.05 || gap > maxGapSeconds) return false;

  const currentText = normalizeTextForComparison(current.text);
  const previousText = normalizeTextForComparison(previous.text);
  if (!currentText || !previousText) return false;
  if (currentText === previousText) return true;

  const currentTokens = tokenSet(currentText);
  const previousTokens = tokenSet(previousText);
  if (currentTokens.size < 3 || previousTokens.size < 3) return false;

  let overlap = 0;
  for (const token of currentTokens) {
    if (previousTokens.has(token)) overlap++;
  }

  const unionSize = new Set([...currentTokens, ...previousTokens]).size;
  return unionSize > 0 && overlap / unionSize >= 0.86;
}

function removeNearDuplicateCaptions(srtContent) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length < 2) return srtContent;

  const kept = [];
  for (const block of blocks) {
    if (isNearDuplicateCaption(block, kept[kept.length - 1])) {
      continue;
    }
    kept.push(block);
  }

  if (kept.length === blocks.length) return srtContent;
  return renumberSrtBlocks(kept);
}

function hasGapBeforeBlock(blocks, index, minGapSeconds) {
  if (index <= 0) return false;
  const current = blocks[index];
  const previous = blocks[index - 1];

  if (
    typeof current.startTime !== "number" ||
    typeof previous.endTime !== "number"
  ) {
    return false;
  }

  return current.startTime - previous.endTime >= minGapSeconds;
}

function isNearTimelineEnd(blocks, index, maxEndTime) {
  const block = blocks[index];
  if (!block || typeof block.startTime !== "number") return true;

  if (maxEndTime && maxEndTime > 0) {
    return block.startTime >= maxEndTime * 0.8;
  }

  const lastBlock = blocks[blocks.length - 1];
  if (!lastBlock || typeof lastBlock.endTime !== "number") return true;

  return block.startTime >= lastBlock.endTime * 0.8;
}

function renumberSrtBlocks(blocks) {
  return blocks
    .map((item, index) => {
      const lines = item.block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return item.block;

      return [String(index + 1), ...lines.slice(timeLineIndex)].join("\n");
    })
    .join("\n\n");
}

function renumberSingleBlock(block, index) {
  const lines = block.split("\n");
  const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
  if (timeLineIndex === -1) return block;
  return [String(index), ...lines.slice(timeLineIndex)].join("\n");
}

/**
 * Remove repeated hallucinated captions that appear only at the very end.
 * The guard requires at least two trailing echo blocks, so valid repeated
 * slogans/refrains are not removed just because they close the sequence.
 * @param {string} srtContent - Original SRT content
 * @param {number|null} maxEndTime - Valid timeline/audio end in seconds
 * @returns {string} SRT without trailing repeated hallucination blocks
 */
function removeTrailingEchoCaptions(srtContent, maxEndTime = null) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length < 3) return srtContent;

  let trimStart = blocks.length;

  for (let i = blocks.length - 1; i >= 0; i--) {
    if (!hasEarlierEchoMatch(blocks, i)) break;
    trimStart = i;
  }

  const trailingEchoCount = blocks.length - trimStart;
  if (trailingEchoCount < 2) return srtContent;
  if (!isNearTimelineEnd(blocks, trimStart, maxEndTime)) return srtContent;
  if (!hasGapBeforeBlock(blocks, trimStart, 0.5)) return srtContent;

  return renumberSrtBlocks(blocks.slice(0, trimStart));
}
