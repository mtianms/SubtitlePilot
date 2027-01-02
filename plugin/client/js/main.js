/**
 * SubtitlePilot - Main Frontend JavaScript
 * Direct mode: Uses lib/ modules directly (no HTTP server needed)
 */

(function () {
  "use strict";

  // ========================================================================
  // Direct API (No Server)
  // ========================================================================

  // Load the Direct API module
  let DirectAPI = null;
  let apiReady = false;
  let apiLoadError = "";

  // Improved path detection and loading
  try {
    const path = require("path");
    const fs = require("fs");

    // Method 1: Try CSInterface (Most reliable for root path)
    let extPath = "";
    try {
      const csInterface = new CSInterface();
      extPath = csInterface.getSystemPath(SystemPath.EXTENSION);

      // SANITIZE PATH: Convert file URL to proper OS path
      if (extPath) {
        // 1. Remove file:// prefix
        if (extPath.indexOf("file://") === 0) {
          extPath = extPath.replace(/^file:\/\/\/?/, "");
        }

        // 2. Decode URI (%20 -> Space)
        extPath = decodeURIComponent(extPath);

        // 3. Remove leading slash on Windows (e.g. /C:/ -> C:/)
        if (process.platform === "win32" && /^\/[a-zA-Z]:/.test(extPath)) {
          extPath = extPath.substring(1);
        }

        // 4. Normalize slashes
        extPath = path.normalize(extPath);
      }
    } catch (e) {
      console.debug("[SubtitlePilot] CSInterface unavailable; using fallback path");
    }

    // Method 2: Try __dirname fallback
    if (!extPath && typeof __dirname !== "undefined") {
      extPath = path.resolve(__dirname, "../..");
    }

    console.debug("[SubtitlePilot] Extension Path:", extPath);

    let apiLoaded = false;
    let lastError = null;

    // Try Loading Strategy 1: Absolute Path
    if (extPath) {
      const apiPath = path.join(extPath, "lib", "api.js");
      if (fs.existsSync(apiPath)) {
        try {
          DirectAPI = require(apiPath);
          if (DirectAPI.init) DirectAPI.init(extPath);
          apiLoaded = true;
          console.debug("[SubtitlePilot] DirectAPI loaded via absolute path");
        } catch (e) {
          lastError = e;
        }
      }
    }

    // Try Loading Strategy 2: Relative Path (Standard Node)
    if (!apiLoaded) {
      try {
        // Assuming main.js is in /client/js/ and api is in /lib/
        DirectAPI = require("../../lib/api");
        if (DirectAPI.init && extPath) DirectAPI.init(extPath);
        apiLoaded = true;
        console.debug("[SubtitlePilot] DirectAPI loaded via relative path");
      } catch (e) {
        lastError = lastError || e;
      }
    }

    if (apiLoaded) {
      apiReady = true;
    } else {
      apiLoadError = `Failed to load lib/api.js from ${extPath || "an unknown path"}: ${lastError ? lastError.message : "unknown error"}`;
      console.error("[SubtitlePilot]", apiLoadError);
    }
  } catch (e) {
    apiLoadError = `Plugin loader error: ${e.message}`;
    console.error("[SubtitlePilot] Critical Loader Error:", e);
    console.error(e.stack);
  }

  // ========================================================================
  // State Management
  // ========================================================================

  const state = {
    apiReady: apiReady,
    setupComplete: false,
    startupInProgress: false,
    startupReady: false,
    startupFailed: false,
    modelReady: false,
    currentJobId: null,
    selectedModel: "base",

    selectedLanguage: "auto",
    selectedDevice: "auto",
    manualDeviceEnabled: false,
    verboseLogging: false,
    saveSrtEnabled: true,
    useInOutRange: true,
    sequenceRange: null,
    formatterOptions: {
      removePunctuation: true,
      trimWhitespace: true,
      capitalizeSentences: false,
      removeCapitalization: false,
    },
    gpuAvailable: false,
    cudaAvailable: false,
    gpuAvailabilityKnown: false,
    gpuLogged: false,
    settingsLoaded: false,
    operationInProgress: false,
    importingCaptions: false,
    isExporting: false,
    cancelRequested: false,
    downloadingModel: null,
    cancelling: false,
    lastSequenceContext: null,
    captionedSequenceIds: new Set(),
    jobStartedAt: 0,
    processingMode: "",
    controlsDisabled: false,
    lastProgress: { percent: -1, message: "" },
  };

  // ========================================================================
  // DOM Elements
  // ========================================================================

  const elements = {
    // Startup
    startupLoading: document.getElementById("startup-loading"),
    startupLoadingMessage: document.getElementById("startup-loading-message"),
    appShell: document.getElementById("app-shell"),

    // Header
    serverIndicator: document.getElementById("server-indicator"),
    serverStatusText: document.getElementById("server-status-text"),
    statusBtn: document.getElementById("status-btn"),
    settingsBtn: document.getElementById("settings-btn"),

    // Settings Modal
    settingsModal: document.getElementById("settings-modal"),
    settingsSaveStatus: document.getElementById("settings-save-status"),
    closeModalBtn: document.getElementById("close-modal-btn"),
    modelsList: document.getElementById("models-list"),
    modelsTotalSize: document.getElementById("models-total-size"),
    deleteModelsBtn: document.getElementById("delete-models-btn"),
    modelsDirPath: document.getElementById("models-dir-path"),
    changeModelsDirBtn: document.getElementById("change-models-dir-btn"),
    resetModelsDirBtn: document.getElementById("reset-models-dir-btn"),
    uninstallStatus: document.getElementById("uninstall-status"),
    runDiagnosticsBtn: document.getElementById("run-diagnostics-btn"),
    diagnosticsSummary: document.getElementById("diagnostics-summary"),
    diagnosticsList: document.getElementById("diagnostics-list"),
    verboseLoggingToggle: document.getElementById("verbose-logging-toggle"),
    manualDeviceToggle: document.getElementById("manual-device-toggle"),
    saveSrtToggle: document.getElementById("save-srt-toggle"),
    useInOutToggle: document.getElementById("use-in-out-toggle"),
    formatterRemovePunctuationToggle: document.getElementById(
      "formatter-remove-punctuation-toggle",
    ),
    maxLinesSelect: document.getElementById("max-lines"),
    sentenceStartSelect: document.getElementById("sentence-start"),

    // Confirm Dialog
    confirmDialog: document.getElementById("confirm-dialog"),
    confirmTitle: document.getElementById("confirm-title"),
    confirmMessage: document.getElementById("confirm-message"),
    confirmCancelBtn: document.getElementById("confirm-cancel-btn"),
    confirmOkBtn: document.getElementById("confirm-ok-btn"),

    // Transcribe Tab
    modelSelect: document.getElementById("model-select"),
    modelDropdown: document.getElementById("model-dropdown"),
    modelSelected: document.getElementById("model-selected"),
    modelOptions: document.getElementById("model-options"),
    languageSelect: document.getElementById("language-select"),
    languageDropdown: document.getElementById("language-dropdown"),
    languageSelected: document.getElementById("language-selected"),
    languageOptions: document.getElementById("language-options"),
    deviceSelect: document.getElementById("device-select"),
    deviceSelector: document.getElementById("device-selector"),
    deviceAutoLabel: document.getElementById("device-auto-label"),
    transcribeBtn: document.getElementById("transcribe-btn"),
    cancelBtn: document.getElementById("cancel-btn"),
    progressStatus: document.getElementById("progress-status"),
    progressBar: document.getElementById("progress-bar"),
    panelNotice: document.getElementById("panel-notice"),
    panelNoticeIcon: document.getElementById("panel-notice-icon"),
    panelNoticeText: document.getElementById("panel-notice-text"),
    panelNoticeAction: document.getElementById("panel-notice-action"),
    transcribeView: document.getElementById("transcribe-tab"),
    sequenceName: document.getElementById("sequence-name"),
    sequenceInfo: document.getElementById("sequence-info"),
    panelNoticeClose: document.getElementById("panel-notice-close"),

    // Log
    logContainer: document.getElementById("log-container"),
    maxWordsPerLineSlider: document.getElementById("max-words-per-line-slider"),
    maxWordsPerLineValue: document.getElementById("max-words-per-line-value"),
    vocabularySection: document.getElementById("vocabulary-section"),
    vocabularyError: document.getElementById("vocabulary-error"),
    vocabularyInput: document.getElementById("vocabulary-input"),
    formatSummary: document.getElementById("format-summary"),
    vocabularySummary: document.getElementById("vocabulary-summary"),
    clearLogBtn: document.getElementById("clear-log-btn"),
    copyLogBtn: document.getElementById("copy-log-btn"),
    copyLogStatus: document.getElementById("copy-log-status"),
  };

  let activeConfirmCancel = null;
  let settingsReturnFocus = null;

  function updateStartupLoading(message) {
    if (elements.startupLoadingMessage && message) {
      elements.startupLoadingMessage.textContent = message;
    }
  }

  function prepareStartupLoading() {
    if (elements.startupLoading) {
      elements.startupLoading.classList.remove("hidden");
      elements.startupLoading.setAttribute("aria-busy", "true");
    }
    if (elements.appShell) {
      elements.appShell.classList.add("hidden");
      elements.appShell.setAttribute("aria-hidden", "true");
    }
  }

  function finishStartupLoading() {
    if (elements.appShell) {
      elements.appShell.classList.remove("hidden");
      elements.appShell.setAttribute("aria-hidden", "false");
    }
    if (elements.startupLoading) {
      elements.startupLoading.classList.add("hidden");
      elements.startupLoading.setAttribute("aria-busy", "false");
    }
  }

  function updateModelAvailabilityUI() {
    if (!state.startupReady || state.startupFailed || !state.setupComplete) {
      return;
    }

    elements.serverIndicator.className = state.modelReady
      ? "indicator online"
      : "indicator offline";
    elements.serverStatusText.textContent = state.modelReady
      ? getReadyStatus()
      : "Model required";
    elements.serverStatusText.className = state.modelReady
      ? "status-text online"
      : "status-text offline";
  }

  const noticeIcons = { success: "✓", info: "i", warning: "!", error: "×" };
  let noticeAction = null;
  let noticeTimerLine = document.getElementById("panel-notice-timer");
  let noticeTimer = null;
  let noticeRemaining = 0;
  let noticeStartedAt = 0;
  let noticeHovered = false;
  let noticeFocused = false;

  function stopNoticeTimer() {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }

  function syncNoticeTimer() {
    const { classList } = elements.panelNotice;
    const paused = noticeHovered || noticeFocused;
    classList.toggle("is-paused", paused);
    if (classList.contains("is-empty") || classList.contains("is-leaving") ||
        classList.contains("is-persistent")) return;

    if (paused) {
      if (noticeTimer !== null) {
        noticeRemaining = Math.max(0, noticeRemaining - (Date.now() - noticeStartedAt));
        stopNoticeTimer();
      }
    } else if (noticeTimer === null) {
      noticeStartedAt = Date.now();
      noticeTimer = setTimeout(() => {
        classList.add("is-leaving");
        noticeTimer = setTimeout(clearNotice, 200);
      }, noticeRemaining);
    }
  }

  // System Logs keep the technical detail.
  function showNotice(message, type = "info", action = null, persistent = false) {
    stopNoticeTimer();
    persistent = persistent || type === "error";
    elements.panelNotice.className = `panel-notice ${type}`;
    elements.panelNotice.classList.toggle("is-persistent", persistent);
    elements.panelNoticeIcon.textContent = noticeIcons[type];
    elements.panelNoticeText.textContent = message;
    elements.panelNoticeText.scrollTop = 0;
    noticeAction = action ? action.run : null;
    elements.panelNoticeAction.textContent = action ? action.label : "";
    elements.panelNoticeAction.classList.toggle("hidden", !action);
    elements.panelNoticeClose.classList.remove("hidden");

    // A fresh node restarts the countdown even when the notice type is unchanged.
    const timerLine = document.createElement("span");
    timerLine.className = "panel-notice-timer";
    timerLine.setAttribute("aria-hidden", "true");
    noticeTimerLine.replaceWith(timerLine);
    noticeTimerLine = timerLine;
    noticeRemaining = persistent ? 0 : 8000;
    syncNoticeTimer();
  }

  function clearNotice() {
    stopNoticeTimer();
    noticeRemaining = 0;
    noticeHovered = false;
    noticeFocused = false;
    elements.panelNotice.className = "panel-notice is-empty";
    elements.panelNoticeIcon.textContent = "";
    elements.panelNoticeText.textContent = "";
    elements.panelNoticeAction.textContent = "";
    elements.panelNoticeAction.classList.add("hidden");
    elements.panelNoticeClose.classList.add("hidden");
    noticeAction = null;
  }

  function getModelLabel(modelKey) {
    const option = findDropdownOption(elements.modelOptions, modelKey);
    const name = option?.querySelector(".option-name")?.textContent || modelKey;
    const size = option?.querySelector(".option-size")?.textContent || "";
    return `${name} ${size}`.trim();
  }

  // Raw bridge/Whisper messages stay in the log; the panel says what to do next.
  const ERROR_HINTS = [
    [/no active sequence/i, "Open a sequence in the Timeline, then try again."],
    [/save (your|the) project|invalid premiere project path/i, "Save the Premiere project (Ctrl+S), then try again."],
    [/export audio|audio export|export file not created/i, "Premiere could not export the sequence audio. Check that the sequence has audio, then try again."],
    [/timed out/i, "Premiere did not respond in time. Try again; if it keeps happening, restart Premiere."],
    [/bridge|script loading/i, "SubtitlePilot could not talk to Premiere. Open Settings and run Check Setup."],
    [/model storage is busy/i, "Another SubtitlePilot panel is using the models. Try again when it finishes."],
    [/is not downloaded|corrupt/i, "The model file is missing or damaged. Download the model again."],
  ];

  function describeError(message) {
    const hint = ERROR_HINTS.find(([pattern]) => pattern.test(message));
    return hint ? hint[1] : message;
  }

  function revealFile(filePath) {
    try {
      const child = require("child_process").spawn("explorer.exe", [`/select,"${filePath}"`], {
        detached: true,
        windowsVerbatimArguments: true,
      });
      child.on("error", (error) => log(`Could not open the SRT folder: ${error.message}`, "warning"));
      child.unref();
    } catch (error) {
      log(`Could not open the SRT folder: ${error.message}`, "warning");
    }
  }

  // ========================================================================
  // Logging
  // ========================================================================

  const MAX_LOG_ENTRIES = 200;
  // Normal log: user-facing milestones. Verbose: paths, raw results, retries.
  const LOG_TYPES = new Set(["info", "success", "warning", "error", "verbose"]);

  function writeConsoleLog(message, type) {
    const prefix = "[SubtitlePilot]";

    if (type === "error") {
      console.error(`${prefix} ${message}`);
    } else if (type === "warning") {
      console.warn(`${prefix} ${message}`);
    } else if (type === "verbose") {
      console.debug(`${prefix} ${message}`);
    } else {
      console.log(`${prefix} ${message}`);
    }
  }

  function appendLogEntry(message, type = "info") {
    const safeType = LOG_TYPES.has(type) ? type : "info";
    const timestamp = new Date().toLocaleTimeString("en-US", { hour12: false });
    const logEntry = document.createElement("div");
    logEntry.className = `log-entry log-${safeType}`;

    const timeSpan = document.createElement("span");
    timeSpan.className = "log-time";
    timeSpan.textContent = `[${timestamp}]`;

    logEntry.appendChild(timeSpan);
    logEntry.appendChild(document.createTextNode(` ${message}`));
    elements.logContainer.appendChild(logEntry);

    while (elements.logContainer.children.length > MAX_LOG_ENTRIES) {
      elements.logContainer.removeChild(elements.logContainer.firstChild);
    }

    elements.logContainer.scrollTop = elements.logContainer.scrollHeight;
  }

  /**
   * Creates a debounced version of a function that delays execution until after wait milliseconds.
   * Useful for rate-limiting frequent events like input changes or window resize.
   *
   * @param {Function} func - The function to debounce
   * @param {number} wait - Delay in milliseconds before executing
   * @returns {Function} Debounced function that delays execution
   * @example
   * const debouncedSave = debounce((value) => saveSetting('key', value), 300);
   * inputElement.addEventListener('input', (e) => debouncedSave(e.target.value));
   */
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  /**
   * Displays a timestamped log message in the UI log container.
   * Automatically manages log entry limit and scrolls to show latest entries.
   *
   * @param {string} message - The message to display
   * @param {'info'|'success'|'warning'|'error'|'verbose'} [type='info'] - Log type for styling
   * @example
   * log('Transcription started', 'info');
   * log('Transcription complete!', 'success');
   * log('Model not found', 'error');
   */
  function log(message, type = "info") {
    appendLogEntry(message, type);
    writeConsoleLog(message, type);
  }

  /**
   * Logs a verbose/debug message. Only displays if verbose logging is enabled in settings.
   * Used for detailed technical information during debugging.
   *
   * @param {string} message - The verbose message to display
   * @example
   * logVerbose('GPU detected: NVIDIA RTX 3080');
   * logVerbose(`Whisper args: ${args.join(' ')}`);
   */
  function logVerbose(message) {
    if (state.verboseLogging) {
      appendLogEntry(message, "verbose");
      writeConsoleLog(message, "verbose");
    }
  }

  const CONTENT_PRESETS = {
    auto: [0, 2, "Auto"],
    short: [3, 1, "Short"],
    medium: [7, 2, "Medium"],
    long: [8, 2, "Long"],
  };
  const contentPresets = Object.entries(CONTENT_PRESETS).map(([name, options]) =>
    [document.getElementById(`subtitle-length-${name}`), options]);

  function sanitizeFormatterOptions(options = {}) {
    return DirectAPI ? DirectAPI.normalizeFormatterOptions(options) : options;
  }

  function getFormatterOptionsFromUI() {
    return sanitizeFormatterOptions({
      removePunctuation: elements.formatterRemovePunctuationToggle?.checked,
      capitalizeSentences: elements.sentenceStartSelect.value === "capitalize",
      removeCapitalization: elements.sentenceStartSelect.value === "lowercase",
    });
  }

  function applyFormatterOptionsToUI(options) {
    const safeOptions = sanitizeFormatterOptions(options);
    state.formatterOptions = safeOptions;

    if (elements.formatterRemovePunctuationToggle) {
      elements.formatterRemovePunctuationToggle.checked =
        safeOptions.removePunctuation;
    }
    elements.sentenceStartSelect.value = safeOptions.capitalizeSentences
      ? "capitalize" : safeOptions.removeCapitalization ? "lowercase" : "original";
  }

  function getLayoutOptionsFromUI() {
    return {
      maxWordsPerLine: Number(elements.maxWordsPerLineSlider.value),
      maxLines: elements.maxLinesSelect.value === "1" ? 1 : 2,
      formatterOptions: getFormatterOptionsFromUI(),
    };
  }

  function setMaxLinesUI(value) {
    elements.maxLinesSelect.value = value === 1 ? "1" : "2";
  }

  function setMaxWordsPerLineUI(value) {
    const words = Number.isInteger(value) && value >= 0 && value <= 12 ? value : 0;
    elements.maxWordsPerLineSlider.value = words;
    elements.maxWordsPerLineValue.textContent = words === 0 ? "Auto" : String(words);
    elements.maxWordsPerLineSlider.setAttribute(
      "aria-valuetext",
      words === 0 ? "Auto" : `${words} ${words === 1 ? "word" : "words"} per line`,
    );
  }

  function renderFormatSummary() {
    const words = Number(elements.maxWordsPerLineSlider.value);
    const maxLines = Number(elements.maxLinesSelect.value);
    let preset = "Custom";
    for (const [control, [presetWords, presetLines, label]] of contentPresets) {
      control.checked = words === presetWords && maxLines === presetLines;
      if (control.checked) preset = label;
    }
    document.getElementById("subtitle-length-custom").textContent = preset === "Custom" ? "· Custom" : "";
    const summary = [preset];
    if (words || preset === "Custom") {
      summary.push(`${words || "Auto"} ${words === 1 ? "word" : "words"}/line`);
    }
    summary.push(`${maxLines} ${maxLines === 1 ? "line" : "lines"}`);
    elements.formatSummary.textContent = summary.join(" · ");
  }

  function renderVocabularySummary() {
    if (!DirectAPI) return "";
    const { prompt, rules, error } = DirectAPI.parseVocabulary(elements.vocabularyInput.value);
    elements.vocabularySummary.textContent = error ||
      (rules.length ? `Auto Replace: ${rules.length}` : prompt ? "Custom terms" : "Optional");
    elements.vocabularyError.textContent = error;
    elements.vocabularyInput.setAttribute("aria-invalid", String(Boolean(error)));
    return error;
  }

  function toJsxString(value) {
    return JSON.stringify(String(value));
  }

  const EVAL_SCRIPT_TIMEOUT_MS = 30000;
  const EXPORT_EVAL_TIMEOUT_MS = 2 * 60 * 60 * 1000;
  const EXPORT_FILE_READY_TIMEOUT_MS = 5000;
  const EXPORT_POLL_INTERVAL_MS = 250;
  const EXPORT_HOST_WAIT_WARNING_MS = 15000;
  const EXPORT_STALL_WARNING_MS = 60000;

  function isEvalScriptFailure(result) {
    return (
      result === "EvalScript error." ||
      result === "undefined" ||
      result === undefined ||
      result === null
    );
  }

  function evalScriptWithTimeout(
    csInterface,
    script,
    timeoutMs = EVAL_SCRIPT_TIMEOUT_MS,
  ) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`Premiere bridge timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback(value);
      };

      try {
        csInterface.evalScript(script, (result) => finish(resolve, result));
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  function sanitizeFileName(name, fallback = "Sequence") {
    const cleaned = String(name || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/\s+/g, " ")
      .replace(/[. ]+$/g, "")
      .trim();

    return cleaned || fallback;
  }

  /**
   * Clears all log entries from the UI log container.
   */
  function clearLog() {
    elements.logContainer.innerHTML = "";
    elements.copyLogStatus.textContent = "";
  }

  function copyLog() {
    const { logContainer, copyLogStatus } = elements;
    if (!logContainer.children.length) {
      copyLogStatus.textContent = "No logs to copy.";
      return;
    }

    // CEP runs from a local page; a user-triggered copy works without the async Clipboard API.
    const field = document.createElement("textarea");
    field.value = Array.from(logContainer.children, (entry) => entry.textContent).join("\n");
    field.readOnly = true;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    try {
      field.select();
      if (!document.execCommand("copy")) throw new Error("Copy unavailable");
      copyLogStatus.textContent = "Log copied.";
    } catch {
      copyLogStatus.textContent = "Could not copy the log. Select and copy the text manually.";
    } finally {
      field.remove();
      elements.copyLogBtn.focus({ preventScroll: true });
    }
  }

  // ========================================================================
  // Direct API Calls (No Server)
  // ========================================================================

  function positionDropdown(dropdownEl, selectedEl) {
    const popup = dropdownEl.querySelector(".dropdown-options");
    const trigger = selectedEl.getBoundingClientRect();
    const view = elements.transcribeView.getBoundingClientRect();
    const height = window.innerHeight;
    if (trigger.bottom <= view.top || trigger.top >= view.bottom) {
      setDropdownOpen(dropdownEl, selectedEl, false);
      return;
    }

    const below = height - trigger.bottom - 12;
    const above = trigger.top - 12;
    const limit = dropdownEl.classList.contains("simple") ? 220 : 240;
    const down = below >= limit || below >= above;
    const viewport = window.innerWidth;
    const width = Math.min(Math.max(trigger.width, 260), Math.max(0, viewport - 16));
    const left = Math.max(8, Math.min(trigger.left, viewport - width - 8));
    Object.assign(popup.style, {
      left: `${left}px`,
      width: `${width}px`,
      top: down ? `${trigger.bottom + 4}px` : "auto",
      bottom: down ? "auto" : `${height - trigger.top + 4}px`,
      maxHeight: `${Math.max(0, Math.min(limit, down ? below : above))}px`,
    });
  }

  function setDropdownOpen(dropdownEl, selectedEl, open) {
    if (dropdownEl.classList.contains("open") !== open) dropdownEl.classList.toggle("open", open);
    selectedEl.setAttribute("aria-expanded", String(open));
    if (open) positionDropdown(dropdownEl, selectedEl);
  }

  function closeOtherDropdowns(activeDropdown) {
    document.querySelectorAll(".custom-dropdown.open").forEach((dropdown) => {
      if (dropdown === activeDropdown) return;
      const selected = dropdown.querySelector(".dropdown-selected");
      if (selected) setDropdownOpen(dropdown, selected, false);
    });
  }

  function syncDropdownOptions(options, selectedOption = null) {
    options.forEach((option) => {
      option.setAttribute("role", "option");
      option.setAttribute(
        "aria-selected",
        String(option === selectedOption || option.classList.contains("selected")),
      );
      option.tabIndex = -1;
    });
  }

  function initDropdownKeyboard(dropdownEl, selectedEl, optionsEl, selectOption) {
    function closeOnOutsideFocus(event) {
      const target = event.type === "focusout" ? event.relatedTarget : event.target;
      if (target && dropdownEl.classList.contains("open") && !dropdownEl.contains(target)) {
        setDropdownOpen(dropdownEl, selectedEl, false);
      }
    }
    dropdownEl.addEventListener("focusout", closeOnOutsideFocus);
    document.addEventListener("focusin", closeOnOutsideFocus);

    const getVisibleOptions = () =>
      Array.from(optionsEl.querySelectorAll(".dropdown-option")).filter(
        (option) => option.style.display !== "none",
      );

    selectedEl.addEventListener("keydown", (event) => {
      if (dropdownEl.classList.contains("disabled")) return;

      if (event.key === "Enter" || event.key === " ") {
        if (selectedEl.tagName === "BUTTON") return;
        event.preventDefault();
        closeOtherDropdowns(dropdownEl);
        setDropdownOpen(
          dropdownEl,
          selectedEl,
          !dropdownEl.classList.contains("open"),
        );
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        closeOtherDropdowns(dropdownEl);
        setDropdownOpen(dropdownEl, selectedEl, true);
        const options = getVisibleOptions();
        const selected = options.find((option) => option.classList.contains("selected"));
        const index = selected ? options.indexOf(selected) : 0;
        const nextIndex = event.key === "ArrowDown"
          ? Math.min(index + 1, options.length - 1)
          : Math.max(index - 1, 0);
        if (options[nextIndex]) options[nextIndex].focus();
      } else if (event.key === "Escape") {
        event.stopPropagation();
        setDropdownOpen(dropdownEl, selectedEl, false);
      }
    });

    optionsEl.querySelectorAll(".dropdown-option").forEach((option) => {
      option.addEventListener("keydown", (event) => {
        const options = getVisibleOptions();
        const index = options.indexOf(option);
        if (index < 0) return;

        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const nextIndex = event.key === "ArrowDown"
            ? Math.min(index + 1, options.length - 1)
            : Math.max(index - 1, 0);
          if (options[nextIndex]) options[nextIndex].focus();
        } else if (event.key === "Home" || event.key === "End") {
          event.preventDefault();
          options[event.key === "Home" ? 0 : options.length - 1]?.focus();
        } else if (event.key === "Enter" || event.key === " ") {
          if (option.tagName === "BUTTON") return;
          event.preventDefault();
          selectOption(option);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDropdownOpen(dropdownEl, selectedEl, false);
          selectedEl.focus();
        }
      });
    });
  }

  function updateModelDropdown() {
    if (!elements.modelOptions) return;

    const currentValue = elements.modelSelect.value;
    elements.modelOptions.querySelectorAll(".dropdown-option").forEach((option) => {
      const selected = option.dataset.value === currentValue;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  }

  /**
   * Initializes the model selection dropdown with click handlers and option selection.
   * Sets up event listeners for toggle, outside click close, and option selection.
   *
   * @returns {void}
   */
  function initModelDropdown() {
    if (
      !elements.modelDropdown ||
      !elements.modelSelected ||
      !elements.modelOptions
    )
      return;

    const options = elements.modelOptions.querySelectorAll(".dropdown-option");

    updateModelDropdown();

    const selectModel = (opt) => {
      const value = opt.dataset.value;
      const name = opt.querySelector(".option-name").textContent;
      const size = opt.querySelector(".option-size").textContent;

      // Update hidden input
      elements.modelSelect.value = value;
      state.selectedModel = value;
      state.modelReady = getDownloadedModelsSnapshot().some(
        (model) => model.key === value,
      );
      saveSetting("model", value);

      // Update selected display
      elements.modelSelected.querySelector(".selected-name").textContent =
        name;
      elements.modelSelected.querySelector(".selected-size").textContent =
        size;

      updateModelDropdown();

      setDropdownOpen(elements.modelDropdown, elements.modelSelected, false);
      elements.modelSelected.focus();
      updateModelAvailabilityUI();
      if (state.startupReady && state.setupComplete) {
        setButtonState("ready");
      }
      logVerbose(`Model: ${name}`);
    };

    // Toggle dropdown on click
    elements.modelSelected.addEventListener("click", () => {
      if (elements.modelDropdown.classList.contains("disabled")) return;
      closeOtherDropdowns(elements.modelDropdown);
      setDropdownOpen(
        elements.modelDropdown,
        elements.modelSelected,
        !elements.modelDropdown.classList.contains("open"),
      );
    });

    // Close dropdown when clicking outside
    document.addEventListener("click", (e) => {
      if (!elements.modelDropdown.contains(e.target)) {
        setDropdownOpen(elements.modelDropdown, elements.modelSelected, false);
      }
    });

    // Handle option selection
    options.forEach((opt) => {
      opt.addEventListener("click", () => selectModel(opt));
    });
    initDropdownKeyboard(
      elements.modelDropdown,
      elements.modelSelected,
      elements.modelOptions,
      selectModel,
    );
    elements.modelOptions.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" ||
          !event.target.classList.contains("download") ||
          !event.target.classList.contains("option-btn")) return;
      event.preventDefault();
      event.stopPropagation();
      setDropdownOpen(elements.modelDropdown, elements.modelSelected, false);
      elements.modelSelected.focus();
    });
  }

  /**
   * Initializes a generic custom dropdown component (used for Language, Device).
   * Handles toggle, outside click close, and option selection with state sync.
   *
   * @param {HTMLElement} dropdownEl - The dropdown container element
   * @param {HTMLElement} selectedEl - The selected value display element
   * @param {HTMLElement} optionsEl - The options container element
   * @param {HTMLInputElement} hiddenInput - Hidden input storing the value
   * @param {string} stateKey - Key in the state object to update
   * @param {string} settingKey - Key for saving to settings
   * @param {string} logLabel - Label for verbose logging
   * @returns {void}
   */
  function initSimpleDropdown(
    dropdownEl,
    selectedEl,
    optionsEl,
    hiddenInput,
    stateKey,
    settingKey,
    logLabel,
  ) {
    if (!dropdownEl || !selectedEl || !optionsEl) return;

    const options = optionsEl.querySelectorAll(".dropdown-option");
    syncDropdownOptions(
      options,
      Array.from(options).find((opt) => opt.classList.contains("selected")),
    );

    const selectOption = (opt) => {
      // Don't allow selection if dropdown is disabled
      if (
        dropdownEl.classList.contains("disabled") ||
        selectedEl.classList.contains("disabled")
      ) {
        return;
      }

      const value = opt.dataset.value;
      const text = opt.textContent.trim();

      // Update hidden input
      hiddenInput.value = value;
      state[stateKey] = value;
      saveSetting(settingKey, value);

      // Update selected display
      selectedEl.querySelector(".selected-name").textContent = text;

      // Update selection state
      options.forEach((o) => {
        o.classList.toggle("selected", o === opt);
        o.setAttribute("aria-selected", String(o === opt));
      });

      setDropdownOpen(dropdownEl, selectedEl, false);
      selectedEl.focus();
      logVerbose(`${logLabel}: ${text}`);
    };

    // Toggle dropdown on click
    selectedEl.addEventListener("click", (e) => {
      // Check both dropdown and selected element for disabled state
      if (
        dropdownEl.classList.contains("disabled") ||
        selectedEl.classList.contains("disabled")
      ) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      // Close other dropdowns first
      closeOtherDropdowns(dropdownEl);
      setDropdownOpen(
        dropdownEl,
        selectedEl,
        !dropdownEl.classList.contains("open"),
      );
    });

    // Close dropdown when clicking outside
    document.addEventListener("click", (e) => {
      if (!dropdownEl.contains(e.target)) {
        setDropdownOpen(dropdownEl, selectedEl, false);
      }
    });

    // Handle option selection
    options.forEach((opt) => {
      opt.addEventListener("click", (e) => {
        // Don't allow selection if dropdown is disabled
        if (
          dropdownEl.classList.contains("disabled") ||
          selectedEl.classList.contains("disabled")
        ) {
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
        selectOption(opt);
      });
    });
    initDropdownKeyboard(dropdownEl, selectedEl, optionsEl, selectOption);
  }

  /**
   * Initializes all custom dropdown components in the UI.
   * Calls individual init functions for model, language, and device selectors.
   *
   * @returns {void}
   */
  function initAllDropdowns() {
    initModelDropdown();

    initSimpleDropdown(
      elements.languageDropdown,
      elements.languageSelected,
      elements.languageOptions,
      elements.languageSelect,
      "selectedLanguage",
      "language",
      "Language",
    );

    // Initialize search for language dropdown
    initDropdownSearch(
      "language-dropdown",
      "language-search",
      "language-options",
    );

    // Initialize device selector (segmented control)
    initDeviceSelector();

    // Initialize device selector state based on manual toggle
    updateDeviceSelectorState();
  }

  /**
   * Initializes the device selector (GPU/CPU segmented control).
   * Sets up click handlers for device buttons and syncs with state.
   *
   * @returns {void}
   */
  function initDeviceSelector() {
    if (!elements.deviceSelector) return;

    const buttons = elements.deviceSelector.querySelectorAll(".device-btn");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        // Don't process if selector is disabled
        if (
          elements.deviceSelector.classList.contains("disabled") ||
          btn.disabled
        ) return;

        const value = btn.dataset.value;

        state.selectedDevice = value;
        saveSetting("device", value);
        applyDeviceSelectionToUI();

        logVerbose(`Device: ${value.toUpperCase()}`);
      });
    });
  }

  /**
   * Updates the device selector enabled/disabled state based on manual toggle setting.
   * Shows/hides the selector and manages auto vs manual device selection.
   *
   * @returns {void}
   */
  function applyDeviceSelectionToUI() {
    renderDeviceStatus();
    if (!elements.deviceSelector) return;
    const buttons = elements.deviceSelector.querySelectorAll(".device-btn");
    buttons.forEach((btn) => {
      const selected = btn.dataset.value === state.selectedDevice;
      btn.classList.toggle("selected", selected);
      btn.setAttribute("aria-pressed", String(selected));
    });
    if (elements.deviceSelect) elements.deviceSelect.value = state.selectedDevice;
  }

  function getEffectiveDevice() {
    if (!state.manualDeviceEnabled || state.selectedDevice === "auto") return "auto";
    if (
      state.selectedDevice === "gpu" &&
      state.gpuAvailabilityKnown &&
      (!state.gpuAvailable || !state.cudaAvailable)
    ) {
      return "cpu";
    }
    return state.selectedDevice;
  }

  function getReadyStatus() {
    const actual = { cuda: "GPU", cpu: "CPU" }[state.processingMode];
    const selected = getEffectiveDevice();
    const device = actual || (selected !== "auto"
      ? selected.toUpperCase()
      : !state.gpuAvailabilityKnown ? ""
        : state.gpuAvailable && state.cudaAvailable ? "GPU" : "CPU");
    return device ? `Ready (${device})` : "Ready";
  }

  function renderDeviceStatus() {
    const status = elements.serverStatusText;
    if (status.className !== "status-text online") return;
    const text = getReadyStatus();
    if (status.textContent !== text) status.textContent = text;
  }

  function updateDeviceSelectorState() {
    if (!elements.deviceSelector) return;

    if (state.manualDeviceEnabled) {
      elements.deviceSelector.classList.toggle("disabled", state.controlsDisabled);
      elements.deviceSelector.classList.remove("hidden");
      if (elements.deviceAutoLabel)
        elements.deviceAutoLabel.classList.add("hidden");

      if (state.selectedDevice === "auto" && state.gpuAvailabilityKnown) {
        state.selectedDevice =
          state.gpuAvailable && state.cudaAvailable
            ? "gpu"
            : "cpu";
      } else if (
        state.selectedDevice === "gpu" &&
        state.gpuAvailabilityKnown &&
        (!state.gpuAvailable || !state.cudaAvailable)
      ) {
        state.selectedDevice = "cpu";
      }
    } else {
      elements.deviceSelector.classList.add("disabled");
      elements.deviceSelector.classList.add("hidden");
      if (elements.deviceAutoLabel) {
        elements.deviceAutoLabel.classList.remove("hidden");
        elements.deviceAutoLabel.textContent = !state.gpuAvailabilityKnown
          ? "Auto (detecting…)"
          : state.gpuAvailable && state.cudaAvailable
            ? "Auto: GPU (CUDA)"
            : "Auto: CPU (no CUDA GPU found)";
      }
      state.selectedDevice = "auto";
    }

    elements.deviceSelector.setAttribute(
      "aria-disabled",
      String(!state.manualDeviceEnabled || state.controlsDisabled),
    );
    updateGpuAvailabilityUI();
    applyDeviceSelectionToUI();
  }

  /**
   * Updates GPU button availability in device selector based on GPU detection.
   * Disables GPU option if no NVIDIA GPU is detected.
   *
   * @returns {void}
   */
  function updateGpuAvailabilityUI() {
    if (!elements.deviceSelector) return;
    const gpuBtn = elements.deviceSelector.querySelector('[data-value="gpu"]');
    const gpuUnavailable =
      state.gpuAvailabilityKnown &&
      (!state.gpuAvailable || !state.cudaAvailable);
    const buttons = elements.deviceSelector.querySelectorAll(".device-btn");
    buttons.forEach((btn) => {
      btn.disabled =
        state.controlsDisabled ||
        !state.manualDeviceEnabled ||
        (btn.dataset.value === "gpu" && gpuUnavailable);
    });
    if (gpuBtn) {
      if (gpuUnavailable) {
        gpuBtn.classList.add("disabled");
        gpuBtn.title = "No usable NVIDIA CUDA runtime detected";
      } else {
        gpuBtn.classList.remove("disabled");
        gpuBtn.title = "";
      }
    }
  }

  /**
   * Initializes search/filter functionality for a dropdown.
   * Adds input filtering, keyboard navigation (Enter/Escape), and auto-focus.
   *
   * @param {string} dropdownId - ID of the dropdown container
   * @param {string} searchInputId - ID of the search input element
   * @param {string} optionsContainerId - ID of the options container
   * @returns {void}
   */
  function initDropdownSearch(dropdownId, searchInputId, optionsContainerId) {
    const dropdown = document.getElementById(dropdownId);
    const searchInput = document.getElementById(searchInputId);
    const optionsContainer = document.getElementById(optionsContainerId);
    const selectedEl = dropdown?.querySelector(".dropdown-selected");

    if (!dropdown || !selectedEl || !searchInput || !optionsContainer) return;

    // Get all options (excluding the search input container)
    const getAllOptions = () =>
      optionsContainer.querySelectorAll(".dropdown-option");

    let filterTimer = null;
    const filterOptions = () => {
      const query = searchInput.value.toLowerCase().trim();
      const options = getAllOptions();
      let hasVisible = false;

      options.forEach((opt) => {
        const text = opt.textContent.toLowerCase();
        const matches = query === "" || text.includes(query);
        opt.style.display = matches ? "" : "none";
        if (matches) hasVisible = true;
      });

      // Show/hide no results message
      let noResultsEl = optionsContainer.querySelector(
        ".dropdown-no-results",
      );
      if (!hasVisible && query !== "") {
        if (!noResultsEl) {
          noResultsEl = document.createElement("div");
          noResultsEl.className = "dropdown-no-results";
          noResultsEl.setAttribute("role", "status");
          noResultsEl.textContent = "No matching languages. Try another name.";
          optionsContainer.appendChild(noResultsEl);
        }
        noResultsEl.style.display = "";
      } else if (noResultsEl) {
        noResultsEl.style.display = "none";
      }
    };
    const filterNow = () => {
      clearTimeout(filterTimer);
      filterTimer = null;
      filterOptions();
    };
    searchInput.addEventListener("input", () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(filterOptions, 150);
    });

    // Prevent closing dropdown when clicking on search input
    searchInput.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    // Focus search input when dropdown opens
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === "class") {
          if (dropdown.classList.contains("open")) {
            searchInput.value = "";
            filterNow();
            // Let typing filter at once, unless arrow keys already moved focus to an option.
            if (!optionsContainer.contains(document.activeElement)) {
              searchInput.focus();
            }
          }
        }
      });
    });
    observer.observe(dropdown, { attributes: true });

    // Handle keyboard navigation
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDropdownOpen(dropdown, selectedEl, false);
        searchInput.value = "";
        filterNow();
        selectedEl.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        filterNow();
        const visibleOptions = Array.from(getAllOptions()).filter(
          (opt) => opt.style.display !== "none",
        );
        const target = e.key === "ArrowDown"
          ? visibleOptions[0]
          : visibleOptions[visibleOptions.length - 1];
        if (target) target.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        filterNow();
        const visibleOptions = Array.from(getAllOptions()).filter(
          (opt) => opt.style.display !== "none",
        );
        if (visibleOptions.length > 0) {
          visibleOptions[0].click();
        }
      }
    });
  }

  /**
   * Checks the system status using DirectAPI and updates UI accordingly.
   * Verifies API readiness, GPU availability, and setup completion.
   *
   * @returns {Object|null} Status data object or null if failed
   */
  function checkStatus() {
    if (!DirectAPI) {
      log("DirectAPI not loaded", "error");
      updateUI(false);
      return null;
    }

    try {
      if (DirectAPI.initPaths) DirectAPI.initPaths(); // Ensure directories
      const data = DirectAPI.getStatus();

      if (!state.apiReady) {
        log("SubtitlePilot ready", "success");

        // Debug paths
        try {
          const pathsInfo = DirectAPI.getPaths();
          logVerbose(`API Paths: ${JSON.stringify(pathsInfo)}`);
          logVerbose(`Data Dir: ${pathsInfo.dataDir}`);
          logVerbose(`Models Dir: ${pathsInfo.modelsDir}`);
          logVerbose(`Temp Dir: ${pathsInfo.tempDir}`);
          logVerbose(`Plugin Dir: ${pathsInfo.pluginDir}`);
        } catch (e) {
          logVerbose(`Path debug failed: ${e.message}`);
        }

        updateModelDropdown(); // Update model icons

        state.apiReady = true;

        // Load settings if not already loaded
        if (!state.settingsLoaded) {
          loadSettings();
        }
      }

      state.setupComplete = data.setup.isComplete;
      updateUI(true, data);
      return data;
    } catch (error) {
      log("Status check failed", "error");
      logVerbose(error.message);
      updateUI(false);
      return null;
    }
  }

  /**
   * Updates the UI to reflect the current API/system status.
   * Manages plugin status indicator, status text, and control enable/disable states.
   *
   * @param {boolean} ready - Whether the system is ready
   * @param {Object|null} [statusData=null] - Status data from checkStatus
   * @returns {void}
   */
  function updateUI(ready, statusData = null) {
    // Update indicator and status text
    if (ready) {
      const setupReady = !statusData?.setup || statusData.setup.isComplete;
      const startupReady = state.startupReady;
      elements.serverIndicator.className = startupReady
        ? state.startupFailed
          ? "indicator offline"
          : "indicator online"
        : "indicator loading";
      elements.serverStatusText.textContent = !startupReady
          ? "Starting..."
          : state.startupFailed
            ? "Model unavailable"
            : setupReady
              ? state.modelReady
                ? getReadyStatus()
                : "Model required"
              : "Setup required";
      elements.serverStatusText.className =
        startupReady && !state.startupFailed && setupReady && state.modelReady
          ? "status-text online"
          : "status-text offline";

      // Enable controls ONLY if not busy
      if (!state.operationInProgress && !state.currentJobId && !state.isExporting) {
        setControlsDisabled(false);
        elements.transcribeBtn.disabled =
          !setupReady || !startupReady || !state.modelReady;
      }

      // Log GPU status only once and update device selector
      if (statusData && statusData.gpu) {
        state.gpuAvailable = statusData.gpu.available;
        state.cudaAvailable = Boolean(statusData.setup?.cudaAvailable);
        state.gpuAvailabilityKnown = true;
        updateDeviceSelectorState();

        if (!state.gpuLogged) {
          logVerbose(`GPU: ${statusData.gpu.statusText}`);
          state.gpuLogged = true;
        }
      }

      // Check setup status
      if (statusData && statusData.setup) {
        state.setupComplete = statusData.setup.isComplete;
      }
    } else {
      elements.serverIndicator.className = "indicator offline";
      elements.serverStatusText.textContent = "Error";
      elements.serverStatusText.className = "status-text offline";

      // Disable controls
      setControlsDisabled(true);
      elements.transcribeBtn.disabled = true;
    }
  }

  // ========================================================================
  // Setup & Installation
  // ========================================================================

  function setControlsDisabled(disabled) {
    state.controlsDisabled = disabled;
    updateModelsDirUI();
    if (elements.deleteModelsBtn) {
      elements.deleteModelsBtn.disabled = disabled || getDownloadedModelsSnapshot().length === 0;
    }
    if (elements.modelsList) {
      elements.modelsList.querySelectorAll(".model-delete-btn").forEach((button) => {
        button.disabled = disabled;
      });
    }

    if (elements.modelSelected) elements.modelSelected.disabled = disabled;
    [elements.modelDropdown, elements.languageDropdown].forEach((dropdown) => {
      if (!dropdown) return;
      dropdown.classList.toggle("disabled", disabled);
      const selected = dropdown.querySelector(".dropdown-selected");
      if (selected) {
        selected.setAttribute("aria-disabled", String(disabled));
        if (disabled) setDropdownOpen(dropdown, selected, false);
      }
    });
    if (elements.deviceSelector) {
      elements.deviceSelector.classList.toggle("disabled", disabled);
      elements.deviceSelector.setAttribute("aria-disabled", String(disabled));
      updateDeviceSelectorState();
    }
    // Job options are read at different stages of a job, so lock them while one runs;
    // a failed startup leaves them editable.
    const jobRunning = disabled && (state.operationInProgress || Boolean(state.downloadingModel));
    [
      elements.formatterRemovePunctuationToggle,
      elements.sentenceStartSelect,
      elements.maxWordsPerLineSlider,
      elements.maxLinesSelect,
      ...contentPresets.map(([control]) => control),
      elements.vocabularyInput,
      elements.useInOutToggle,
      elements.saveSrtToggle,
      elements.manualDeviceToggle,
    ].forEach((control) => {
      if (control) control.disabled = jobRunning;
    });
  }

  /**
   * Sets the transcribe button state and manages related UI elements.
   * Controls button text, loading spinner, cancel button visibility, and control states.
   *
   * @param {'transcribing'|'ready'|'disabled'} btnState - The button state to set
   * @param {string|null} [text=null] - Optional custom button text
   * @returns {void}
   */
  function setButtonState(btnState, text = null) {
    const btnText = elements.transcribeBtn.querySelector(".btn-text");
    let label = text;

    switch (btnState) {
      case "transcribing":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.add("loading");
        label = state.cancelling ? "Cancelling…" : text || "Transcribing...";
        elements.cancelBtn.classList.remove("hidden");
        setControlsDisabled(true);
        break;
      case "ready": {
        const canRun = state.apiReady && state.setupComplete && state.startupReady;
        // A missing model turns the primary button into its download, so the next step is one click.
        const needsModel = canRun && !state.modelReady;
        elements.transcribeBtn.disabled = !canRun;
        elements.transcribeBtn.dataset.action = needsModel ? "download" : "transcribe";
        elements.transcribeBtn.classList.remove("loading");
        label = !canRun
          ? text || "Preparing..."
          : needsModel
            ? `Download ${getModelLabel(state.selectedModel)}`
            : "Transcribe Sequence";
        elements.cancelBtn.classList.add("hidden");
        setControlsDisabled(false);
        break;
      }
      case "disabled":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.remove("loading");
        label = text || "Transcribe Sequence";
        elements.cancelBtn.classList.add("hidden");
        setControlsDisabled(true);
        break;
    }
    if (btnText) btnText.textContent = label;

    if (btnState !== "transcribing") {
      setProgressBar(null);
      state.cancelling = false;
      elements.cancelBtn.disabled = false;
      elements.cancelBtn.textContent = "Cancel";
    }

    if (elements.progressStatus) {
      elements.progressStatus.textContent = btnState === "ready" ? "" : label || "";
    }
  }

  function formatEta(remainingMs) {
    if (
      typeof remainingMs !== "number" ||
      !Number.isFinite(remainingMs) ||
      remainingMs <= 0
    ) {
      return "";
    }

    const totalSeconds = Math.ceil(remainingMs / 1000);
    if (totalSeconds < 10) return "finishing";
    if (totalSeconds < 60) return `~${totalSeconds}s`;

    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 10 && seconds >= 10) {
      return `~${minutes}m ${seconds}s`;
    }
    return `~${minutes}m`;
  }

  function getProgressDisplayMessage(message, meta = null) {
    const etaLabel = meta ? formatEta(meta.remainingMs) : "";
    return etaLabel ? `${message} · ${etaLabel}` : message;
  }

  function setProgressBar(percent) {
    if (!elements.progressBar) return;
    const value = percent === null ? NaN : Number(percent);
    const known = Number.isFinite(value) && value >= 0;
    elements.progressBar.classList.toggle("hidden", !known);
    if (known) elements.progressBar.value = Math.min(100, value);
  }

  function updateProgressUI(percent, message, meta = null) {
    const displayMessage = getProgressDisplayMessage(message, meta);

    if (elements.progressStatus) {
      elements.progressStatus.textContent = displayMessage;
    }
    // The bar mirrors the percentage in the text; stages without one show no bar.
    setProgressBar(meta && meta.phase === "transcribing" ? meta.progress : null);
    if (meta && meta.processingMode) {
      state.processingMode = meta.processingMode;
      renderDeviceStatus();
    }

    // Update transcribe button with progress
    const btnText = elements.transcribeBtn.querySelector(".btn-text");
    if (btnText && state.currentJobId && !state.cancelling) {
      if (btnText.textContent !== displayMessage) {
        btnText.textContent = displayMessage;
      }
    }

    // Only log if progress or message actually changed
    if (
      percent !== state.lastProgress.percent ||
      displayMessage !== state.lastProgress.message
    ) {
      logVerbose(displayMessage);
      state.lastProgress.percent = percent;
      state.lastProgress.message = displayMessage;
    }
  }

  // ========================================================================
  // Transcription
  // ========================================================================

  /**
   * Initiates the transcription process for the active Premiere Pro sequence.
   * Exports audio, runs Whisper transcription, and imports result to timeline.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function startTranscription() {
    if (state.operationInProgress || state.currentJobId || state.isExporting || state.controlsDisabled) return;
    if (!state.apiReady || !DirectAPI) {
      log("Plugin not ready", "error");
      setButtonState("disabled", "Plugin not ready");
      return;
    }
    if (!state.startupReady) {
      log("Plugin is still starting. Please wait...", "warning");
      return;
    }
    if (!state.modelReady) {
      log("Download the selected model first.", "warning");
      return;
    }
    const prompt = elements.vocabularyInput.value || "";
    const vocabularyError = renderVocabularySummary();
    if (vocabularyError) {
      elements.vocabularySection.open = true;
      elements.vocabularyInput.focus();
      log(vocabularyError, "error");
      return;
    }

    state.operationInProgress = true;
    state.cancelRequested = false;
    clearNotice();
    state.jobStartedAt = Date.now();
    state.processingMode = "";
    renderDeviceStatus();

    let pendingAudioPath = null;

    try {
      setButtonState("transcribing", "Preparing...");
      if (!state.setupComplete) {
        throw new Error("Setup failed. Cannot transcribe.");
      }

      const sequenceContext = await getActiveSequenceContext();
      if (state.cancelRequested) {
        throw new Error("Transcription cancelled");
      }
      if (!sequenceContext.success || !sequenceContext.sequenceName) {
        throw new Error("No active sequence found. Please open a sequence.");
      }
      if (!sequenceContext.sequenceId) {
        throw new Error("Premiere did not provide a stable sequence ID. Please update Premiere Pro.");
      }
      const sequenceName = sequenceContext.sequenceName;
      state.sequenceRange = sequenceContext.range || null;

      log(`Transcribing: ${sequenceName}`, "info");

      const projectPath = sequenceContext.projectPath;
      if (!projectPath) {
        throw new Error("Please save your project first.");
      }
      renderSequenceInfo(sequenceContext);
      if (hasPreviousCaptions(sequenceContext) && !(await showConfirmDialog(
        "Add Another Caption Track?",
        `"${sequenceName}" already has captions from SubtitlePilot. Transcribing again adds a new caption track; delete the old one in the Timeline if you no longer need it. Continue?`,
      ))) {
        throw new Error("Transcription cancelled");
      }

      state.isExporting = true;
      setButtonState("transcribing", "Exporting Audio...");
      const exportResult = await exportSequenceAudio(
        projectPath,
        sequenceName,
        sequenceContext.sequenceId,
        state.useInOutRange,
        sequenceContext.range,
      );
      state.isExporting = false;
      pendingAudioPath = exportResult && exportResult.audioPath;
      const audioPath =
        typeof exportResult === "string"
          ? exportResult
          : exportResult && exportResult.audioPath;

      if (state.cancelRequested) {
        throw new Error("Transcription cancelled");
      }
      if (!audioPath || !exportResult || typeof exportResult !== "object" || !exportResult.success) {
        throw new Error("Failed to export audio from sequence.");
      }

      logVerbose("Starting transcription after Premiere confirmed the audio export");
      const durations = [exportResult.timelineDurationSeconds, exportResult.wavDurationSeconds]
        .filter((duration) => Number.isFinite(duration) && duration > 0);
      await runTranscription(audioPath, projectPath, sequenceName, prompt, {
        maxSubtitleEndTime: durations.length ? Math.min(...durations) : undefined,
        timelineInPointSeconds: exportResult.timelineInPointSeconds,
      }, {
        ...sequenceContext,
        range: getExportedRange(exportResult, sequenceContext.range),
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (message.toLowerCase().includes("cancelled")) {
        showNotice("Transcription cancelled.", "info");
      } else {
        if (message.toLowerCase().includes("is not downloaded")) {
          state.modelReady = false;
          updateModelAvailabilityUI();
          refreshModelUIs(true);
        }
        log(`Transcription failed: ${message}`, "error");
        showNotice(`Transcription failed. ${describeError(message)}`, "error");
      }
    } finally {
      cleanupTemporaryAudio(pendingAudioPath);
      state.cancelRequested = false;
      state.isExporting = false;
      state.operationInProgress = false;
      state.processingMode = "";
      renderDeviceStatus();
      resetTranscribeUI();
    }
  }

  /**
   * Ensure the premiere.jsx file is loaded
   * This fixes issues where $._PPP_ is undefined on some installations
   */
  let jsxLoadAttempted = false;

  async function ensureJSXLoaded() {
    const csInterface = new CSInterface();
    const extPath = DirectAPI ? DirectAPI.getPaths().pluginDir : "";
    if (!extPath) {
      log("Could not find the extension path", "error");
      return false;
    }

    const path = require("path");
    const jsxPath = path.join(extPath, "host", "jsx", "premiere.jsx");
    const escapedPath = jsxPath.replace(/\\/g, "/");
    const verify = async () => {
      try {
        return (
          (await evalScriptWithTimeout(
            csInterface,
            'typeof $._PPP_ !== "undefined" ? "OK" : "NO"',
          )) === "OK"
        );
      } catch (error) {
        logVerbose(`JSX verification failed: ${error.message}`);
        return false;
      }
    };

    if (jsxLoadAttempted && (await verify())) {
      return true;
    }

    jsxLoadAttempted = true;
    logVerbose("Loading ExtendScript...");
    logVerbose(`JSX path: ${escapedPath}`);
    const loadScript = `
      (function() {
        try {
          $.evalFile(${toJsxString(escapedPath)});
          return typeof $._PPP_ !== 'undefined' ? 'OK' : 'LOADED_BUT_NO_PPP';
        } catch(e) {
          return 'ERROR:' + e.toString();
        }
      })()
    `;

    try {
      const result = await evalScriptWithTimeout(csInterface, loadScript);
      logVerbose(`JSX load result: ${result}`);
      if (result === "OK" || (await verify())) {
        logVerbose("ExtendScript loaded");
        return true;
      }
      if (result && result.startsWith("ERROR:")) {
        log("Script loading failed", "error");
        logVerbose(`JSX error: ${result.substring(6)}`);
      } else if (isEvalScriptFailure(result)) {
        log("Script loading failed", "error");
        logVerbose("Premiere returned an evalScript error");
      } else {
        log("Script loading issue", "warning");
      }
    } catch (error) {
      log("Script loading failed", "error");
      logVerbose(error.message);
    }

    jsxLoadAttempted = false;
    return false;
  }

  async function getActiveSequenceContext() {
    if (!(await ensureJSXLoaded())) {
      throw new Error("Premiere bridge failed to load.");
    }

    const csInterface = new CSInterface();
    const result = await evalScriptWithTimeout(
      csInterface,
      `(typeof $._PPP_ !== 'undefined' && $._PPP_.getActiveSequenceContext) ? $._PPP_.getActiveSequenceContext() : JSON.stringify({ success: false, message: 'Premiere bridge not loaded' })`,
      15000,
    );
    if (isEvalScriptFailure(result)) {
      throw new Error("Premiere bridge failed while reading the active sequence.");
    }

    try {
      return JSON.parse(result || "{}");
    } catch (error) {
      throw new Error("Premiere returned an invalid active sequence context.");
    }
  }

  function formatClock(seconds) {
    if (seconds == null) return "";
    const value = Number(seconds);
    if (!Number.isFinite(value) || value < 0) return "";
    const total = Math.round(value);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
  }

  // Mirrors getExportRangeMetadata so the panel names exactly the range that will be exported.
  function describeRange(range) {
    const info = range || {};
    const full = formatClock(info.fullDurationSeconds);
    const coversAll = info.hasInOut && Number(info.inPointSeconds) <= 0 &&
      info.fullDurationSeconds != null && Number.isFinite(Number(info.fullDurationSeconds)) &&
      Number(info.outPointSeconds) >= Number(info.fullDurationSeconds) - 0.001;
    if (!state.useInOutRange || !info.hasInOut || coversAll) {
      const note = state.useInOutRange && !info.hasInOut ? ", no In/Out set" : "";
      return `Full sequence${full ? ` ${full}` : ""}${note}`;
    }
    return `In/Out ${formatClock(info.inPointSeconds)}–${formatClock(info.outPointSeconds)} (${formatClock(info.durationSeconds)})`;
  }

  function describeJob() {
    const device = { cuda: "GPU", cpu: "CPU" }[state.processingMode] || "";
    const elapsed = state.jobStartedAt ? (Date.now() - state.jobStartedAt) / 1000 : NaN;
    return [device, formatClock(elapsed)].filter(Boolean).join(" · ");
  }

  function renderSequenceInfo(context) {
    state.lastSequenceContext = context;
    if (!context) return;
    const name = context.success && !context.error && context.sequenceName;
    const title = name || (context.error ? "Sequence unavailable" : "No active sequence");
    if (elements.sequenceName.textContent !== title) {
      elements.sequenceName.textContent = title;
      elements.sequenceName.title = title;
    }
    const warning = !name || !context.projectPath;
    const text = context.error ? "Could not read the active sequence from Premiere."
      : !name ? "Open one in the Timeline."
      : !context.projectPath ? "Save the project before transcribing."
      : describeRange(context.range);
    if (elements.sequenceInfo.textContent !== text) elements.sequenceInfo.textContent = text;
    elements.sequenceInfo.classList.toggle("warning", warning);
  }

  let sequenceInfoPending = false;

  // shortcut: CEP has no reliable In/Out change notification; poll until the host exposes one.
  async function pollSequenceInfo() {
    await refreshSequenceInfo();
    setTimeout(pollSequenceInfo, 1000);
  }

  async function refreshSequenceInfo() {
    if (sequenceInfoPending || document.hidden || !state.apiReady || !state.startupReady || state.operationInProgress) return;
    const previousContext = state.lastSequenceContext;
    sequenceInfoPending = true;
    try {
      const context = await getActiveSequenceContext();
      if (!state.operationInProgress && state.lastSequenceContext === previousContext) {
        renderSequenceInfo(context);
      }
    } catch (error) {
      if (!state.operationInProgress && state.lastSequenceContext === previousContext && !previousContext?.error) {
        logVerbose(`Sequence info unavailable: ${error.message}`);
        renderSequenceInfo({ success: false, error: true });
      }
    } finally {
      sequenceInfoPending = false;
    }
  }

  function getOutputLocation(projectPath, sequenceName) {
    const normalizedPath = projectPath.replace(/\\/g, "/");
    const lastSlash = normalizedPath.lastIndexOf("/");
    if (lastSlash <= 0) {
      throw new Error("Invalid Premiere project path. Please save the project first.");
    }
    return {
      outputDir: require("path").join(normalizedPath.substring(0, lastSlash), "SubtitlePilot"),
      outputBaseName: sanitizeFileName(sequenceName).slice(0, 80),
    };
  }

  // Each run adds another caption track, so ask before stacking a second set on the same sequence.
  function hasPreviousCaptions(context) {
    if (state.captionedSequenceIds.has(context.sequenceId)) return true;
    try {
      const { outputDir, outputBaseName } = getOutputLocation(context.projectPath, context.sequenceName);
      const escaped = outputBaseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const previous = new RegExp(`^${escaped}_\\d+\\.srt$`);
      return require("fs").readdirSync(outputDir).some((file) => previous.test(file));
    } catch (error) {
      if (error.code !== "ENOENT") logVerbose(`Previous caption check skipped: ${error.message}`);
      return false;
    }
  }

  function getExportRangeMetadata(sequenceRange, useInOutRange) {
    const range = sequenceRange || {};
    const useRange = Boolean(useInOutRange && range.hasInOut);
    const duration = useRange ? range.durationSeconds : range.fullDurationSeconds;
    return {
      timelineDurationSeconds: Number.isFinite(Number(duration)) ? Number(duration) : null,
      timelineInPointSeconds: useRange ? Number(range.inPointSeconds) || 0 : 0,
      usedInOutRange: useRange,
    };
  }

  function getExportedRange(exportResult, originalRange) {
    const { usedInOutRange, timelineDurationSeconds: duration, timelineInPointSeconds: start } = exportResult;
    if (typeof usedInOutRange !== "boolean" || !Number.isFinite(duration) || duration <= 0) return originalRange;
    if (!usedInOutRange) return { hasInOut: false, fullDurationSeconds: duration };
    if (!Number.isFinite(start) || start < 0) return originalRange;
    return {
      hasInOut: true,
      inPointSeconds: start,
      outPointSeconds: start + duration,
      durationSeconds: duration,
      fullDurationSeconds: originalRange?.fullDurationSeconds,
    };
  }

  async function exportSequenceAudio(projectPath, sequenceName, sequenceId, useInOutRange, sequenceRange) {
    const fallbackMeta = getExportRangeMetadata(sequenceRange, useInOutRange);
    const jsxLoaded = await ensureJSXLoaded();
    if (!jsxLoaded) {
      log("Premiere bridge failed to load", "error");
      return null;
    }
    if (state.cancelRequested) return null;

    let outputWav = null;

    try {
      const csInterface = new CSInterface();
      let assetsDir = "";
      let tempDir = "";

      if (DirectAPI) {
        const paths = DirectAPI.getPaths();
        assetsDir = paths.assetsDir;
        tempDir = paths.tempDir;
      } else {
        log("DirectAPI not available", "error");
        return null;
      }

      const path = require("path");
      const fs = require("fs");
      const presetPath = path.join(assetsDir, "AudioWav.epr");

      if (!fs.existsSync(presetPath)) {
        log("Audio export preset not found", "error");
        logVerbose(`Missing: ${presetPath}`);
        return null;
      }

      const safePresetArg = presetPath.replace(/\\/g, "/");
      const exportToken = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const exportBaseName = sanitizeFileName(sequenceName).slice(0, 80);
      outputWav = path.join(tempDir, `${exportBaseName}_${exportToken}_audio.wav`);
      const markerPath = `${outputWav}.export.json`;
      if (fs.existsSync(outputWav)) fs.unlinkSync(outputWav);

      logVerbose("Exporting audio from sequence...");
      logVerbose(`Using Preset: ${safePresetArg}`);
      logVerbose(`Output: ${outputWav}`);

      const script = `(typeof $._PPP_ !== 'undefined' && $._PPP_.exportSequenceAudio) ? $._PPP_.exportSequenceAudio(${toJsxString(sequenceId)}, ${toJsxString(projectPath)}, ${toJsxString(outputWav)}, ${toJsxString(safePresetArg)}, ${useInOutRange ? "true" : "false"}, ${toJsxString(exportToken)}, ${toJsxString(markerPath)}) : JSON.stringify({ success: false, message: 'Premiere bridge not loaded' })`;
      try {
        const result = await waitForExportCompletion(
          csInterface,
          script,
          markerPath,
          exportToken,
          String(sequenceId),
          outputWav,
          fs,
        );
        return await new Promise((resolve) =>
          handleExportResult(JSON.stringify(result), outputWav, fs, resolve, fallbackMeta),
        );
      } finally {
        removeExportMarker(markerPath, fs);
      }
    } catch (e) {
      log("Export preparation failed", "error");
      logVerbose(e.message);
      return { success: false, audioPath: outputWav };
    }
  }

  function parseExportHostResult(result) {
    if (isEvalScriptFailure(result) || !result) return null;
    try {
      const data = JSON.parse(result);
      return data && typeof data === "object" && typeof data.success === "boolean" ? data : null;
    } catch (e) {
      return null;
    }
  }

  function readExportMarker(markerPath, fs, exportId, sequenceId, outputWav) {
    try {
      if (!fs.existsSync(markerPath)) return null;
      const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
      const path = require("path");
      if (
        marker.exportId !== exportId ||
        marker.sequenceId !== sequenceId ||
        path.resolve(marker.outputPath).toLowerCase() !== path.resolve(outputWav).toLowerCase() ||
        !marker.result ||
        typeof marker.result.success !== "boolean"
      ) return null;
      return marker.result;
    } catch (e) {
      return null;
    }
  }

  function removeExportMarker(markerPath, fs) {
    for (const candidate of [markerPath, `${markerPath}.tmp`]) {
      try {
        if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
      } catch (e) {
        logVerbose(`Could not remove export marker: ${e.message}`);
      }
    }
  }

  function waitForExportCompletion(csInterface, script, markerPath, exportId, sequenceId, outputWav, fs) {
    const startedAt = Date.now();
    let callbackData = null;
    let callbackError = null;
    let callbackErrorLogged = false;
    let lastFileChangeAt = startedAt;
    let lastFileSize = -1;
    let lastFileMtime = -1;
    let stableChecks = 0;
    let wavReadyAt = null;
    let hostWaitWarningShown = false;
    let stallWarningShown = false;

    return new Promise((resolve) => {
      const poll = () => {
        const markerResult = readExportMarker(markerPath, fs, exportId, sequenceId, outputWav);
        if (markerResult) {
          logVerbose(`Premiere export marker received after ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
          resolve(markerResult);
          return;
        }
        if (callbackData) {
          logVerbose(`Premiere export callback received after ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
          resolve(callbackData);
          return;
        }
        if (callbackError && !callbackErrorLogged) {
          callbackErrorLogged = true;
          logVerbose(`Premiere callback was inconclusive; waiting for its completion marker: ${callbackError}`);
        }

        let stats = null;
        try {
          if (fs.existsSync(outputWav)) stats = fs.statSync(outputWav);
        } catch (e) {
          stats = null;
        }
        const now = Date.now();
        if (stats) {
          if (stats.size !== lastFileSize || stats.mtimeMs !== lastFileMtime) {
            lastFileChangeAt = now;
            lastFileSize = stats.size;
            lastFileMtime = stats.mtimeMs;
            stableChecks = 0;
          } else {
            stableChecks++;
          }
          if (!wavReadyAt && stableChecks >= 3 && getReadyFileStats(outputWav, fs)) {
            wavReadyAt = now;
            logVerbose(`WAV became valid and stable after ${((now - startedAt) / 1000).toFixed(1)}s`);
          }
        }

        if (!state.cancelRequested && wavReadyAt && now - wavReadyAt >= EXPORT_HOST_WAIT_WARNING_MS) {
          const label = "WAV ready · waiting for Premiere…";
          const buttonText = elements.transcribeBtn.querySelector(".btn-text");
          if (buttonText) buttonText.textContent = label;
          if (elements.progressStatus) elements.progressStatus.textContent = label;
          if (!hostWaitWarningShown) {
            showNotice("The WAV is ready. SubtitlePilot is waiting for Premiere to confirm the export before transcribing.", "warning");
            hostWaitWarningShown = true;
          }
        }
        if (!state.cancelRequested && !stallWarningShown && now - lastFileChangeAt >= EXPORT_STALL_WARNING_MS) {
          const label = "Premiere is still exporting…";
          const buttonText = elements.transcribeBtn.querySelector(".btn-text");
          if (buttonText) buttonText.textContent = label;
          if (elements.progressStatus) elements.progressStatus.textContent = label;
          showNotice(
            wavReadyAt
              ? "The WAV is ready but Premiere has not confirmed the export. The file is being kept; cancel will stop transcription after Premiere returns."
              : "The audio file has stopped changing and Premiere has not confirmed the export. The file is being kept; cancel will stop transcription after Premiere returns.",
            "warning",
          );
          stallWarningShown = true;
        }
        setTimeout(poll, EXPORT_POLL_INTERVAL_MS);
      };

      try {
        csInterface.evalScript(script, (result) => {
          callbackData = parseExportHostResult(result);
          if (!callbackData) callbackError = isEvalScriptFailure(result) ? String(result) : "unrecognized host result";
        });
      } catch (error) {
        callbackError = error && error.message ? error.message : String(error);
        // evalScript threw before the host call was queued, so there is no export to await.
        resolve({ success: false, message: `Premiere bridge error: ${callbackError}` });
        return;
      }
      poll();
    });
  }
  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(2);
  }

  function getReadyFileStats(filePath, fs, minBytes = 1000) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const stats = fs.statSync(filePath);
      const wavInfo = stats.size > minBytes ? getWavInfo(filePath, fs, stats) : null;
      if (!wavInfo) return null;
      stats.wavDurationSeconds = wavInfo.durationSeconds;
      return stats;
    } catch (e) {
      return null;
    }
  }

  function getWavInfo(filePath, fs, stats) {
    let fd = null;
    try {
      const header = Buffer.alloc(12);
      fd = fs.openSync(filePath, "r");
      if (fs.readSync(fd, header, 0, header.length, 0) !== header.length) {
        return false;
      }
      if (header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WAVE") {
        return false;
      }
      const riffSize = header.readUInt32LE(4);
      if (riffSize !== 0 && riffSize !== 0xffffffff && riffSize + 8 !== stats.size) return false;

      let offset = 12;
      let format = null;
      let dataBytes = 0;
      while (offset + 8 <= stats.size) {
        const chunkHeader = Buffer.alloc(8);
        if (fs.readSync(fd, chunkHeader, 0, 8, offset) !== 8) return false;
        const chunkSize = chunkHeader.readUInt32LE(4);
        const body = offset + 8;
        const available = stats.size - body;
        if (chunkSize !== 0xffffffff && chunkSize > available) return false;
        const size = chunkSize === 0xffffffff ? available : chunkSize;
        const chunkName = chunkHeader.toString("ascii", 0, 4);
        if (chunkName === "fmt ") {
          if (size < 16) return false;
          const fmt = Buffer.alloc(16);
          if (fs.readSync(fd, fmt, 0, 16, body) !== 16) return false;
          format = {
            channels: fmt.readUInt16LE(2),
            sampleRate: fmt.readUInt32LE(4),
            blockAlign: fmt.readUInt16LE(12),
          };
        } else if (chunkName === "data") {
          dataBytes = size;
        }
        if (chunkSize === 0xffffffff) break;
        offset = body + size + (size % 2);
        if (format && dataBytes) break;
      }
      if (!(format && format.channels && format.sampleRate && format.blockAlign && dataBytes >= format.blockAlign)) {
        return null;
      }
      return { durationSeconds: dataBytes / (format.blockAlign * format.sampleRate) };
    } catch (e) {
      return false;
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch (e) { /* best effort */ }
      }
    }
  }

  function waitForFileReady(filePath, fs, timeoutMs = 1000, intervalMs = 250) {
    const startedAt = Date.now();
    let lastSize = -1;
    let stableChecks = 0;

    return new Promise((resolve) => {
      const check = () => {
        if (state.cancelRequested) {
          resolve(null);
          return;
        }
        const stats = getReadyFileStats(filePath, fs);
        if (stats) {
          if (stats.size === lastSize) {
            stableChecks++;
          } else {
            stableChecks = 0;
            lastSize = stats.size;
          }

           if (stableChecks >= 3) {
            resolve(stats);
            return;
          }
        }

        if (Date.now() - startedAt >= timeoutMs) {
          resolve(null);
          return;
        }

        setTimeout(check, intervalMs);
      };

      check();
    });
  }

  function handleExportResult(result, outputWav, fs, resolve, fallbackMeta = {}) {
    // Helper to check if file actually exists (export might succeed even if script returns error)
    const resolveIfReady = (stats, data = null) => {
      if (!stats) return false;
      logVerbose(`Export file found: ${formatMB(stats.size)}MB`);
      const metadata = data || fallbackMeta;
      const timelineDurationSeconds =
        metadata && Number.isFinite(Number(metadata.timelineDurationSeconds))
          ? Number(metadata.timelineDurationSeconds)
          : null;
      const timelineInPointSeconds =
        metadata && Number.isFinite(Number(metadata.timelineInPointSeconds))
          ? Number(metadata.timelineInPointSeconds)
          : 0;
      if (timelineDurationSeconds) {
        logVerbose(
          `Timeline duration: ${timelineDurationSeconds.toFixed(3)}s`,
        );
      }
      if (timelineInPointSeconds) {
        logVerbose(`Timeline in point: ${timelineInPointSeconds.toFixed(3)}s`);
      }
      if (timelineDurationSeconds && Number.isFinite(stats.wavDurationSeconds)) {
        const difference = Math.abs(stats.wavDurationSeconds - timelineDurationSeconds);
        if (difference > 0.25) {
          logVerbose(`WAV duration mismatch: expected ${timelineDurationSeconds.toFixed(3)}s, received ${stats.wavDurationSeconds.toFixed(3)}s`);
          return false;
        }
      }
      resolve({
        success: true,
        audioPath: outputWav,
        timelineDurationSeconds,
        wavDurationSeconds: stats.wavDurationSeconds,
        timelineInPointSeconds,
        usedInOutRange: !!(metadata && metadata.usedInOutRange),
      });
      return true;
    };

    // First check: EvalScript error but file might exist
    if (isEvalScriptFailure(result) || !result) {
      logVerbose("Script returned error, checking if file exists anyway...");
      waitForFileReady(outputWav, fs, EXPORT_FILE_READY_TIMEOUT_MS).then((stats) => {
        if (resolveIfReady(stats, fallbackMeta)) {
          logVerbose("Export succeeded despite script error");
        } else {
          if (!state.cancelRequested) log("Audio export failed", "error");
          resolve({ success: false, audioPath: outputWav });
        }
      });
      return;
    }

    try {
      const data = JSON.parse(result);
      if (data.debug && data.debug.length > 0) {
        logVerbose(`Export debug: ${data.debug.join(" | ")}`);
      }
      if (data.success) {
        // A completed direct export needs validation, not another stability window.
        if (!state.cancelRequested && resolveIfReady(getReadyFileStats(outputWav, fs), data)) return;
        waitForFileReady(outputWav, fs, EXPORT_FILE_READY_TIMEOUT_MS).then((stats) => {
          if (resolveIfReady(stats, data)) {
            return;
          } else {
            if (!state.cancelRequested) log("Export file not created", "error");
            resolve({ success: false, audioPath: outputWav });
          }
        });
      } else {
        if (!state.cancelRequested) log("Audio export failed", "error");
        logVerbose(`Reason: ${data.message}`);
        if (data.debug) {
          logVerbose(`Debug info: ${data.debug.join(" | ")}`);
        }
        resolve({ success: false, audioPath: outputWav });
      }
    } catch (e) {
      // JSON parse error, but maybe file exists
      logVerbose(`Script result parse error: ${e.message}`);
      waitForFileReady(outputWav, fs, EXPORT_FILE_READY_TIMEOUT_MS).then((stats) => {
        if (resolveIfReady(stats, fallbackMeta)) {
          logVerbose("File exists despite parse error");
        } else {
          if (!state.cancelRequested) log("Audio export failed", "error");
          logVerbose(`Raw result: ${result}`);
          resolve({ success: false, audioPath: outputWav });
        }
      });
    }
  }

  async function runTranscription(
    audioPath,
    projectPath,
    sequenceName,
    prompt,
    exportMeta = {},
    sequenceContext = null,
  ) {
    const path = require("path");
    const fs = require("fs");
    const reservationToken = require("crypto").randomBytes(16).toString("hex");
    let outputLockPath = null;

    try {
      // Update UI - show Transcribing state
      setButtonState("transcribing");
      state.lastProgress = { percent: -1, message: "" };

      const { outputDir, outputBaseName } = getOutputLocation(projectPath, sequenceName);

      let outputPath;
      if (state.saveSrtEnabled) {
        fs.mkdirSync(outputDir, { recursive: true });
        for (let version = 1; ; version++) {
          outputPath = path.join(outputDir, `${outputBaseName}_${version}.srt`);
          if (fs.existsSync(outputPath)) continue;
          const lockPath = `${outputPath}.lock`;
          try {
            fs.writeFileSync(lockPath, reservationToken, { flag: "wx" });
          } catch (error) {
            if (error.code === "EEXIST") continue;
            throw error;
          }
          outputLockPath = lockPath;
          // Recheck after claiming; never overwrite an output that appeared meanwhile.
          if (!fs.existsSync(outputPath)) break;
          releaseSrtReservation(outputLockPath, reservationToken);
          outputLockPath = null;
        }
      } else {
        // Keep SRT file off: nothing is written next to the project unless the import fails.
        const tempDir = DirectAPI.getPaths().tempDir;
        fs.mkdirSync(tempDir, { recursive: true });
        outputPath = path.join(tempDir, `${outputBaseName}_${reservationToken.slice(0, 12)}.srt`);
      }

      state.currentJobId = "active";

      const result = await DirectAPI.transcribe(
        {
           audioPath: audioPath,
          outputPath: outputPath,
          model: state.selectedModel,
          language: state.selectedLanguage,
          // 'auto' means let the system decide (prefer GPU if available)
          // 'gpu' means force GPU, 'cpu' means force CPU
          useGpu: getEffectiveDevice() !== "cpu",
          ...getLayoutOptionsFromUI(),
          prompt,
          maxSubtitleEndTime: Number.isFinite(
            Number(exportMeta.maxSubtitleEndTime),
          ) && Number(exportMeta.maxSubtitleEndTime) > 0
            ? Number(exportMeta.maxSubtitleEndTime)
            : undefined,
        },
        (percent, message, meta) => updateProgressUI(percent, message, meta),
        (message) => logVerbose(message),
      );

      if (state.cancelRequested && result.subtitleCount === 0) throw new Error("Transcription cancelled");
      await handleTranscriptionComplete(result, exportMeta, sequenceContext);
    } finally {
      // Clean up temp audio file
      try {
        cleanupTemporaryAudio(audioPath);
      } catch (e) {
        logVerbose(`Could not delete temp audio: ${e.message}`);
      }
      releaseSrtReservation(outputLockPath, reservationToken);

      resetTranscribeUI();
    }
  }

  function releaseSrtReservation(lockPath, token) {
    if (!lockPath) return;
    try {
      const fs = require("fs");
      if (fs.readFileSync(lockPath, "utf8") === token) fs.unlinkSync(lockPath);
    } catch (error) {
      if (error.code !== "ENOENT") {
        log("Could not release SRT reservation", "warning");
        logVerbose(error.message);
      }
    }
  }

  async function handleTranscriptionComplete(result, exportMeta = {}, sequenceContext = null) {
    function retentionNote(srtPath) {
      return isInTempDir(srtPath) && require("fs").existsSync(srtPath)
        ? " The temporary SRT is kept for up to 7 days." : "";
    }

    state.modelReady = true;
    state.startupFailed = false;
    updateModelAvailabilityUI();
    updateModelDropdownIcons(null, "", true); // Update icons to show downloaded status
    if (result.subtitleCount === 0) {
      showNotice("No captions detected. Check the sequence audio and selected range.", "info");
      return;
    }
    if (state.cancelRequested) {
      let srtPath = result.srtPath;
      if (!state.saveSrtEnabled) srtPath = rescueSrt(srtPath, sequenceContext);
      const showFile = require("fs").existsSync(srtPath)
        ? { label: isInTempDir(srtPath) ? "Show temporary SRT (7 days)" : "Show SRT", run: () => revealFile(srtPath) }
        : null;
      showNotice(`Transcription cancelled before captions were added.${retentionNote(srtPath)}`, "info", showFile, Boolean(showFile));
      return;
    }
    log(
      `Done! Created ${result.subtitleCount} subtitles`,
      "success",
    );
    logVerbose(`SRT: ${result.srtPath}`);

    // Auto-import to timeline
    const saveSrtEnabled = state.saveSrtEnabled;
    state.importingCaptions = true;
    elements.cancelBtn.classList.add("hidden");
    setProgressBar(null);
    const importLabel = "Adding captions to timeline…";
    const btnText = elements.transcribeBtn.querySelector(".btn-text");
    if (btnText) btnText.textContent = importLabel;
    if (elements.progressStatus) elements.progressStatus.textContent = importLabel;
    let importResult;
    try {
      importResult = await importSrtToTimeline(
        result.srtPath,
        saveSrtEnabled,
        exportMeta.timelineInPointSeconds,
        sequenceContext,
      );
    } finally {
      state.importingCaptions = false;
    }

    let srtPath = result.srtPath;
    const onTimeline = Boolean(importResult && importResult.success && importResult.mode === "track");
    if (!saveSrtEnabled) {
      if (onTimeline && importResult.cleanupResult === "removed") {
        cleanupTemporarySrt(srtPath);
      } else if (!onTimeline) {
        // Captions did not reach the timeline, so the user still needs the file to import it.
        srtPath = rescueSrt(srtPath, sequenceContext);
        logVerbose("SRT kept because captions were not added to the timeline");
      }
    }

    const captions = `${result.subtitleCount} caption${result.subtitleCount === 1 ? "" : "s"}`;
    const detectedLanguage = state.selectedLanguage === "auto" && result.detectedLanguage
      ? findDropdownOption(elements.languageOptions, result.detectedLanguage)?.textContent.trim() || result.detectedLanguage
      : "";
    const details = [describeRange(sequenceContext && sequenceContext.range), detectedLanguage, describeJob()]
      .filter(Boolean)
      .join(" · ");
    const showFile = require("fs").existsSync(srtPath) && !isInTempDir(srtPath)
      ? { label: "Show SRT", run: () => revealFile(srtPath) }
      : require("fs").existsSync(srtPath)
        ? { label: "Show temporary SRT (7 days)", run: () => revealFile(srtPath) }
        : null;
    if (onTimeline) {
      if (sequenceContext && sequenceContext.sequenceId) {
        state.captionedSequenceIds.add(sequenceContext.sequenceId);
      }
      showNotice(`Done: ${captions} added to the timeline (${details}).`, "success", showFile);
    } else if (importResult && importResult.success) {
      showNotice(
        `${captions} created and imported to the Project panel, but not added to the timeline. Drag the SRT item onto the sequence to add it.${retentionNote(srtPath)}`,
        "warning",
        showFile,
        true,
      );
    } else {
      showNotice(
        `${captions} created, but Premiere could not import them. Import the SRT manually with File > Import.${retentionNote(srtPath)}`,
        "warning",
        showFile,
        true,
      );
    }
  }

  function isInTempDir(filePath) {
    const path = require("path");
    const same = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
    return same(path.dirname(path.resolve(filePath)), path.resolve(DirectAPI.getPaths().tempDir));
  }

  // With Keep SRT file off the SRT is written to the plugin temp folder; when the captions did not reach
  // the timeline, copy it next to the project like a kept SRT so it can be imported by hand.
  function rescueSrt(srtPath, sequenceContext) {
    if (!isInTempDir(srtPath) || !sequenceContext || !sequenceContext.projectPath) return srtPath;
    const fs = require("fs");
    const path = require("path");
    try {
      const { outputDir, outputBaseName } = getOutputLocation(sequenceContext.projectPath, sequenceContext.sequenceName);
      fs.mkdirSync(outputDir, { recursive: true });
      for (let version = 1; ; version++) {
        const target = path.join(outputDir, `${outputBaseName}_${version}.srt`);
        if (fs.existsSync(`${target}.lock`)) continue;
        try {
          fs.copyFileSync(srtPath, target, fs.constants.COPYFILE_EXCL);
          return target;
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
    } catch (error) {
      log(`Could not copy the SRT next to the project: ${error.message}`, "warning");
      return srtPath;
    }
  }

  // Captions are built from the imported SRT. With Keep SRT file off, park the file in the plugin temp
  // folder for a week instead of deleting it, so it can still be relinked if Premiere asks for it.
  function cleanupTemporarySrt(srtPath) {
    if (!srtPath) return;
    try {
      const fs = require("fs");
      const path = require("path");
      if (!fs.existsSync(srtPath) || isInTempDir(srtPath)) return;
      const parked = path.join(DirectAPI.getPaths().tempDir, `${Date.now()}_${path.basename(srtPath)}`);
      try {
        fs.renameSync(srtPath, parked);
      } catch (error) {
        if (error.code !== "EXDEV") throw error;
        fs.copyFileSync(srtPath, parked);
        fs.unlinkSync(srtPath);
      }
      logVerbose(`SRT moved to ${parked} (Keep SRT file off)`);
    } catch (error) {
      log("Could not remove temporary SRT", "warning");
      logVerbose(error.message);
    }
  }

  function cleanupTemporaryAudio(audioPath) {
    if (!audioPath) return;
    try {
      const fs = require("fs");
      if (fs.existsSync(audioPath)) {
        fs.unlinkSync(audioPath);
        logVerbose("Temp audio file cleaned up");
      }
    } catch (e) {
      logVerbose(`Could not delete temp audio: ${e.message}`);
    }
  }

  function showCancelling() {
    state.cancelling = true;
    elements.cancelBtn.disabled = true;
    elements.cancelBtn.textContent = "Cancelling…";
    const btnText = elements.transcribeBtn.querySelector(".btn-text");
    if (btnText) btnText.textContent = "Cancelling…";
    if (elements.progressStatus) elements.progressStatus.textContent = "Cancelling…";
  }

  function cancelTranscription() {
    if (state.importingCaptions) return;
    if (state.downloadingModel) {
      const modelKey = state.downloadingModel;
      showCancelling();
      Promise.resolve()
        .then(() => DirectAPI.cancelModelDownload(modelKey))
        .catch((error) => logVerbose(`Cancel signal failed: ${error.message}`));
      return;
    }
    if (state.operationInProgress || state.isExporting || state.currentJobId) showCancelling();
    try {
      state.cancelRequested = true;
      if (DirectAPI) {
        DirectAPI.cancelTranscription();
      }

      if (state.currentJobId) {
        log("Transcription cancelled", "warning");
      } else if (state.isExporting) {
        log("Export cancellation requested; waiting for Premiere to finish safely", "warning");
      } else if (state.operationInProgress) {
        log("Cancellation requested; waiting for preparation to finish", "warning");
      }
    } catch (error) {
      log("Cancel failed", "error");
      logVerbose(error.message);
    }
    if (!state.operationInProgress && !state.isExporting && !state.currentJobId) resetTranscribeUI();
  }

  function resetTranscribeUI() {
    state.currentJobId = null;
    if (state.operationInProgress) return;
    setButtonState(
      state.apiReady && state.setupComplete && state.startupReady
        ? "ready"
        : "disabled",
      state.setupComplete ? null : "Setup required",
    );
  }

  // ========================================================================
  // ========================================================================
  // SRT Import to Timeline
  // ========================================================================

  async function importSrtToTimeline(srtPath, saveSrtEnabled, startTimeSeconds = 0, sequenceContext = null) {
    const csInterface = new CSInterface();
    const escapedPath = srtPath.replace(/\\/g, "/");
    const keepInBin = !!saveSrtEnabled;
    const safeStart = Number.isFinite(Number(startTimeSeconds))
      ? Number(startTimeSeconds)
      : 0;
    const expectedSequenceId = sequenceContext && sequenceContext.sequenceId ? sequenceContext.sequenceId : "";
    const expectedProjectPath = sequenceContext && sequenceContext.projectPath ? sequenceContext.projectPath : "";
    const script = `(typeof $._PPP_ !== 'undefined' && $._PPP_.importSrtToTimeline) ? $._PPP_.importSrtToTimeline(${toJsxString(escapedPath)}, ${keepInBin ? "true" : "false"}, ${safeStart}, ${toJsxString(expectedSequenceId)}, ${toJsxString(expectedProjectPath)}) : JSON.stringify({ success: false, message: 'Premiere bridge not loaded' })`;

    let result;
    try {
      result = await evalScriptWithTimeout(csInterface, script, EXPORT_EVAL_TIMEOUT_MS);
    } catch (error) {
      log("Caption import bridge failed", "warning");
      logVerbose(error.message);
      return { success: false, mode: "unknown", result: "EvalScript error." };
    }

    if (isEvalScriptFailure(result)) {
      log("Caption import bridge failed", "warning");
      logVerbose(`Import result: ${result}`);
      return { success: false, mode: "unknown", result };
    }

    let data;
    try {
      data = JSON.parse(result || "{}");
    } catch (e) {
      logVerbose(`Import result parse error: ${e.message}`);
      logVerbose(`Import result: ${result}`);
      return { success: false, mode: "unknown", result };
    }

    if (data.success && data.mode === "track") {
      log("Captions added to timeline!", "success");
      if (!saveSrtEnabled && data.cleanupResult && data.cleanupResult !== "removed") {
        log("Captions added, but the temporary SRT bin could not be removed.", "warning");
        logVerbose(`Premiere bin cleanup: ${data.cleanupResult}`);
      }
      return data;
    }
    if (data.success && data.mode === "bin") {
      const fallbackMessage = saveSrtEnabled
        ? "SRT imported to SubtitlePilot bin. Could not auto-add to timeline."
        : "SRT imported to Project panel for caption creation, but could not auto-add to timeline.";
      log(fallbackMessage, "info");
      return data;
    }

    log(
      "Import failed. SRT file was created but not added automatically.",
      "warning",
    );
    logVerbose(`Import detail: ${data.message || result}`);
    if (data.debug && data.debug.length) {
      logVerbose(`Import debug: ${data.debug.join(" | ")}`);
    }
    return { success: false, mode: "error", result, ...data };
  }
  // ========================================================================
  // Settings & Cleanup
  // ========================================================================

  function getModalFocusable(modal) {
    return Array.from(
      modal.querySelectorAll(
        'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => {
      if (element.closest(".hidden")) return false;
      const closed = element.closest("details:not([open])");
      return !closed || element === closed.querySelector("summary");
    });
  }

  function trapModalFocus(modal, event) {
    const focusable = getModalFocusable(modal);
    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openSettings() {
    settingsReturnFocus = document.activeElement;
    elements.settingsModal.classList.remove("hidden");
    elements.settingsModal.setAttribute("aria-hidden", "false");
    elements.settingsBtn.setAttribute("aria-expanded", "true");
    refreshModelUIs();
    updateModelsDirUI();
    elements.closeModalBtn.focus();
  }

  function closeSettings() {
    const wasOpen = !elements.settingsModal.classList.contains("hidden");
    elements.settingsModal.classList.add("hidden");
    elements.settingsModal.setAttribute("aria-hidden", "true");
    elements.settingsSaveStatus.textContent = "";
    elements.settingsBtn.setAttribute("aria-expanded", "false");
    elements.uninstallStatus.classList.add("hidden");
    resetDiagnosticsUI();
    if (wasOpen) {
      const returnFocus = settingsReturnFocus || elements.settingsBtn;
      settingsReturnFocus = null;
      returnFocus.focus();
    }
  }

  function resetDiagnosticsUI() {
    if (elements.diagnosticsSummary) {
      elements.diagnosticsSummary.className = "diagnostics-summary hidden";
      elements.diagnosticsSummary.innerHTML = "";
    }
    if (elements.diagnosticsList) {
      elements.diagnosticsList.className = "diagnostics-list hidden";
      elements.diagnosticsList.innerHTML = "";
    }
  }

  function renderDiagnostics(result) {
    if (!elements.diagnosticsSummary || !elements.diagnosticsList) return;

    const summary = result.summary || { ok: 0, warning: 0, error: 0, total: 0 };
    const status = result.status || "warning";
    const checks = result.checks || [];
    const visibleChecks =
      status === "ok"
        ? []
        : checks.filter((check) => check.status !== "ok");
    const title =
      status === "ok"
        ? "Ready to transcribe"
        : status === "error"
          ? "Needs attention"
          : "Usable with notes";

    elements.diagnosticsSummary.className = `diagnostics-summary ${status}`;
    elements.diagnosticsSummary.innerHTML = "";

    const summaryHeader = document.createElement("div");
    summaryHeader.className = "diagnostics-summary-header";

    const summaryTitle = document.createElement("div");
    summaryTitle.className = "diagnostics-summary-title";
    summaryTitle.textContent = title;

    const summaryMeta = document.createElement("div");
    summaryMeta.className = "diagnostics-summary-meta";
    summaryMeta.textContent =
      status === "ok"
        ? `${summary.ok} checks passed`
        : `${visibleChecks.length} item${visibleChecks.length === 1 ? "" : "s"} to review`;

    summaryHeader.appendChild(summaryTitle);
    summaryHeader.appendChild(summaryMeta);

    const summaryChips = document.createElement("div");
    summaryChips.className = "diagnostics-chips";

    [
      { key: "ok", label: "OK", value: summary.ok },
      { key: "warning", label: "Warn", value: summary.warning },
      { key: "error", label: "Error", value: summary.error },
    ].forEach((chip) => {
      const chipEl = document.createElement("span");
      chipEl.className = `diagnostics-chip ${chip.key}`;
      chipEl.textContent = `${chip.value} ${chip.label}`;
      summaryChips.appendChild(chipEl);
    });

    elements.diagnosticsSummary.appendChild(summaryHeader);
    elements.diagnosticsSummary.appendChild(summaryChips);
    elements.diagnosticsSummary.classList.remove("hidden");

    while (elements.diagnosticsList.firstChild) {
      elements.diagnosticsList.removeChild(elements.diagnosticsList.firstChild);
    }

    if (visibleChecks.length === 0) {
      elements.diagnosticsList.classList.add("hidden");
      return;
    }

    const frag = document.createDocumentFragment();
    visibleChecks.forEach((check) => {
      const item = document.createElement("div");
      item.className = "diagnostic-item";

      const badge = document.createElement("span");
      badge.className = `diagnostic-badge ${check.status || "warning"}`;
      badge.textContent = check.status || "warn";

      const content = document.createElement("div");
      content.className = "diagnostic-content";

      const label = document.createElement("div");
      label.className = "diagnostic-label";
      label.textContent = check.label || "Check";

      const message = document.createElement("div");
      message.className = "diagnostic-message";
      message.textContent = check.message || "";

      content.appendChild(label);
      content.appendChild(message);

      if (check.detail) {
        const detail = document.createElement("div");
        detail.className = "diagnostic-detail";
        detail.textContent = check.detail;
        content.appendChild(detail);
      }

      item.appendChild(badge);
      item.appendChild(content);
      frag.appendChild(item);
    });

    elements.diagnosticsList.appendChild(frag);
    elements.diagnosticsList.classList.remove("hidden");
  }

  async function runDiagnostics() {
    if (!DirectAPI || !DirectAPI.runDiagnostics) {
      log("Diagnostics unavailable", "error");
      return;
    }

    const button = elements.runDiagnosticsBtn;
    if (button) {
      button.disabled = true;
      button.textContent = "Checking...";
    }

    try {
      const result = await Promise.resolve(DirectAPI.runDiagnostics());
      renderDiagnostics(result);

      if (result.status === "error") {
        log("Diagnostics found setup errors", "error");
      } else if (result.status === "warning") {
        log("Diagnostics completed with warnings", "warning");
      } else {
        log("Diagnostics passed", "success");
      }
    } catch (error) {
      log("Diagnostics failed", "error");
      logVerbose(error.message);
      renderDiagnostics({
        status: "error",
        summary: { ok: 0, warning: 0, error: 1, total: 1 },
        checks: [
          {
            status: "error",
            label: "Diagnostics",
            message: "Could not complete setup check",
            detail: error.message,
          },
        ],
      });
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Check Setup";
      }
    }
  }

  /**
   * Refresh the downloaded models list in settings
   */
  function showModelsListMessage(message) {
    while (elements.modelsList.firstChild) {
      elements.modelsList.removeChild(elements.modelsList.firstChild);
    }
    const note = document.createElement("div");
    note.className = "models-loading";
    note.textContent = message;
    elements.modelsList.appendChild(note);
    elements.modelsTotalSize.textContent = "";
    elements.deleteModelsBtn.disabled = true;
  }

  function refreshModelsList(models, signature, force = false, readError = null) {
    if (!elements.modelsList) return;
    if (!DirectAPI) {
      showModelsListMessage(`Model storage unavailable. ${apiLoadError || "The plugin library did not load."}`);
      return;
    }

    try {
      if (!force && signature === modelListSignature) {
        return;
      }
      modelListSignature = signature;

      if (readError) {
        showModelsListMessage(`Could not read the models folder: ${readError.message}`);
        return;
      }
      if (models.length === 0) {
        showModelsListMessage("No models downloaded yet. Download one from the Model list.");
        return;
      }

      // Calculate total size
      const totalMB = models.reduce((sum, m) => sum + m.sizeMB, 0);
      const totalStr =
        totalMB >= 1024
          ? `${(totalMB / 1024).toFixed(1)} GB total`
          : `${totalMB} MB total`;
      elements.modelsTotalSize.textContent = totalStr;
      elements.deleteModelsBtn.disabled = state.controlsDisabled || state.operationInProgress;

      // Build model list DOM (safe)
      while (elements.modelsList.firstChild) {
        elements.modelsList.removeChild(elements.modelsList.firstChild);
      }
      const frag = document.createDocumentFragment();
      for (const model of models) {
        const sizeStr =
          model.sizeMB >= 1024
            ? `${(model.sizeMB / 1024).toFixed(1)} GB`
            : `${model.sizeMB} MB`;

        const item = document.createElement("div");
        item.className = "model-item";
        item.dataset.modelKey = model.key;

        const info = document.createElement("div");
        info.className = "model-info";

        const details = document.createElement("div");
        details.className = "model-details";

        const nameSpan = document.createElement("span");
        nameSpan.className = "model-name";
        nameSpan.textContent = model.name;

        const sizeSpan = document.createElement("span");
        sizeSpan.className = "model-size";
        sizeSpan.textContent = sizeStr;

        details.appendChild(nameSpan);
        details.appendChild(sizeSpan);
        info.appendChild(details);

        const btn = document.createElement("button");
        btn.className = "model-delete-btn";
        btn.dataset.modelKey = model.key;
        btn.title = `Delete ${model.name} model`;
        btn.setAttribute("aria-label", btn.title);
        btn.disabled = state.controlsDisabled || state.operationInProgress;

        const img = document.createElement("img");
        img.src = "assets/trash.svg";
        img.alt = "";
        img.className = "delete-icon";

        btn.appendChild(img);
        item.appendChild(info);
        item.appendChild(btn);
        frag.appendChild(item);
      }
      elements.modelsList.appendChild(frag);

      // Attach delete event listeners
      const deleteButtons =
        elements.modelsList.querySelectorAll(".model-delete-btn");
      deleteButtons.forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const modelKey = btn.dataset.modelKey;
          deleteIndividualModel(modelKey, btn);
        });
      });
    } catch (error) {
      logVerbose(`Error refreshing models list: ${error.message}`);
      showModelsListMessage(`Could not show downloaded models: ${error.message}`);
    }
  }

  /**
   * Delete a specific model
   */
  async function deleteIndividualModel(modelKey, buttonElement) {
    if (state.operationInProgress || state.controlsDisabled) return;
    const modelItem = buttonElement.closest(".model-item");
    const modelName = modelItem.querySelector(".model-name").textContent;

    const confirmed = await showConfirmDialog(
      `Delete ${modelName} Model`,
      `This will delete the ${modelName} model (${modelItem.querySelector(".model-size").textContent}). You can download it again from the Model list. Continue?`,
    );

    if (!confirmed || state.operationInProgress || state.controlsDisabled) return;

    state.operationInProgress = true;

    try {
      setButtonState("disabled", "Deleting Model...");
      // Show loading state (CSS handles hiding icon and showing spinner)
      buttonElement.classList.add("deleting");

      if (DirectAPI) {
        const result = await DirectAPI.deleteModel(modelKey);
        if (!result || !result.success) {
          throw new Error(result && result.message ? result.message : "Model is busy or not found");
        }
      }

      if (modelKey === state.selectedModel) {
        state.modelReady = false;
        updateModelAvailabilityUI();
      }

      // Animate removal
      modelItem.style.transition = "opacity 0.3s, transform 0.3s";
      modelItem.style.opacity = "0";
      modelItem.style.transform = "translateX(20px)";

      setTimeout(() => {
        refreshModelUIs(true);
        log(`${modelName} model deleted`, "success");
      }, 300);
    } catch (error) {
      buttonElement.classList.remove("deleting");
      log(`Failed to delete ${modelName} model`, "error");
      logVerbose(error.message);
    } finally {
      state.operationInProgress = false;
      resetTranscribeUI();
    }
  }

  const ICONS = {
    check: '<img src="assets/check.svg" class="icon-svg" alt="">',
    download: '<img src="assets/download.svg" class="icon-svg" alt="">',
  };

  // Cache model UI signatures to avoid unnecessary DOM rebuilds.
  let modelListSignature = "";
  let modelDropdownSignature = "";

  function readDownloadedModels() {
    if (!DirectAPI) return [];
    const models = DirectAPI.getDownloadedModels();
    return Array.isArray(models) ? models : [];
  }

  function getDownloadedModelsSnapshot() {
    try {
      return readDownloadedModels();
    } catch (e) {
      logVerbose("Failed to read downloaded models: " + e.message);
      return [];
    }
  }

  function buildModelListSignature(models) {
    return models
      .map((m) => `${m.key}:${m.sizeBytes || m.sizeMB || 0}`)
      .sort()
      .join("|");
  }

  function buildModelDropdownSignature(models) {
    return models
      .map((m) => m.key)
      .sort()
      .join("|");
  }

  function refreshModelUIs(force = false) {
    let models = [];
    let readError = null;
    try {
      models = readDownloadedModels();
    } catch (error) {
      readError = error;
      logVerbose("Failed to read downloaded models: " + error.message);
    }
    const listSig = readError ? `error:${readError.message}` : buildModelListSignature(models);
    refreshModelsList(models, listSig, force, readError);
    updateModelDropdownIcons(models, buildModelDropdownSignature(models), force);
  }

  /**
   * Download a specific model manually. The footer Cancel button cancels it (see cancelTranscription).
   */
  async function downloadSpecificModel(modelKey, fromRow = false) {
    if (state.operationInProgress || state.controlsDisabled || state.downloadingModel) return;
    const label = getModelLabel(modelKey);

    state.downloadingModel = modelKey;
    clearNotice();
    setButtonState("transcribing", "Downloading Model: 0%");
    setProgressBar(0);
    log(`Downloading ${modelKey} model...`, "info");

    try {
      await DirectAPI.downloadModel(modelKey, (percent) => {
        setButtonState("transcribing", `Downloading Model: ${percent}%`);
        setProgressBar(percent);
      });

      if (modelKey === state.selectedModel) {
        state.modelReady = true;
        state.startupFailed = false;
        updateModelAvailabilityUI();
      }
      log(`${modelKey} model downloaded successfully!`, "success");
      showNotice(`${label} model downloaded.`, "success");
    } catch (error) {
      if (
        (error.message && error.message.includes("cancelled")) ||
        error.code === "ABORT_ERR"
      ) {
        log("Download cancelled by user", "info");
        showNotice(`${label} model download cancelled.`, "info");
      } else {
        log(`Failed to download model: ${error.message}`, "error");
        showNotice(`${label} model download failed: ${error.message}`, "error");
      }
    } finally {
      const restoreFocus = fromRow && document.activeElement === elements.cancelBtn;
      state.downloadingModel = null;
      setButtonState("ready");
      refreshModelUIs(true);
      if (restoreFocus) elements.modelSelected.focus();
    }
  }

  /**
   * Update model dropdown icons to reflect download status
   */
  function updateModelDropdownIcons(
    modelsArg = null,
    signatureArg = "",
    force = false,
  ) {
    if (!DirectAPI || !elements.modelOptions) return;

    try {
      const models = modelsArg || getDownloadedModelsSnapshot();
      const signature = signatureArg || buildModelDropdownSignature(models);
      if (!force && signature === modelDropdownSignature) {
        return;
      }
      modelDropdownSignature = signature;
      const downloadedKeys = new Set(models.map((m) => m.key));
      if (state.selectedModel && !state.modelReady) {
        downloadedKeys.delete(state.selectedModel);
      }

      const options =
        elements.modelOptions.querySelectorAll(".dropdown-option");
      options.forEach((option) => {
        const value = option.dataset.value;
        const name = option.querySelector(".option-name")?.textContent || value;
        const downloaded = downloadedKeys.has(value);

        const row = option.parentElement;
        option.querySelectorAll(".option-status").forEach((el) => el.remove());
        row.querySelectorAll(".option-btn").forEach((el) => el.remove());
        const status = document.createElement("span");
        status.className = "option-status sr-only";
        status.textContent = downloaded ? ", downloaded" : ", not downloaded";
        option.appendChild(status);

        if (downloaded) {
          const indicator = document.createElement("span");
          indicator.className = "option-btn downloaded";
          indicator.innerHTML = ICONS.check;
          indicator.title = "Downloaded";
          indicator.setAttribute("aria-hidden", "true");
          row.appendChild(indicator);
        } else {
          const downloadBtn = document.createElement("button");
          downloadBtn.type = "button";
          downloadBtn.className = "option-btn download";
          downloadBtn.innerHTML = ICONS.download;
          downloadBtn.title = `Download ${name} model`;
          downloadBtn.setAttribute("aria-label", downloadBtn.title);
          downloadBtn.onclick = () => {
            const download = downloadSpecificModel(value, true);
            if (state.downloadingModel === value && !elements.cancelBtn.classList.contains("hidden")) {
              elements.cancelBtn.focus();
            }
            return download;
          };
          row.appendChild(downloadBtn);
        }
      });
    } catch (error) {
      logVerbose("Error updating model dropdown icons: " + error.message);
    }
  }

  /**
   * Displays a confirmation dialog and returns user's choice.
   * Creates a modal with OK/Cancel buttons and waits for user interaction.
   *
   * @param {string} title - Dialog title text
   * @param {string} message - Dialog message/body text
   * @returns {Promise<boolean>} Resolves to true if OK clicked, false if Cancel
   * @example
   * const confirmed = await showConfirmDialog('Delete All', 'Are you sure?');
   * if (confirmed) { deleteAll(); }
   */
  function showConfirmDialog(title, message) {
    if (activeConfirmCancel) activeConfirmCancel();

    return new Promise((resolve) => {
      const previousFocus = document.activeElement;
      elements.confirmTitle.textContent = title;
      elements.confirmMessage.textContent = message;
      elements.confirmDialog.classList.remove("hidden");
      elements.confirmDialog.setAttribute("aria-hidden", "false");

      let settled = false;

      const handleOk = () => {
        cleanup();
        resolve(true);
      };

      const handleCancel = () => {
        cleanup();
        resolve(false);
      };

      const cleanup = () => {
        if (settled) return;
        settled = true;
        elements.confirmDialog.classList.add("hidden");
        elements.confirmDialog.setAttribute("aria-hidden", "true");
        elements.confirmOkBtn.removeEventListener("click", handleOk);
        elements.confirmCancelBtn.removeEventListener("click", handleCancel);
        if (activeConfirmCancel === handleCancel) activeConfirmCancel = null;
        if (previousFocus && typeof previousFocus.focus === "function") {
          previousFocus.focus();
        }
      };

      activeConfirmCancel = handleCancel;
      elements.confirmOkBtn.addEventListener("click", handleOk);
      elements.confirmCancelBtn.addEventListener("click", handleCancel);
      elements.confirmCancelBtn.focus();
    });
  }

  /**
   * Deletes all downloaded AI models after user confirmation.
   * Clears the models directory and updates UI to reflect changes.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function deleteModelsCache() {
    if (state.operationInProgress || state.controlsDisabled) return;
    const confirmed = await showConfirmDialog(
      "Delete All AI Models",
      "This will delete ALL downloaded AI models to free up disk space. You can download them again from the Model list. Continue?",
    );

    if (!confirmed || state.operationInProgress || state.controlsDisabled) return;

    state.operationInProgress = true;

    try {
      setButtonState("disabled", "Clearing Models...");
      elements.uninstallStatus.textContent = "Clearing all AI models...";
      elements.uninstallStatus.className = "status-message";
      elements.uninstallStatus.classList.remove("hidden");

      if (DirectAPI) {
        const result = await DirectAPI.cleanupModels();
        if (!result || !result.success) {
          throw new Error(result && result.message ? result.message : "Models are busy");
        }
      }

      state.modelReady = false;
      updateModelAvailabilityUI();

      elements.uninstallStatus.textContent =
        "All AI models cleared successfully";
      elements.uninstallStatus.classList.add("success");
      log("All AI models cleared", "success");

      // Refresh the models list
      refreshModelUIs(true);
    } catch (error) {
      elements.uninstallStatus.textContent = `Error: ${error.message}`;
      elements.uninstallStatus.classList.add("error");
      log("Failed to clear AI models", "error");
      logVerbose(error.message);
    } finally {
      state.operationInProgress = false;
      resetTranscribeUI();
    }
  }

  // Startup failures leave controls disabled, but the models folder must stay fixable from Settings.
  function isModelStorageBusy() {
    return state.operationInProgress || Boolean(state.downloadingModel) || Boolean(state.currentJobId);
  }

  function updateModelsDirUI() {
    if (!DirectAPI || !elements.modelsDirPath) return;
    const { modelsDir, defaultModelsDir, modelsDirWarning } = DirectAPI.getPaths();
    elements.modelsDirPath.textContent = modelsDirWarning || modelsDir;
    elements.modelsDirPath.title = modelsDir;
    const busy = isModelStorageBusy();
    elements.changeModelsDirBtn.disabled = busy;
    elements.resetModelsDirBtn.disabled = busy || (modelsDir === defaultModelsDir && !modelsDirWarning);
  }

  function pickModelsFolder(initialPath) {
    const result = window.cep.fs.showOpenDialogEx(false, true, "Select Models Folder", initialPath);
    return result && result.err === 0 && result.data && result.data[0] ? result.data[0] : "";
  }

  /**
   * Switches the models folder; downloaded models move with it after a confirmation.
   * @param {boolean} reset - true restores the default folder
   */
  async function changeModelsDir(reset) {
    if (!DirectAPI || isModelStorageBusy()) return;
    const { modelsDir, defaultModelsDir, modelsDirWarning } = DirectAPI.getPaths();
    const target = reset ? "" : pickModelsFolder(modelsDir);
    // Nothing to change: skip the confirmation entirely.
    const sameDir = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
    if (reset ? sameDir(modelsDir, defaultModelsDir) && !modelsDirWarning : !target || sameDir(require("path").resolve(target), modelsDir)) return;

    const confirmed = await showConfirmDialog(
      reset ? "Reset Models Location" : "Change Models Location",
      "Downloaded AI models will be moved to the new folder. Large models can take a while to move. Continue?",
    );
    if (!confirmed || isModelStorageBusy()) return;

    state.operationInProgress = true;
    updateModelsDirUI();
    elements.uninstallStatus.className = "status-message";
    elements.uninstallStatus.textContent = "Changing models location...";
    try {
      const result = await DirectAPI.changeModelsDir(target);
      if (!result || !result.success) {
        throw new Error(result && result.message ? result.message : "Could not change location");
      }
      state.modelReady = getDownloadedModelsSnapshot().some(
        (model) => model.key === state.selectedModel,
      );
      updateModelAvailabilityUI();
      elements.uninstallStatus.textContent = result.message || `Models location: ${result.modelsDir}`;
      elements.uninstallStatus.classList.add(result.message ? "warning" : "success");
      log(result.message || `Models location changed to ${result.modelsDir}`, result.message ? "warning" : "success");
    } catch (error) {
      elements.uninstallStatus.textContent = `Error: ${error.message}`;
      elements.uninstallStatus.classList.add("error");
      log("Failed to change models location", "error");
      logVerbose(error.message);
    } finally {
      state.operationInProgress = false;
      resetTranscribeUI();
      refreshModelUIs(true);
      updateModelsDirUI();
      // A startup that failed on the old folder gets another chance with the new one.
      if (state.startupFailed) initializeStartup();
    }
  }

  // ========================================================================
  // Event Listeners
  // ========================================================================

  function initEventListeners() {
    // Settings
    elements.settingsBtn.addEventListener("click", openSettings);
    elements.statusBtn.addEventListener("click", () => {
      openSettings();
      document.getElementById("diagnostics-heading").focus();
      runDiagnostics();
    });
    elements.closeModalBtn.addEventListener("click", closeSettings);
    elements.settingsModal.addEventListener("click", (e) => {
      if (e.target === elements.settingsModal) closeSettings();
    });
    elements.confirmDialog.addEventListener("click", (e) => {
      if (e.target === elements.confirmDialog && activeConfirmCancel) {
        activeConfirmCancel();
      }
    });

    // Settings actions
    if (elements.deleteModelsBtn) {
      elements.deleteModelsBtn.addEventListener("click", deleteModelsCache);
    }
    if (elements.changeModelsDirBtn) {
      elements.changeModelsDirBtn.addEventListener("click", () => changeModelsDir(false));
    }
    if (elements.resetModelsDirBtn) {
      elements.resetModelsDirBtn.addEventListener("click", () => changeModelsDir(true));
    }
    if (elements.runDiagnosticsBtn) {
      elements.runDiagnosticsBtn.addEventListener("click", runDiagnostics);
    }
    if (elements.verboseLoggingToggle) {
      elements.verboseLoggingToggle.addEventListener("change", (e) => {
        state.verboseLogging = e.target.checked;
        saveSetting("verboseLogging", state.verboseLogging);
        // No need to log toggle state
      });
    }

    // Manual Device Toggle
    if (elements.manualDeviceToggle) {
      elements.manualDeviceToggle.addEventListener("change", (e) => {
        state.manualDeviceEnabled = e.target.checked;
        saveSetting("manualDevice", state.manualDeviceEnabled);
        updateDeviceSelectorState();

        if (!state.manualDeviceEnabled) {
          // Reset to auto when disabling manual
          saveSetting("device", "auto");
        }
      });
    }
    if (elements.saveSrtToggle) {
      elements.saveSrtToggle.addEventListener("change", (e) => {
        state.saveSrtEnabled = e.target.checked;
        saveSetting("saveSrt", state.saveSrtEnabled);
      });
    }
    if (elements.useInOutToggle) {
      elements.useInOutToggle.addEventListener("change", (e) => {
        state.useInOutRange = e.target.checked;
        saveSetting("useInOutRange", state.useInOutRange);
        renderSequenceInfo(state.lastSequenceContext);
      });
    }
    [
      elements.formatterRemovePunctuationToggle,
      elements.sentenceStartSelect,
    ].forEach((control) => {
      if (!control) return;
      control.addEventListener("change", () => {
        state.formatterOptions = getFormatterOptionsFromUI();
        renderFormatSummary();
        saveSetting("formatterOptions", state.formatterOptions);
      });
    });

    for (const [control, [words, lines]] of contentPresets) {
      control.addEventListener("change", () => {
        if (!control.checked) return;
        setMaxWordsPerLineUI(words);
        setMaxLinesUI(lines);
        renderFormatSummary();
        saveSettingsPatch({ maxWordsPerLine: words, maxLines: lines });
      });
    }
    elements.maxLinesSelect.addEventListener("change", () => {
      renderFormatSummary();
      saveSetting("maxLines", elements.maxLinesSelect.value === "1" ? 1 : 2);
    });

    // Initialize all custom dropdowns (Model, Language, Device)
    initAllDropdowns();

    // Words per line: update while dragging, persist only on the committed native change.
    if (elements.maxWordsPerLineSlider) {
      elements.maxWordsPerLineSlider.addEventListener("input", (e) => {
        setMaxWordsPerLineUI(Number(e.target.value));
        renderFormatSummary();
      });
      elements.maxWordsPerLineSlider.addEventListener("change", (e) => {
        saveSetting("maxWordsPerLine", Number(e.target.value));
      });
    }
    if (elements.vocabularyInput) {
      const debouncedSaveVocabulary = debounce((val) => saveSetting("vocabulary", val), 500);
      elements.vocabularyInput.addEventListener("input", (e) => {
        renderVocabularySummary();
        debouncedSaveVocabulary(e.target.value);
      });
    }

    // Transcription
    elements.transcribeBtn.addEventListener("click", () => {
      if (elements.transcribeBtn.dataset.action === "download") {
        downloadSpecificModel(state.selectedModel);
      } else {
        startTranscription();
      }
    });
    elements.cancelBtn.addEventListener("click", cancelTranscription);
    elements.panelNoticeAction.addEventListener("click", () => {
      if (noticeAction) noticeAction();
    });
    elements.panelNoticeClose.addEventListener("click", () => {
      clearNotice();
      const { cancelBtn, transcribeBtn, settingsBtn } = elements;
      if (!cancelBtn.disabled && !cancelBtn.classList.contains("hidden")) {
        cancelBtn.focus();
      } else if (!transcribeBtn.disabled) {
        transcribeBtn.focus();
      } else {
        settingsBtn.focus();
      }
    });
    elements.panelNotice.addEventListener("mouseenter", () => {
      noticeHovered = true;
      syncNoticeTimer();
    });
    elements.panelNotice.addEventListener("mouseleave", () => {
      noticeHovered = false;
      syncNoticeTimer();
    });
    elements.panelNotice.addEventListener("focusin", () => {
      noticeFocused = true;
      syncNoticeTimer();
    });
    elements.panelNotice.addEventListener("focusout", (event) => {
      if (elements.panelNotice.contains(event.relatedTarget)) return;
      noticeFocused = false;
      syncNoticeTimer();
    });
    window.addEventListener("focus", refreshSequenceInfo);
    document.documentElement.addEventListener("mouseenter", refreshSequenceInfo);
    setTimeout(pollSequenceInfo, 1000);

    const repositionDropdowns = () => {
      document.querySelectorAll(".custom-dropdown.open").forEach((dropdown) => {
        positionDropdown(dropdown, dropdown.querySelector(".dropdown-selected"));
      });
    };
    window.addEventListener("resize", repositionDropdowns);
    elements.transcribeView.addEventListener("scroll", repositionDropdowns);
    elements.transcribeView.addEventListener("focusin", (event) => {
      if (event.target.closest(".dropdown-options")) return;
      const view = elements.transcribeView;
      const bounds = view.getBoundingClientRect();
      const rect = (event.target.closest("label") || event.target).getBoundingClientRect();
      const below = rect.bottom + 8 - bounds.bottom;
      const above = bounds.top + 8 - rect.top;
      if (below > 0) view.scrollTop += below;
      else if (above > 0) view.scrollTop -= above;
    });
    window.addEventListener("beforeunload", () => {
      try {
        if (DirectAPI) DirectAPI.cancelTranscription();
      } catch (error) {
        console.debug("[SubtitlePilot] Cleanup on unload failed", error);
      }
    });
    const systemLogs = document.getElementById("system-logs");
    systemLogs.addEventListener("toggle", () => {
      if (systemLogs.open) elements.logContainer.scrollTop = elements.logContainer.scrollHeight;
    });
    elements.clearLogBtn.addEventListener("click", clearLog);
    elements.copyLogBtn.addEventListener("click", copyLog);

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (activeConfirmCancel) {
          e.preventDefault();
          activeConfirmCancel();
        } else if (!elements.settingsModal.classList.contains("hidden")) {
          e.preventDefault();
          closeSettings();
        }
      } else if (e.key === "Tab") {
        if (!elements.confirmDialog.classList.contains("hidden")) {
          trapModalFocus(elements.confirmDialog, e);
        } else if (!elements.settingsModal.classList.contains("hidden")) {
          trapModalFocus(elements.settingsModal, e);
        }
      }
    });
  }

  // ========================================================================
  // Settings Management
  // ========================================================================

  function findDropdownOption(container, value) {
    if (!container) return null;
    return (
      Array.from(container.querySelectorAll(".dropdown-option")).find(
        (option) => option.dataset.value === value,
      ) || null
    );
  }

  function loadSettings() {
    try {
      if (!DirectAPI) return;

      const settings = DirectAPI.getSettings();
      logVerbose("Loaded: " + JSON.stringify(settings));

      if (settings.model && findDropdownOption(elements.modelOptions, settings.model)) {
        state.selectedModel = settings.model;
        elements.modelSelect.value = settings.model;

        // Update custom dropdown display
        const selectedOpt = findDropdownOption(elements.modelOptions, settings.model);
        if (selectedOpt && elements.modelSelected) {
          const name =
            selectedOpt.querySelector(".option-name")?.textContent ||
            settings.model;
          const size =
            selectedOpt.querySelector(".option-size")?.textContent || "";
          elements.modelSelected.querySelector(".selected-name").textContent =
            name;
          elements.modelSelected.querySelector(".selected-size").textContent =
            size;
          updateModelDropdown();
        }
      } else if (settings.model) {
        logVerbose(`Ignoring unsupported model setting: ${settings.model}`);
      }
      if (settings.language && findDropdownOption(elements.languageOptions, settings.language)) {
        state.selectedLanguage = settings.language;
        elements.languageSelect.value = settings.language;

        // Update custom dropdown display
        const langOpt = findDropdownOption(elements.languageOptions, settings.language);
        if (langOpt && elements.languageSelected) {
            elements.languageSelected.querySelector(
              ".selected-name",
            ).textContent = langOpt.textContent.trim();
          // Update selection state
          elements.languageOptions
            .querySelectorAll(".dropdown-option")
            .forEach((o) => {
              o.classList.remove("selected");
              o.setAttribute("aria-selected", "false");
            });
          langOpt.classList.add("selected");
          langOpt.setAttribute("aria-selected", "true");
        }
      } else if (settings.language) {
        logVerbose(`Ignoring unsupported language setting: ${settings.language}`);
      }

      // Manual Device Toggle - load this FIRST before device
      if (typeof settings.manualDevice === "boolean") {
        state.manualDeviceEnabled = settings.manualDevice;
        if (elements.manualDeviceToggle) {
          elements.manualDeviceToggle.checked = settings.manualDevice;
        }
      }

      // Device setting - only apply if manual mode is enabled
      if (
        settings.device &&
        state.manualDeviceEnabled &&
        settings.device !== "auto"
      ) {
        state.selectedDevice = settings.device;
        elements.deviceSelect.value = settings.device;

        // Update button selection state
        if (elements.deviceSelector) {
          const buttons =
            elements.deviceSelector.querySelectorAll(".device-btn");
          buttons.forEach((btn) => {
            const selected = btn.dataset.value === settings.device;
            btn.classList.toggle("selected", selected);
            btn.setAttribute("aria-pressed", String(selected));
          });
        }
      }

      // Apply device selector state based on manual toggle
      updateDeviceSelectorState();
      const verboseSetting =
        typeof settings.verboseLogging === "boolean"
          ? settings.verboseLogging
          : settings.verbose;
      if (typeof verboseSetting === "boolean") {
        state.verboseLogging = verboseSetting;
        elements.verboseLoggingToggle.checked = verboseSetting;
      }
      if (typeof settings.saveSrt === "boolean") {
        state.saveSrtEnabled = settings.saveSrt;
        if (elements.saveSrtToggle) {
          elements.saveSrtToggle.checked = settings.saveSrt;
        }
      }
      if (typeof settings.useInOutRange === "boolean") {
        state.useInOutRange = settings.useInOutRange;
        if (elements.useInOutToggle) {
          elements.useInOutToggle.checked = settings.useInOutRange;
        }
      }
      applyFormatterOptionsToUI(settings.formatterOptions || state.formatterOptions);
      setMaxWordsPerLineUI(settings.maxWordsPerLine);
      setMaxLinesUI(settings.maxLines);
      renderFormatSummary();
      if (typeof settings.vocabulary === "string" && elements.vocabularyInput) {
        elements.vocabularyInput.value = settings.vocabulary;
        renderVocabularySummary();
      }
      state.settingsLoaded = true;
      logVerbose("Settings loaded");
    } catch (e) {
      logVerbose("Failed to load settings: " + e.message);
    }
  }

  function saveSetting(key, value) {
    saveSettingsPatch({ [key]: value });
  }

  function saveSettingsPatch(payload) {
    try {
      if (!DirectAPI) return;
      const result = DirectAPI.saveSettings(payload);
      if (result && result.success) return;
      log("Settings were not saved. Check write access and settings.json.lock in the data folder before retrying.", "error");
    } catch (e) {
      logVerbose("Failed to save setting: " + e.message);
      log("Settings were not saved. See System logs for details.", "error");
    }
    const message = "Some settings changes could not be saved. They may reset when SubtitlePilot reopens.";
    if (elements.settingsModal.classList.contains("hidden")) {
      showNotice(message, "error");
    } else {
      elements.settingsSaveStatus.textContent = message;
    }
  }

  // ========================================================================
  // Initialization
  // ========================================================================

  async function initializeStartup() {
    if (state.startupInProgress) return;

    state.startupInProgress = true;
    state.startupReady = false;
    state.startupFailed = false;
    prepareStartupLoading();
    updateStartupLoading("Starting plugin...");

    clearNotice();
    let statusData = null;

    try {
      if (!DirectAPI) throw new Error("DirectAPI not available");

      if (DirectAPI.initPaths) DirectAPI.initPaths();
      updateStartupLoading("Loading settings...");
      loadSettings();

      updateStartupLoading("Checking plugin setup...");
      statusData = checkStatus();
      if (!statusData) throw new Error("Could not read plugin status");

      refreshModelUIs(true);
      if (statusData.modelsDirWarning) showNotice(statusData.modelsDirWarning, "warning");

      if (!state.setupComplete) {
        updateStartupLoading("Whisper setup required");
        showNotice(
          "Whisper runtime is missing. Run setup.bat in the SubtitlePilot folder, then click Retry.",
          "warning",
          { label: "Retry", run: initializeStartup },
        );
        return;
      }

      updateStartupLoading(`Checking ${state.selectedModel} model...`);
      const modelResult = await DirectAPI.prepareModel(
        state.selectedModel,
        (_percent, message) => updateStartupLoading(message),
        (message) => {
          updateStartupLoading(message);
          logVerbose(message);
        },
        { verifyChecksum: false },
      );
      state.modelReady = Boolean(modelResult && modelResult.ready);
      refreshModelUIs(true);

      updateStartupLoading("Ready");
      sweepStaleTempFiles();
    } catch (error) {
      state.startupFailed = true;
      state.modelReady = false;
      const reason = DirectAPI ? error.message : apiLoadError || error.message;
      log(`Startup check failed: ${reason}`, "error");
      updateStartupLoading("Startup check failed");
      showNotice(
        `Startup failed: ${reason}`,
        "error",
        DirectAPI ? { label: "Retry", run: initializeStartup } : null,
      );

      if (!statusData) updateUI(false);
    } finally {
      state.startupInProgress = false;
      state.startupReady = true;

      if (statusData) {
        updateUI(true, statusData);
      } else if (!DirectAPI) {
        updateUI(false);
      }

      finishStartupLoading();

      if (state.apiReady && state.setupComplete) {
        setButtonState("ready");
      } else {
        setButtonState("disabled", statusData ? "Setup required" : "Startup failed");
      }
      refreshSequenceInfo();
    }
  }

  // Other panels may still be using fresh files, so only day-old WAVs and week-old parked SRTs go.
  function sweepStaleTempFiles() {
    const fs = require("fs");
    const path = require("path");
    const day = 24 * 60 * 60 * 1000;
    const maxAge = (name) => (name.endsWith("_audio.wav") ? day : name.endsWith(".srt") ? 7 * day : 0);
    let tempDir = "";
    let names = [];
    try {
      tempDir = DirectAPI.getPaths().tempDir;
      names = fs.readdirSync(tempDir);
    } catch (error) {
      logVerbose(`Temp sweep skipped: ${error.message}`);
    }
    for (const name of names) {
      if (!maxAge(name)) continue;
      const file = path.join(tempDir, name);
      try {
        if (fs.statSync(file).mtimeMs < Date.now() - maxAge(name)) fs.unlinkSync(file);
      } catch (error) {
        logVerbose(`Could not remove stale temp file ${name}: ${error.message}`);
      }
    }
  }

  function relativeLuminance(red, green, blue) {
    function linearize(channel) {
      const v = channel / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }
    return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
  }

  const hostForeground = {
    "--text-primary": ["d5d5d5", "222222"],
    "--text-secondary": ["999999", "555555"],
    "--text-muted": ["8c8c8c", "6b6b6b"],
    "--text-strong": ["ffffff", "111111"],
    "--accent-bright": ["4ea2ff", "0a58b5"],
    "--success-color": ["4da672", "1e7a45"],
    "--warning-color": ["dcb13c", "8a6400"],
    "--error-color": ["ff7b72", "a51d24"],
    "--control-off": ["858585", "707070"],
  };

  function contrast(a, b) {
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  // Follow Premiere's panel brightness; CEP reports the color and fires ThemeColorChanged.
  function applyHostTheme() {
    let color = null;
    try {
      const skin = new CSInterface().getHostEnvironment()?.appSkinInfo;
      color = skin && skin.panelBackgroundColor && skin.panelBackgroundColor.color;
    } catch (error) {
      logVerbose(`Theme sync skipped: ${error.message}`);
    }
    if (!color) return;
    const { red, green, blue } = color;
    const rgb = [red, green, blue].map(Math.round);
    const background = relativeLuminance(...rgb);
    const light = contrast(background, 0) >= contrast(background, 1);
    const endpoint = light ? 0 : 255;
    const mix = (base, percent) =>
      base.map((channel) => Math.round(channel + (endpoint - channel) * percent / 100));
    const { body } = document;
    const set = (name, channels) => body.style.setProperty(name,
      `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`);

    body.classList.toggle("light-theme", light);
    set("--bg-color", rgb);
    set("--bg-solid", rgb);
    const surfaces = [background];
    for (const [percent, ...tokens] of [
      [7, "--surface-color", "--bg-card", "--gradient-surface"],
      [5, "--bg-elevated", "--log-bg"],
      [10, "--surface-hover"],
      [14, "--surface-active"],
      [18, "--border-color", "--border-subtle", "--border-light", "--scrollbar-thumb"],
    ]) {
      let amount = percent;
      let surface = mix(rgb, amount);
      while (contrast(relativeLuminance(...surface), light ? 0 : 1) < 4.5) {
        surface = mix(rgb, --amount);
      }
      if (percent !== 18) surfaces.push(relativeLuminance(...surface));
      for (const token of tokens) set(token, surface);
    }

    for (const [token, palette] of Object.entries(hostForeground)) {
      const base = palette[Number(light)].match(/../g).map((pair) => parseInt(pair, 16));
      const minimum = token === "--control-off" ? 3 : 4.5;
      let foreground = base;
      for (let amount = 5;
        surfaces.some((surface) => contrast(surface, relativeLuminance(...foreground)) < minimum);
        amount += 5) {
        foreground = mix(base, amount);
      }
      set(token, foreground);
    }

    for (const [token, source] of [
      ["--accent-border", "--accent-bright"],
      ["--success-border", "--success-color"],
      ["--warning-border", "--warning-color"],
      ["--error-border", "--error-color"],
      ["--accent-light", "--surface-active"],
      ["--success-bg", "--surface-color"],
      ["--warning-bg", "--surface-color"],
      ["--error-bg", "--surface-color"],
      ["--error-bg-hover", "--surface-hover"],
    ]) body.style.setProperty(token, `var(${source})`);
  }

  function init() {
    applyHostTheme();
    new CSInterface().addEventListener("com.adobe.csxs.events.ThemeColorChanged", applyHostTheme);
    if (DirectAPI && DirectAPI.setLogSink) {
      // Backend warnings and errors reach System Logs; info and debug only with Verbose Logging.
      DirectAPI.setLogSink((level, message) => {
        if (level === "error" || level === "warn") {
          appendLogEntry(message, level === "warn" ? "warning" : "error");
        } else if (state.verboseLogging) {
          appendLogEntry(message, "verbose");
        }
      });
    }
    initEventListeners();

    // Let the loading screen paint before running filesystem/model checks.
    setTimeout(() => initializeStartup(), 100);
  }

  // Initialize when DOM is ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
