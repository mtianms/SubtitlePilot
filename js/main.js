/**
 * AutoCaption - Main Frontend JavaScript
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
      console.debug("[AutoCaption] CSInterface unavailable; using fallback path");
    }

    // Method 2: Try __dirname fallback
    if (!extPath && typeof __dirname !== "undefined") {
      extPath = path.dirname(__dirname);
    }

    console.debug("[AutoCaption] Extension Path:", extPath);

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
          console.debug("[AutoCaption] DirectAPI loaded via absolute path");
        } catch (e) {
          lastError = e;
        }
      }
    }

    // Try Loading Strategy 2: Relative Path (Standard Node)
    if (!apiLoaded) {
      try {
        // Assuming main.js is in /js/ and api is in /lib/
        DirectAPI = require("../lib/api");
        if (DirectAPI.init && extPath) DirectAPI.init(extPath);
        apiLoaded = true;
        console.debug("[AutoCaption] DirectAPI loaded via relative path");
      } catch (e) {
        lastError = lastError || e;
      }
    }

    if (apiLoaded) {
      apiReady = true;
    } else {
      console.error(
        "[AutoCaption] Failed to load DirectAPI. Last Error:",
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
    console.error("[AutoCaption] Critical Loader Error:", e);
    console.error(e.stack);
  }

  // ========================================================================
  // State Management
  // ========================================================================

  const state = {
    apiReady: apiReady,
    setupComplete: false,
    setupInProgress: false,
    currentJobId: null,
    selectedModel: "base",

    selectedLanguage: "auto",
    selectedDevice: "auto",
    manualDeviceEnabled: false,
    verboseLogging: false,
    saveSrtEnabled: true,
    formatterOptions: {
      removePeriods: true,
      removeTrailingCommas: true,
      trimWhitespace: true,
      capitalizeSentences: false,
    },
    gpuAvailable: false,
    gpuLogged: false,
    settingsLoaded: false,
    isExporting: false,
    lastProgress: { percent: -1, message: "" },
  };

  // ========================================================================
  // DOM Elements
  // ========================================================================

  const elements = {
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
    formatterRemovePeriodsToggle: document.getElementById(
      "formatter-remove-periods-toggle",
    ),
    formatterRemoveCommasToggle: document.getElementById(
      "formatter-remove-commas-toggle",
    ),
    formatterTrimWhitespaceToggle: document.getElementById(
      "formatter-trim-whitespace-toggle",
    ),
    formatterCapitalizeToggle: document.getElementById(
      "formatter-capitalize-toggle",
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

    // Log
    logContainer: document.getElementById("log-container"),
    maxWordsSlider: document.getElementById("max-words-slider"),
    maxWordsValue: document.getElementById("max-words-value"),
    clearLogBtn: document.getElementById("clear-log-btn"),
  };

  // ========================================================================
  // Logging
  // ========================================================================

  const MAX_LOG_ENTRIES = 200;
  // Normal log: user-facing milestones. Verbose: paths, raw results, retries.
  const LOG_TYPES = new Set(["info", "success", "warning", "error", "verbose"]);

  function writeConsoleLog(message, type) {
    const prefix = "[AutoCaption]";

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
    return {
      removePeriods: options.removePeriods !== false,
      removeTrailingCommas: options.removeTrailingCommas !== false,
      trimWhitespace: options.trimWhitespace !== false,
      capitalizeSentences: options.capitalizeSentences === true,
    };
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function getFormatterOptionsFromUI() {
    return sanitizeFormatterOptions({
      removePeriods: elements.formatterRemovePeriodsToggle?.checked,
      removeTrailingCommas: elements.formatterRemoveCommasToggle?.checked,
      trimWhitespace: elements.formatterTrimWhitespaceToggle?.checked,
      capitalizeSentences: elements.formatterCapitalizeToggle?.checked,
    });
  }

  function applyFormatterOptionsToUI(options) {
    const safeOptions = sanitizeFormatterOptions(options);
    state.formatterOptions = safeOptions;

    if (elements.formatterRemovePeriodsToggle) {
      elements.formatterRemovePeriodsToggle.checked = safeOptions.removePeriods;
    }
    if (elements.formatterRemoveCommasToggle) {
      elements.formatterRemoveCommasToggle.checked =
        safeOptions.removeTrailingCommas;
    }
    if (elements.formatterTrimWhitespaceToggle) {
      elements.formatterTrimWhitespaceToggle.checked =
        safeOptions.trimWhitespace;
    }
    if (elements.formatterCapitalizeToggle) {
      elements.formatterCapitalizeToggle.checked =
        safeOptions.capitalizeSentences;
    }
  }

  function toJsxString(value) {
    return JSON.stringify(String(value));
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

    // Toggle dropdown on click
    elements.modelSelected.addEventListener("click", () => {
      if (elements.modelDropdown.classList.contains("disabled")) return;
      elements.modelDropdown.classList.toggle("open");
    });

    // Close dropdown when clicking outside
    document.addEventListener("click", (e) => {
      if (!elements.modelDropdown.contains(e.target)) {
        elements.modelDropdown.classList.remove("open");
      }
    });

    // Handle option selection
    const options = elements.modelOptions.querySelectorAll(".dropdown-option");
    options.forEach((opt) => {
      opt.addEventListener("click", () => {
        const value = opt.dataset.value;
        const name = opt.querySelector(".option-name").textContent;
        const size = opt.querySelector(".option-size").textContent;

        // Update hidden input
        elements.modelSelect.value = value;
        state.selectedModel = value;
        saveSetting("model", value);

        // Update selected display
        elements.modelSelected.querySelector(".selected-name").textContent =
          name;
        elements.modelSelected.querySelector(".selected-size").textContent =
          size;

        // Update selection state
        options.forEach((o) => o.classList.remove("selected"));
        opt.classList.add("selected");

        // Close dropdown
        elements.modelDropdown.classList.remove("open");

        logVerbose(`Model: ${name}`);
      });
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
      document.querySelectorAll(".custom-dropdown.open").forEach((d) => {
        if (d !== dropdownEl) d.classList.remove("open");
      });
      dropdownEl.classList.toggle("open");
    });

    // Close dropdown when clicking outside
    document.addEventListener("click", (e) => {
      if (!dropdownEl.contains(e.target)) {
        dropdownEl.classList.remove("open");
      }
    });

    // Handle option selection
    const options = optionsEl.querySelectorAll(".dropdown-option");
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

        const value = opt.dataset.value;
        const text = opt.textContent;

        // Update hidden input
        hiddenInput.value = value;
        state[stateKey] = value;
        saveSetting(settingKey, value);

        // Update selected display
        selectedEl.querySelector(".selected-name").textContent = text;

        // Update selection state
        options.forEach((o) => o.classList.remove("selected"));
        opt.classList.add("selected");

        // Close dropdown
        dropdownEl.classList.remove("open");

        logVerbose(`${logLabel}: ${text}`);
      });
    });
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
        if (elements.deviceSelector.classList.contains("disabled")) return;

        const value = btn.dataset.value;

        // Update state
        state.selectedDevice = value;
        elements.deviceSelect.value = value;
        saveSetting("device", value);

        // Update button states
        buttons.forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");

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
  function updateDeviceSelectorState() {
    if (!elements.deviceSelector) return;

    // Ensure GPU button state is correct first
    updateGpuAvailabilityUI();

    if (state.manualDeviceEnabled) {
      // Enable selector for manual selection
      elements.deviceSelector.classList.remove("disabled");
      elements.deviceSelector.classList.remove("hidden");
      if (elements.deviceAutoLabel)
        elements.deviceAutoLabel.classList.add("hidden");

      // If currently 'auto', switch to default manual selection
      // If GPU is available, default to GPU. If not, default to CPU.
      if (state.selectedDevice === "auto") {
        const defaultDevice = state.gpuAvailable ? "gpu" : "cpu";
        state.selectedDevice = defaultDevice;
        elements.deviceSelect.value = defaultDevice;

        // Update button selection
        const buttons = elements.deviceSelector.querySelectorAll(".device-btn");
        buttons.forEach((btn) => {
          btn.classList.toggle("selected", btn.dataset.value === defaultDevice);
        });
      }
    } else {
      // Disable selector and hide it
      elements.deviceSelector.classList.add("disabled");
      elements.deviceSelector.classList.add("hidden");
      if (elements.deviceAutoLabel)
        elements.deviceAutoLabel.classList.remove("hidden");

      // Reset to Auto when disabling manual
      state.selectedDevice = "auto";
      elements.deviceSelect.value = "auto";
    }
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
    if (gpuBtn) {
      if (!state.gpuAvailable) {
        gpuBtn.disabled = true;
        gpuBtn.classList.add("disabled");
        gpuBtn.title = "No NVIDIA GPU detected";

        // If currently selected, switch to CPU
        if (state.selectedDevice === "gpu" && state.manualDeviceEnabled) {
          state.selectedDevice = "cpu";
          elements.deviceSelect.value = "cpu";

          // Update UI selection
          const buttons =
            elements.deviceSelector.querySelectorAll(".device-btn");
          buttons.forEach((btn) =>
            btn.classList.toggle("selected", btn.dataset.value === "cpu"),
          );
        }
      } else {
        gpuBtn.disabled = false;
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

    if (!dropdown || !searchInput || !optionsContainer) return;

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
            // Dropdown opened - focus search and clear previous search
            setTimeout(() => {
              searchInput.value = "";
              searchInput.dispatchEvent(new Event("input")); // Reset filter
              searchInput.focus();
            }, 50);
          }
        }
      });
    });
    observer.observe(dropdown, { attributes: true });

    // Handle keyboard navigation
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        dropdown.classList.remove("open");
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input"));
      } else if (e.key === "Enter") {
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
        log("AutoCaption ready", "success");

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
      elements.serverIndicator.className = "indicator online";
      elements.serverStatusText.textContent = "Ready";
      elements.serverStatusText.className = "status-text online";

      // Enable controls ONLY if not busy
      if (!state.currentJobId && !state.setupInProgress && !state.isExporting) {
        if (elements.modelDropdown)
          elements.modelDropdown.classList.remove("disabled");
        if (elements.languageDropdown)
          elements.languageDropdown.classList.remove("disabled");
        if (elements.deviceSelector)
          elements.deviceSelector.classList.remove("disabled");
        elements.transcribeBtn.disabled = false;
      }

      // Log GPU status only once and update device selector
      if (statusData && statusData.gpu) {
        state.gpuAvailable = statusData.gpu.available;
        updateGpuAvailabilityUI();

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
      if (elements.modelDropdown)
        elements.modelDropdown.classList.add("disabled");
      if (elements.languageDropdown)
        elements.languageDropdown.classList.add("disabled");
      if (elements.deviceSelector)
        elements.deviceSelector.classList.add("disabled");
      elements.transcribeBtn.disabled = true;
    }
  }

  // ========================================================================
  // Setup & Installation
  // ========================================================================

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

    // Helper to set disabled state for other controls
    const setControlsDisabled = (disabled) => {
      if (elements.deleteModelsBtn)
        elements.deleteModelsBtn.disabled = disabled;

      // Also disable selects during processing
      if (elements.modelDropdown) {
        elements.modelDropdown.classList.toggle("disabled", disabled);
      }
      if (elements.languageDropdown) {
        elements.languageDropdown.classList.toggle("disabled", disabled);
      }
      if (elements.deviceSelector) {
        elements.deviceSelector.classList.toggle("disabled", disabled);
      }
    };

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
        elements.transcribeBtn.disabled = false;
        elements.transcribeBtn.classList.remove("loading");
        if (btnText) btnText.textContent = "Transcribe Sequence";
        elements.cancelBtn.classList.add("hidden");
        setControlsDisabled(false);
        break;
      case "disabled":
        elements.transcribeBtn.disabled = true;
        elements.transcribeBtn.classList.remove("loading");
        if (btnText) btnText.textContent = text || "Transcribe Sequence";
        setControlsDisabled(true);
        break;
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

      state.setupComplete = true;
      log("Setup complete!", "success");
    } catch (error) {
      log("Setup failed", "error");
      logVerbose(error.message);
    } finally {
      state.setupInProgress = false;
      setButtonState(state.apiReady ? "ready" : "disabled");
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
    const etaText = formatEta(meta && meta.remainingMs);
    return etaText ? `${message} · ${etaText}` : message;
  }

  function updateProgressUI(percent, message, meta = null) {
    const displayMessage = getProgressDisplayMessage(message, meta);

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
    // Immediately disable button to prevent double-clicks
    elements.transcribeBtn.disabled = true;

    if (!state.apiReady || !DirectAPI) {
      log("Plugin not ready", "error");
      setButtonState("ready");
      return;
    }

    // Prevent duplicate calls while setup is running
    if (state.setupInProgress) {
      log("Setup is in progress. Please wait...", "warning");
      return; // Button stays disabled
    }

    // Check if setup is needed first
    if (!state.setupComplete) {
      log("Setup required. Downloading dependencies...", "info");
      await runSetup();

      if (!state.setupComplete) {
        log("Setup failed. Cannot transcribe.", "error");
        return;
      }
    }

    // Get active sequence from Premiere Pro
    const csInterface = new CSInterface();

    csInterface.evalScript(
      'app.project.activeSequence ? app.project.activeSequence.name : ""',
      async (sequenceName) => {
        if (!sequenceName) {
          log("No active sequence found. Please open a sequence.", "error");
          setButtonState("ready");
          return;
        }

        log(`Transcribing: ${sequenceName}`, "info");

        // Get project path for output
        csInterface.evalScript("app.project.path", async (projectPath) => {
          if (!projectPath) {
            log("Please save your project first.", "error");
            setButtonState("ready");
            return;
          }

          // Export audio from sequence first
          state.isExporting = true;
          setButtonState("disabled", "Exporting Audio...");

          const exportResult = await exportSequenceAudio(
            projectPath,
            sequenceName,
          );
          const audioPath =
            typeof exportResult === "string"
              ? exportResult
              : exportResult && exportResult.audioPath;

          state.isExporting = false;

          if (!audioPath) {
            log("Failed to export audio from sequence", "error");
            setButtonState("ready");
            return;
          }

          // Start transcription
          await runTranscription(audioPath, projectPath, sequenceName, {
            maxSubtitleEndTime:
              exportResult && typeof exportResult === "object"
                ? exportResult.timelineDurationSeconds
                : null,
          });
        });
      },
    );
  }

  /**
   * Ensure the premiere.jsx file is loaded
   * This fixes issues where $._PPP_ is undefined on some installations
   */
  let jsxLoadAttempted = false;

  async function ensureJSXLoaded() {
    return new Promise((resolve) => {
      const csInterface = new CSInterface();
      const extPath = getExtensionRootPath();
      const path = require("path");
      const jsxPath = path.join(extPath, "jsx", "premiere.jsx");

      // Convert to forward slashes for ExtendScript
      const escapedPath = jsxPath.replace(/\\/g, "/");

      // Always try to load/reload the JSX on first call per session
      // This ensures it's loaded even if the check is unreliable
      if (!jsxLoadAttempted) {
        jsxLoadAttempted = true;
        logVerbose("Loading ExtendScript...");
        logVerbose(`JSX path: ${escapedPath}`);

        // Use $.evalFile with try-catch in ExtendScript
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

        csInterface.evalScript(loadScript, (result) => {
          logVerbose(`JSX load result: ${result}`);

          if (result === "OK") {
            logVerbose("ExtendScript loaded");
            resolve(true);
          } else if (result === "LOADED_BUT_NO_PPP") {
            log("Script loading issue", "warning");
            logVerbose("JSX loaded but $._PPP_ not defined");
            resolve(false);
          } else if (result && result.startsWith("ERROR:")) {
            log("Script loading failed", "error");
            logVerbose(`JSX error: ${result.substring(6)}`);
            resolve(false);
          } else if (
            result === "EvalScript error." ||
            (typeof result === "string" && result.includes("error"))
          ) {
            // JSX load had issues but we use inline scripts anyway
            logVerbose(
              "JSX load result unclear, but inline export will still work",
            );
            resolve(true);
          } else {
            // Unknown result - assume it might have worked, verify
            csInterface.evalScript(
              'typeof $._PPP_ !== "undefined" ? "OK" : "NO"',
              (verifyResult) => {
                if (verifyResult === "OK") {
                  logVerbose("ExtendScript verified");
                  resolve(true);
                } else {
                  logVerbose(`JSX verification: ${verifyResult}`);
                  resolve(false);
                }
              },
            );
          }
        });
      } else {
        // Already attempted - just verify it's still loaded
        csInterface.evalScript(
          'typeof $._PPP_ !== "undefined" ? "OK" : "NO"',
          (result) => {
            if (result === "OK") {
              logVerbose("JSX still loaded");
              resolve(true);
            } else {
              // Try to reload
              logVerbose("JSX needs reload...");
              jsxLoadAttempted = false;
              ensureJSXLoaded().then(resolve);
            }
          },
        );
      }
    });
  }

  async function exportSequenceAudio(projectPath, sequenceName) {
    // First ensure JSX is loaded
    const jsxLoaded = await ensureJSXLoaded();

    try {
      const csInterface = new CSInterface();
      let assetsDir = "";
      let tempDir = "";

      // Use DirectAPI paths if available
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

      // Use preset directly from plugin assets folder
      const presetPath = path.join(assetsDir, "AudioWav.epr");

      if (!fs.existsSync(presetPath)) {
        log("Audio export preset not found", "error");
        logVerbose(`Missing: ${presetPath}`);
        return null;
      }

      // Ensure forward slashes for JSX
      const safePresetArg = presetPath.replace(/\\/g, "/");

      const outputWav =
        tempDir.replace(/\\/g, "/") +
        "/" +
        sequenceName.replace(/[^a-zA-Z0-9_\-]/g, "_") +
        "_audio.wav";

      logVerbose("Exporting audio from sequence...");
      logVerbose(`Using Preset: ${safePresetArg}`);
      logVerbose(`Output: ${outputWav}`);

      return new Promise((resolve) => {
        // Build inline export script as fallback
        // This exports the sequence using the preset - preset controls audio-only export
        const inlineExportScript = `
                    (function() {
                        var debugSteps = [];
                        try {
                            var seq = app.project.activeSequence;
                            if (!seq) return JSON.stringify({ success: false, message: "No active sequence" });

                            function secondsFromTime(value) {
                                var TICKS_PER_SECOND = 254016000000;
                                if (value === undefined || value === null) return null;
                                if (typeof value === "number") return value > 1000000 ? value / TICKS_PER_SECOND : value;
                                if (typeof value === "string") {
                                    var parsed = parseFloat(value);
                                    if (isNaN(parsed)) return null;
                                    return parsed > 1000000 ? parsed / TICKS_PER_SECOND : parsed;
                                }
                                if (value.seconds !== undefined) {
                                    var seconds = parseFloat(value.seconds);
                                    return isNaN(seconds) ? null : seconds;
                                }
                                if (value.ticks !== undefined) {
                                    var ticks = parseFloat(value.ticks);
                                    return isNaN(ticks) ? null : ticks / 254016000000;
                                }
                                return null;
                            }

                            function getSequenceDurationSeconds(seq) {
                                var inSeconds = null;
                                var outSeconds = null;
                                try {
                                    if (typeof seq.getInPoint === "function") inSeconds = secondsFromTime(seq.getInPoint());
                                    if (typeof seq.getOutPoint === "function") outSeconds = secondsFromTime(seq.getOutPoint());
                                } catch (rangeErr) {
                                    debugSteps.push("Range read error: " + rangeErr.toString());
                                }

                                if (outSeconds !== null && outSeconds > 0) {
                                    if (inSeconds !== null && outSeconds > inSeconds) return outSeconds - inSeconds;
                                    return outSeconds;
                                }

                                var endSeconds = secondsFromTime(seq.end);
                                if (endSeconds !== null && endSeconds > 0) return endSeconds;

                                var durationSeconds = secondsFromTime(seq.duration);
                                if (durationSeconds !== null && durationSeconds > 0) return durationSeconds;

                                return null;
                            }

                            var timelineDurationSeconds = getSequenceDurationSeconds(seq);
                            
                            var outFile = new File(${toJsxString(outputWav)});
                            var outFsName = outFile.fsName;
                            
                            var presetFile = new File(${toJsxString(safePresetArg)});
                            if (!presetFile.exists) {
                                return JSON.stringify({ success: false, message: "Preset not found: " + presetFile.fsName });
                            }
                            var presetFsName = presetFile.fsName;
                            
                            if (!outFile.parent.exists) outFile.parent.create();
                            if (outFile.exists) outFile.remove();
                            
                            debugSteps.push("Out: " + outFsName);
                            debugSteps.push("Preset: " + presetFsName);
                            
                            // Try Direct Export first
                            if (typeof seq.exportAsMediaDirect === 'function') {
                                debugSteps.push("Using exportAsMediaDirect");
                                var range = 1; // ENCODE_IN_TO_OUT
                                if (app.encoder && app.encoder.ENCODE_IN_TO_OUT !== undefined) {
                                    range = app.encoder.ENCODE_IN_TO_OUT;
                                }
                                
                                try {
                                    seq.exportAsMediaDirect(outFsName, presetFsName, range);
                                } catch (directErr) {
                                    debugSteps.push("Direct export exception: " + directErr.toString());
                                }
                                
                                // Wait for file
                                for (var w = 0; w < 30; w++) {
                                    if (outFile.exists) {
                                        $.sleep(500);
                                        return JSON.stringify({ success: true, message: "Export OK", debug: debugSteps, timelineDurationSeconds: timelineDurationSeconds });
                                    }
                                    $.sleep(500);
                                }
                            } else {
                                debugSteps.push("exportAsMediaDirect not available");
                            }
                            
                            // Fallback: AME
                            if (!outFile.exists && app.encoder) {
                                debugSteps.push("Trying AME fallback");
                                try {
                                    app.encoder.launchEncoder();
                                    var jobID = app.encoder.encodeSequence(seq, outFsName, presetFsName, 0, 1);
                                    if (jobID) {
                                        app.encoder.startBatch();
                                        for (var k = 0; k < 60; k++) {
                                            if (outFile.exists) {
                                                $.sleep(1000);
                                                return JSON.stringify({ success: true, message: "AME Export OK", debug: debugSteps, timelineDurationSeconds: timelineDurationSeconds });
                                            }
                                            $.sleep(1000);
                                        }
                                    }
                                } catch (ameErr) {
                                    debugSteps.push("AME error: " + ameErr.toString());
                                }
                            }
                            
                            return JSON.stringify({ success: false, message: "Export failed", debug: debugSteps });
                            
                        } catch (e) {
                            return JSON.stringify({ success: false, message: "Exception: " + e.toString(), debug: debugSteps });
                        }
                    })()
                `;

        // Try $._PPP_ first if JSX loaded, otherwise use inline script
        const script = jsxLoaded
          ? `(typeof $._PPP_ !== 'undefined' && $._PPP_.exportSequenceAudio) ? $._PPP_.exportSequenceAudio(${toJsxString(sequenceName)}, ${toJsxString(outputWav)}, ${toJsxString(safePresetArg)}) : ${inlineExportScript}`
          : inlineExportScript;

        csInterface.evalScript(script, (result) => {
          try {
            // Check for EvalScript error
            if (result === "EvalScript error." || result === "undefined") {
              logVerbose("Primary script returned error, checking file...");

              waitForFileReady(outputWav, fs, 1500).then((stats) => {
                if (stats) {
                  logVerbose(
                    `Export succeeded despite script error (${formatMB(stats.size)}MB)`,
                  );
                  resolve({
                    audioPath: outputWav,
                    timelineDurationSeconds: null,
                  });
                  return;
                }

                // File doesn't exist, try inline fallback
                logVerbose("File not found, trying inline fallback...");
                csInterface.evalScript(inlineExportScript, (fallbackResult) => {
                  handleExportResult(fallbackResult, outputWav, fs, resolve);
                });
              });
              return;
            }

            handleExportResult(result, outputWav, fs, resolve);
          } catch (e) {
            logVerbose(`Export parse error: ${e.message}`);
            logVerbose(`Raw result: ${result}`);
            // Still check if file exists
            waitForFileReady(outputWav, fs, 1000).then((stats) => {
              if (stats) {
                logVerbose("File exists despite error");
                resolve({
                  audioPath: outputWav,
                  timelineDurationSeconds: null,
                });
                return;
              }
              resolve(null);
            });
          }
        });
      });
    } catch (e) {
      log("Export preparation failed", "error");
      logVerbose(e.message);
      return null;
    }
  }

  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(2);
  }

  function getReadyFileStats(filePath, fs, minBytes = 1000) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const stats = fs.statSync(filePath);
      return stats.size > minBytes ? stats : null;
    } catch (e) {
      return null;
    }
  }

  function waitForFileReady(filePath, fs, timeoutMs = 1000, intervalMs = 250) {
    const startedAt = Date.now();
    let lastSize = -1;
    let stableChecks = 0;

    return new Promise((resolve) => {
      const check = () => {
        const stats = getReadyFileStats(filePath, fs);
        if (stats) {
          if (stats.size === lastSize) {
            stableChecks++;
          } else {
            stableChecks = 0;
            lastSize = stats.size;
          }

          if (stableChecks >= 1) {
            resolve(stats);
            return;
          }
        }

        if (Date.now() - startedAt >= timeoutMs) {
          resolve(stats);
          return;
        }

        setTimeout(check, intervalMs);
      };

      check();
    });
  }

  function handleExportResult(result, outputWav, fs, resolve) {
    // Helper to check if file actually exists (export might succeed even if script returns error)
    const resolveIfReady = (stats, data = null) => {
      if (!stats) return false;
      logVerbose(`Export file found: ${formatMB(stats.size)}MB`);
      const timelineDurationSeconds =
        data && Number.isFinite(Number(data.timelineDurationSeconds))
          ? Number(data.timelineDurationSeconds)
          : null;
      if (timelineDurationSeconds) {
        logVerbose(
          `Timeline duration: ${timelineDurationSeconds.toFixed(3)}s`,
        );
      }
      resolve({
        audioPath: outputWav,
        timelineDurationSeconds,
      });
      return true;
    };

    // First check: EvalScript error but file might exist
    if (result === "EvalScript error." || result === "undefined" || !result) {
      logVerbose("Script returned error, checking if file exists anyway...");
      waitForFileReady(outputWav, fs, 1000).then((stats) => {
        if (resolveIfReady(stats)) {
          logVerbose("Export succeeded despite script error");
        } else {
          log("Audio export failed", "error");
          resolve(null);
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
        waitForFileReady(outputWav, fs, 500).then((stats) => {
          if (resolveIfReady(stats, data)) {
            return;
          } else {
            log("Export file not created", "error");
            resolve(null);
          }
        });
      } else {
        // Even if script says failed, check if file exists
        waitForFileReady(outputWav, fs, 1000).then((stats) => {
          if (resolveIfReady(stats, data)) {
            logVerbose("File exists despite script reporting failure");
          } else {
            log("Audio export failed", "error");
            logVerbose(`Reason: ${data.message}`);
            if (data.debug) {
              logVerbose(`Debug info: ${data.debug.join(" | ")}`);
            }
            resolve(null);
          }
        });
      }
    } catch (e) {
      // JSON parse error, but maybe file exists
      logVerbose(`Script result parse error: ${e.message}`);
      waitForFileReady(outputWav, fs, 1000).then((stats) => {
        if (resolveIfReady(stats)) {
          logVerbose("File exists despite parse error");
        } else {
          log("Audio export failed", "error");
          logVerbose(`Raw result: ${result}`);
          resolve(null);
        }
      });
    }
  }

  async function runTranscription(
    audioPath,
    projectPath,
    sequenceName,
    exportMeta = {},
  ) {
    // Update UI - show Transcribing state
    setButtonState("transcribing");
    state.lastProgress = { percent: -1, message: "" };

    // Get project directory from project path
    const path = require("path");
    const fs = require("fs");
    const normalizedPath = projectPath.replace(/\\/g, "/");
    const lastSlash = normalizedPath.lastIndexOf("/");
    const projectDir = normalizedPath.substring(0, lastSlash);
    const outputDir = path.join(projectDir, "AutoCaption").replace(/\//g, "\\");

    // Ensure output directory exists
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const outputBaseName = sanitizeFileName(sequenceName);

    // Versioning: All files have _1, _2, _3, etc. suffix for consistency
    let vCounter = 1;
    let outputFileName = `${outputBaseName}_${vCounter}.srt`;
    let outputPath = path.join(outputDir, outputFileName);

    while (fs.existsSync(outputPath)) {
      vCounter++;
      outputFileName = `${outputBaseName}_${vCounter}.srt`;
      outputPath = path.join(outputDir, outputFileName);
    }

    try {
      state.currentJobId = "active";

      const result = await DirectAPI.transcribe(
        {
          audioPath: audioPath.replace(/\//g, "\\"),
          outputPath: outputPath,
          model: state.selectedModel,
          language: state.selectedLanguage,
          // 'auto' means let the system decide (prefer GPU if available)
          // 'gpu' means force GPU, 'cpu' means force CPU
          useGpu: state.selectedDevice !== "cpu",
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

      await handleTranscriptionComplete(result);
    } catch (error) {
      // Don't log error if cancelled
      if (!error.message.toLowerCase().includes("cancelled")) {
        log("Transcription failed", "error");
        logVerbose(error.message);
      }
    } finally {
      // Clean up temp audio file
      try {
        if (audioPath && fs.existsSync(audioPath)) {
          fs.unlinkSync(audioPath);
          logVerbose("Temp audio file cleaned up");
        }
      } catch (e) {
        logVerbose(`Could not delete temp audio: ${e.message}`);
      }

      resetTranscribeUI();
    }
  }

  async function handleTranscriptionComplete(result) {
    updateModelDropdownIcons(null, "", true); // Update icons to show downloaded status
    log(
      `Done! Created ${result.subtitleCount} subtitles`,
      "success",
    );
    logVerbose(`SRT: ${result.srtPath}`);

    // Auto-import to timeline
    const importResult = await importSrtToTimeline(
      result.srtPath,
      state.saveSrtEnabled,
    );

    if (!state.saveSrtEnabled) {
      if (importResult && importResult.mode === "track") {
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
    } catch (e) {
      logVerbose(`Could not remove temporary SRT: ${e.message}`);
    }
  }

  function cancelTranscription() {
    try {
      if (DirectAPI) {
        DirectAPI.cancelTranscription();
      }

      if (state.setupInProgress) {
        log("Setup cancelled", "warning");
        state.setupInProgress = false;
      } else if (state.currentJobId) {
        log("Transcription cancelled", "warning");
      }
    } catch (error) {
      log("Cancel failed", "error");
      logVerbose(error.message);
    }
    resetTranscribeUI();
  }

  function resetTranscribeUI() {
    state.currentJobId = null;
    setButtonState("ready");
  }

  // ========================================================================
  // ========================================================================
  // SRT Import to Timeline
  // ========================================================================

  function importSrtToTimeline(srtPath, saveSrtEnabled) {
    const csInterface = new CSInterface();
    const escapedPath = srtPath.replace(/\\/g, "/");
    const keepInBin = !!saveSrtEnabled;

    const script = `
            (function() {
                var debugLog = [];
                try {
                    var seq = app.project.activeSequence;
                    if (!seq) return 'ERROR:No active sequence';
                    
                    var srtFile = new File(${toJsxString(escapedPath)});
                    if (!srtFile.exists) return 'ERROR:SRT file not found at ' + srtFile.fsName;
                    
                    // Step 1: Import SRT to Project Panel first
                    var rootItem = app.project.rootItem;
                    var keepInBin = ${keepInBin ? "true" : "false"};
                    var importTarget = rootItem;

                    if (keepInBin) {
                        var autoCaptionBin = null;
                        
                        // Find/Create Bin
                        for (var i = 0; i < rootItem.children.numItems; i++) {
                            var child = rootItem.children[i];
                            if (child.name === 'AutoCaption' && child.type === 2) {
                                autoCaptionBin = child;
                                break;
                            }
                        }
                        if (!autoCaptionBin) autoCaptionBin = rootItem.createBin('AutoCaption');
                        importTarget = autoCaptionBin;
                    }

                    function cleanupImportedProjectItem(projectItem) {
                        if (keepInBin || !projectItem) return 'kept';

                        try {
                            function removeViaTempBin() {
                                if (typeof projectItem.moveBin === 'function' && typeof rootItem.createBin === 'function') {
                                    var deleteBinName = 'AutoCaption Temp Delete ' + new Date().getTime();
                                    var deleteBin = rootItem.createBin(deleteBinName);
                                    if (deleteBin && typeof deleteBin.deleteBin === 'function') {
                                        projectItem.moveBin(deleteBin);
                                        return deleteBin.deleteBin() ? 'removed_via_temp_bin' : 'temp_bin_delete_returned_false';
                                    }
                                }
                                return 'remove_not_supported';
                            }

                            if (typeof projectItem.remove === 'function') {
                                if (projectItem.remove()) return 'removed';
                            }

                            return removeViaTempBin();
                        } catch (cleanupErr) {
                            return 'remove_failed: ' + cleanupErr.toString();
                        }
                    }
                    
                    // Import file
                    var importResult = app.project.importFiles([srtFile.fsName], true, importTarget, false);
                    if (!importResult) return 'ERROR:importFiles returned false. Debug: ' + debugLog.join('; ');
                    
                    // Step 2: Find the imported ProjectItem
                    var importedItem = null;
                    var searchName = decodeURI(srtFile.name); // Decode URI to handle spaces (%20)
                    var searchNameNoExt = searchName.replace('.srt', ''); 
                    
                    for (var i = 0; i < importTarget.children.numItems; i++) {
                        var item = importTarget.children[i];
                        // Match with or without extension
                        if (item.name === searchName || item.name === searchNameNoExt) {
                            importedItem = item;
                            break;
                        }
                    }

                    if (!importedItem) {
                         // List items in bin for debugging
                        var binItems = [];
                        for (var i = 0; i < importTarget.children.numItems; i++) {
                            binItems.push(importTarget.children[i].name);
                        }
                        return 'ERROR:Imported item not found. Items in target: [' + binItems.join(', ') + ']. Looking for: ' + searchName;
                    }

                    // Step 3: Create Caption Track using the ProjectItem
                    if (typeof seq.createCaptionTrack === 'function') {
                        try {
                            // Format: projectItem, time, format
                            // Using "Subtitle" format (default) or trying others if needed
                            // Note: Documentation says format is optional, default is Subtitle
                            
                            var result = seq.createCaptionTrack(importedItem, 0);
                            if (result) {
                                $.sleep(500);
                                var cleanupResult = cleanupImportedProjectItem(importedItem);
                                return 'SUCCESS_TRACK:' + cleanupResult;
                            }
                            
                            // If false, maybe try specific format?
                            // Sequence.CAPTION_FORMAT_SUBTITLE is likely a constant, but we can try passing nothing first
                            
                            debugLog.push("createCaptionTrack returned false");
                            
                        } catch(e) {
                            debugLog.push("createCaptionTrack failed: " + e.toString());
                        }
                    } else {
                        debugLog.push("createCaptionTrack not supported");
                    }
                    
                    // Fallback: If we got here, we have the item but createCaptionTrack failed/unsupported.
                    // We return SUCCESS_BIN so user knows it's in the bin.
                    return 'SUCCESS_BIN'; 
                    
                } catch(e) {
                    return 'ERROR:Exception: ' + e.toString() + '. Debug: ' + debugLog.join('; ');
                }
            })()
        `;

    return new Promise((resolve) => {
      csInterface.evalScript(script, (result) => {
        if (result && result.indexOf("SUCCESS_TRACK") === 0) {
          log("Captions added to timeline!", "success");
          if (!saveSrtEnabled) {
            logVerbose(`Premiere SRT item cleanup: ${result.substring(14)}`);
          }
          resolve({ success: true, mode: "track", result });
        } else if (result === "SUCCESS_BIN") {
          const fallbackMessage = saveSrtEnabled
            ? "SRT imported to AutoCaption bin. Could not auto-add to timeline."
            : "SRT imported to Project panel for caption creation, but could not auto-add to timeline.";
          log(fallbackMessage, "info");
          resolve({ success: true, mode: "bin", result });
        } else if (typeof result === "string" && result.startsWith("ERROR:")) {
          log(
            "Import failed. SRT file was created but not added automatically.",
            "warning",
          );
          logVerbose(`Import detail: ${result.substring(6)}`);
          resolve({ success: false, mode: "error", result });
        } else {
          logVerbose(`Import result: ${result}`);
          resolve({ success: false, mode: "unknown", result });
        }
      });
    });
  }

  // ========================================================================
  // Settings & Cleanup
  // ========================================================================

  function openSettings() {
    elements.settingsModal.classList.remove("hidden");
    refreshModelUIs();
  }

  function closeSettings() {
    elements.settingsModal.classList.add("hidden");
    elements.uninstallStatus.classList.add("hidden");
    resetDiagnosticsUI();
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
      elements.deleteModelsBtn.disabled = false;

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
    const modelItem = buttonElement.closest(".model-item");
    const modelName = modelItem.querySelector(".model-name").textContent;

    const confirmed = await showConfirmDialog(
      `Delete ${modelName} Model`,
      `This will delete the ${modelName} model (${modelItem.querySelector(".model-size").textContent}). It will be re-downloaded when needed. Continue?`,
    );

    if (!confirmed) return;

    try {
      // Show loading state (CSS handles hiding icon and showing spinner)
      buttonElement.classList.add("deleting");

      if (DirectAPI) {
        DirectAPI.deleteModel(modelKey);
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
      try {
        await DirectAPI.cancelModelDownload(modelKey);
        log(`Cancelling download for ${modelKey}...`, "info");
      } catch (e) {
        logVerbose("Cancel signal failed: " + e.message);
      }
      return;
    }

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

    log(`Downloading ${modelKey} model...`, "info");

    try {
      await DirectAPI.downloadModel(modelKey, (percent) => {
        // Update tooltip with progress
        btnElement.title = `Downloading: ${percent}% (Click to Cancel)`;

        // Update Main Button via Helper
        setButtonState("transcribing", `Downloading Model: ${percent}%`);
      });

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
          option.appendChild(indicator);
        } else {
          // Add download button for missing models
          const downloadBtn = document.createElement("span");
          downloadBtn.className = "option-btn download";
          downloadBtn.innerHTML = ICONS.download; // Down arrow
          downloadBtn.title = "Click to download model";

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
    return new Promise((resolve) => {
      elements.confirmTitle.textContent = title;
      elements.confirmMessage.textContent = message;
      elements.confirmDialog.classList.remove("hidden");

      const handleOk = () => {
        cleanup();
        resolve(true);
      };

      const handleCancel = () => {
        cleanup();
        resolve(false);
      };

      const cleanup = () => {
        elements.confirmDialog.classList.add("hidden");
        elements.confirmOkBtn.removeEventListener("click", handleOk);
        elements.confirmCancelBtn.removeEventListener("click", handleCancel);
      };

      elements.confirmOkBtn.addEventListener("click", handleOk);
      elements.confirmCancelBtn.addEventListener("click", handleCancel);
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
    const confirmed = await showConfirmDialog(
      "Delete All AI Models",
      "This will delete ALL downloaded AI models to free up disk space. They will be re-downloaded when needed. Continue?",
    );

    if (!confirmed) return;

    try {
      elements.uninstallStatus.textContent = "Clearing all AI models...";
      elements.uninstallStatus.className = "status-message";
      elements.uninstallStatus.classList.remove("hidden");

      if (DirectAPI) {
        DirectAPI.cleanupModels();
      }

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
    cleanedPath = decodeURIComponent(cleanedPath);

    // Remove /index.html if present
    cleanedPath = cleanedPath.replace(/\/index\.html$/i, "");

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
    elements.settingsBtn.addEventListener("click", openSettings);
    elements.closeModalBtn.addEventListener("click", closeSettings);
    elements.settingsModal.addEventListener("click", (e) => {
      if (e.target === elements.settingsModal) closeSettings();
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
    [
      elements.formatterRemovePeriodsToggle,
      elements.formatterRemoveCommasToggle,
      elements.formatterTrimWhitespaceToggle,
      elements.formatterCapitalizeToggle,
    ].forEach((control) => {
      if (!control) return;
      control.addEventListener("change", () => {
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

    // Clear Log Button
    if (elements.clearLogBtn) {
      elements.clearLogBtn.addEventListener("click", () => {
        clearLog();
      });
    }

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeSettings();
        elements.confirmDialog.classList.add("hidden");
      }
    });
  }

  // ========================================================================
  // Settings Management
  // ========================================================================

  function loadSettings() {
    try {
      if (!DirectAPI) return;

      const settings = DirectAPI.getSettings();
      logVerbose("Loaded: " + JSON.stringify(settings));

      if (settings.model) {
        state.selectedModel = settings.model;
        elements.modelSelect.value = settings.model;

        // Update custom dropdown display
        const selectedOpt = elements.modelOptions?.querySelector(
          `[data-value="${settings.model}"]`,
        );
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
        }
      }
      if (settings.language) {
        state.selectedLanguage = settings.language;
        elements.languageSelect.value = settings.language;

        // Update custom dropdown display
        const langOpt = elements.languageOptions?.querySelector(
          `[data-value="${settings.language}"]`,
        );
        if (langOpt && elements.languageSelected) {
          elements.languageSelected.querySelector(
            ".selected-name",
          ).textContent = langOpt.textContent;
          // Update selection state
          elements.languageOptions
            .querySelectorAll(".dropdown-option")
            .forEach((o) => o.classList.remove("selected"));
          langOpt.classList.add("selected");
        }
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
            btn.classList.toggle(
              "selected",
              btn.dataset.value === settings.device,
            );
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
      DirectAPI.saveSettings(payload);
    } catch (e) {
      logVerbose("Failed to save setting: " + e.message);
    }
  }

  // ========================================================================
  // Initialization
  // ========================================================================

  function init() {
    // Initialize event listeners
    initEventListeners();

    // Initialize Theme Manager

    // Check status and initialize (no server needed!)
    setTimeout(() => {
      if (DirectAPI) {
        if (DirectAPI.initPaths) DirectAPI.initPaths();
        loadSettings();
        checkStatus();
        refreshModelUIs(true); // Show which models are already downloaded
      } else {
        log("Failed to initialize plugin: DirectAPI not loaded", "error");
        log("Check console (F12) for detailed errors", "error");
        updateUI(false);
      }
    }, 100);
  }

  // Initialize when DOM is ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
