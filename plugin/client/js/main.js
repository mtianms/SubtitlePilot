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
      console.error(
        "[SubtitlePilot] Failed to load DirectAPI. Last Error:",
        lastError,
      );
      // Show error effectively on UI since logs fail
      setTimeout(() => {
        const logContainer = document.getElementById("log-container");
        if (logContainer) {
          const errDiv = document.createElement("div");
          errDiv.style.cssText = "color:red; background:#330000; padding:10px;";

          const strong = document.createElement("strong");
          strong.textContent = "CRITICAL ERROR:";

          const br1 = document.createElement("br");
          const msg1 = document.createTextNode("Failed to load lib/api.js");
          const br2 = document.createElement("br");
          const msg2 = document.createTextNode(`Path: ${extPath}`);
          const br3 = document.createElement("br");
          const msg3 = document.createTextNode(
            `Error: ${lastError ? lastError.message : "Unknown"}`,
          );

          errDiv.appendChild(strong);
          errDiv.appendChild(br1);
          errDiv.appendChild(msg1);
          errDiv.appendChild(br2);
          errDiv.appendChild(msg2);
          errDiv.appendChild(br3);
          errDiv.appendChild(msg3);

          logContainer.appendChild(errDiv);
        }
      }, 1000);
    }
  } catch (e) {
    console.error("[SubtitlePilot] Critical Loader Error:", e);
    console.error(e.stack);
  }

  // ========================================================================
  // State Management
  // ========================================================================

  const state = {
    apiReady: apiReady,
    setupComplete: false,
    setupInProgress: false,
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
    isExporting: false,
    cancelRequested: false,
    controlsDisabled: false,
    lastProgress: { percent: -1, message: "" },
  };

  // ========================================================================
  // DOM Elements
  // ========================================================================

  const elements = {
    // Startup
    startupLoading: document.getElementById("startup-loading"),
    startupSpinner: document.getElementById("startup-spinner"),
    startupLoadingMessage: document.getElementById("startup-loading-message"),
    startupLoadingDetail: document.getElementById("startup-loading-detail"),
    startupRetryBtn: document.getElementById("startup-retry-btn"),
    appShell: document.getElementById("app-shell"),

    // Header
    serverIndicator: document.getElementById("server-indicator"),
    serverStatusText: document.getElementById("server-status-text"),
    settingsBtn: document.getElementById("settings-btn"),

    // Settings Modal
    settingsModal: document.getElementById("settings-modal"),
    closeModalBtn: document.getElementById("close-modal-btn"),
    modelsListContainer: document.getElementById("models-list-container"),
    modelsList: document.getElementById("models-list"),
    modelsTotalSize: document.getElementById("models-total-size"),
    deleteModelsBtn: document.getElementById("delete-models-btn"),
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
    formatterCapitalizeToggle: document.getElementById(
      "formatter-capitalize-toggle",
    ),
    formatterRemoveCapitalizationToggle: document.getElementById(
      "formatter-remove-capitalization-toggle",
    ),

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

    // Log
    logContainer: document.getElementById("log-container"),
    maxWordsSlider: document.getElementById("max-words-slider"),
    maxWordsValue: document.getElementById("max-words-value"),
    clearLogBtn: document.getElementById("clear-log-btn"),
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
    if (elements.startupSpinner) {
      elements.startupSpinner.classList.remove("hidden");
    }
    if (elements.startupLoadingDetail) {
      elements.startupLoadingDetail.textContent = "";
      elements.startupLoadingDetail.classList.add("hidden");
    }
    if (elements.startupRetryBtn) {
      elements.startupRetryBtn.classList.add("hidden");
      elements.startupRetryBtn.disabled = false;
    }
  }

  function showStartupRetry(message, detail = "") {
    updateStartupLoading(message);
    if (elements.startupSpinner) {
      elements.startupSpinner.classList.add("hidden");
    }
    if (elements.startupLoadingDetail) {
      elements.startupLoadingDetail.textContent = detail;
      elements.startupLoadingDetail.classList.toggle("hidden", !detail);
    }
    if (elements.startupRetryBtn) {
      elements.startupRetryBtn.classList.remove("hidden");
      elements.startupRetryBtn.disabled = false;
    }
    if (elements.startupLoading) {
      elements.startupLoading.setAttribute("aria-busy", "false");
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
      ? "Ready"
      : "Model required";
    elements.serverStatusText.className = state.modelReady
      ? "status-text online"
      : "status-text offline";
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

  function sanitizeFormatterOptions(options = {}) {
    if (DirectAPI && DirectAPI.normalizeFormatterOptions) {
      return DirectAPI.normalizeFormatterOptions(options);
    }
    const removePunctuation =
      options.removePunctuation !== undefined
        ? options.removePunctuation !== false
        : options.removePeriods !== false;
    return {
      removePunctuation,
      trimWhitespace: true,
      capitalizeSentences:
        options.removeCapitalization !== true &&
        options.capitalizeSentences === true,
      removeCapitalization: options.removeCapitalization === true,
    };
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function getFormatterOptionsFromUI() {
    return sanitizeFormatterOptions({
      removePunctuation: elements.formatterRemovePunctuationToggle?.checked,
      capitalizeSentences: elements.formatterCapitalizeToggle?.checked,
      removeCapitalization:
        elements.formatterRemoveCapitalizationToggle?.checked,
    });
  }

  function applyFormatterOptionsToUI(options) {
    const safeOptions = sanitizeFormatterOptions(options);
    state.formatterOptions = safeOptions;

    if (elements.formatterRemovePunctuationToggle) {
      elements.formatterRemovePunctuationToggle.checked =
        safeOptions.removePunctuation;
    }
    if (elements.formatterCapitalizeToggle) {
      elements.formatterCapitalizeToggle.checked =
        safeOptions.capitalizeSentences;
    }
    if (elements.formatterRemoveCapitalizationToggle) {
      elements.formatterRemoveCapitalizationToggle.checked =
        safeOptions.removeCapitalization;
    }
  }

  function toJsxString(value) {
    return JSON.stringify(String(value));
  }

  const EVAL_SCRIPT_TIMEOUT_MS = 30000;
  const EXPORT_EVAL_TIMEOUT_MS = 2 * 60 * 60 * 1000;
  const EXPORT_FILE_READY_TIMEOUT_MS = 5000;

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
  }

  // ========================================================================
  // Direct API Calls (No Server)
  // ========================================================================

  function setDropdownOpen(dropdownEl, selectedEl, open) {
    dropdownEl.classList.toggle("open", open);
    selectedEl.setAttribute("aria-expanded", String(open));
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
    const getVisibleOptions = () =>
      Array.from(optionsEl.querySelectorAll(".dropdown-option")).filter(
        (option) => option.style.display !== "none",
      );

    selectedEl.addEventListener("keydown", (event) => {
      if (dropdownEl.classList.contains("disabled")) return;

      if (event.key === "Enter" || event.key === " ") {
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
        if (
          (event.key === "Enter" || event.key === " ") &&
          event.target !== option &&
          event.target.closest("button")
        ) return;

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

  /**
   * Updates the model dropdown UI to reflect the currently selected model.
   * Toggles the 'selected' class on dropdown options based on modelSelect value.
   *
   * @returns {void}
   */
  function updateModelDropdown() {
    if (!elements.modelOptions) return;

    try {
      const currentValue = elements.modelSelect.value;
      const options =
        elements.modelOptions.querySelectorAll(".dropdown-option");
      options.forEach((opt) => {
        const modelName = opt.dataset.value;
        // Mark selected
        opt.classList.toggle("selected", modelName === currentValue);
      });
      syncDropdownOptions(
        options,
        Array.from(options).find((opt) => opt.dataset.value === currentValue),
      );
    } catch (e) {
      // Ignore errors
    }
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

    syncDropdownOptions(
      options,
      Array.from(options).find((opt) => opt.classList.contains("selected")),
    );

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

      // Update selection state
      options.forEach((o) => {
        o.classList.toggle("selected", o === opt);
        o.setAttribute("aria-selected", String(o === opt));
      });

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

        // Update state
        state.selectedDevice = value;
        elements.deviceSelect.value = value;
        saveSetting("device", value);

        // Update button states
        buttons.forEach((b) => {
          const selected = b === btn;
          b.classList.toggle("selected", selected);
          b.setAttribute("aria-pressed", String(selected));
        });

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
      if (elements.deviceAutoLabel)
        elements.deviceAutoLabel.classList.remove("hidden");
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

    // Filter options based on search query
    // Filter options based on search query (Debounced)
    searchInput.addEventListener(
      "input",
      debounce((e) => {
        const query = e.target.value.toLowerCase().trim();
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
            noResultsEl.textContent = "No results found";
            optionsContainer.appendChild(noResultsEl);
          }
          noResultsEl.style.display = "";
        } else if (noResultsEl) {
          noResultsEl.style.display = "none";
        }
      }, 150),
    ); // 150ms delay

    // Prevent closing dropdown when clicking on search input
    searchInput.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    // Focus search input when dropdown opens
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === "class") {
          if (dropdown.classList.contains("open")) {
            // Dropdown opened - clear the previous search without stealing focus.
            searchInput.value = "";
            searchInput.dispatchEvent(new Event("input"));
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
        searchInput.dispatchEvent(new Event("input"));
        selectedEl.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const visibleOptions = Array.from(getAllOptions()).filter(
          (opt) => opt.style.display !== "none",
        );
        const target = e.key === "ArrowDown"
          ? visibleOptions[0]
          : visibleOptions[visibleOptions.length - 1];
        if (target) target.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        // Select first visible option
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
          logVerbose(`Items Dir: ${pathsInfo.itemsDir}`);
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
                ? "Ready"
                : "Model required"
              : "Setup required";
      elements.serverStatusText.className =
        startupReady && !state.startupFailed && setupReady && state.modelReady
          ? "status-text online"
          : "status-text offline";

      // Enable controls ONLY if not busy
      if (!state.operationInProgress && !state.currentJobId && !state.setupInProgress && !state.isExporting) {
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
    if (elements.deleteModelsBtn) elements.deleteModelsBtn.disabled = disabled;
    if (elements.modelsList) {
      elements.modelsList.querySelectorAll(".model-delete-btn").forEach((button) => {
        button.disabled = disabled;
      });
    }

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
  }

  /**
   * Sets the transcribe button state and manages related UI elements.
   * Controls button text, loading spinner, cancel button visibility, and control states.
   *
   * @param {'installing'|'transcribing'|'ready'|'disabled'} btnState - The button state to set
   * @param {string|null} [text=null] - Optional custom button text
   * @returns {void}
   */
  function setButtonState(btnState, text = null) {
    const btnText = elements.transcribeBtn.querySelector(".btn-text");

    switch (btnState) {
      case "installing":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.add("loading");
        if (btnText) btnText.textContent = text || "Installing...";
        elements.cancelBtn.classList.remove("hidden");
        setControlsDisabled(true);
        break;
      case "transcribing":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.add("loading");
        if (btnText) btnText.textContent = text || "Transcribing...";
        elements.cancelBtn.classList.remove("hidden");
        setControlsDisabled(true);
        break;
      case "ready":
        elements.transcribeBtn.disabled =
          !state.apiReady ||
          !state.setupComplete ||
          !state.startupReady ||
          !state.modelReady;
        elements.transcribeBtn.classList.remove("loading");
        if (btnText) {
          btnText.textContent = elements.transcribeBtn.disabled
            ? text || (state.modelReady ? "Preparing..." : "Download model first")
            : "Transcribe Sequence";
        }
        elements.cancelBtn.classList.add("hidden");
        setControlsDisabled(false);
        break;
      case "disabled":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.remove("loading");
        if (btnText) btnText.textContent = text || "Transcribe Sequence";
        elements.cancelBtn.classList.add("hidden");
        setControlsDisabled(true);
        break;
    }

    if (elements.progressStatus) {
      elements.progressStatus.textContent =
        btnState === "ready" ? "" : text || btnText?.textContent || "";
    }
  }

  async function runSetup() {
    // Prevent duplicate setup calls
    if (state.setupInProgress) {
      logVerbose("Setup already in progress, skipping...");
      return;
    }

    state.setupInProgress = true;
    state.lastProgress = { percent: -1, message: "" };
    setButtonState("installing");
    log("Verifying installation...", "info");

    try {
      if (!DirectAPI) {
        throw new Error("DirectAPI not available");
      }

      await DirectAPI.runSetup(
        {},
        (percent, message, meta) => updateProgressUI(percent, message, meta),
        (message) => logVerbose(message),
      );

      if (state.cancelRequested) {
        log("Setup cancelled", "warning");
      } else {
        state.setupComplete = true;
        log("Setup complete!", "success");
      }
    } catch (error) {
      if (!state.cancelRequested) log("Setup failed", "error");
      logVerbose(error.message);
    } finally {
      state.setupInProgress = false;
      if (!state.operationInProgress) resetTranscribeUI();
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
    if (totalSeconds < 60) return `~${totalSeconds}s left`;

    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 10 && seconds >= 10) {
      return `~${minutes}m ${seconds}s left`;
    }
    return `~${minutes}m left`;
  }

  function getProgressDisplayMessage(message, meta = null) {
    const etaLabel = meta ? formatEta(meta.remainingMs) : "";
    return etaLabel ? `${message} · ${etaLabel}` : message;
  }

  function updateProgressUI(percent, message, meta = null) {
    const displayMessage = getProgressDisplayMessage(message, meta);

    if (elements.progressStatus) {
      elements.progressStatus.textContent = displayMessage;
    }

    // Update transcribe button with progress
    const btnText = elements.transcribeBtn.querySelector(".btn-text");
    // Also update button during setup (not just transcription)
    if (btnText && (state.currentJobId || state.setupInProgress)) {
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
      log("Download the selected model from the model dropdown first.", "warning");
      return;
    }
    if (state.setupInProgress) {
      log("Setup is in progress. Please wait...", "warning");
      return;
    }

    state.operationInProgress = true;
    state.cancelRequested = false;

    let pendingAudioPath = null;

    try {
      setButtonState("transcribing", "Preparing...");
      if (!state.setupComplete) {
        log("Setup required. Verifying dependencies...", "info");
        await runSetup();
        if (state.cancelRequested) {
          throw new Error("Transcription cancelled");
        }
        if (!state.setupComplete) {
          throw new Error("Setup failed. Cannot transcribe.");
        }
      }

      const status = DirectAPI.getStatus();
      if (status.activeJobs && status.activeJobs.length > 0) {
        log("A transcription is already running. Please wait.", "warning");
        return;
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

      await runTranscription(audioPath, projectPath, sequenceName, {
        maxSubtitleEndTime:
          exportResult && typeof exportResult === "object"
            ? exportResult.timelineDurationSeconds
            : null,
        timelineInPointSeconds:
          exportResult && typeof exportResult === "object"
            ? exportResult.timelineInPointSeconds
            : 0,
      }, sequenceContext);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (!message.toLowerCase().includes("cancelled")) {
        if (message.toLowerCase().includes("is not downloaded")) {
          state.modelReady = false;
          updateModelAvailabilityUI();
          refreshModelUIs(true);
        }
        log("Transcription failed", "error");
        logVerbose(message);
      }
    } finally {
      cleanupTemporaryAudio(pendingAudioPath);
      state.cancelRequested = false;
      state.isExporting = false;
      state.operationInProgress = false;
      if (!state.setupInProgress) resetTranscribeUI();
    }
  }

  /**
   * Ensure the premiere.jsx file is loaded
   * This fixes issues where $._PPP_ is undefined on some installations
   */
  let jsxLoadAttempted = false;

  async function ensureJSXLoaded() {
    const csInterface = new CSInterface();
    const extPath = getExtensionRootPath();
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
      logVerbose("ExtendScript still loaded");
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
      if (fs.existsSync(outputWav)) fs.unlinkSync(outputWav);

      logVerbose("Exporting audio from sequence...");
      logVerbose(`Using Preset: ${safePresetArg}`);
      logVerbose(`Output: ${outputWav}`);

      const script = `(typeof $._PPP_ !== 'undefined' && $._PPP_.exportSequenceAudio) ? $._PPP_.exportSequenceAudio(${toJsxString(sequenceId)}, ${toJsxString(projectPath)}, ${toJsxString(outputWav)}, ${toJsxString(safePresetArg)}, ${useInOutRange ? "true" : "false"}) : JSON.stringify({ success: false, message: 'Premiere bridge not loaded' })`;
      let result;
      try {
        result = await evalScriptWithTimeout(csInterface, script, EXPORT_EVAL_TIMEOUT_MS);
      } catch (error) {
        log("Premiere export did not finish. Temporary audio was kept because Premiere may still be writing.", "error");
        logVerbose(`${error.message} | ${outputWav}`);
        return { success: false };
      }

      return new Promise((resolve) =>
        handleExportResult(result, outputWav, fs, resolve, fallbackMeta),
      );
    } catch (e) {
      log("Export preparation failed", "error");
      logVerbose(e.message);
      return { success: false, audioPath: outputWav };
    }
  }
  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(2);
  }

  function getReadyFileStats(filePath, fs, minBytes = 1000) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const stats = fs.statSync(filePath);
      return stats.size > minBytes && isValidWavFile(filePath, fs, stats) ? stats : null;
    } catch (e) {
      return null;
    }
  }

  function isValidWavFile(filePath, fs, stats) {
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
      return !riffSize || riffSize === 0xffffffff || riffSize + 8 === stats.size;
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
      resolve({
        success: true,
        audioPath: outputWav,
        timelineDurationSeconds,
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

      const normalizedPath = projectPath.replace(/\\/g, "/");
      const lastSlash = normalizedPath.lastIndexOf("/");
      if (lastSlash <= 0) {
        throw new Error("Invalid Premiere project path. Please save the project first.");
      }
      const projectDir = normalizedPath.substring(0, lastSlash);
      const outputDir = path.join(projectDir, "SubtitlePilot");
      fs.mkdirSync(outputDir, { recursive: true });
      const outputBaseName = sanitizeFileName(sequenceName);

      let outputPath;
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
          maxWords: parseInt(elements.maxWordsSlider.value, 10), // 0 means Auto
          formatterOptions: getFormatterOptionsFromUI(),
          maxSubtitleEndTime: Number.isFinite(
            Number(exportMeta.maxSubtitleEndTime),
          ) && Number(exportMeta.maxSubtitleEndTime) > 0
            ? Number(exportMeta.maxSubtitleEndTime)
            : undefined,
        },
        (percent, message, meta) => updateProgressUI(percent, message, meta),
        (message) => logVerbose(message),
      );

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
    state.modelReady = true;
    state.startupFailed = false;
    updateModelAvailabilityUI();
    updateModelDropdownIcons(null, "", true); // Update icons to show downloaded status
    log(
      `Done! Created ${result.subtitleCount} subtitles`,
      "success",
    );
    logVerbose(`SRT: ${result.srtPath}`);

    // Auto-import to timeline
    const saveSrtEnabled = state.saveSrtEnabled;
    const importResult = await importSrtToTimeline(
      result.srtPath,
      saveSrtEnabled,
      exportMeta.timelineInPointSeconds,
      sequenceContext,
    );

    if (!saveSrtEnabled) {
      if (importResult && importResult.success && importResult.mode === "track") {
        cleanupTemporarySrt(result.srtPath);
      } else {
        logVerbose(
          "SRT cleanup skipped because captions were not added to the timeline",
        );
      }
    }
  }

  function cleanupTemporarySrt(srtPath) {
    if (!srtPath) return;
    try {
      const fs = require("fs");
      if (fs.existsSync(srtPath)) {
        fs.unlinkSync(srtPath);
        logVerbose("SRT file removed (Save SRT disabled)");
      }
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

  function cancelTranscription() {
    try {
      state.cancelRequested = true;
      if (DirectAPI) {
        DirectAPI.cancelTranscription();
      }

      if (state.setupInProgress) {
        log("Setup cancelled", "warning");
      } else if (state.currentJobId) {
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
      result = await evalScriptWithTimeout(csInterface, script);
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
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => !element.closest(".hidden"));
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
    elements.closeModalBtn.focus();
  }

  function closeSettings() {
    const wasOpen = !elements.settingsModal.classList.contains("hidden");
    elements.settingsModal.classList.add("hidden");
    elements.settingsModal.setAttribute("aria-hidden", "true");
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
  function refreshModelsList(modelsArg = null, signatureArg = "", force = false) {
    if (!DirectAPI || !elements.modelsList) return;

    try {
      const models = modelsArg || getDownloadedModelsSnapshot();
      const signature = signatureArg || buildModelListSignature(models);

      if (!force && signature === modelListSignature) {
        return;
      }
      modelListSignature = signature;

      if (models.length === 0) {
        // Hide the entire container when no models downloaded
        if (elements.modelsListContainer) {
          elements.modelsListContainer.style.display = "none";
        }
        elements.deleteModelsBtn.disabled = true;
        return;
      }

      // Show the container when models exist
      if (elements.modelsListContainer) {
        elements.modelsListContainer.style.display = "";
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
        btn.disabled = state.controlsDisabled || state.operationInProgress;

        const img = document.createElement("img");
        img.src = "assets/trash.svg";
        img.alt = "Delete";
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
      // Hide container on error too
      if (elements.modelsListContainer) {
        elements.modelsListContainer.style.display = "none";
      }
      elements.deleteModelsBtn.disabled = true;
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
      `This will delete the ${modelName} model (${modelItem.querySelector(".model-size").textContent}). It will be re-downloaded when needed. Continue?`,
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
    check: '<img src="assets/check.svg" class="icon-svg" alt="Check">',
    download: '<img src="assets/download.svg" class="icon-svg" alt="Download">',
  };

  // Cache model UI signatures to avoid unnecessary DOM rebuilds.
  let modelListSignature = "";
  let modelDropdownSignature = "";

  function getDownloadedModelsSnapshot() {
    if (!DirectAPI) return [];
    try {
      const models = DirectAPI.getDownloadedModels();
      return Array.isArray(models) ? models : [];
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
    const models = getDownloadedModelsSnapshot();
    const listSig = buildModelListSignature(models);
    const dropdownSig = buildModelDropdownSignature(models);
    refreshModelsList(models, listSig, force);
    updateModelDropdownIcons(models, dropdownSig, force);
  }

  /**
   * Download a specific model manually
   */
  async function downloadSpecificModel(modelKey, btnElement) {
    // If loading, click means CANCEL
    if (btnElement.classList.contains("loading")) {
      btnElement.title = "Cancelling...";
      btnElement.setAttribute("aria-label", `Cancelling ${modelKey} model download`);
      try {
        await DirectAPI.cancelModelDownload(modelKey);
        log(`Cancelling download for ${modelKey}...`, "info");
      } catch (e) {
        logVerbose("Cancel signal failed: " + e.message);
      }
      return;
    }
    if (state.operationInProgress || state.controlsDisabled) return;

    // --- UI SETUP START ---
    // Temporary cancel handler for this download (non-destructive)
    const cancelHandler = async (e) => {
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      logVerbose("Cancellation requested via button");
      try {
        await DirectAPI.cancelModelDownload(modelKey);
      } catch (err) {
        logVerbose(`Cancel signal failed: ${err.message}`);
      }
    };
    elements.cancelBtn.addEventListener("click", cancelHandler, true);

    // Use helper to set "Loading/Transcribing" state with custom text
    // This shows the spinner and the Cancel button on the main UI
    setButtonState("transcribing", "Downloading Model: 0%");

    // Visual feedback (Dropdown Button)
    btnElement.className = "option-btn loading";
    btnElement.textContent = "";
    btnElement.title = "Click to Cancel";
    btnElement.setAttribute("aria-label", `Cancel ${modelKey} model download`);

    log(`Downloading ${modelKey} model...`, "info");

    try {
      await DirectAPI.downloadModel(modelKey, (percent) => {
        // Update tooltip with progress
        btnElement.title = `Downloading: ${percent}% (Click to Cancel)`;
        btnElement.setAttribute(
          "aria-label",
          `Cancel ${modelKey} model download, ${percent}% complete`,
        );

        // Update Main Button via Helper
        setButtonState("transcribing", `Downloading Model: ${percent}%`);
      });

      if (modelKey === state.selectedModel) {
        state.modelReady = true;
        state.startupFailed = false;
        updateModelAvailabilityUI();
      }

      log(`${modelKey} model downloaded successfully!`, "success");

      // Refresh UI
      refreshModelUIs(true);

      // Re-open dropdown so user can see the checkmark
      const dropdown = document.getElementById("model-dropdown");
      if (dropdown && !dropdown.classList.contains("open")) {
        // Optional logic
      }
    } catch (error) {
      // Check if cancelled
      if (
        (error.message && error.message.includes("cancelled")) ||
        error.code === "ABORT_ERR"
      ) {
        log("Download cancelled by user", "info");
      } else {
        log(`Failed to download model: ${error.message}`, "error");
      }

      // Reset button state
      btnElement.className = "option-btn download";
      btnElement.innerHTML = ICONS.download;
      btnElement.title = "Download Failed - Retry";
      btnElement.setAttribute("aria-label", `Retry downloading ${modelKey} model`);
    } finally {
      // Restore Main UI using Helper
      setButtonState("ready"); // Resets text to "Transcribe Sequence" and hides Cancel btn

      // Restore Cancel Handler
      elements.cancelBtn.removeEventListener("click", cancelHandler, true);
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

        // Remove existing indicators/icons from the option container
        const existingItems = option.querySelectorAll(
          ".option-btn, .option-icon, .downloaded-indicator",
        );
        existingItems.forEach((el) => el.remove());

        // Add indicator if downloaded, or download button if not
        if (downloadedKeys.has(value)) {
          const indicator = document.createElement("span");
          indicator.className = "option-btn downloaded";
          indicator.innerHTML = ICONS.check;
          indicator.title = "Downloaded";
          indicator.setAttribute("aria-hidden", "true");
          option.appendChild(indicator);
        } else {
          // Add download button for missing models
          const downloadBtn = document.createElement("button");
          downloadBtn.type = "button";
          downloadBtn.className = "option-btn download";
          downloadBtn.innerHTML = ICONS.download; // Down arrow
          downloadBtn.title = "Click to download model";
          downloadBtn.setAttribute(
            "aria-label",
            `Download ${option.querySelector(".option-name")?.textContent || value} model`,
          );

          // Stop propagation to prevent selecting the option
          downloadBtn.onclick = (e) => {
            e.stopPropagation();
            downloadSpecificModel(value, downloadBtn);
          };

          option.appendChild(downloadBtn);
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
      "This will delete ALL downloaded AI models to free up disk space. They will be re-downloaded when needed. Continue?",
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

  // ========================================================================
  // CEP/Node Startup
  // ========================================================================

  // Store extension path globally
  let extensionRootPath = "";

  /**
   * Clean a path from file:// prefix and URL encoding
   */
  function cleanPath(path) {
    if (!path) return "";

    // Remove file:/// prefix
    let cleanedPath = path.replace(/^file:\/\/\//, "");

    // Decode URL encoding (%20 -> space, %28 -> (, etc.)
    try {
      cleanedPath = decodeURIComponent(cleanedPath);
    } catch (e) {
      logVerbose(`Path decoding skipped: ${e.message}`);
    }

    // Remove the panel entry path if the CEP API fallback returns a file URL.
    cleanedPath = cleanedPath.replace(/\/index\.html$/i, "");
    cleanedPath = cleanedPath.replace(/[\\/]client$/i, "");

    // Convert forward slashes to backslashes for Windows
    cleanedPath = cleanedPath.replace(/\//g, "\\");

    // Handle edge case: if path starts with \ and then a drive letter, remove leading \
    if (/^\\[A-Za-z]:/.test(cleanedPath)) {
      cleanedPath = cleanedPath.substring(1);
    }

    return cleanedPath;
  }

  function getExtensionRootPath() {
    if (extensionRootPath) return extensionRootPath;

    try {
      const csInterface = new CSInterface();
      let rawPath = csInterface.getSystemPath("extension");

      // Clean the path
      if (rawPath) {
        extensionRootPath = cleanPath(rawPath);
      }

      // Fallback: try to get path from document location
      if (!extensionRootPath || extensionRootPath === "") {
        const currentPath = window.location.href;
        extensionRootPath = cleanPath(currentPath);
      }
    } catch (e) {
      logVerbose(`Error getting extension path: ${e.message}`);
    }

    return extensionRootPath;
  }

  // ========================================================================
  // Event Listeners
  // ========================================================================

  function initEventListeners() {
    // Settings
    if (elements.startupRetryBtn) {
      elements.startupRetryBtn.addEventListener("click", () => {
        void initializeStartup();
      });
    }
    elements.settingsBtn.addEventListener("click", openSettings);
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
      });
    }
    [
      elements.formatterRemovePunctuationToggle,
      elements.formatterCapitalizeToggle,
      elements.formatterRemoveCapitalizationToggle,
    ].forEach((control) => {
      if (!control) return;
      control.addEventListener("change", () => {
        if (control === elements.formatterCapitalizeToggle && control.checked) {
          elements.formatterRemoveCapitalizationToggle.checked = false;
        } else if (
          control === elements.formatterRemoveCapitalizationToggle &&
          control.checked
        ) {
          elements.formatterCapitalizeToggle.checked = false;
        }
        state.formatterOptions = getFormatterOptionsFromUI();
        applyFormatterOptionsToUI(state.formatterOptions);
        saveSetting("formatterOptions", state.formatterOptions);
      });
    });

    // Initialize all custom dropdowns (Model, Language, Device)
    initAllDropdowns();

    // Words Per Caption (debounced save to reduce disk writes)
    if (elements.maxWordsSlider) {
      const debouncedSaveMaxWords = debounce(
        (val) => saveSetting("maxWords", val),
        300,
      );
      elements.maxWordsSlider.addEventListener("input", (e) => {
        const val = parseInt(e.target.value, 10);
        elements.maxWordsValue.textContent = val === 0 ? "Auto" : val;
        debouncedSaveMaxWords(val);
      });
    }

    // Transcription
    elements.transcribeBtn.addEventListener("click", startTranscription);
    elements.cancelBtn.addEventListener("click", cancelTranscription);
    window.addEventListener("beforeunload", () => {
      try {
        if (DirectAPI) DirectAPI.cancelTranscription();
      } catch (error) {
        console.debug("[SubtitlePilot] Cleanup on unload failed", error);
      }
    });
    // Clear Log Button
    if (elements.clearLogBtn) {
      elements.clearLogBtn.addEventListener("click", () => {
        clearLog();
      });
    }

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
      if (settings.maxWords !== undefined) {
        elements.maxWordsSlider.value = settings.maxWords;
        elements.maxWordsValue.textContent =
          settings.maxWords === 0 ? "Auto" : settings.maxWords;
      }
      state.settingsLoaded = true;
      logVerbose("Settings loaded");
    } catch (e) {
      logVerbose("Failed to load settings: " + e.message);
    }
  }

  function saveSetting(key, value) {
    try {
      if (!DirectAPI) return;

      const payload = {};
      payload[key] = value;
      const result = DirectAPI.saveSettings(payload);
      if (!result || !result.success) {
        log("Settings were not saved. Check write access and settings.json.lock in the data folder before retrying.", "error");
      }
    } catch (e) {
      logVerbose("Failed to save setting: " + e.message);
      log("Settings were not saved. See System Logs for details.", "error");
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

    let statusData = null;
    let keepStartupOverlay = false;

    try {
      if (!DirectAPI) throw new Error("DirectAPI not available");

      if (DirectAPI.initPaths) DirectAPI.initPaths();
      updateStartupLoading("Loading settings...");
      loadSettings();

      updateStartupLoading("Checking plugin setup...");
      statusData = checkStatus();
      if (!statusData) throw new Error("Could not read plugin status");

      refreshModelUIs(true);

      if (!state.setupComplete) {
        updateStartupLoading("Whisper setup required");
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

      if (!state.modelReady) {
        const modelName = state.selectedModel;
        updateStartupLoading(`Downloading ${modelName} model...`);
        log(`Downloading ${modelName} model...`, "info");
        await DirectAPI.downloadModel(modelName, (percent) => {
          const progress = Number.isFinite(percent) ? `: ${percent}%` : "...";
          updateStartupLoading(`Downloading ${modelName} model${progress}`);
        });
        state.modelReady = true;
        log(`${modelName} model downloaded successfully!`, "success");
        refreshModelUIs(true);
      }

      updateStartupLoading("Ready");
    } catch (error) {
      state.startupFailed = true;
      state.modelReady = false;
      log("Startup check failed", "error");
      logVerbose(error.message);
      if (statusData && state.setupComplete && !state.modelReady) {
        keepStartupOverlay = true;
        showStartupRetry("Model download failed", error.message);
      } else {
        updateStartupLoading("Startup check failed");
      }

      if (!statusData) updateUI(false);
    } finally {
      state.startupInProgress = false;
      state.startupReady = !keepStartupOverlay;

      if (statusData) {
        updateUI(true, statusData);
      } else if (!DirectAPI) {
        updateUI(false);
      }

      if (!keepStartupOverlay) {
        finishStartupLoading();
      }

      if (keepStartupOverlay) {
        setButtonState("disabled", "Download model to continue");
      } else if (state.apiReady && state.setupComplete) {
        setButtonState("ready");
      } else {
        setButtonState("disabled", "Setup required");
      }
    }
  }

  function init() {
    // Initialize event listeners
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
