/**
 * SubtitlePilot - Direct API (No Server)
 * This module replaces HTTP API calls with direct function calls
 * Includes Settings Manager functionality
 * Refactored to use centralized utilities and logging
 */

const fs = require("fs");
const path = require("path");
const paths = require("./paths");
const gpuDetect = require("./gpu-detect");
const transcribeLib = require("./transcribe");
const downloader = require("./downloader");
const logger = require("./logger");
const {
  validateSettings,
  MODEL_INFO,
  writeFileAtomic,
  normalizeFormatterOptions,
} = require("./utils");

// Lightweight model cache to reduce repeated disk I/O.
let modelsCache = null;
let modelsCacheTime = 0;
const MODELS_CACHE_TTL_MS = 1500;

function invalidateModelsCache() {
  modelsCache = null;
  modelsCacheTime = 0;
}

function applyLoggingSettings(settings = {}) {
  const verboseSetting =
    typeof settings.verboseLogging === "boolean"
      ? settings.verboseLogging
      : settings.verbose;

  logger.setVerboseEnabled(verboseSetting === true);
}

// ============================================================================
// Settings Functions (merged from settings.js)
// ============================================================================

function readSettingsFromDisk() {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(paths.SETTINGS_PATH, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    parsed = {};
  }
  const validation = validateSettings(parsed);
  if (!validation.valid) {
    logger.warn(
      `Settings validation warnings: ${validation.errors.join(", ")}`,
    );
  }
  return validation;
}

/**
 * Get settings from JSON file
 * @returns {object} Settings object
 */
function getSettingsFromFile() {
  try {
    const { sanitized } = readSettingsFromDisk();
    applyLoggingSettings(sanitized);
    return sanitized;
  } catch (e) {
    logger.error("Error reading settings", e);
  }
  applyLoggingSettings({});
  return {};
}

/**
 * Save settings to JSON file
 * @param {object} settings - Settings to save
 * @returns {boolean} True if saved successfully
 */
function saveSettingsToFile(settings) {
  const lockPath = `${paths.SETTINGS_PATH}.lock`;
  let lockFd;
  try {
    // Validate settings before saving
    const validation = validateSettings(settings);
    if (!validation.valid) {
      logger.warn(
        `Settings validation warnings: ${validation.errors.join(", ")}`,
      );
    }

    paths.ensureDirectories();
    lockFd = fs.openSync(lockPath, "wx");
    const current = readSettingsFromDisk();
    if (!current.valid) {
      throw new Error("Existing settings are invalid; repair the settings file before saving.");
    }
    const updated = { ...current.sanitized, ...validation.sanitized };
    writeFileAtomic(paths.SETTINGS_PATH, JSON.stringify(updated, null, 2));
    applyLoggingSettings(updated);
    logger.debug("Settings saved successfully");
    return true;
  } catch (e) {
    if (lockFd === undefined && e.code === "EEXIST") {
      logger.error(
        `Settings are locked: ${lockPath}. Close other SubtitlePilot panels and retry. If a previous process crashed, remove this lock file only after all panels are closed.`,
        e,
      );
    } else {
      logger.error("Error saving settings", e);
    }
    return false;
  } finally {
    if (lockFd !== undefined) {
      try {
        try {
          fs.closeSync(lockFd);
        } finally {
          fs.unlinkSync(lockPath);
        }
      } catch (e) {
        logger.error(`Could not release settings lock: ${lockPath}`, e);
      }
    }
  }
}

/**
 * Cleanup models (delete all downloaded models)
 */
async function cleanupModelsFromDisk() {
  if (transcribeLib.getActiveJobs().length > 0 || downloader.hasActiveDownloads()) {
    throw new Error("Cannot delete models while a transcription or model download is active.");
  }
  await fs.promises.rm(paths.MODELS_DIR, { recursive: true, force: true });
  await fs.promises.mkdir(paths.MODELS_DIR, { recursive: true });
  invalidateModelsCache();
  logger.info("All models deleted");
  transcribeLib.clearPreparedModels();
}

/**
 * Get list of downloaded models with their sizes
 * @returns {Array} Array of model objects
 */
function getDownloadedModelsFromDisk() {
  const now = Date.now();
  if (modelsCache && now - modelsCacheTime < MODELS_CACHE_TTL_MS) {
    return modelsCache.map((m) => ({ ...m }));
  }

  const models = [];

  if (!fs.existsSync(paths.MODELS_DIR)) {
    return models;
  }

  try {
    const files = fs.readdirSync(paths.MODELS_DIR);

    for (const file of files) {
      if (file.startsWith("ggml-") && file.endsWith(".bin")) {
        const modelKey = file.replace("ggml-", "").replace(".bin", "");
        const filePath = path.join(paths.MODELS_DIR, file);
        const stats = fs.statSync(filePath);
        const sizeMB = Math.round(stats.size / (1024 * 1024));

        const info = MODEL_INFO[modelKey];
        if (!info || sizeMB < info.expectedSize * 0.9) continue;

        models.push({
          key: modelKey,
          name: info.name,
          sizeMB: sizeMB,
          sizeBytes: stats.size,
          path: filePath,
        });
      }
    }
  } catch (e) {
    logger.error("Error reading models directory", e);
  }

  modelsCache = models;
  modelsCacheTime = now;
  return models;
}

/**
 * Delete a specific model
 * @param {string} modelKey - Model key to delete
 * @returns {boolean} True if deleted
 */
async function deleteModelFromDisk(modelKey) {
  if (!MODEL_INFO[modelKey]) {
    logger.warn(`Rejected unknown model delete request: ${modelKey}`);
    return false;
  }

  if (transcribeLib.isModelActive(modelKey) || downloader.hasActiveDownloads()) {
    logger.warn(`Rejected model delete while work is active: ${modelKey}`);
    return false;
  }

  const modelPath = path.join(paths.MODELS_DIR, `ggml-${modelKey}.bin`);

  if (fs.existsSync(modelPath)) {
    await fs.promises.unlink(modelPath);
    invalidateModelsCache();
    transcribeLib.invalidatePreparedModel(modelKey);
    logger.info(`Model deleted: ${modelKey}`);
    return true;
  }
  return false;
}

function addDiagnostic(checks, status, label, message, detail = "") {
  checks.push({ status, label, message, detail });
}

function checkDirectoryWritable(dirPath, label, checks, createIfMissing = true) {
  try {
    if (!fs.existsSync(dirPath)) {
      if (!createIfMissing) {
        addDiagnostic(
          checks,
          "error",
          label,
          "Folder not found",
          dirPath,
        );
        return;
      }
      fs.mkdirSync(dirPath, { recursive: true });
    }

    const testPath = path.join(
      dirPath,
      `.autocaption-write-test-${Date.now()}.tmp`,
    );
    fs.writeFileSync(testPath, "ok");
    fs.unlinkSync(testPath);
    addDiagnostic(checks, "ok", label, "Ready", dirPath);
  } catch (e) {
    addDiagnostic(checks, "error", label, "Not writable", e.message);
  }
}

function collectDiagnostics() {
  const checks = [];

  try {
    paths.ensureDirectories();
  } catch (e) {
    addDiagnostic(
      checks,
      "error",
      "User data folders",
      "Could not create required folders",
      e.message,
    );
  }

  const settings = getSettingsFromFile();
  const pathInfo = paths.getPathsInfo();

  checkDirectoryWritable(paths.SUBTITLEPILOT_DATA_DIR, "User data folder", checks);
  checkDirectoryWritable(paths.MODELS_DIR, "Models folder", checks);
  checkDirectoryWritable(paths.TEMP_DIR, "Temp folder", checks);
  checkDirectoryWritable(paths.ITEMS_DIR, "Premiere items folder", checks);

  try {
    const settingsDir = path.dirname(paths.SETTINGS_PATH);
    checkDirectoryWritable(settingsDir, "Settings folder", checks);
    const current = readSettingsFromDisk();
    if (!current.valid) throw new Error("Existing settings are invalid.");
    if (fs.existsSync(paths.SETTINGS_PATH)) {
      fs.accessSync(paths.SETTINGS_PATH, fs.constants.W_OK);
    }
    addDiagnostic(
      checks,
      "ok",
      "Settings file",
      "Readable; write access and folder probe passed",
      paths.SETTINGS_PATH,
    );
  } catch (e) {
    addDiagnostic(checks, "error", "Settings file", "Read/write failed", e.message);
  }

  if (pathInfo.runtimeComplete && pathInfo.whisperPath) {
    addDiagnostic(
      checks,
      "ok",
      "Whisper binary",
      "Found",
      pathInfo.whisperPath,
    );
  } else if (pathInfo.whisperBinaryFound) {
    addDiagnostic(
      checks,
      "error",
      "Whisper runtime",
      "Incomplete runtime",
      pathInfo.runtimeMissingFiles.join(", "),
    );
  } else {
    addDiagnostic(
      checks,
      "error",
      "Whisper binary",
      "Missing whisper-cli.exe",
      pathInfo.binDir,
    );
  }

  const prefersGpu = settings.device === "gpu";
  const gpu = gpuDetect.detectGPU();
  if (pathInfo.cudaAvailable) {
    addDiagnostic(checks, "ok", "CUDA DLL", "Found", pathInfo.binDir);
  } else if (prefersGpu) {
    addDiagnostic(
      checks,
      "error",
      "CUDA DLL",
      "Missing while GPU mode is selected",
      pathInfo.binDir,
    );
  } else {
    addDiagnostic(
      checks,
      "warning",
      "CUDA DLL",
      "Missing, CPU mode can still work",
      pathInfo.binDir,
    );
  }

  if (gpu.available) {
    addDiagnostic(
      checks,
      "ok",
      "NVIDIA GPU",
      `${gpu.name} (${gpu.vram}MB VRAM)`,
      gpu.driverVersion ? `Driver ${gpu.driverVersion}` : "",
    );
  } else if (prefersGpu) {
    addDiagnostic(
      checks,
      "error",
      "NVIDIA GPU",
      "GPU mode selected but no NVIDIA GPU detected",
    );
  } else {
    addDiagnostic(
      checks,
      "warning",
      "NVIDIA GPU",
      "Not detected, plugin will use CPU",
    );
  }

  try {
    const files = fs.existsSync(paths.MODELS_DIR)
      ? fs.readdirSync(paths.MODELS_DIR)
      : [];
    const modelFiles = files.filter(
      (file) => file.startsWith("ggml-") && file.endsWith(".bin"),
    );
    const partialFiles = files.filter((file) => file.endsWith(".part"));

    if (modelFiles.length === 0) {
      addDiagnostic(
        checks,
        "warning",
        "Downloaded models",
        "No models downloaded yet",
        "The selected model will download when needed.",
      );
    } else {
      for (const file of modelFiles) {
        const modelKey = file.replace("ggml-", "").replace(".bin", "");
        const modelInfo = MODEL_INFO[modelKey];
        const modelPath = path.join(paths.MODELS_DIR, file);
        const sizeMB = fs.statSync(modelPath).size / (1024 * 1024);

        if (!modelInfo) {
          addDiagnostic(
            checks,
            "warning",
            `Model ${modelKey}`,
            "Unknown model file",
            `${Math.round(sizeMB)} MB`,
          );
          continue;
        }

        const minimumSize = modelInfo.expectedSize * 0.9;
        if (sizeMB >= minimumSize) {
          addDiagnostic(
            checks,
            "ok",
            `Model ${modelInfo.name}`,
            "Size looks valid",
            `${Math.round(sizeMB)} MB`,
          );
        } else {
          addDiagnostic(
            checks,
            "error",
            `Model ${modelInfo.name}`,
            "File looks incomplete",
            `${Math.round(sizeMB)} MB of expected ${modelInfo.expectedSize} MB`,
          );
        }
      }
    }

    if (partialFiles.length > 0) {
      addDiagnostic(
        checks,
        "warning",
        "Partial downloads",
        `${partialFiles.length} unfinished download file(s) found`,
        partialFiles.join(", "),
      );
    } else {
      addDiagnostic(checks, "ok", "Partial downloads", "None found");
    }
  } catch (e) {
    addDiagnostic(checks, "error", "Model validation", "Failed", e.message);
  }

  const jsxPath = path.join(paths.PLUGIN_DIR, "host", "jsx", "premiere.jsx");
  if (fs.existsSync(jsxPath)) {
    addDiagnostic(checks, "ok", "Premiere bridge JSX", "Found", jsxPath);
  } else {
    addDiagnostic(
      checks,
      "error",
      "Premiere bridge JSX",
      "Missing host/jsx/premiere.jsx",
      jsxPath,
    );
  }

  const severityRank = { ok: 0, warning: 1, error: 2 };
  const worst = checks.reduce(
    (current, check) =>
      severityRank[check.status] > severityRank[current] ? check.status : current,
    "ok",
  );

  return {
    success: worst !== "error",
    status: worst,
    generatedAt: new Date().toISOString(),
    summary: {
      ok: checks.filter((check) => check.status === "ok").length,
      warning: checks.filter((check) => check.status === "warning").length,
      error: checks.filter((check) => check.status === "error").length,
      total: checks.length,
    },
    checks,
    paths: pathInfo,
  };
}

// ============================================================================
// Direct API
// ============================================================================

/**
 * Direct API - replaces fetchAPI('/api/...')
 */
const DirectAPI = {
  /**
   * Initialize API with explicit root path
   * @param {string} rootPath - Root path of the extension
   */
  init(rootPath) {
    paths.init(rootPath);
    logger.debug(`API initialized with root: ${rootPath}`);
  },

  /**
   * Initialize paths
   */
  initPaths() {
    paths.ensureDirectories();
  },

  /**
   * GET /api/status
   * @returns {object} Status object
   */
  getStatus() {
    paths.ensureDirectories();
    const gpu = gpuDetect.detectGPU();
    const runtime = paths.getRuntimeStatus();
    return {
      status: "online",
      version: "1.0.0",
      setup: {
        whisperInstalled: Boolean(runtime.whisperPath),
        isComplete: runtime.complete,
        missingFiles: runtime.missingFiles,
        cudaAvailable: paths.hasCuda(),
      },
      gpu: {
        available: gpu.available,
        name: gpu.name,
        vram: gpu.vram,
        statusText: gpuDetect.getGpuStatusString(),
      },
      activeJobs: transcribeLib.getActiveJobs(),
      dataDir: paths.SUBTITLEPILOT_DATA_DIR,
    };
  },

  /**
   * POST /api/setup
   * @param {object} options - Setup options
   * @param {function} onProgress - Progress callback
   * @param {function} onStatus - Status callback
   * @returns {Promise<object>} Setup result
   */
  async runSetup(options = {}, onProgress, onStatus) {
    paths.ensureDirectories();

    const runtime = paths.getRuntimeStatus();
    if (!runtime.complete) {
      const detail = runtime.missingFiles.length
        ? ` Missing: ${runtime.missingFiles.join(", ")}.`
        : "";
      throw new Error(`Whisper runtime is incomplete.${detail}`);
    }

    if (onProgress) onProgress(100, "Setting up: 100%");
    if (onStatus) onStatus("Binaries verified. Ready!");

    logger.info("Setup complete");
    return { success: true, ...this.getStatus().setup };
  },

  /**
   * Verify the selected model during plugin startup without downloading it.
   * @param {string} modelKey - Model key
   * @param {function} onProgress - Progress callback
   * @param {function} onStatus - Status callback
   * @returns {Promise<object>} Model readiness result
   */
  async prepareModel(modelKey, onProgress, onStatus, options = {}) {
    paths.ensureDirectories();
    return transcribeLib.prepareModel(modelKey, onProgress, onStatus, undefined, options);
  },

  /**
   * POST /api/transcribe
   * @param {object} options - Transcription options
   * @param {function} onProgress - Progress callback
   * @param {function} onStatus - Status callback
   * @returns {Promise<object>} Transcription result
   */
  async transcribe(options, onProgress, onStatus) {
    return await transcribeLib.transcribe(options, onProgress, onStatus);
  },

  /**
   * POST /api/transcribe/cancel
   * @returns {object} Cancel result
   */
  cancelTranscription() {
    transcribeLib.cancelAll();
    logger.info("Transcription cancelled");
    return { success: true };
  },

  /**
   * GET /api/settings
   * @returns {object} Settings object
   */
  getSettings() {
    return getSettingsFromFile();
  },

  /**
   * POST /api/settings
   * @param {object} newSettings - Settings to save
   * @returns {object} Save result
   */
  saveSettings(newSettings) {
    const success = saveSettingsToFile(newSettings);
    return { success };
  },

  /**
   * POST /api/cleanup/models
   * @returns {object} Cleanup result
   */
  async cleanupModels() {
    await cleanupModelsFromDisk();
    return { success: true, message: "All models deleted" };
  },

  /**
   * GET /api/models - Get list of downloaded models
   * @returns {Array} Array of model objects
   */
  getDownloadedModels() {
    return getDownloadedModelsFromDisk();
  },

  /**
   * DELETE /api/models/:model - Delete a specific model
   * @param {string} modelKey - Model key to delete
   * @returns {object} Delete result
   */
  async deleteModel(modelKey) {
    const deleted = await deleteModelFromDisk(modelKey);
    const busy = transcribeLib.getActiveJobs().length > 0 || downloader.hasActiveDownloads();
    return {
      success: deleted,
      message: deleted
        ? `Model ${modelKey} deleted`
        : busy
          ? "Model storage is busy; stop the active job/download first"
          : "Model not found",
    };
  },

  /**
   * GET /api/paths
   * @returns {object} Paths info
   */
  getPaths() {
    return paths.getPathsInfo();
  },

  /**
   * GET /api/diagnostics
   * @returns {object} Diagnostics result
   */
  runDiagnostics() {
    return collectDiagnostics();
  },

  /**
   * Download specific model
   * @param {string} modelKey - Model key to download
   * @param {function} onProgress - Progress callback
   * @returns {Promise<object>} Download result
   */
  async downloadModel(modelKey, onProgress) {
    if (transcribeLib.getActiveJobs().length > 0) {
      throw new Error("Cannot download a model while transcription is active.");
    }
    paths.ensureDirectories();
    await downloader.downloadModel(modelKey, paths.MODELS_DIR, onProgress);
    invalidateModelsCache();
    transcribeLib.markModelReady(modelKey);
    return { success: true };
  },

  /**
   * Cancel model download
   * @param {string} modelKey - Model key to cancel
   * @returns {boolean} True if cancelled
   */
  async cancelModelDownload(modelKey) {
    return downloader.cancelModelDownload(modelKey);
  },

  normalizeFormatterOptions,
};

module.exports = DirectAPI;
