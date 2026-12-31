/**
 * SubtitlePilot - Utility Functions
 * Shared helper functions to reduce code duplication (DRY principle)
 */

const fs = require("fs");
const path = require("path");
const logger = require("./logger");

// ============================================================================
// CONSTANTS (Extracted Magic Numbers)
// ============================================================================

/**
 * Download configuration constants
 */
const DOWNLOAD_CONFIG = {
  TIMEOUT_MS: 30000, // 30 seconds download timeout
  USER_AGENT: "SubtitlePilot/1.0",
};

/**
 * Transcription configuration constants
 */
const TRANSCRIBE_CONFIG = {
  DEFAULT_THREADS: 4, // Default thread count for Whisper
  WAV_HEADER_SIZE: 44, // Standard WAV header size in bytes
  SAMPLE_RATE: 32000, // Audio sample rate for duration estimation
  GPU_SPEED_FACTOR: 0.25, // GPU processing speed multiplier
  CPU_SPEED_FACTOR: 1.2, // CPU processing speed multiplier
  DEFAULT_ESTIMATE_MS: 15000, // Default estimated processing time
  PROGRESS_INTERVAL_MS: 500, // Lower-frequency UI updates reduce CEP/DOM churn
  MAX_PROGRESS_STEP: 2, // Maximum progress increment per tick
  MAX_PROCESS_OUTPUT_BYTES: 64 * 1024, // Keep child-process logs bounded in memory
};

/**
 * Model information with expected sizes
 */
const MODEL_INFO = {
  tiny: { name: "Tiny", expectedSize: 75 },
  "tiny.en": { name: "Tiny (English)", expectedSize: 75 },
  base: { name: "Base", expectedSize: 142 },
  "base.en": { name: "Base (English)", expectedSize: 142 },
  small: { name: "Small", expectedSize: 466 },
  "small.en": { name: "Small (English)", expectedSize: 466 },
  medium: { name: "Medium", expectedSize: 1500 },
  "medium.en": { name: "Medium (English)", expectedSize: 1500 },
  large: { name: "Large", expectedSize: 3000 },
};

/**
 * Valid model names for security validation
 */
const VALID_MODELS = Object.keys(MODEL_INFO);

// Whisper accepts an initial prompt of up to half its text context (~224 tokens); stay well inside it.
const MAX_PROMPT_LENGTH = 400;

// ============================================================================
// FILE UTILITIES
// ============================================================================

/**
 * Safely delete a file without throwing errors
 * @param {string} filePath - Path to the file to delete
 * @returns {boolean} True if file was deleted, false otherwise
 */
function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
  } catch (e) {
    logger.debug(`Failed to delete file: ${filePath} - ${e.message}`);
  }
  return false;
}

/**
 * Safely close a file stream without throwing errors
 * @param {fs.WriteStream|fs.ReadStream} stream - File stream to close
 * @returns {boolean} True if closed successfully
 */
function safeCloseStream(stream) {
  try {
    if (stream && typeof stream.close === "function") {
      stream.close();
      return true;
    }
  } catch (e) {
    logger.debug(`Failed to close stream: ${e.message}`);
  }
  return false;
}

/**
 * Safely destroy an HTTP request without throwing errors
 * @param {http.ClientRequest} request - HTTP request to destroy
 * @returns {boolean} True if destroyed successfully
 */
function safeDestroyRequest(request) {
  try {
    if (request && typeof request.destroy === "function") {
      request.destroy();
      return true;
    }
  } catch (e) {
    logger.debug(`Failed to destroy request: ${e.message}`);
  }
  return false;
}

function writeFileAtomic(filePath, data, encoding = "utf8") {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tempPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.tmp`);

  try {
    fs.writeFileSync(tempPath, data, encoding);
    fs.renameSync(tempPath, filePath);
  } catch (e) {
    safeUnlink(tempPath);
    throw e;
  }
}

function normalizeFormatterOptions(options = {}) {
  const removePunctuation =
    options.removePunctuation !== undefined
      ? options.removePunctuation !== false
      : options.removePeriods !== false;
  const removeCapitalization = options.removeCapitalization === true;

  return {
    removePunctuation,
    trimWhitespace: true,
    capitalizeSentences:
      !removeCapitalization && options.capitalizeSentences === true,
    removeCapitalization,
  };
}

// ============================================================================
// VALIDATION UTILITIES
// ============================================================================

function parseVocabulary(value = "") {
  const hints = [];
  const rules = [];
  const terms = new Map();
  const sources = new Set();
  const lines = value.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const parts = line.split(/=>|→/u);
    if (parts.length === 1) {
      hints.push(line);
      for (const entry of line.split(",")) {
        const term = entry.trim().replace(/\s+/g, " ");
        if (term && !terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), term);
      }
      continue;
    }
    const [from, to] = parts.map((part) => part.trim().replace(/\s+/g, " "));
    const source = from.toLowerCase();
    if (parts.length !== 2 || !from || !to || sources.has(source)) {
      return {
        prompt: "",
        rules: [],
        error: `Invalid Vocabulary rule on line ${index + 1}. Use a unique source => replacement.`,
      };
    }
    sources.add(source);
    rules.push({ from, to });
    hints.push(to);
  }
  for (const to of terms.values()) rules.push({ from: to, to, automatic: true });
  const prompt = hints.join(", ");
  return { prompt: prompt.length <= MAX_PROMPT_LENGTH ? prompt : hints.join(" "), rules, error: "" };
}

/**
 * Validate transcription options
 * @param {object} options - Transcription options to validate
 * @returns {{valid: boolean, errors: string[]}} Validation result
 */
function validateTranscribeOptions(options) {
  const errors = [];

  if (!options) {
    errors.push("Options object is required");
    return { valid: false, errors };
  }

  // Required fields
  if (!options.audioPath || typeof options.audioPath !== "string") {
    errors.push("audioPath is required and must be a string");
  } else if (!fs.existsSync(options.audioPath)) {
    errors.push(`Audio file not found: ${options.audioPath}`);
  }

  if (!options.outputPath || typeof options.outputPath !== "string") {
    errors.push("outputPath is required and must be a string");
  }

  // Optional field validation
  if (options.model !== undefined) {
    if (typeof options.model !== "string") {
      errors.push("model must be a string");
    } else if (!VALID_MODELS.includes(options.model)) {
      errors.push(`Invalid model name. Allowed: ${VALID_MODELS.join(", ")}`);
    }
  }

  if (options.language !== undefined && typeof options.language !== "string") {
    errors.push("language must be a string");
  }

  if (
    options.maxWordsPerLine !== undefined &&
    (!Number.isInteger(options.maxWordsPerLine) ||
      options.maxWordsPerLine < 0 ||
      options.maxWordsPerLine > 12)
  ) {
    errors.push("maxWordsPerLine must be an integer between 0 and 12");
  }
  if (options.maxLines !== undefined && options.maxLines !== 1 && options.maxLines !== 2) {
    errors.push("maxLines must be 1 or 2");
  }

  if (
    options.prompt !== undefined &&
    (typeof options.prompt !== "string" || options.prompt.length > MAX_PROMPT_LENGTH)
  ) {
    errors.push(`prompt must be a string of at most ${MAX_PROMPT_LENGTH} characters`);
  }

  if (
    options.maxSubtitleEndTime !== undefined &&
    (typeof options.maxSubtitleEndTime !== "number" ||
      !Number.isFinite(options.maxSubtitleEndTime) ||
      options.maxSubtitleEndTime <= 0)
  ) {
    errors.push("maxSubtitleEndTime must be a positive number when provided");
  }

  if (
    options.formatterOptions !== undefined &&
    (!options.formatterOptions || typeof options.formatterOptions !== "object")
  ) {
    errors.push("formatterOptions must be an object when provided");
  }

  if (options.useGpu !== undefined && typeof options.useGpu !== "boolean") {
    errors.push("useGpu must be a boolean");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Validate settings object
 * @param {object} settings - Settings to validate
 * @returns {{valid: boolean, errors: string[], sanitized: object}} Validation result with sanitized settings
 */
function validateSettings(settings) {
  const errors = [];
  const sanitized = {};

  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    errors.push("Settings must be an object");
    return { valid: false, errors, sanitized: {} };
  }

  // Validate known settings with their types
  const settingsSchema = {
    model: {
      type: "string",
      allowed: VALID_MODELS,
    },
    language: { type: "string" },
    device: { type: "string", allowed: ["auto", "cpu", "gpu"] },
    verboseLogging: { type: "boolean" },
    manualDevice: { type: "boolean" },
    saveSrt: { type: "boolean" },
    useInOutRange: { type: "boolean" },
    maxWordsPerLine: { type: "number", integer: true, min: 0, max: 12 },
    maxLines: { type: "number", integer: true, min: 1, max: 2 },
    vocabulary: { type: "string", maxLength: MAX_PROMPT_LENGTH },
    formatterOptions: { type: "object" },
    modelsDir: { type: "string", absolutePath: true }, // "" = default folder
  };

  for (const [key, value] of Object.entries(settings)) {
    if (key === "maxChars") continue;
    const schema = settingsSchema[key];

    if (!schema) {
      // Unknown setting, keep it but log
      sanitized[key] = value;
      continue;
    }

    // Type check
    if (
      typeof value !== schema.type ||
      (schema.type === "object" && (value === null || Array.isArray(value)))
    ) {
      errors.push(`${key} must be of type ${schema.type}`);
      continue;
    }

    // Allowed values check
    if (schema.allowed && !schema.allowed.includes(value)) {
      errors.push(`${key} must be one of: ${schema.allowed.join(", ")}`);
      continue;
    }

    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${key} must be at most ${schema.maxLength} characters`);
      continue;
    }

    if (schema.absolutePath && value !== "" && !path.isAbsolute(value)) {
      errors.push(`${key} must be an absolute path`);
      continue;
    }

    // Range check for numbers
    if (schema.type === "number") {
      if (schema.integer && !Number.isInteger(value)) {
        errors.push(`${key} must be an integer`);
        continue;
      }
      if (schema.min !== undefined && value < schema.min) {
        errors.push(`${key} must be at least ${schema.min}`);
        continue;
      }
      if (schema.max !== undefined && value > schema.max) {
        errors.push(`${key} must be at most ${schema.max}`);
        continue;
      }
    }

    sanitized[key] = value;
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized,
  };
}

// ============================================================================
// AUDIO UTILITIES
// ============================================================================

/**
 * Estimate audio duration from the WAV header, falling back to file size.
 * @param {string} audioPath - Path to audio file
 * @returns {Promise<number>} Estimated duration in seconds
 */
function estimateAudioDuration(audioPath) {
  return new Promise((resolve) => {
    fs.open(audioPath, "r", (openErr, fd) => {
      if (openErr) {
        resolve(0);
        return;
      }

      fs.fstat(fd, (statErr, stats) => {
        if (statErr) {
          fs.close(fd, () => {});
          resolve(0);
          return;
        }

        const headerSize = Math.min(stats.size, 1024 * 1024);
        const buffer = Buffer.alloc(headerSize);

        fs.read(fd, buffer, 0, headerSize, 0, (readErr, bytesRead) => {
          fs.close(fd, () => {});

          if (readErr || bytesRead < 12) {
            resolve(0);
            return;
          }

          const isWave =
            buffer.toString("ascii", 0, 4) === "RIFF" &&
            buffer.toString("ascii", 8, 12) === "WAVE";

          if (!isWave) {
            resolve(0);
            return;
          }

          let byteRate = 0;
          let dataSize = 0;
          let offset = 12;

          while (offset + 8 <= bytesRead) {
            const chunkId = buffer.toString("ascii", offset, offset + 4);
            const chunkSize = buffer.readUInt32LE(offset + 4);
            const chunkDataStart = offset + 8;

            if (chunkSize < 0 || chunkDataStart > bytesRead) {
              break;
            }

            if (
              chunkId === "fmt " &&
              chunkSize >= 16 &&
              chunkDataStart + 12 <= bytesRead
            ) {
              byteRate = buffer.readUInt32LE(chunkDataStart + 8);
            } else if (chunkId === "data") {
              dataSize = chunkSize;
              break;
            }

            offset = chunkDataStart + chunkSize + (chunkSize % 2);
          }

          if (byteRate > 0 && dataSize > 0) {
            resolve(dataSize / byteRate);
            return;
          }

          if (byteRate > 0 && stats.size > TRANSCRIBE_CONFIG.WAV_HEADER_SIZE) {
            resolve((stats.size - TRANSCRIBE_CONFIG.WAV_HEADER_SIZE) / byteRate);
            return;
          }

          resolve(0);
        });
      });
    });
  });
}

// Relative cost per model size around the single CPU/GPU factor used before (treated as Small).
const MODEL_COST = { tiny: 0.25, base: 0.5, small: 1, medium: 2.5, large: 5 };

/**
 * Calculate estimated processing time
 * @param {number} audioDuration - Audio duration in seconds
 * @param {string} processingType - 'cuda' or 'cpu'
 * @param {string} [model] - Whisper model key
 * @returns {number} Estimated processing time in milliseconds
 */
function estimateProcessingTime(audioDuration, processingType, model = "small") {
  if (audioDuration <= 0) {
    return TRANSCRIBE_CONFIG.DEFAULT_ESTIMATE_MS;
  }

  const speedFactor =
    processingType === "cuda"
      ? TRANSCRIBE_CONFIG.GPU_SPEED_FACTOR
      : TRANSCRIBE_CONFIG.CPU_SPEED_FACTOR;
  const cost = MODEL_COST[String(model).replace(/\.en$/, "")] || 1;

  return audioDuration * speedFactor * cost * 1000;
}

// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
  // Constants
  DOWNLOAD_CONFIG,
  TRANSCRIBE_CONFIG,
  MODEL_INFO,

  // File utilities
  safeUnlink,
  safeCloseStream,
  safeDestroyRequest,
  writeFileAtomic,
  normalizeFormatterOptions,
  parseVocabulary,

  // Validation utilities
  validateTranscribeOptions,
  validateSettings,

  // Audio utilities
  estimateAudioDuration,
  estimateProcessingTime,
};
