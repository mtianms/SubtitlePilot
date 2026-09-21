/**
 * SubtitlePilot - Centralized Logger Utility
 * Provides consistent logging across all modules
 * Follows backend-dev-guidelines for error tracking
 */

const LOG_LEVELS = {
  ERROR: 0,
  WARN: 1,
  INFO: 2,
  DEBUG: 3,
  VERBOSE: 4,
};

const DEFAULT_LOG_LEVEL = LOG_LEVELS.INFO;

// Current log level (can be changed via settings)
let currentLogLevel = DEFAULT_LOG_LEVEL;

/**
 * Format log message with timestamp and level
 * @param {string} level - Log level name
 * @param {string} message - Log message
 * @returns {string} Formatted log string
 */
function formatMessage(level, message) {
  const timestamp = new Date().toISOString();
  return `[${timestamp}] [${level}] ${message}`;
}

/**
 * Log an error message
 * @param {string} message - Error message
 * @param {Error|null} error - Optional error object for stack trace
 */
function error(message, err = null) {
  if (currentLogLevel >= LOG_LEVELS.ERROR) {
    const formatted = formatMessage("ERROR", message);
    console.error(formatted);
    if (err && err.stack) {
      console.error(err.stack);
    }
  }
}

/**
 * Log a warning message
 * @param {string} message - Warning message
 */
function warn(message) {
  if (currentLogLevel >= LOG_LEVELS.WARN) {
    console.warn(formatMessage("WARN", message));
  }
}

/**
 * Log an info message
 * @param {string} message - Info message
 */
function info(message) {
  if (currentLogLevel >= LOG_LEVELS.INFO) {
    console.log(formatMessage("INFO", message));
  }
}

/**
 * Log a debug message
 * @param {string} message - Debug message
 */
function debug(message) {
  if (currentLogLevel >= LOG_LEVELS.DEBUG) {
    console.log(formatMessage("DEBUG", message));
  }
}

/**
 * Log a verbose message
 * @param {string} message - Verbose message
 */
function verbose(message) {
  if (currentLogLevel >= LOG_LEVELS.VERBOSE) {
    console.log(formatMessage("VERBOSE", message));
  }
}

/**
 * Set the current log level
 * @param {number} level - Log level from LOG_LEVELS
 */
function setLogLevel(level) {
  if (
    Number.isInteger(level) &&
    level >= LOG_LEVELS.ERROR &&
    level <= LOG_LEVELS.VERBOSE
  ) {
    currentLogLevel = level;
  }
}

/**
 * Enable debug output when verbose logging is enabled in UI settings.
 * Normal mode keeps user-facing milestones only.
 * @param {boolean} enabled - Whether verbose/debug output is enabled
 */
function setVerboseEnabled(enabled) {
  currentLogLevel = enabled ? LOG_LEVELS.DEBUG : DEFAULT_LOG_LEVEL;
}

/**
 * Get current log level
 * @returns {number} Current log level
 */
function getLogLevel() {
  return currentLogLevel;
}

module.exports = {
  LOG_LEVELS,
  error,
  warn,
  info,
  debug,
  verbose,
  setLogLevel,
  setVerboseEnabled,
  getLogLevel,
};
