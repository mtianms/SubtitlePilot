const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const logger = require("./logger");
const { MODEL_INFO } = require("./utils");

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
};
const verifiedModelCache = new Map();

async function withModelStorageLock(modelsDir, operation) {
  fs.mkdirSync(modelsDir, { recursive: true });
  const lockPath = path.join(path.resolve(modelsDir), ".subtitlepilot.lock");
  let lockFd;
  for (let attempt = 0; lockFd === undefined; attempt++) {
    try {
      lockFd = fs.openSync(lockPath, "wx");
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const stale = attempt === 0 ? readStaleLock(lockPath) : null;
      // Re-read right before unlinking so a fresh lock another panel just took is kept.
      // shortcut: a microsecond window remains between re-read and unlink; fine for a few panels.
      if (stale !== null && readLock(lockPath) === stale) {
        try { fs.unlinkSync(lockPath); } catch (e) { if (e.code !== "ENOENT") throw e; }
        continue;
      }
      const busy = new Error(
        `Model storage is busy: ${lockPath}. Wait for other SubtitlePilot panels to finish. If a process crashed, close all panels and stop Whisper before manually removing this lock file.`,
      );
      busy.code = "MODEL_STORAGE_BUSY";
      throw busy;
    }
  }

  try {
    const owners = [process.pid];
    fs.writeSync(lockFd, String(process.pid));
    // Child processes (Whisper) are recorded too, so a lock is stale only once every owner is gone.
    const lock = {
      addPid(pid) {
        if (!pid) return;
        owners.push(pid);
        const content = owners.join(" ");
        fs.writeSync(lockFd, content, 0);
        fs.ftruncateSync(lockFd, Buffer.byteLength(content));
      },
    };
    return await operation(lock);
  } finally {
    try {
      const owned = fs.fstatSync(lockFd);
      let current;
      try {
        current = fs.statSync(lockPath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      fs.closeSync(lockFd);
      lockFd = undefined;
      if (current && current.dev === owned.dev && current.ino === owned.ino) {
        fs.unlinkSync(lockPath);
      }
    } catch (error) {
      logger.error(`Could not release model storage lock: ${lockPath}`, error);
    } finally {
      if (lockFd !== undefined) fs.closeSync(lockFd);
    }
  }
}

function readLock(lockPath) {
  try {
    return fs.readFileSync(lockPath, "utf8");
  } catch (error) {
    return null;
  }
}

// Returns the lock content when every pid it names belongs to a process that no longer exists, else null.
function readStaleLock(lockPath) {
  const content = readLock(lockPath);
  if (content === null || !/^\d+( \d+)*$/.test(content)) return null;
  const pids = content.split(" ").map(Number);
  if (pids.includes(process.pid)) return null;
  for (const pid of pids) {
    try {
      process.kill(pid, 0);
      return null;
    } catch (error) {
      if (error.code !== "ESRCH") return null;
    }
  }
  return content;
}

function isModelSizeValid(modelPath, expectedSizeMB) {
  if (!expectedSizeMB) return true;
  try {
    const stats = fs.statSync(modelPath);
    return stats.size / (1024 * 1024) >= expectedSizeMB * 0.9;
  } catch (error) {
    return false;
  }
}

// Internal operations require the caller to hold the model storage lock.
async function isModelDownloadedUnlocked(modelName, modelsDir, options = {}) {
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
    const actualSha256 = await new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const stream = fs.createReadStream(modelPath);
      let error = null;
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", (failure) => { error = failure; });
      stream.on("close", () => {
        if (error) reject(error);
        else resolve(hash.digest("hex"));
      });
    });
    if (actualSha256 !== expectedSha256) return false;
    verifiedModelCache.set(modelPath, cacheKey);
    return true;
  } catch (error) {
    logger.warn(`Could not verify model checksum: ${modelName}`);
    return false;
  }
}

module.exports = {
  withModelStorageLock,
  isModelDownloadedUnlocked,
  isModelSizeValid,
  MODEL_SHA256,
};
