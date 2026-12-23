/**
 * SubtitlePilot - Path Configuration
 * Centralized path management for the plugin
 * Works directly in CEP panel (no server needed)
 *
 * Structure:
 * - Plugin binaries (whisper, CUDA): [Extension Folder]/bin/
 * - User data (models, temp, settings): %APPDATA%/SubtitlePilot/
 */

const fs = require("fs");
const path = require("path");
const os = require("os");

// Note: logger is not imported here to avoid circular dependency
// (logger may depend on paths). Use console for this module only.

// ============================================================================
// DYNAMIC PATHS (Updated via init())
// ============================================================================

let PLUGIN_DIR = ""; // Set by init() or fallback
let BIN_DIR = ""; // Set by init() or fallback
let ASSETS_DIR = ""; // Set by init() or fallback
let directoriesEnsured = false;
let whisperBinaryCache = null;

const IS_WINDOWS = process.platform === "win32";
const VAD_MODEL = "ggml-silero-v6.2.0.bin";
const WHISPER_BINARY_NAMES = IS_WINDOWS
  ? ["whisper-cli.exe", "main.exe", "whisper.exe"]
  : ["whisper-cli", "main", "whisper"];
const REQUIRED_RUNTIME_FILES = IS_WINDOWS
  ? ["whisper.dll", "ggml.dll", "ggml-base.dll", "ggml-cpu-x64.dll", VAD_MODEL]
  : [];

// ============================================================================
// USER DATA PATHS (AppData)
// ============================================================================

function getAppDataDir() {
  if (process.env.APPDATA) return process.env.APPDATA;

  try {
    const home = os.homedir();
    if (home && process.platform === "darwin") {
      return path.join(home, "Library", "Application Support");
    }
    if (home && process.platform === "linux") {
      return process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
    }
    if (home) {
      return path.join(home, "AppData", "Roaming");
    }
  } catch (e) {
    console.error("Error determining home directory:", e);
  }

  return path.join("C:\\Users\\Default", "AppData", "Roaming");
}

const APPDATA_DIR = getAppDataDir();
const SUBTITLEPILOT_DATA_DIR = path.join(APPDATA_DIR, "SubtitlePilot");
const DEFAULT_MODELS_DIR = path.join(SUBTITLEPILOT_DATA_DIR, "models");
let MODELS_DIR = DEFAULT_MODELS_DIR; // User-configurable via setModelsDir()
const TEMP_DIR = path.join(SUBTITLEPILOT_DATA_DIR, "temp");
const SETTINGS_PATH = path.join(SUBTITLEPILOT_DATA_DIR, "settings.json");

// ============================================================================
// INITIALIZATION
// ============================================================================

function init(rootPath) {
  if (rootPath && fs.existsSync(rootPath)) {
    PLUGIN_DIR = rootPath;
    BIN_DIR = path.join(PLUGIN_DIR, "bin");
    ASSETS_DIR = path.join(PLUGIN_DIR, "client", "assets");
  } else {
    PLUGIN_DIR = getPluginDirFallback();
    BIN_DIR = path.join(PLUGIN_DIR, "bin");
    ASSETS_DIR = path.join(PLUGIN_DIR, "client", "assets");
  }

  whisperBinaryCache = null;
  directoriesEnsured = false;
}

function getPluginDirFallback() {
  if (typeof __dirname !== "undefined") {
    const dir = path.dirname(__dirname);
    if (fs.existsSync(path.join(dir, "bin"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (fs.existsSync(path.join(parent, "bin"))) {
      return parent;
    }
    return dir;
  }
  return process.cwd();
}

// Initialize with fallback on module load
init(null);

// ============================================================================
// DIRECTORY MANAGEMENT
// ============================================================================

function ensureDirectories() {
  if (directoriesEnsured) return;

  const dirs = [SUBTITLEPILOT_DATA_DIR, MODELS_DIR, TEMP_DIR];
  dirs.forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
  directoriesEnsured = true;
}

// ============================================================================
// WHISPER BINARY FUNCTIONS
// ============================================================================

function findWhisperBinary() {
  if (whisperBinaryCache && fs.existsSync(whisperBinaryCache)) {
    return whisperBinaryCache;
  }

  for (const binName of WHISPER_BINARY_NAMES) {
    const binPath = path.join(BIN_DIR, binName);
    if (fs.existsSync(binPath)) {
      whisperBinaryCache = binPath;
      return binPath;
    }
  }
  whisperBinaryCache = null;
  return null;
}

function getRuntimeStatus() {
  const whisperPath = findWhisperBinary();
  const missingFiles = REQUIRED_RUNTIME_FILES.filter(
    (fileName) => !fs.existsSync(path.join(BIN_DIR, fileName)),
  );

  if (!whisperPath) {
    missingFiles.unshift(`${WHISPER_BINARY_NAMES.join(" / ")} (one required)`);
  }

  return {
    complete: Boolean(whisperPath) && missingFiles.length === 0,
    whisperPath,
    missingFiles,
  };
}

function hasCudaRuntime(binDir = BIN_DIR) {
  if (!IS_WINDOWS) {
    return fs.existsSync(path.join(binDir, "libggml-cuda.so")) ||
      fs.existsSync(path.join(binDir, "libggml-cuda.dylib"));
  }

  let files;
  try {
    files = fs.readdirSync(binDir);
  } catch (error) {
    return false;
  }

  const hasFile = (pattern) => files.some((fileName) => pattern.test(fileName));
  return hasFile(/^ggml-cuda\.dll$/i) &&
    hasFile(/^cublas64_.*\.dll$/i) &&
    hasFile(/^cublasLt64_.*\.dll$/i) &&
    hasFile(/^cudart64_.*\.dll$/i) &&
    hasFile(/^nvrtc64_.*\.dll$/i) &&
    hasFile(/^nvrtc-builtins64_.*\.dll$/i);
}

function hasCuda() {
  return hasCudaRuntime();
}

// ============================================================================
// MODEL FUNCTIONS
// ============================================================================

function getModelPath(modelName) {
  return path.join(MODELS_DIR, `ggml-${modelName}.bin`);
}

/** Switch the models folder; empty value restores the default. Returns true if it changed. */
function setModelsDir(dir) {
  const next = dir ? path.resolve(dir) : DEFAULT_MODELS_DIR;
  if (next === MODELS_DIR) return false;
  MODELS_DIR = next;
  directoriesEnsured = false;
  return true;
}

// ============================================================================
// PATH INFO
// ============================================================================

function getPathsInfo() {
  const runtime = getRuntimeStatus();
  return {
    pluginDir: PLUGIN_DIR,
    dataDir: SUBTITLEPILOT_DATA_DIR,
    binDir: BIN_DIR,
    modelsDir: MODELS_DIR,
    defaultModelsDir: DEFAULT_MODELS_DIR,
    tempDir: TEMP_DIR,
    assetsDir: ASSETS_DIR,
    whisperPath: runtime.whisperPath,
    whisperBinaryFound: Boolean(runtime.whisperPath),
    whisperInstalled: runtime.complete,
    runtimeComplete: runtime.complete,
    runtimeMissingFiles: runtime.missingFiles,
    cudaAvailable: hasCuda(),
  };
}

// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
  // Getters for dynamic paths
  get PLUGIN_DIR() {
    return PLUGIN_DIR;
  },
  get BIN_DIR() {
    return BIN_DIR;
  },
  get ASSETS_DIR() {
    return ASSETS_DIR;
  },
  get MODELS_DIR() {
    return MODELS_DIR;
  },

  // Static paths
  VAD_MODEL,
  APPDATA_DIR,
  SUBTITLEPILOT_DATA_DIR,
  DEFAULT_MODELS_DIR,
  TEMP_DIR,
  SETTINGS_PATH,

  // Functions
  init,
  ensureDirectories,
  findWhisperBinary,
  getRuntimeStatus,
  hasCudaRuntime,
  hasCuda,
  getModelPath,
  setModelsDir,
  getPathsInfo,
};
