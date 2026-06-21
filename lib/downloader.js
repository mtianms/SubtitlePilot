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
 * @param {number} redirectCount - Internal redirect counter
 * @returns {Promise<string>} Resolved with destination path
 */
const MAX_REDIRECTS = 5;

function downloadFile(
  url,
  destPath,
  onProgress = null,
  downloadId = null,
  redirectCount = 0,
) {
  if (redirectCount > MAX_REDIRECTS) {
    return Promise.reject(
      new Error(`Too many redirects (max ${MAX_REDIRECTS})`),
    );
  }
  return new Promise((resolve, reject) => {
    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const file = fs.createWriteStream(destPath);
    const downloadState = {
      request: null,
      file,
      destPath,
      cancelled: false,
      reject,
    };

    const request = https.get(
      url,
      {
        headers: { "User-Agent": DOWNLOAD_CONFIG.USER_AGENT },
        timeout: DOWNLOAD_CONFIG.TIMEOUT_MS,
      },
      (response) => {
        // Handle redirects
        if (response.statusCode === 301 || response.statusCode === 302) {
          const nextUrl = new URL(response.headers.location, url).toString();
          // Detach listeners on current response so cancellation/cleanup
          // does not double-reject the chained promise.
          response.removeAllListeners();
          downloadFile(
            nextUrl,
            destPath,
            onProgress,
            downloadId,
            redirectCount + 1,
          )
            .then(resolve)
            .catch(reject);
          return;
        }

        if (response.statusCode !== 200) {
          cleanupDownload(downloadState, downloadId);
          reject(new Error(`HTTP ${response.statusCode}`));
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
            onProgress(percent, downloadedMB, totalMB);
          }
        });

        response.pipe(file);

        file.on("finish", () => {
          safeCloseStream(file);
          if (downloadId) activeDownloads.delete(downloadId);
          logger.debug(`Download complete: ${destPath}`);
          resolve(destPath);
        });
      },
    );

    downloadState.request = request;

    if (downloadId) {
      activeDownloads.set(downloadId, downloadState);
    }

    request.on("timeout", () => {
      cleanupDownload(downloadState, downloadId);
      logger.warn(`Download timeout: ${url}`);
      reject(new Error("Download timeout"));
    });

    request.on("error", (err) => {
      if (downloadState.cancelled) return;
      cleanupDownload(downloadState, downloadId);
      logger.error(`Download error: ${err.message}`, err);
      reject(err);
    });

    file.on("error", (err) => {
      if (downloadState.cancelled) return;
      cleanupDownload(downloadState, downloadId);
      logger.error(`File write error: ${err.message}`, err);
      reject(err);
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
  const tempModelPath = `${modelPath}.part`;
  safeUnlink(tempModelPath);

  await downloadFile(url, tempModelPath, onProgress, `model-${modelName}`);
  if (!isModelSizeValid(tempModelPath, expectedSize)) {
    safeUnlink(tempModelPath);
    throw new Error("Downloaded model file is incomplete. Please retry.");
  }

  safeUnlink(modelPath);
  fs.renameSync(tempModelPath, modelPath);
  return modelPath;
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
