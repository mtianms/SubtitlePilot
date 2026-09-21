/**
 * SubtitlePilot - Model Downloader
 * Downloads Whisper models from Hugging Face
 * Refactored to use centralized utilities and constants
 */

const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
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
const MODEL_REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1";
const MAX_MODEL_SIZE_FACTOR = 1.1;

// Whisper model URLs from Hugging Face
const MODEL_URLS = {
  tiny: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-tiny.bin`,
  "tiny.en":
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-tiny.en.bin`,
  base: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-base.bin`,
  "base.en":
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-base.en.bin`,
  small:
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-small.bin`,
  "small.en":
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-small.en.bin`,
  medium:
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-medium.bin`,
  "medium.en":
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-medium.en.bin`,
  large:
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-large-v3.bin`,
  "large-v3":
    `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-large-v3.bin`,
};

const MODEL_SHA256 = {
  tiny: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
  "tiny.en": "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f",
  base: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  "base.en": "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
  small: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
  "small.en": "c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d",
  medium: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208",
  "medium.en": "cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356",
  large: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
  "large-v3": "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
};

const modelDownloadPromises = new Map();
const verifiedModelCache = new Map();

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
    if (download.file && typeof download.file.once === "function") {
      download.file.once("close", () => safeUnlink(download.destPath));
    }
    if (download.file && typeof download.file.destroy === "function") download.file.destroy();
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
  expectedSha256 = null,
  redirectsRemaining = MAX_REDIRECTS,
) {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) {
      reject(new Error("Model download URL is not allowed"));
      return;
    }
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
          if (!response.headers.location) {
            fail(new Error("Redirect response did not include a Location header"));
            return;
          }
          const nextUrl = new URL(response.headers.location, url).toString();
          if (!isAllowedDownloadUrl(nextUrl)) {
            fail(new Error("Model download redirected to an untrusted host"));
            return;
          }
          downloadFile(nextUrl, destPath, onProgress, downloadId, expectedSha256, redirectsRemaining - 1)
            .then((value) => settle(null, value))
            .catch(settle);
          return;
        }

        if (response.statusCode !== 200) {
          fail(new Error(`HTTP ${response.statusCode}`));
          return;
        }

        const totalSize = parseInt(response.headers["content-length"], 10) || 0;
        const responseSha256 = normalizeSha256(expectedSha256) || getResponseSha256(response.headers);
        const hash = responseSha256 ? crypto.createHash("sha256") : null;
        let downloadedSize = 0;
        const maxSizeBytes = getMaxModelSizeBytes(expectedSha256);
        if (maxSizeBytes && totalSize > maxSizeBytes) {
          response.destroy();
          fail(new Error("Downloaded model exceeds the expected size limit"));
          return;
        }

        response.on("data", (chunk) => {
          downloadedSize += chunk.length;
          if (maxSizeBytes && downloadedSize > maxSizeBytes) {
            response.destroy();
            fail(new Error("Downloaded model exceeds the expected size limit"));
            return;
          }
          if (hash) hash.update(chunk);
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
        response.on("error", fail);

        response.pipe(file);

        file.on("finish", () => {
          safeCloseStream(file);
          if (totalSize > 0 && downloadedSize !== totalSize) {
            fail(new Error("Downloaded file size did not match Content-Length"));
            return;
          }
          if (hash && hash.digest("hex") !== responseSha256) {
            fail(new Error("Downloaded file checksum did not match the server checksum"));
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

function normalizeSha256(value) {
  const checksum = String(value || "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(checksum) ? checksum : null;
}

function isAllowedDownloadUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === "https:" &&
      (host === "huggingface.co" || host.endsWith(".huggingface.co") ||
        host === "hf.co" || host.endsWith(".hf.co"))
    );
  } catch (e) {
    return false;
  }
}

function getMaxModelSizeBytes(expectedSha256) {
  if (!expectedSha256) return null;
  const modelName = Object.keys(MODEL_SHA256).find(
    (name) => MODEL_SHA256[name] === expectedSha256,
  );
  const expectedSizeMB = modelName && MODEL_INFO[modelName]
    ? MODEL_INFO[modelName].expectedSize
    : null;
  return expectedSizeMB
    ? Math.ceil(expectedSizeMB * 1024 * 1024 * MAX_MODEL_SIZE_FACTOR)
    : null;
}

function getResponseSha256(headers) {
  const candidates = [headers["x-linked-etag"], headers.etag];
  for (const value of candidates) {
    const checksum = String(value || "")
      .replace(/^"|"$/g, "")
      .replace(/^sha256:/i, "")
      .toLowerCase();
    if (/^[a-f0-9]{64}$/.test(checksum)) return checksum;
  }
  return null;
}

/**
 * Download a Whisper model
 * @param {string} modelName - Model name (tiny, base, small, medium, large)
 * @param {string} modelsDir - Directory to save models
 * @param {function|null} onProgress - Progress callback
 * @returns {Promise<string>} Path to downloaded model
 */
async function downloadModel(modelName, modelsDir, onProgress = null) {
  const promiseKey = `${path.resolve(modelsDir)}:${modelName}`;
  const existingPromise = modelDownloadPromises.get(promiseKey);
  if (existingPromise) return existingPromise;

  const promise = downloadModelInternal(modelName, modelsDir, onProgress);
  modelDownloadPromises.set(promiseKey, promise);
  try {
    return await promise;
  } finally {
    modelDownloadPromises.delete(promiseKey);
  }
}

async function downloadModelInternal(modelName, modelsDir, onProgress = null) {
  const url = MODEL_URLS[modelName];
  if (!url) {
    throw new Error(
      `Unknown model: ${modelName}. Valid models: ${Object.keys(MODEL_URLS).join(", ")}`,
    );
  }

  const modelPath = path.join(modelsDir, `ggml-${modelName}.bin`);

  const expectedSize = MODEL_INFO[modelName]?.expectedSize || null;
  if (fs.existsSync(modelPath)) {
    if (!(await isModelDownloaded(modelName, modelsDir))) {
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
    await downloadFile(
      url,
      tempModelPath,
      onProgress,
      `model-${modelName}`,
      MODEL_SHA256[modelName],
    );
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
 * @param {object} [options] - Verification options
 * @param {boolean} [options.verifyChecksum=true] - Whether to hash the file
 * @returns {Promise<boolean>} True if model exists and passes requested checks
 */
async function isModelDownloaded(modelName, modelsDir, options = {}) {
  const modelPath = path.join(modelsDir, `ggml-${modelName}.bin`);
  const expectedSize = MODEL_INFO[modelName]?.expectedSize || null;
  if (!fs.existsSync(modelPath) || !isModelSizeValid(modelPath, expectedSize)) return false;

  if (options.verifyChecksum === false) return true;

  const expectedSha256 = MODEL_SHA256[modelName];
  if (!expectedSha256) return true;

  try {
    const stats = fs.statSync(modelPath);
    const cacheKey = `${modelPath}:${stats.size}:${stats.mtimeMs}`;
    if (verifiedModelCache.get(modelPath) === cacheKey) return true;
    const actualSha256 = await hashFileSha256(modelPath);
    if (actualSha256 !== expectedSha256) return false;
    verifiedModelCache.set(modelPath, cacheKey);
    return true;
  } catch (e) {
    logger.warn(`Could not verify model checksum: ${modelName}`);
    return false;
  }
}

function hashFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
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

function hasActiveDownloads() {
  return activeDownloads.size > 0 || modelDownloadPromises.size > 0;
}

module.exports = {
  downloadModel,
  isModelDownloaded,
  cancelModelDownload,
  cancelAllDownloads,
  hasActiveDownloads,
};
