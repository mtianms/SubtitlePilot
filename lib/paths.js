/**
 * AutoCaption - Path Configuration
 * Centralized path management for the plugin
 * Works directly in CEP panel (no server needed)
 *
 * Structure:
 * - Plugin binaries (whisper, CUDA): [Extension Folder]/bin/
 * - User data (models, temp, settings): %APPDATA%/AutoCaption/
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
let cudaAvailableCache = null;

// ============================================================================
// USER DATA PATHS (AppData)
// ============================================================================

function getAppDataDir() {
  if (process.env.APPDATA) return process.env.APPDATA;

  try {
    const home = os.homedir();
    if (home) {
      return path.join(home, "AppData", "Roaming");
    }
  } catch (e) {
    console.error("Error determining home directory:", e);
  }

  return path.join("C:\\Users\\Default", "AppData", "Roaming");
}

const APPDATA_DIR = getAppDataDir();
const AUTOCAPTION_DATA_DIR = path.join(APPDATA_DIR, "AutoCaption");
const MODELS_DIR = path.join(AUTOCAPTION_DATA_DIR, "models");
const TEMP_DIR = path.join(AUTOCAPTION_DATA_DIR, "temp");
const ITEMS_DIR = path.join(AUTOCAPTION_DATA_DIR, "items");
const SETTINGS_PATH = path.join(AUTOCAPTION_DATA_DIR, "settings.json");

// ============================================================================
// INITIALIZATION
// ============================================================================

function init(rootPath) {
  if (rootPath && fs.existsSync(rootPath)) {
    PLUGIN_DIR = rootPath;
    BIN_DIR = path.join(PLUGIN_DIR, "bin");
    ASSETS_DIR = path.join(PLUGIN_DIR, "assets");
  } else {
    PLUGIN_DIR = getPluginDirFallback();
    BIN_DIR = path.join(PLUGIN_DIR, "bin");
    ASSETS_DIR = path.join(PLUGIN_DIR, "assets");
  }

  whisperBinaryCache = null;
  cudaAvailableCache = null;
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

  const dirs = [AUTOCAPTION_DATA_DIR, MODELS_DIR, TEMP_DIR, ITEMS_DIR];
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

  const binaries = ["whisper-cli.exe", "main.exe", "whisper.exe"];
  for (const binName of binaries) {
    const binPath = path.join(BIN_DIR, binName);
    if (fs.existsSync(binPath)) {
      whisperBinaryCache = binPath;
      return binPath;
    }
  }
  whisperBinaryCache = null;
  return null;
}

function hasWhisper() {
  return findWhisperBinary() !== null;
}

function hasCuda() {
  if (cudaAvailableCache !== null) {
    return cudaAvailableCache;
  }

  cudaAvailableCache = fs.existsSync(path.join(BIN_DIR, "ggml-cuda.dll"));
  return cudaAvailableCache;
}

// ============================================================================
// MODEL FUNCTIONS
// ============================================================================

function getModelPath(modelName) {
  return path.join(MODELS_DIR, `ggml-${modelName}.bin`);
}

// ============================================================================
// PATH INFO
// ============================================================================

function getPathsInfo() {
  const path = require("path");
  return {
    pluginDir: PLUGIN_DIR,
    dataDir: AUTOCAPTION_DATA_DIR,
    binDir: BIN_DIR,
    modelsDir: MODELS_DIR,
    tempDir: TEMP_DIR,
    itemsDir: ITEMS_DIR,
    assetsDir: ASSETS_DIR,
    templatesDir: path.join(ASSETS_DIR, "templates"), // Default bundled templates
    whisperPath: findWhisperBinary(),
    whisperInstalled: hasWhisper(),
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

  // Static paths
  APPDATA_DIR,
  AUTOCAPTION_DATA_DIR,
  MODELS_DIR,
  TEMP_DIR,
  ITEMS_DIR,
  SETTINGS_PATH,

  // Functions
  init,
  ensureDirectories,
  findWhisperBinary,
  hasWhisper,
  hasCuda,
  getModelPath,
  getPathsInfo,
};
