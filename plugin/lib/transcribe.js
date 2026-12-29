/**
 * SubtitlePilot - Transcription Engine
 * Runs Whisper.cpp directly using child_process
 * Works directly in CEP panel (no server needed)
 * Refactored to use centralized utilities and constants
 */

const { spawn, exec } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const paths = require("./paths");
const { getBestWhisperBinary } = require("./gpu-detect");
const { cancelAllDownloads } = require("./downloader");
const {
  withModelStorageLock,
  isModelDownloadedUnlocked,
} = require("./model-storage");
const logger = require("./logger");
const { peakLevelsDb } = require("./audio-levels");
const { createVadClock, readWordTimings } = require("./whisper-timing");
const {
  validateTranscribeOptions,
  estimateAudioDuration,
  estimateProcessingTime,
  TRANSCRIBE_CONFIG,
  writeFileAtomic,
  normalizeFormatterOptions,
  parseVocabulary,
  MODEL_INFO,
} = require("./utils");
const {
  layoutCaptions,
  captionWindows,
  removeHallucinations,
  applyVocabularyRules,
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

// VAD handles background sound. Only reject near-silence inside the cue itself.
const SILENCE_DB = -60;

// Per caption: true when the exported audio under it is silent, so its text was invented by Whisper.
async function findSilentCaptions(audioPath, srtContent) {
  try {
    const levels = await peakLevelsDb(audioPath, captionWindows(srtContent));
    return levels ? levels.map((level) => level < SILENCE_DB) : null;
  } catch (error) {
    logger.warn(`Silence check skipped: ${error.message}`);
    return null;
  }
}

// whisper.cpp stops scaling past about 8 threads; leave one core for Premiere.
function getThreadCount() {
  return Math.min(8, Math.max(TRANSCRIBE_CONFIG.DEFAULT_THREADS, os.cpus().length - 1));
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
  // Size-only checks are safe unlocked; checksum reads must not race a download.
  if (options.verifyChecksum === false) {
    return prepareModelUnlocked(model, onProgress, onStatus, shouldCancel, options);
  }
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
 * @param {number} [options.maxWordsPerLine=0] - 0 for automatic wrapping; otherwise words per line
 * @param {string} [options.prompt] - Raw Vocabulary terms and replacement rules
 * @param {number} [options.maxSubtitleEndTime] - Maximum valid subtitle end time in seconds
 * @param {function} onProgress - Progress callback (percent, message)
 * @param {function} onStatus - Status message callback
 * @returns {Promise<object>} - Transcription result
 */
async function transcribe(options, onProgress = null, onStatus = null) {
  return withModelStorageLock(paths.MODELS_DIR, (lock) =>
    transcribeUnlocked(options, onProgress, onStatus, lock),
  );
}

async function transcribeUnlocked(options, onProgress, onStatus, lock = null) {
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
    maxWordsPerLine = 0,
    formatterOptions = {},
    maxSubtitleEndTime = null,
  } = options;
  const { prompt, rules, error } = parseVocabulary(options.prompt);
  if (error) throw new Error(error);
  const formatter = normalizeFormatterOptions(formatterOptions);

  const status = onStatus || ((msg) => logger.info(msg));
  const progress = onProgress || (() => {});
  const reportProgress = (...args) => progress(...args);
  const jobId = generateJobId();

  // The model storage lock (held by transcribe) keeps this to one job at a time.
  const jobState = {
    proc: null,
    cancelled: false,
    model,
    phase: "preparing",
  };
  activeProcesses.set(jobId, jobState);
  let workDir;
  let recoverySrt;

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
    const fullJson = /^whisper-cli(?:\.exe)?$/i.test(path.basename(whisperBinary.path));
    if (fullJson) {
      workDir = await fs.promises.mkdtemp(path.join(path.dirname(outputPath), ".subtitlepilot-"));
    }

    // The estimate is for progress only; the panel supplies the validated export bound.
    const audioDuration = await estimateAudioDuration(audioPath);
    const effectiveMaxSubtitleEndTime = maxSubtitleEndTime;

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
      String(getThreadCount()),
      "--max-context",
      "0",
      "--no-speech-thold",
      "0.6",
      "--entropy-thold",
      "2.4",
      "--suppress-nst",
      "--vad",
      "--vad-model", path.join(paths.BIN_DIR, paths.VAD_MODEL),
      // Keep short replies and word boundaries without splitting at every pause.
      "--vad-min-speech-duration-ms", "150",
      "--vad-min-silence-duration-ms", "500",
      "--vad-speech-pad-ms", "120",
    ];

    let processingMode = whisperBinary.type;
    if (fullJson) args.push("-ojf");
    // Force CPU mode if not using GPU (whisper.cpp will use CUDA by default if available)
    if (processingMode === "cpu") {
      args.push("-ng"); // --no-gpu flag
    }

    if (effectiveMaxSubtitleEndTime && effectiveMaxSubtitleEndTime > 0) {
      args.push("-d", String(Math.ceil(effectiveMaxSubtitleEndTime * 1000)));
    }

    if (language) {
      args.push("-l", language);
    }

    if (prompt) {
      args.push("--prompt", prompt);
    }

    logger.debug(`Whisper args: ${args.join(" ")}`);

    const estimatedMs = estimateProcessingTime(audioDuration, processingMode, model);

    logger.debug(
      `Audio duration estimate: ${audioDuration.toFixed(1)}s, Processing estimate: ${(estimatedMs / 1000).toFixed(1)}s`,
    );

    reportProgress(45, "Transcribing: 0%", {
      phase: "transcribing",
      progress: 0,
      elapsedMs: 0,
      estimatedTotalMs: estimatedMs,
      remainingMs: null,
      processingMode,
      audioDuration,
    });
    status("Starting transcription...");
    if (jobState.cancelled) throw new Error("Transcription cancelled");

    const runWhisper = (whisperArgs) => new Promise((resolve, reject) => {
      const basename = workDir ? path.join(workDir, processingMode === "cpu" ? "cpu" : "gpu") : srtOutputPath;
      whisperArgs = whisperArgs.slice();
      whisperArgs[whisperArgs.indexOf("-of") + 1] = basename;
      const vadClock = fullJson ? createVadClock() : null;
      const proc = spawn(whisperBinary.path, whisperArgs, {
        windowsHide: true,
        cwd: paths.BIN_DIR,
      });

      jobState.proc = proc;
      jobState.phase = "transcribing";
      if (lock && proc.pid) lock.addPid(proc.pid);
      let stdout = "";
      let stderr = "";
      let currentProgress = 0;
      let whisperProgress = 0;
      let smoothedTotalMs = estimateProcessingTime(audioDuration, processingMode, model);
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
          Math.round((elapsed / estimateProcessingTime(audioDuration, processingMode, model)) * 100),
        );
        // Whisper's own progress wins once reported; the time estimate only covers the silent start.
        const targetProgress = whisperProgress > 0 ? whisperProgress : timeBasedProgress;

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
              processingMode,
              audioDuration,
            });
          } catch (e) {
            failFromCallback(e);
          }
        }
      }, TRANSCRIBE_CONFIG.PROGRESS_INTERVAL_MS);

      const parseOutput = (output) => {
        if (jobState.cancelled) return;
        const progressMatch = output.match(/progress\s*=\s*(\d+)%/);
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
        vadClock?.push(chunk);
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
          settleResolve({ stdout, stderr, basename, clock: vadClock?.finish() });
        } else {
          const outOfMemory = /out of memory/i.test(stderr);
          const shortError = outOfMemory
            ? "GPU out of memory - try CPU mode or smaller model"
            : "Transcription error";
          const lastLine = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop();
          logger.error(
            `Transcription failed: ${shortError}`,
            new Error(stderr.slice(-2000)),
          );
          const failure = new Error(lastLine ? `${shortError}: ${lastLine}` : shortError);
          if (outOfMemory && processingMode === "cuda") failure.code = "GPU_OOM";
          settleReject(failure);
        }
      });

      proc.on("error", (err) => {
        logger.error(`Whisper process error: ${err.message}`, err);
        processError = err;
      });
    });

    let whisperOutput;
    try {
      whisperOutput = await runWhisper(args);
    } catch (error) {
      // A model that does not fit in VRAM still runs on CPU; reuse the exported audio instead of failing.
      if (error.code !== "GPU_OOM" || jobState.cancelled) throw error;
      logger.warn("GPU ran out of memory; retrying on CPU");
      status("GPU ran out of memory, retrying on CPU...");
      processingMode = "cpu";
      whisperOutput = await runWhisper([...args, "-ng"]);
    }
    const detectedMatch = /auto-detected language:\s*([a-z]{2,3})/i.exec(whisperOutput.stderr || "");
    const detectedLanguage = detectedMatch ? detectedMatch[1].toLowerCase() : null;

    // Step 4: Verify output
    const finalSrtPath = fullJson ? outputPath : srtOutputPath + ".srt";
    const attemptSrt = whisperOutput.basename + ".srt";
    if (!fs.existsSync(attemptSrt)) {
      throw new Error("SRT file was not created");
    }
    if (fullJson) {
      try {
        await fs.promises.rename(attemptSrt, finalSrtPath);
      } catch (error) {
        recoverySrt = attemptSrt;
        throw new Error(`Could not move SRT: ${error.message}. Recover it at ${recoverySrt}`);
      }
    }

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
      let timings = new Map();
      let timingReason = fullJson ? "no valid VAD clock" : "alternate CLI";
      if (whisperOutput.clock) {
        const jsonPath = whisperOutput.basename + ".json";
        try {
          const stats = await fs.promises.stat(jsonPath);
          if (stats.size > 64 * 1024 * 1024) timingReason = "JSON exceeds size limit";
          else {
            timings = readWordTimings(JSON.parse(await fs.promises.readFile(jsonPath, "utf8")), whisperOutput.clock);
            timingReason = timings.size ? "validated JSON" : "no validated token segments";
          }
        } catch (error) {
          timingReason = error.code === "ENOENT" ? "JSON missing" : "JSON unreadable or invalid";
        }
      }
      const timingStats = { matched: 0, fallback: 0 };

      // Manual wrapping counts the text users see; Auto keeps the existing layout-then-format order.
      try {
        srtContent = removeDuplicateCaptions(srtContent);
        srtContent = removeHallucinations(srtContent, await findSilentCaptions(audioPath, srtContent));
        srtContent = applyVocabularyRules(srtContent, rules, timings);
        if (maxWordsPerLine > 0) {
          srtContent = normalizeSrtTextLines(srtContent, formatter, timings);
        }
        srtContent = layoutCaptions(srtContent, {
          maxWordsPerLine, timings, maxSubtitleEndTime: effectiveMaxSubtitleEndTime, timingStats,
        });
        logger.debug(`Word timing: ${timingStats.matched} matched, ${timingStats.fallback} fallback (${timingReason})`);
        if (effectiveMaxSubtitleEndTime && effectiveMaxSubtitleEndTime > 0) {
          srtContent = trimSrtToMaxEndTime(srtContent, effectiveMaxSubtitleEndTime);
        }
        if (maxWordsPerLine === 0) {
          srtContent = normalizeSrtTextLines(srtContent, formatter);
        }
        shouldWriteSrt = true;
        logger.debug(
          maxWordsPerLine === 0
            ? "Captions laid out with automatic wrapping"
            : `Captions laid out at up to ${maxWordsPerLine} words per line`,
        );
      } catch (layoutErr) {
        logger.warn(`Caption post-processing failed; keeping Whisper output: ${layoutErr.message}`);
        srtContent = originalSrtContent;
      }

      if (shouldWriteSrt && srtContent !== originalSrtContent) {
        writeFileAtomic(finalSrtPath, srtContent, "utf8");
      }
      subtitleCount = countSrtCaptions(srtContent);
    }

    reportProgress(100, "Complete!", {
      phase: "complete",
      progress: 100,
      remainingMs: 0,
      processingMode,
      audioDuration,
    });
    if (jobState.cancelled) throw new Error("Transcription cancelled");
    status("Transcription complete!");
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
      processingMode,
      detectedLanguage,
    };
  } catch (error) {
    activeProcesses.delete(jobId);
    reportProgress(0, "Error", {
      phase: "error",
      remainingMs: null,
    });
    logger.error(`Transcription job failed: ${jobId}`, error);
    throw error;
  } finally {
    if (workDir) {
      try {
        if (recoverySrt) {
          for (const file of await fs.promises.readdir(workDir)) {
            const artifact = path.join(workDir, file);
            if (artifact !== recoverySrt) await fs.promises.unlink(artifact);
          }
        } else {
          await fs.promises.rm(workDir, { recursive: true, force: true });
        }
      } catch (error) {
        logger.warn(`Could not clean Whisper work directory: ${error.message}`);
      }
    }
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

function invalidatePreparedModel(modelName) {
  modelReadiness.delete(modelName);
}

function clearPreparedModels() {
  modelReadiness.clear();
}

module.exports = {
  transcribe,
  prepareModel,
  invalidatePreparedModel,
  clearPreparedModels,
  cancelAll,
  getActiveJobs,
};
