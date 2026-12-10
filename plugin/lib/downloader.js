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
  safeDestroyRequest,
  DOWNLOAD_CONFIG,
  MODEL_INFO,
} = require("./utils");
const {
  withModelStorageLock,
  isModelDownloadedUnlocked,
  isModelSizeValid,
  MODEL_SHA256,
} = require("./model-storage");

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
};


const modelDownloadPromises = new Map();

// Active model download jobs by id; a job survives retries so Cancel also works between attempts.
const activeDownloads = new Map();

const MB = 1024 * 1024;
const MAX_DOWNLOAD_ATTEMPTS = 4;
const RETRY_DELAY_MS = 2000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function abortError() {
  const err = new Error("Download cancelled");
  err.code = "ABORT_ERR";
  return err;
}

/**
 * Download a file with progress tracking, resuming from `resumeFrom` bytes when the server honors Range.
 * Network failures reject with `error.resumable = true` and keep the partial file; anything else deletes it.
 * @param {string} url - URL to download from
 * @param {string} destPath - Destination file path
 * @param {object} [options] - { onProgress, job, expectedSha256, redirectsRemaining, resumeFrom, resumeHash }
 * @returns {Promise<string>} Resolved with destination path
 */
function downloadFile(url, destPath, options = {}) {
  const {
    onProgress = null,
    job = null,
    expectedSha256 = null,
    redirectsRemaining = MAX_REDIRECTS,
    resumeFrom = 0,
    resumeHash = null,
  } = options;

  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) {
      reject(new Error("Model download URL is not allowed"));
      return;
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });

    let request = null;
    let file = null;
    let fileClosed = false;
    let stopped = false;
    let settled = false;

    // Waits for the write stream to close so callers can rename or delete the file safely on Windows.
    const settle = (err, value) => {
      if (settled) return;
      settled = true;
      const finish = () => (err ? reject(err) : resolve(value));
      if (!file || fileClosed) {
        finish();
      } else {
        file.once("close", finish);
        file.destroy();
      }
    };

    const fail = (err, resumable = false) => {
      if (stopped) return;
      stopped = true;
      err.resumable = resumable;
      safeDestroyRequest(request);
      if (!resumable) {
        if (file && !fileClosed) file.once("close", () => safeUnlink(destPath));
        else safeUnlink(destPath);
      }
      settle(err);
    };

    if (job) job.cancelCurrent = () => fail(abortError());

    try {
      const headers = { "User-Agent": DOWNLOAD_CONFIG.USER_AGENT };
      if (resumeFrom > 0) headers.Range = `bytes=${resumeFrom}-`;
      request = https.get(url, { headers, timeout: DOWNLOAD_CONFIG.TIMEOUT_MS }, (response) => {
        if (stopped) {
          response.resume();
          return;
        }
        if (REDIRECT_CODES.has(response.statusCode)) {
          response.resume();
          if (redirectsRemaining <= 0) {
            fail(new Error("Too many redirects"));
            return;
          }
          if (!response.headers.location) {
            fail(new Error("Redirect response did not include a Location header"));
            return;
          }
          const nextUrl = new URL(response.headers.location, url).toString();
          if (!isAllowedDownloadUrl(nextUrl)) {
            fail(new Error("Model download redirected to an untrusted host"));
            return;
          }
          stopped = true;
          downloadFile(nextUrl, destPath, { ...options, redirectsRemaining: redirectsRemaining - 1 })
            .then((value) => settle(null, value), (err) => settle(err));
          return;
        }

        const resumed = resumeFrom > 0 && response.statusCode === 206;
        if (response.statusCode !== 200 && !resumed) {
          response.resume();
          fail(new Error(`HTTP ${response.statusCode}`));
          return;
        }

        const offset = resumed ? resumeFrom : 0;
        const contentLength = parseInt(response.headers["content-length"], 10) || 0;
        const totalSize = contentLength ? contentLength + offset : 0;
        const checksum = normalizeSha256(expectedSha256) || getResponseSha256(response.headers);
        // A 200 reply to a Range request restarts the file, so the hash restarts with it.
        const hash = checksum ? (resumed ? resumeHash : crypto.createHash("sha256")) : null;
        const maxSizeBytes = getMaxModelSizeBytes(expectedSha256);
        if (maxSizeBytes && totalSize > maxSizeBytes) {
          response.destroy();
          fail(new Error("Downloaded model exceeds the expected size limit"));
          return;
        }

        let downloadedSize = offset;
        let lastPercent = -1;
        file = fs.createWriteStream(destPath, { flags: resumed ? "a" : "w" });
        file.on("close", () => { fileClosed = true; });
        file.on("error", (err) => {
          logger.error(`File write error: ${err.message}`, err);
          fail(err);
        });

        response.on("data", (chunk) => {
          downloadedSize += chunk.length;
          if (maxSizeBytes && downloadedSize > maxSizeBytes) {
            response.destroy();
            fail(new Error("Downloaded model exceeds the expected size limit"));
            return;
          }
          if (hash) hash.update(chunk);
          if (!onProgress || totalSize <= 0) return;
          const percent = Math.round((downloadedSize / totalSize) * 100);
          // One callback per percent: per-chunk callbacks flooded the panel's UI thread.
          if (percent === lastPercent) return;
          lastPercent = percent;
          try {
            onProgress(percent, Math.round(downloadedSize / MB), Math.round(totalSize / MB));
          } catch (e) {
            const err = new Error(`Progress callback failed: ${e.message}`);
            err.cause = e;
            fail(err);
          }
        });
        response.on("error", (err) => fail(err, true));
        response.on("aborted", () => fail(new Error("Download interrupted"), true));
        response.pipe(file);

        file.on("finish", () => {
          if (stopped) return;
          if (totalSize > 0 && downloadedSize !== totalSize) {
            fail(new Error("Download interrupted before the file was complete"), true);
            return;
          }
          if (hash && hash.digest("hex") !== checksum) {
            fail(new Error("Downloaded file checksum did not match the server checksum"));
            return;
          }
          logger.debug(`Download complete: ${destPath}`);
          stopped = true;
          settle(null, destPath);
        });
      });
    } catch (error) {
      fail(error);
      return;
    }

    request.on("timeout", () => {
      logger.warn(`Download timeout: ${url}`);
      fail(new Error("Download timeout"), true);
    });

    request.on("error", (err) => {
      if (stopped) return;
      logger.error(`Download error: ${err.message}`, err);
      fail(err, true);
    });
  });
}

function fileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch (e) {
    return 0;
  }
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash));
  });
}

// Antivirus scanners briefly lock freshly written files on Windows.
async function renameWithRetry(from, to, attempts = 10) {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (attempt >= attempts || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      await delay(300 * attempt);
    }
  }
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

  const promise = withModelStorageLock(modelsDir, () =>
    downloadModelInternal(modelName, modelsDir, onProgress),
  );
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
    if (!(await isModelDownloadedUnlocked(modelName, modelsDir))) {
      logger.warn(`Model file looks invalid, re-downloading: ${modelName}`);
      safeUnlink(modelPath);
    } else {
      logger.debug(`Model already exists: ${modelPath}`);
      return modelPath;
    }
  }

  logger.info(`Downloading model: ${modelName}`);
  // A stable .part name lets an interrupted download resume; other leftovers (old naming, crashed moves) go.
  const tempModelPath = `${modelPath}.part`;
  const partPrefix = `ggml-${modelName}.bin.`;
  for (const file of fs.readdirSync(modelsDir)) {
    if (file.startsWith(partPrefix) && file.endsWith(".part") && file !== path.basename(tempModelPath)) {
      safeUnlink(path.join(modelsDir, file));
    }
  }

  const downloadId = `model-${modelName}`;
  const job = { cancelled: false, cancelCurrent: null };
  activeDownloads.set(downloadId, job);
  try {
    for (let attempt = 1; ; attempt++) {
      if (job.cancelled) throw abortError();
      const resumeFrom = fileSize(tempModelPath);
      const resumeHash = resumeFrom > 0 ? await hashFile(tempModelPath) : null;
      if (job.cancelled) throw abortError();
      try {
        await downloadFile(url, tempModelPath, {
          onProgress,
          job,
          expectedSha256: MODEL_SHA256[modelName],
          resumeFrom,
          resumeHash,
        });
        break;
      } catch (error) {
        if (!error.resumable || job.cancelled || attempt >= MAX_DOWNLOAD_ATTEMPTS) throw error;
        logger.warn(`Download interrupted (${error.message}); resuming, attempt ${attempt + 1} of ${MAX_DOWNLOAD_ATTEMPTS}`);
        await delay(RETRY_DELAY_MS * attempt);
      }
    }
    if (!isModelSizeValid(tempModelPath, expectedSize)) {
      throw new Error("Downloaded model file is incomplete. Please retry.");
    }

    // Final path was validated (early return) or unlinked above, under the lock.
    await renameWithRetry(tempModelPath, modelPath);
    return modelPath;
  } catch (e) {
    // Keep an interrupted download so the next attempt resumes instead of starting over.
    if (!e.resumable) safeUnlink(tempModelPath);
    throw e;
  } finally {
    activeDownloads.delete(downloadId);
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
  return withModelStorageLock(modelsDir, () =>
    isModelDownloadedUnlocked(modelName, modelsDir, options),
  );
}


/**
 * Cancel a specific model download
 * @param {string} modelName - Model name to cancel
 * @returns {boolean} True if download was cancelled
 */
function cancelModelDownload(modelName) {
  const job = activeDownloads.get(`model-${modelName}`);
  if (!job) return false;
  job.cancelled = true;
  if (job.cancelCurrent) job.cancelCurrent();
  logger.info(`Download cancelled: ${modelName}`);
  return true;
}

/**
 * Cancel all active downloads
 */
function cancelAllDownloads() {
  for (const id of [...activeDownloads.keys()]) {
    cancelModelDownload(id.replace(/^model-/, ""));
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
