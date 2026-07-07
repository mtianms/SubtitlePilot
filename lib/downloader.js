/**
 * AutoCaption - Model Downloader
 * Downloads Whisper models from Hugging Face
 * Refactored to use centralized utilities and constants
 */

const fs = require("fs");
const path = require("path");
const https = require("https");
const { URL } = require("url");
const logger = require("./logger");
const {
  safeUnlink,
  safeCloseStream,
  safeDestroyRequest,
  DOWNLOAD_CONFIG,
  MODEL_INFO,
} = require("./utils");

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

// Whisper model URLs from Hugging Face
const MODEL_URLS = {
  tiny: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
  "tiny.en":
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin",
  base: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  "base.en":
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
  small:
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
  "small.en":
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin",
  medium:
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin",
  "medium.en":
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.en.bin",
  large:
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin",
  "large-v3":
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin",
};

// Active downloads for cancellation
const activeDownloads = new Map();

/**
 * Cleanup download resources (DRY helper)
 * @param {object} download - Download object with request, file, destPath
 * @param {string|null} downloadId - Optional download ID to remove from activeDownloads
 * @param {boolean} rejectAsCancelled - Whether to reject the download promise as a user cancellation
 */
function cleanupDownload(download, downloadId = null, rejectAsCancelled = false) {
  if (download) {
    download.cancelled = true;
    safeDestroyRequest(download.request);
    safeCloseStream(download.file);
    safeUnlink(download.destPath);
    if (rejectAsCancelled && typeof download.reject === "function") {
      const err = new Error("Download cancelled");
      err.code = "ABORT_ERR";
      download.reject(err);
    }
  }
  if (downloadId) {
    activeDownloads.delete(downloadId);
  }
}

/**
 * Download a file with progress tracking
 * @param {string} url - URL to download from
 * @param {string} destPath - Destination file path
 * @param {function|null} onProgress - Progress callback (percent, downloadedMB, totalMB)
 * @param {string|null} downloadId - Optional ID for cancellation tracking
 * @returns {Promise<string>} Resolved with destination path
 */
function downloadFile(
  url,
  destPath,
  onProgress = null,
  downloadId = null,
  redirectsRemaining = MAX_REDIRECTS,
) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    let settled = false;
    const settle = (err, value) => {
      if (settled) return;
      settled = true;
      if (downloadId) activeDownloads.delete(downloadId);
      if (err) reject(err);
      else resolve(value);
    };

    const file = fs.createWriteStream(destPath);
    const downloadState = {
      request: null,
      file,
      destPath,
      cancelled: false,
      reject: (err) => settle(err),
    };

    const fail = (err) => {
      if (downloadState.cancelled && err.code !== "ABORT_ERR") return;
      cleanupDownload(downloadState, downloadId);
      settle(err);
    };

    const request = https.get(
      url,
      {
        headers: { "User-Agent": DOWNLOAD_CONFIG.USER_AGENT },
        timeout: DOWNLOAD_CONFIG.TIMEOUT_MS,
      },
      (response) => {
        if (REDIRECT_CODES.has(response.statusCode)) {
          if (redirectsRemaining <= 0) {
            fail(new Error("Too many redirects"));
            return;
          }
          safeCloseStream(file);
          safeUnlink(destPath);
          if (downloadId) activeDownloads.delete(downloadId);
          const nextUrl = new URL(response.headers.location, url).toString();
          downloadFile(nextUrl, destPath, onProgress, downloadId, redirectsRemaining - 1)
            .then((value) => settle(null, value))
            .catch(settle);
          return;
        }

        if (response.statusCode !== 200) {
          fail(new Error(`HTTP ${response.statusCode}`));
          return;
        }

        const totalSize = parseInt(response.headers["content-length"], 10) || 0;
        let downloadedSize = 0;

        response.on("data", (chunk) => {
          downloadedSize += chunk.length;
          if (onProgress && totalSize > 0) {
            const percent = Math.round((downloadedSize / totalSize) * 100);
            const downloadedMB = Math.round(downloadedSize / (1024 * 1024));
            const totalMB = Math.round(totalSize / (1024 * 1024));
            try {
              onProgress(percent, downloadedMB, totalMB);
            } catch (e) {
              const err = new Error(`Progress callback failed: ${e.message}`);
              err.cause = e;
              fail(err);
            }
          }
        });

        response.pipe(file);

        file.on("finish", () => {
          safeCloseStream(file);
          if (totalSize > 0 && downloadedSize !== totalSize) {
            fail(new Error("Downloaded file size did not match Content-Length"));
            return;
          }
          logger.debug(`Download complete: ${destPath}`);
          settle(null, destPath);
        });
      },
    );

    downloadState.request = request;

    if (downloadId) {
      activeDownloads.set(downloadId, downloadState);
    }

    request.on("timeout", () => {
      logger.warn(`Download timeout: ${url}`);
      fail(new Error("Download timeout"));
    });

    request.on("error", (err) => {
      if (downloadState.cancelled) return;
      logger.error(`Download error: ${err.message}`, err);
      fail(err);
    });

    file.on("error", (err) => {
      if (downloadState.cancelled) return;
      logger.error(`File write error: ${err.message}`, err);
      fail(err);
    });
  });
}

/**
 * Download a Whisper model
 * @param {string} modelName - Model name (tiny, base, small, medium, large)
 * @param {string} modelsDir - Directory to save models
 * @param {function|null} onProgress - Progress callback
 * @returns {Promise<string>} Path to downloaded model
 */
async function downloadModel(modelName, modelsDir, onProgress = null) {
  const url = MODEL_URLS[modelName];
  if (!url) {
    throw new Error(
      `Unknown model: ${modelName}. Valid models: ${Object.keys(MODEL_URLS).join(", ")}`,
    );
  }

  const modelPath = path.join(modelsDir, `ggml-${modelName}.bin`);

  const expectedSize = MODEL_INFO[modelName]?.expectedSize || null;
  if (fs.existsSync(modelPath)) {
    if (!isModelSizeValid(modelPath, expectedSize)) {
      logger.warn(`Model file looks invalid, re-downloading: ${modelName}`);
      safeUnlink(modelPath);
    } else {
      logger.debug(`Model already exists: ${modelPath}`);
      return modelPath;
    }
  }

  logger.info(`Downloading model: ${modelName}`);
  const tempModelPath = `${modelPath}.${process.pid}.${Date.now()}.part`;
  safeUnlink(tempModelPath);

  try {
    await downloadFile(url, tempModelPath, onProgress, `model-${modelName}`);
    if (!isModelSizeValid(tempModelPath, expectedSize)) {
      throw new Error("Downloaded model file is incomplete. Please retry.");
    }

    replaceFileWithRollback(tempModelPath, modelPath);
    return modelPath;
  } catch (e) {
    safeUnlink(tempModelPath);
    throw e;
  }
}

/**
 * Validate model size to detect incomplete downloads
 * @param {string} modelPath - Path to model file
 * @param {number|null} expectedSizeMB - Expected size in MB
 * @returns {boolean} True if size is acceptable
 */
function isModelSizeValid(modelPath, expectedSizeMB) {
  if (!expectedSizeMB) return true;
  try {
    const stats = fs.statSync(modelPath);
    const sizeMB = stats.size / (1024 * 1024);
    return sizeMB >= expectedSizeMB * 0.9;
  } catch (e) {
    return false;
  }
}

function replaceFileWithRollback(tempPath, finalPath) {
  const backupPath = `${finalPath}.old`;
  safeUnlink(backupPath);

  let backedUp = false;
  try {
    if (fs.existsSync(finalPath)) {
      fs.renameSync(finalPath, backupPath);
      backedUp = true;
    }
    fs.renameSync(tempPath, finalPath);
    safeUnlink(backupPath);
  } catch (e) {
    safeUnlink(finalPath);
    if (backedUp && fs.existsSync(backupPath)) {
      try {
        fs.renameSync(backupPath, finalPath);
      } catch (restoreErr) {
        logger.error(`Failed to restore previous model: ${restoreErr.message}`, restoreErr);
      }
    }
    throw e;
  }
}

/**
 * Check if model is downloaded
 * @param {string} modelName - Model name to check
 * @param {string} modelsDir - Models directory
 * @returns {boolean} True if model exists
 */
function isModelDownloaded(modelName, modelsDir) {
  const modelPath = path.join(modelsDir, `ggml-${modelName}.bin`);
  const expectedSize = MODEL_INFO[modelName]?.expectedSize || null;
  return fs.existsSync(modelPath) && isModelSizeValid(modelPath, expectedSize);
}

/**
 * Cancel a specific model download
 * @param {string} modelName - Model name to cancel
 * @returns {boolean} True if download was cancelled
 */
function cancelModelDownload(modelName) {
  const downloadId = `model-${modelName}`;
  if (activeDownloads.has(downloadId)) {
    const download = activeDownloads.get(downloadId);
    cleanupDownload(download, downloadId, true);
    logger.info(`Download cancelled: ${modelName}`);
    return true;
  }
  return false;
}

/**
 * Cancel all active downloads
 */
function cancelAllDownloads() {
  const count = activeDownloads.size;
  for (const [id, download] of activeDownloads) {
    cleanupDownload(download, id, true);
  }
  if (count > 0) {
    logger.info(`Cancelled ${count} download(s)`);
  }
}

module.exports = {
  downloadModel,
  isModelDownloaded,
  cancelModelDownload,
  cancelAllDownloads,
};
