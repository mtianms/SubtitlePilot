"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../plugin/client/js/main.js"), "utf8");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function element(tag = "div") {
  const classes = new Set();
  const listeners = new Map();
  let text = "";
  return {
    tagName: tag.toUpperCase(),
    get parentElement() { return this.parent; },
    disabled: false,
    dataset: {},
    style: {},
    children: [],
    get textContent() { return text + this.children.map((child) => child.textContent).join(""); },
    set textContent(value) { text = value; this.children.length = 0; },
    attributes: {},
    get className() { return [...classes].join(" "); },
    set className(value) {
      classes.clear();
      for (const name of value.split(/\s+/)) {
        if (name) classes.add(name);
      }
    },
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle(name, enabled) {
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    dispatchEvent(event) {
      event.target ||= this;
      for (const handler of listeners.get(event.type) || []) handler(event);
    },
    focus() { this.focused = true; },
    appendChild(child) { child.parent = this; this.children.push(child); },
    remove() {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    },
    replaceWith(next) {
      if (!this.parent) return;
      next.parent = this.parent;
      this.parent.children[this.parent.children.indexOf(this)] = next;
      this.parent = null;
    },
    contains(node) {
      return this === node || this.children.some((child) => child.contains(node));
    },
  };
}

function loadPanel(apiOverrides = {}, evalScript = (_script, callback) => callback("OK"), appSkinInfo) {
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const nodes = new Map();
  const api = {
    init() {},
    getPaths: () => ({
      modelsDir: "models", defaultModelsDir: "models", tempDir: os.tmpdir(),
      pluginDir: path.resolve(__dirname, "../plugin"),
    }),
    normalizeFormatterOptions: require("../plugin/lib/utils").normalizeFormatterOptions,
    parseVocabulary: require("../plugin/lib/utils").parseVocabulary,
    cancelTranscription() {},
    getDownloadedModels: () => [],
    ...apiOverrides,
  };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = {
    require(name) {
      if (name.endsWith("api.js") || name.endsWith("lib/api")) return api;
      return require(name);
    },
    CSInterface: class {
      getSystemPath() { return path.resolve(__dirname, "../plugin"); }
      getHostEnvironment() { return { appSkinInfo }; }
      evalScript(script, callback) { evalScript(script, callback); }
    },
    SystemPath: { EXTENSION: "extension" },
    process,
    Buffer,
    Date: ClockDate,
    MutationObserver: class { observe() {} },
    console: { debug() {}, log() {}, warn() {}, error() {} },
    document: {
      readyState: "loading",
      documentElement: element(),
      body: element(),
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById(id) {
        if (id === "device-selector") return null;
        if (!nodes.has(id)) {
          const node = element(id === "model-selected" ? "button" : "div");
          node.focus = () => {
            node.focused = true;
            this.activeElement = node;
          };
          nodes.set(id, node);
        }
        return nodes.get(id);
      },
      createElement: element,
      createDocumentFragment: () => element(),
      createTextNode: (text) => ({ textContent: text }),
    },
    window: { addEventListener() {}, scrollBy() {}, innerHeight: 400, innerWidth: 480 },
    setTimeout(fn, delay) {
      const id = ++nextTimer;
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  // Expose the existing closure for tests without adding a production test API.
  const end = source.lastIndexOf("})();");
  const exposed = `globalThis.panel = {
    state, elements, startTranscription, cancelTranscription, handleExportResult, applyHostTheme,
    exportSequenceAudio, deleteIndividualModel, deleteModelsCache, handleTranscriptionComplete,
    initDropdownKeyboard, initDropdownSearch, initModelDropdown, updateModelDropdownIcons,
    loadSettings, initEventListeners,
    changeModelsDir, describeRange, showNotice, clearNotice,
    renderSequenceInfo, refreshSequenceInfo, window,
    applyDeviceSelectionToUI, updateUI,
    setSequenceReader(fn) { getActiveSequenceContext = fn; },
    setExporter(fn) { exportSequenceAudio = fn; },
    setConfirmation(fn) { showConfirmDialog = fn; }
  };`;
  vm.runInNewContext(source.slice(0, end) + exposed + source.slice(end), context);
  const panel = context.panel;
  for (const id of ["panel-notice-action", "panel-notice-close", "panel-notice-timer"]) {
    panel.elements.panelNotice.appendChild(context.document.getElementById(id));
  }
  Object.assign(panel.state, {
    apiReady: true, setupComplete: true, startupReady: true, modelReady: true,
  });
  return {
    ...panel,
    document: context.document,
    advance(milliseconds) {
      const endTime = now + milliseconds;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > endTime) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = endTime;
    },
  };
}

for (const type of ["success", "info", "warning"]) {
  test(`${type} notice fades after eight seconds and clears 200ms later`, () => {
    const panel = loadPanel();
    const { panelNotice, panelNoticeText } = panel.elements;
    panel.showNotice("A", type);
    panel.advance(7999);
    assert.equal(panelNoticeText.textContent, "A");
    assert.equal(panelNotice.classList.contains("is-leaving"), false);
    panel.advance(1);
    assert.equal(panelNotice.classList.contains("is-leaving"), true);
    panel.advance(199);
    assert.equal(panelNoticeText.textContent, "A");
    panel.advance(1);
    assert.equal(panelNoticeText.textContent, "");
  });
}

for (const firstExit of ["mouseleave", "focusout"]) {
  test(`notice stays paused when ${firstExit} leaves the other pause active`, () => {
    const panel = loadPanel();
    panel.initEventListeners();
    const { panelNotice, panelNoticeText, panelNoticeClose } = panel.elements;
    const send = (type, relatedTarget) => panelNotice.dispatchEvent({ type, relatedTarget });
    panel.showNotice("A", "info", { label: "Show SRT", run() {} });
    panel.advance(3000);
    send("mouseenter");
    send("focusin");
    send(firstExit);
    if (firstExit === "mouseleave") {
      panel.advance(4000);
      send("focusout", panelNoticeClose);
      panel.advance(6000);
    } else {
      panel.advance(10000);
    }
    assert.equal(panelNoticeText.textContent, "A");
    send(firstExit === "mouseleave" ? "focusout" : "mouseleave");
    panel.advance(4999);
    assert.equal(panelNoticeText.textContent, "A");
    panel.advance(201);
    assert.equal(panelNoticeText.textContent, "");
  });
}

test("dismissing a notice returns focus to an operable button", () => {
  for (const [transcribeDisabled, cancelHidden, cancelDisabled, expected] of [
    [false, true, false, "transcribeBtn"],
    [true, false, false, "cancelBtn"],
    [true, true, false, "settingsBtn"],
    [true, false, true, "settingsBtn"],
  ]) {
    const panel = loadPanel();
    const { transcribeBtn, cancelBtn, panelNoticeText, panelNoticeClose } = panel.elements;
    let focused;
    for (const name of ["transcribeBtn", "cancelBtn", "settingsBtn"]) {
      panel.elements[name].focus = () => { focused = name; };
    }
    transcribeBtn.disabled = transcribeDisabled;
    cancelBtn.disabled = cancelDisabled;
    cancelBtn.classList.toggle("hidden", cancelHidden);
    panel.initEventListeners();
    panel.showNotice("Warning", "warning");
    panelNoticeClose.dispatchEvent({ type: "click" });
    assert.equal(panelNoticeText.textContent, "");
    assert.equal(focused, expected);
  }
});

const settingsSaveWarning = "Some settings changes could not be saved. They may reset when SubtitlePilot reopens.";

test("main panel settings save failure leaves the choice and shows a persistent notice", () => {
  const panel = loadPanel({ saveSettings: () => ({ success: false }) });
  const { settingsModal, saveSrtToggle, panelNoticeText } = panel.elements;
  settingsModal.classList.add("hidden");
  panel.initEventListeners();
  saveSrtToggle.checked = !panel.state.saveSrtEnabled;
  saveSrtToggle.dispatchEvent({ type: "change" });
  panel.advance(30_000);
  assert.equal(panelNoticeText.textContent, settingsSaveWarning);
  assert.equal(panel.state.saveSrtEnabled, saveSrtToggle.checked);
});

test("Settings dialog save failure stays visible until close without a toast", () => {
  let fail = false;
  const panel = loadPanel({ saveSettings() {
    if (fail) throw new Error("write rejected");
    return { success: true };
  } });
  const { settingsModal, settingsBtn, closeModalBtn, verboseLoggingToggle, panelNoticeText } = panel.elements;
  const status = panel.document.getElementById("settings-save-status");
  settingsModal.classList.add("hidden");
  panel.initEventListeners();
  settingsBtn.dispatchEvent({ type: "click" });
  verboseLoggingToggle.checked = true;
  verboseLoggingToggle.dispatchEvent({ type: "change" });
  assert.equal(status.textContent, "");
  fail = true;
  verboseLoggingToggle.checked = false;
  verboseLoggingToggle.dispatchEvent({ type: "change" });
  assert.equal(status.textContent, settingsSaveWarning);
  assert.equal(panelNoticeText.textContent, "");
  fail = false;
  panel.elements.saveSrtToggle.dispatchEvent({ type: "change" });
  assert.equal(status.textContent, settingsSaveWarning);
  closeModalBtn.dispatchEvent({ type: "click" });
  assert.equal(status.textContent, "");
});

test("a persistent error replaces an expiring notice and only runs its own action", () => {
  const panel = loadPanel();
  panel.initEventListeners();
  const { panelNoticeText, panelNoticeAction, panelNoticeClose } = panel.elements;
  const calls = [];
  panel.showNotice("A", "info", { label: "Old", run: () => calls.push("old") });
  panel.advance(7900);
  panel.showNotice("B", "error", { label: "Retry", run: () => calls.push("retry") });
  panel.advance(30000);
  assert.equal(panelNoticeText.textContent, "B");
  assert.equal(panelNoticeAction.textContent, "Retry");
  panelNoticeAction.dispatchEvent({ type: "click" });
  assert.deepEqual(calls, ["retry"]);
  panelNoticeClose.dispatchEvent({ type: "click" });
  panel.advance(30000);
  assert.equal(panelNoticeText.textContent, "");
});

test("a same-type replacement during fade gets a fresh lifetime", () => {
  const panel = loadPanel();
  panel.showNotice("A", "success");
  panel.advance(8100);
  panel.showNotice("B", "success");
  panel.advance(7999);
  assert.equal(panel.elements.panelNoticeText.textContent, "B");
  panel.advance(201);
  assert.equal(panel.elements.panelNoticeText.textContent, "");
});

test("subtitle length presets and manual edits survive settings reloads", () => {
  let settings = { maxWordsPerLine: 3 };
  const saved = [];
  const createPanel = () => {
    const panel = loadPanel({
      getSettings: () => settings,
      saveSettings: (patch) => {
        saved.push(JSON.parse(JSON.stringify(patch)));
        settings = { ...settings, ...patch };
        return { success: true };
      },
    });
    panel.initEventListeners();
    panel.loadSettings();
    return panel;
  };
  let panel = createPanel();
  const node = (id) => panel.document.getElementById(id);
  const select = (id) => {
    const radio = node(id);
    radio.checked = true;
    radio.dispatchEvent({ type: "change" });
  };
  assert.equal(node("max-lines").value, "2");
  assert.equal(node("subtitle-length-custom").textContent, "· Custom");
  assert.equal(saved.length, 0);

  select("subtitle-length-short");
  assert.equal(node("format-summary").textContent, "Short · 3 words/line · 1 line");
  assert.deepEqual(saved, [{
    maxWordsPerLine: 3, maxLines: 1,
  }]);
  panel.elements.formatterRemovePunctuationToggle.checked = false;
  panel.elements.formatterRemovePunctuationToggle.dispatchEvent({ type: "change" });
  assert.deepEqual(Object.keys(saved[1]), ["formatterOptions"]);
  assert.equal(node("subtitle-length-short").checked, true);
  panel = createPanel();
  assert.equal(node("subtitle-length-short").checked, true);
  assert.equal(panel.elements.formatterRemovePunctuationToggle.checked, false);
  assert.equal(saved.length, 2);

  for (const [preset, words, summary] of [
    ["auto", 0, "Auto · 2 lines"],
    ["medium", 7, "Medium · 7 words/line · 2 lines"],
    ["long", 8, "Long · 8 words/line · 2 lines"],
  ]) {
    select(`subtitle-length-${preset}`);
    assert.equal(settings.maxWordsPerLine, words);
    assert.equal(settings.maxLines, 2);
    assert.deepEqual(saved.at(-1), { maxWordsPerLine: words, maxLines: 2 });
    assert.equal(settings.formatterOptions.removePunctuation, false);
    assert.equal(node("subtitle-length-custom").textContent, "");
    assert.equal(node("format-summary").textContent, summary);
  }
  const slider = panel.elements.maxWordsPerLineSlider;
  slider.value = "1";
  slider.dispatchEvent({ type: "input" });
  assert.equal(node("format-summary").textContent, "Custom · 1 word/line · 2 lines");
  assert.equal(saved.length, 5);
  node("max-lines").value = "1";
  node("max-lines").dispatchEvent({ type: "change" });
  assert.deepEqual(saved[5], { maxLines: 1 });
  node("sentence-start").value = "lowercase";
  node("sentence-start").dispatchEvent({ type: "change" });
  panel = createPanel();
  assert.equal(node("sentence-start").value, "lowercase");
  assert.equal(node("format-summary").textContent, "Custom · 8 words/line · 1 line");
  assert.equal(saved.length, 7);
  select("subtitle-length-medium");
  assert.equal(node("sentence-start").value, "lowercase");
  assert.equal(settings.formatterOptions.removeCapitalization, true);
  assert.equal(node("format-summary").textContent, "Medium · 7 words/line · 2 lines");
});

test("Words/line loads the saved value and immediately persists Auto", () => {
  let settings = {
    maxWordsPerLine: 3, vocabulary: "SubtitlePilot",
    formatterOptions: { removePunctuation: false, capitalizeSentences: true },
  };
  const saved = [];
  const panel = loadPanel({
    getSettings: () => settings,
    saveSettings: (value) => { saved.push(value); return { success: true }; },
  });
  panel.initEventListeners();
  panel.loadSettings();

  const slider = panel.elements.maxWordsPerLineSlider;
  const readout = panel.elements.maxWordsPerLineValue;
  assert.equal(String(slider.value), "3");
  assert.equal(readout.textContent, "3");
  assert.equal(slider.attributes["aria-valuetext"], "3 words per line");
  assert.equal(panel.elements.formatSummary.textContent, "Custom · 3 words/line · 2 lines");
  assert.equal(saved.length, 0);
  assert.equal(panel.elements.vocabularySummary.textContent, "Auto Replace: 1");

  slider.value = "0";
  slider.dispatchEvent({ type: "input" });
  assert.equal(readout.textContent, "Auto");
  assert.equal(slider.attributes["aria-valuetext"], "Auto");
  assert.equal(panel.elements.formatSummary.textContent, "Auto · 2 lines");
  assert.equal(saved.length, 0);
  slider.dispatchEvent({ type: "change" });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].maxWordsPerLine, 0);
  assert.equal(typeof saved[0].maxWordsPerLine, "number");

  panel.elements.sentenceStartSelect.value = "lowercase";
  panel.elements.sentenceStartSelect.dispatchEvent({ type: "change" });
  assert.equal(panel.elements.formatSummary.textContent, "Auto · 2 lines");

  panel.elements.vocabularyInput.value = " ";
  panel.elements.vocabularyInput.dispatchEvent({ type: "input" });
  assert.equal(panel.elements.vocabularySummary.textContent, "Optional");

  settings = { maxChars: 30 };
  panel.loadSettings();
  assert.equal(String(slider.value), "0");
  assert.equal(readout.textContent, "Auto");
});

const sequence = {
  success: true, sequenceName: "Main", sequenceId: "sequence-1",
  projectPath: "C:/Project/demo.prproj", range: {},
};

test("sequence card shows the actual export scope and replaces stale details when unavailable", () => {
  const panel = loadPanel();
  panel.initEventListeners();
  panel.state.useInOutRange = true;
  const { sequenceName, sequenceInfo, useInOutToggle } = panel.elements;
  panel.renderSequenceInfo({
    ...sequence,
    range: { hasInOut: true, inPointSeconds: 60, outPointSeconds: 90, durationSeconds: 30, fullDurationSeconds: 120 },
  });
  assert.equal(sequenceName.textContent, "Main");
  assert.equal(sequenceInfo.textContent, "In/Out 1:00–1:30 (0:30)");

  const shortRange = {
    hasInOut: true, inPointSeconds: 0, outPointSeconds: 0.6,
    durationSeconds: 0.6, fullDurationSeconds: 1,
  };
  assert.match(panel.describeRange(shortRange), /^In\/Out /);
  assert.equal(panel.describeRange({ ...shortRange, outPointSeconds: 1, durationSeconds: 1 }), "Full sequence 0:01");

  useInOutToggle.checked = false;
  useInOutToggle.dispatchEvent({ type: "change" });
  assert.equal(sequenceInfo.textContent, "Full sequence 2:00");

  panel.renderSequenceInfo({ ...sequence, projectPath: "" });
  assert.equal(sequenceInfo.textContent, "Save the project before transcribing.");
  assert.equal(sequenceInfo.classList.contains("warning"), true);
  panel.renderSequenceInfo({ success: false });
  assert.equal(sequenceName.textContent, "No active sequence");
  assert.equal(sequenceInfo.textContent, "Open one in the Timeline.");
  panel.renderSequenceInfo({ success: false, error: true });
  assert.equal(sequenceName.textContent, "Sequence unavailable");
});

for (const [label, range, useInOut, expected] of [
  ["null duration", { fullDurationSeconds: null }, false, "Full sequence"],
  ["missing duration", {}, false, "Full sequence"],
  ["zero duration", { fullDurationSeconds: 0 }, false, "Full sequence 0:00"],
  ["In/Out with unknown total", {
    hasInOut: true, inPointSeconds: 0, outPointSeconds: 30, durationSeconds: 30, fullDurationSeconds: null,
  }, true, "In/Out 0:00–0:30 (0:30)"],
  ["unset In/Out", { fullDurationSeconds: 120 }, true, "Full sequence 2:00, no In/Out set"],
]) {
  test(`sequence card shows ${label}`, () => {
    const panel = loadPanel();
    panel.state.useInOutRange = useInOut;
    assert.equal(panel.describeRange(range), expected);
    panel.renderSequenceInfo({ ...sequence, range });
    assert.equal(panel.elements.sequenceInfo.textContent, expected);
  });
}

test("language search applies the latest input before Enter and arrow selection", () => {
  const panel = loadPanel();
  const dropdown = panel.document.getElementById("language-test-dropdown");
  const input = panel.document.getElementById("language-test-input");
  const optionsContainer = panel.document.getElementById("language-test-options");
  const selected = element();
  const options = ["Auto Detect", "Indonesian", "English"].map((textContent) => ({
    ...element(),
    textContent,
    click() { this.selectedByClick = true; },
  }));
  dropdown.querySelector = () => selected;
  optionsContainer.querySelectorAll = () => options;
  optionsContainer.querySelector = () => null;
  optionsContainer.appendChild = () => {};
  panel.initDropdownSearch("language-test-dropdown", "language-test-input", "language-test-options");
  input.value = "indonesian";
  input.dispatchEvent({ type: "input" });
  input.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} });
  assert.equal(options[0].style.display, "none");
  assert.equal(options[1].selectedByClick, true);
  assert.equal(options[2].style.display, "none");
  input.value = "english";
  input.dispatchEvent({ type: "input" });
  input.dispatchEvent({ type: "keydown", key: "ArrowDown", preventDefault() {} });
  assert.equal(options[0].style.display, "none");
  assert.equal(options[1].style.display, "none");
  assert.equal(options[2].focused, true);
});

test("partial folder migrations show the backend warning in Settings", async () => {
  const warning = "Models folder changed, but ggml-base.bin stayed in the previous folder.";
  const panel = loadPanel({
    getPaths: () => ({ modelsDir: "C:/Models", defaultModelsDir: "C:/Default", modelsDirWarning: "" }),
    async changeModelsDir() { return { success: true, message: warning, modelsDir: "C:/Default" }; },
  });
  panel.setConfirmation(async () => true);
  await panel.changeModelsDir(true);
  assert.equal(panel.elements.uninstallStatus.textContent, warning);
  assert.equal(panel.elements.uninstallStatus.classList.contains("warning"), true);
});

test("Copy Log copies timestamped entries in order without clearing them", () => {
  const panel = loadPanel();
  panel.initEventListeners();
  const { copyLogBtn, copyLogStatus, logContainer } = panel.elements;
  const clipboard = [];
  let selection;
  const fields = new Set();
  panel.document.createElement = () => ({
    style: {},
    select() { selection = this.value; },
    remove() { fields.delete(this); },
  });
  panel.document.body = { appendChild: (field) => fields.add(field) };
  panel.document.execCommand = (command) => {
    assert.equal(command, "copy");
    clipboard.push(selection);
    return true;
  };
  const click = () => copyLogBtn.dispatchEvent({ type: "click" });

  click();
  assert.equal(copyLogStatus.textContent, "No logs to copy.");
  assert.deepEqual(clipboard, []);

  logContainer.children.push(
    { textContent: "[15:15:25] ExtendScript loaded" },
    { textContent: "[15:16:00] Transcription failed: café" },
  );
  click();
  assert.deepEqual(clipboard, [
    "[15:15:25] ExtendScript loaded\n[15:16:00] Transcription failed: café",
  ]);
  assert.equal(logContainer.children.length, 2);
  assert.equal(copyLogStatus.textContent, "Log copied.");
  assert.equal(copyLogBtn.focused, true);
  assert.equal(fields.size, 0);

  panel.document.execCommand = () => false;
  click();
  assert.match(copyLogStatus.textContent, /Could not copy/);
  assert.equal(fields.size, 0);
});

test("idle sequence refresh updates the card without repeating successful bridge logs", async () => {
  let sequenceName = "Main";
  const panel = loadPanel({}, (script, callback) => {
    callback(script.includes(".getActiveSequenceContext()")
      ? JSON.stringify({ ...sequence, sequenceName })
      : "OK");
  });
  panel.state.verboseLogging = true;
  await panel.refreshSequenceInfo();
  const { logContainer } = panel.elements;
  assert.ok(logContainer.children.some(entry =>
    entry.children.some(child => child.textContent === " ExtendScript loaded")
  ));
  const initialLogCount = logContainer.children.length;

  sequenceName = "Cut 2";
  await panel.refreshSequenceInfo();
  await panel.refreshSequenceInfo();
  assert.equal(panel.elements.sequenceName.textContent, "Cut 2");
  assert.equal(logContainer.children.length, initialLogCount);
});

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

test("the visible panel follows sequence and In/Out changes without needing focus", async () => {
  const panel = loadPanel();
  panel.initEventListeners();
  panel.state.useInOutRange = true;
  let context = {
    ...sequence,
    range: { hasInOut: true, inPointSeconds: 5, outPointSeconds: 15, durationSeconds: 10, fullDurationSeconds: 60 },
  };
  let reads = 0;
  panel.setSequenceReader(async () => { reads++; return context; });
  const { sequenceName, sequenceInfo } = panel.elements;
  const tick = async () => { panel.advance(1000); await flush(); };

  await tick();
  assert.equal(sequenceName.textContent, "Main");
  assert.equal(sequenceInfo.textContent, "In/Out 0:05–0:15 (0:10)");
  context = { ...context, range: { ...context.range, outPointSeconds: 20, durationSeconds: 15 } };
  await tick();
  assert.equal(sequenceInfo.textContent, "In/Out 0:05–0:20 (0:15)");

  context = { ...sequence, sequenceName: "Cut 2" };
  panel.state.operationInProgress = true;
  await tick();
  panel.state.operationInProgress = false;
  panel.document.hidden = true;
  await tick();
  assert.equal(reads, 2);
  assert.equal(sequenceName.textContent, "Main");
  panel.document.hidden = false;
  await tick();
  assert.equal(sequenceName.textContent, "Cut 2");
  assert.equal(sequenceInfo.textContent, "Full sequence, no In/Out set");

  const pending = deferred();
  panel.setSequenceReader(() => { reads++; return pending.promise; });
  await tick();
  panel.document.documentElement.dispatchEvent({ type: "mouseenter" });
  await tick();
  assert.equal(reads, 4, "a slow host read must not be queued twice");
  panel.state.operationInProgress = true;
  pending.resolve({ ...sequence, sequenceName: "Stale poll" });
  await flush();
  assert.equal(sequenceName.textContent, "Cut 2");
});

test("preparation owns the operation until cancellation unwinds; retry cannot revive it", async () => {
  const panel = loadPanel();
  const preparation = deferred();
  let reads = 0;
  let exports = 0;
  panel.setSequenceReader(() => { reads++; return preparation.promise; });
  panel.setExporter(async () => { exports++; return { success: false }; });

  const first = panel.startTranscription();
  panel.cancelTranscription();
  await panel.startTranscription();
  assert.equal(panel.elements.transcribeBtn.disabled, true);
  assert.equal(panel.state.cancelRequested, true);
  preparation.resolve(sequence);
  await first;
  assert.equal(reads, 1);
  assert.equal(exports, 0);
  assert.equal(panel.state.operationInProgress, false);
  assert.equal(panel.elements.transcribeBtn.disabled, false);

  panel.setSequenceReader(async () => sequence);
  await panel.startTranscription();
  assert.equal(exports, 1);
});

test("export keeps Cancel visible and retains ownership until the host returns", async () => {
  const panel = loadPanel();
  const exporting = deferred();
  panel.setSequenceReader(async () => sequence);
  panel.setExporter(() => exporting.promise);
  const operation = panel.startTranscription();
  await flush();
  assert.equal(panel.state.isExporting, true);
  assert.equal(panel.elements.cancelBtn.classList.contains("hidden"), false);
  assert.equal(panel.elements.maxLinesSelect.disabled, true);
  assert.equal(panel.elements.sentenceStartSelect.disabled, true);
  panel.cancelTranscription();
  await panel.startTranscription();
  assert.equal(panel.state.operationInProgress, true);
  assert.equal(panel.elements.transcribeBtn.disabled, true);
  exporting.resolve({ success: false });
  await operation;
  assert.equal(panel.state.operationInProgress, false);
  assert.equal(panel.elements.transcribeBtn.disabled, false);
  assert.equal(panel.elements.maxLinesSelect.disabled, false);
  assert.equal(panel.elements.sentenceStartSelect.disabled, false);
});

test("cancelling before import skips Premiere and cancelling during import is ignored", async () => {
  let imports = 0;
  let cancels = 0;
  const first = loadPanel({ cancelTranscription() { cancels++; } }, (_script, callback) => {
    imports++;
    callback(JSON.stringify({ success: true, mode: "track", cleanupResult: "removed" }));
  });
  first.state.cancelRequested = true;
  await first.handleTranscriptionComplete({ srtPath: "unused.srt", subtitleCount: 1 }, {}, sequence);
  assert.equal(imports, 0);

  let finishImport;
  const second = loadPanel({ cancelTranscription() { cancels++; } }, (_script, callback) => {
    imports++;
    finishImport = callback;
  });
  const { transcribeBtn, progressBar, progressStatus, cancelBtn } = second.elements;
  const buttonText = element();
  transcribeBtn.querySelector = (selector) => selector === ".btn-text" ? buttonText : null;
  progressBar.value = 100;
  progressBar.classList.remove("hidden");
  const operation = second.handleTranscriptionComplete(
    { srtPath: path.join(os.tmpdir(), "caption-cancel-import.srt"), subtitleCount: 1 },
    {},
    sequence,
  );
  assert.equal(second.state.importingCaptions, true);
  assert.equal(buttonText.textContent, "Adding captions to timeline…");
  assert.equal(progressStatus.textContent, "Adding captions to timeline…");
  assert.equal(progressBar.classList.contains("hidden"), true);
  assert.equal(cancelBtn.classList.contains("hidden"), true);
  second.cancelTranscription();
  assert.equal(second.state.cancelRequested, false);
  assert.equal(cancels, 0);
  finishImport(JSON.stringify({ success: true, mode: "track", cleanupResult: "removed" }));
  await operation;
  assert.equal(second.state.importingCaptions, false);
  assert.equal(imports, 1);
});

for (const [label, importResult, cancelRequested, blocked, message] of [
  ["failed import", { success: false, message: "import failed" }, false, true, /Import the SRT manually/],
  ["bin-only import", { success: true, mode: "bin" }, false, true, /Drag the SRT item/],
  ["cancellation", null, true, true, /cancelled before captions were added/],
  ["successful rescue", { success: false, message: "import failed" }, false, false, /Import the SRT manually/],
]) {
  test(`SRT recovery reports the available file after ${label}`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-rescue-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const tempDir = path.join(dir, "temp");
    fs.mkdirSync(tempDir);
    let srtPath = path.join(tempDir, "Main_abc.srt");
    const content = "1\n00:00:00,000 --> 00:00:01,000\nHi\n";
    if (blocked) fs.writeFileSync(path.join(dir, "SubtitlePilot"), "blocking file");
    const started = deferred();
    const completion = deferred();
    const panel = loadPanel({
      getPaths: () => ({ modelsDir: "models", defaultModelsDir: "models", tempDir }),
      transcribe({ outputPath }) {
        started.resolve(outputPath);
        return completion.promise;
      },
    }, (_script, callback) => {
      assert.ok(!cancelRequested, "cancelled jobs must not attempt import");
      callback(JSON.stringify(importResult));
    });
    panel.state.saveSrtEnabled = false;
    const context = { ...sequence, projectPath: path.join(dir, "demo.prproj") };
    if (cancelRequested) {
      panel.setSequenceReader(async () => context);
      panel.setExporter(async () => ({ success: true, audioPath: path.join(tempDir, "audio.wav") }));
      const operation = panel.startTranscription();
      srtPath = await started.promise;
      panel.cancelTranscription();
      fs.writeFileSync(srtPath, content);
      completion.resolve({ srtPath, subtitleCount: 1 });
      await operation;
    } else {
      fs.writeFileSync(srtPath, content);
      await panel.handleTranscriptionComplete({ srtPath, subtitleCount: 1 }, {}, context);
    }
    panel.advance(30_000);
    const { panelNoticeAction, panelNoticeText } = panel.elements;
    assert.equal(panelNoticeAction.textContent, blocked ? "Show temporary SRT (7 days)" : "Show SRT");
    assert.equal(panelNoticeAction.classList.contains("hidden"), false);
    assert.match(panelNoticeText.textContent, message);
    assert.equal((panelNoticeText.textContent.match(/kept for up to 7 days/g) || []).length, blocked ? 1 : 0);
    if (blocked) assert.doesNotMatch(panelNoticeText.textContent, /saved.*project folder/i);
    else assert.doesNotMatch(panelNoticeText.textContent, /temporary/i);
    const retained = blocked ? srtPath : path.join(dir, "SubtitlePilot", "Main_1.srt");
    assert.equal(fs.readFileSync(retained, "utf8"), content);
  });
}

test("SRT recovery stays visible after cancellation or bin import", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-recovery-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const srtPath = path.join(dir, "captions.srt");
  fs.writeFileSync(srtPath, "captions");
  for (const cancelled of [true, false]) {
    const panel = loadPanel({}, (_script, callback) => callback(JSON.stringify({ success: true, mode: "bin" })));
    panel.initEventListeners();
    panel.state.saveSrtEnabled = true;
    panel.state.cancelRequested = cancelled;
    await panel.handleTranscriptionComplete({ srtPath, subtitleCount: 1 }, {}, sequence);
    panel.advance(30_000);
    assert.match(panel.elements.panelNoticeText.textContent, cancelled ? /cancelled/ : /Drag the SRT item/);
    assert.equal(panel.elements.panelNoticeAction.textContent, "Show SRT");
    if (cancelled) {
      panel.elements.panelNoticeClose.dispatchEvent({ type: "click" });
      assert.equal(panel.elements.panelNoticeText.textContent, "");
      continue;
    }
    const notice = panel.elements.panelNotice;
    const oldLine = notice.children.find((child) => child.classList.contains("panel-notice-timer"));
    panel.showNotice("Done", "success");
    assert.equal(notice.classList.contains("is-persistent"), false);
    assert.ok(notice.children.some((child) => child !== oldLine && child.classList.contains("panel-notice-timer")));
    panel.advance(7999);
    assert.equal(notice.classList.contains("is-leaving"), false);
    panel.advance(1);
    assert.equal(notice.classList.contains("is-leaving"), true);
    panel.advance(200);
    assert.equal(panel.elements.panelNoticeText.textContent, "");
  }
});

test("a returned bridge failure without WAV releases the workflow within ten seconds", async () => {
  const panel = loadPanel();
  const result = new Promise((resolve) => panel.handleExportResult(
    "EvalScript error.", "missing.wav", { existsSync: () => false }, resolve,
  ));
  let completed = false;
  result.then(() => { completed = true; });
  panel.advance(10000);
  await flush();
  assert.equal(completed, true);
  assert.equal((await result).success, false);
});

test("Cancel ends settled-bridge file polling without waiting for its timeout", async () => {
  const panel = loadPanel();
  const result = new Promise((resolve) => panel.handleExportResult(
    JSON.stringify({ success: true }), "missing.wav", { existsSync: () => false }, resolve,
  ));
  let completed = false;
  result.then(() => { completed = true; });
  panel.advance(250);
  panel.cancelTranscription();
  panel.advance(250);
  await flush();
  assert.equal(completed, true);
  assert.equal((await result).success, false);
});

function exportPanel(t, onExport) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-export-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return loadPanel({
    getPaths: () => ({
      assetsDir: path.resolve(__dirname, "../plugin/client/assets"), tempDir: dir,
      pluginDir: path.resolve(__dirname, "../plugin"),
    }),
  }, (script, callback) => {
    if (!script.includes("$._PPP_.exportSequenceAudio(")) return callback("OK");
    const result = vm.runInNewContext(script, { $: { _PPP_: { exportSequenceAudio: onExport } } });
    if (result !== undefined) callback(result);
  });
}

function validPcmWav() {
  const wav = Buffer.alloc(320044);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

test("a confirmed direct export releases a valid WAV without a stability delay", async (t) => {
  const wav = validPcmWav();
  const panel = exportPanel(t, (_sequenceId, _project, output) => {
    fs.writeFileSync(output, wav);
    return JSON.stringify({ success: true, timelineDurationSeconds: 10 });
  });
  const exporting = panel.exportSequenceAudio(sequence.projectPath, sequence.sequenceName, sequence.sequenceId, false, sequence.range);
  let settled = false;
  exporting.then(() => { settled = true; });
  await new Promise(setImmediate);
  assert.equal(settled, true, "Premiere already completed export and the WAV is valid");
  const result = await exporting;
  assert.equal(result.success, true);
  assert.deepEqual(fs.readFileSync(result.audioPath), wav);
});

test("a lost Premiere callback is recovered from the matching completion marker", async (t) => {
  const wav = validPcmWav();
  let outputPath;
  let markerPath;
  let exportId;
  let sequenceId;
  const panel = exportPanel(t, (seqId, _project, output, _preset, _range, id, marker) => {
    outputPath = output;
    markerPath = marker;
    exportId = id;
    sequenceId = seqId;
    fs.writeFileSync(output, wav);
    return undefined;
  });
  let settled = false;
  const exporting = panel.exportSequenceAudio(sequence.projectPath, sequence.sequenceName, sequence.sequenceId, false, sequence.range);
  exporting.then(() => { settled = true; });
  await new Promise(setImmediate);
  assert.equal(settled, false, "a valid WAV alone does not prove the host call finished");

  fs.writeFileSync(markerPath, JSON.stringify({
    exportId: `${exportId}-stale`, sequenceId, outputPath,
    result: { success: true, timelineDurationSeconds: 10 },
  }));
  panel.advance(250);
  await flush();
  assert.equal(settled, false, "a marker from another export is ignored");

  fs.writeFileSync(markerPath, JSON.stringify({
    exportId,
    sequenceId,
    outputPath,
    result: { success: true, timelineDurationSeconds: 10 },
  }));
  panel.advance(250);
  await flush();
  const result = await exporting;
  assert.equal(result.success, true);
  assert.deepEqual(fs.readFileSync(result.audioPath), wav);
  assert.equal(fs.existsSync(markerPath), false, "consumed markers are cleaned up");
});

test("WAV validation rejects RIFF files without format and audio data chunks", async () => {
  const panel = loadPanel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-invalid-wav-"));
  try {
    const file = path.join(dir, "empty.wav");
    const wav = Buffer.alloc(2044);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVE", 8);
    fs.writeFileSync(file, wav);
    const result = new Promise((resolve) =>
      panel.handleExportResult(JSON.stringify({ success: true }), file, fs, resolve),
    );
    panel.advance(10000);
    await flush();
    assert.equal((await result).success, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("WAV validation rejects audio whose duration does not match the confirmed sequence", async () => {
  const panel = loadPanel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-wav-duration-"));
  try {
    const file = path.join(dir, "short.wav");
    fs.writeFileSync(file, validPcmWav());
    const result = new Promise((resolve) => panel.handleExportResult(
      JSON.stringify({ success: true, timelineDurationSeconds: 20 }), file, fs, resolve,
    ));
    panel.advance(6000);
    await flush();
    assert.equal((await result).success, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a confirmed export still waits for an incomplete WAV before releasing it", async (t) => {
  let outputPath;
  const wav = validPcmWav();
  const panel = exportPanel(t, (_sequenceId, _project, output) => {
    outputPath = output;
    fs.writeFileSync(output, wav.subarray(0, 1200));
    return JSON.stringify({ success: true });
  });
  let settled = false;
  const exporting = panel.exportSequenceAudio(sequence.projectPath, sequence.sequenceName, sequence.sequenceId, false, sequence.range);
  exporting.then(() => { settled = true; });
  await new Promise(setImmediate);
  assert.equal(settled, false);
  fs.writeFileSync(outputPath, wav);
  await flush();
  panel.advance(1250);
  await flush();
  assert.equal(settled, true);
  const result = await exporting;
  assert.equal(result.success, true);
  assert.deepEqual(fs.readFileSync(result.audioPath), wav);
});

test("an unconfirmed Premiere export keeps ownership and blocks retries until the host returns", async (t) => {
  let outputPath;
  let markerPath;
  let exportId;
  let sequenceId;
  let exportCalls = 0;
  const wav = validPcmWav();
  const panel = exportPanel(t, (seqId, _project, output, _preset, _range, id, marker) => {
    exportCalls++;
    outputPath = output;
    markerPath = marker;
    exportId = id;
    sequenceId = seqId;
    fs.writeFileSync(output, wav);
    return undefined;
  });
  panel.setSequenceReader(async () => sequence);
  const operation = panel.startTranscription();
  await new Promise(setImmediate);
  panel.advance(61000);
  assert.deepEqual(fs.readFileSync(outputPath), wav);
  assert.equal(panel.state.operationInProgress, true);
  assert.equal(panel.elements.transcribeBtn.disabled, true);
  assert.match(panel.elements.panelNoticeText.textContent, /waiting|confirm/i);

  await panel.startTranscription();
  assert.equal(exportCalls, 1, "a second export is blocked while Premiere is unresolved");
  panel.cancelTranscription();
  assert.equal(panel.state.operationInProgress, true, "Cancel does not pretend Premiere has stopped");

  fs.writeFileSync(markerPath, JSON.stringify({
    exportId,
    sequenceId,
    outputPath,
    result: { success: true, timelineDurationSeconds: 10 },
  }));
  panel.advance(250);
  await operation;
  assert.equal(panel.state.operationInProgress, false);
  assert.equal(fs.existsSync(outputPath), false, "confirmed canceled exports can be cleaned up");
});

function modelFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-panel-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "ggml-base.bin");
  fs.writeFileSync(file, "disposable model fixture");
  const item = element();
  item.querySelector = (selector) => ({ textContent: selector === ".model-name" ? "Base" : "142 MB" });
  const button = element();
  button.closest = () => item;
  const panel = loadPanel({
    async deleteModel() { fs.unlinkSync(file); return { success: true }; },
    async cleanupModels() { fs.unlinkSync(file); return { success: true }; },
  });
  return { panel, file, button };
}

for (const all of [false, true]) {
  const remove = (panel, button) => all ? panel.deleteModelsCache() : panel.deleteIndividualModel("base", button);
  const label = all ? "all models" : "the selected model";

  test(`cannot delete ${label} while export is pending`, async (t) => {
    const { panel, file, button } = modelFixture(t);
    panel.setConfirmation(async () => true);
    panel.state.operationInProgress = true;
    panel.state.isExporting = true;
    await remove(panel, button);
    assert.equal(fs.existsSync(file), true);
    assert.equal(panel.state.modelReady, true);
    assert.equal(panel.state.operationInProgress, true);
  });

  test(`confirmation opened before an operation cannot later delete ${label}`, async (t) => {
    const { panel, file, button } = modelFixture(t);
    const confirmation = deferred();
    panel.setConfirmation(() => confirmation.promise);
    const deleting = remove(panel, button);
    panel.state.operationInProgress = true;
    confirmation.resolve(true);
    await deleting;
    assert.equal(fs.existsSync(file), true);
    assert.equal(panel.state.modelReady, true);
  });
}

test("an asynchronous model deletion blocks Transcribe until deletion finishes", async (t) => {
  const { file, button } = modelFixture(t);
  const deletion = deferred();
  const preparation = deferred();
  let reads = 0;
  // Delay the real file removal, as an asynchronous filesystem delete would.
  const held = loadPanel({
    deleteModel: async () => { await deletion.promise; fs.unlinkSync(file); return { success: true }; },
  });
  held.setConfirmation(async () => true);
  held.setSequenceReader(() => { reads++; return preparation.promise; });
  const removing = held.deleteIndividualModel("base", button);
  await flush();
  await held.startTranscription();
  assert.equal(reads, 0);
  assert.equal(held.elements.transcribeBtn.disabled, true);
  assert.equal(held.state.controlsDisabled, true);
  deletion.resolve();
  await removing;
  assert.equal(fs.existsSync(file), false);
  assert.equal(held.state.operationInProgress, false);
  assert.equal(held.state.modelReady, false);
  assert.equal(held.elements.transcribeBtn.disabled, false);
  assert.equal(held.elements.transcribeBtn.dataset.action, "download", "a missing model turns Transcribe into its download");
});

for (const scenario of [
  { save: false, reply: { success: true, mode: "track", cleanupResult: "removed" }, keep: false },
  { save: false, reply: { success: true, mode: "track", cleanupResult: "failed" }, keep: true },
  { save: true, reply: { success: true, mode: "track", cleanupResult: "kept" }, keep: true },
  { save: false, reply: { success: true, mode: "bin" }, keep: true },
  { save: false, reply: { success: false, mode: "track" }, keep: true },
  { save: false, reply: "EvalScript error.", keep: true },
]) {
  test(`SRT cleanup honors Save SRT=${scenario.save} and import=${JSON.stringify(scenario.reply)}`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-srt-cleanup-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const srtPath = path.join(dir, "captions.srt");
    fs.writeFileSync(srtPath, "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
    const panel = loadPanel({}, (_script, callback) => callback(
      typeof scenario.reply === "string" ? scenario.reply : JSON.stringify(scenario.reply),
    ));
    panel.state.saveSrtEnabled = scenario.save;
    await panel.handleTranscriptionComplete({ srtPath, subtitleCount: 1 }, {}, sequence);
    assert.equal(fs.existsSync(srtPath), scenario.keep);
  });
}

function transcriptionPanel(dir, apiOverrides = {}, evalScript) {
  const panel = loadPanel(apiOverrides, evalScript);
  panel.setSequenceReader(async () => ({ ...sequence, projectPath: path.join(dir, "demo.prproj") }));
  panel.setExporter(async () => ({ success: true, audioPath: path.join(dir, "export.wav") }));
  panel.confirmations = 0;
  panel.setConfirmation(async () => { panel.confirmations++; return true; });
  return panel;
}

test("validated export WAV bounds relative caption times, and the bridge receives In only once", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-duration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { trimSrtToMaxEndTime, captionWindows } = require("../plugin/lib/srt");
  for (const inPoint of [216.483, 0]) {
    const imports = [];
    const audioPath = path.join(dir, "export.wav");
    const panel = transcriptionPanel(dir, {
      transcribe: async (options) => {
        assert.equal(options.maxSubtitleEndTime, 10);
        assert.equal(options.timelineInPointSeconds, undefined);
        const srt = trimSrtToMaxEndTime("1\n00:00:00,000 --> 00:00:10,100\nHello", options.maxSubtitleEndTime);
        fs.writeFileSync(options.outputPath, srt);
        return { srtPath: options.outputPath, subtitleCount: 1 };
      },
    }, (script, callback) => {
      const result = vm.runInNewContext(script, { $: { _PPP_: {
        importSrtToTimeline(file, _keep, start) {
          imports.push(start);
          assert.deepEqual(captionWindows(fs.readFileSync(file, "utf8")), [{ start: 0, end: 10 }]);
          return JSON.stringify({ success: true, mode: "track", cleanupResult: "kept" });
        },
      } } });
      callback(result);
    });
    panel.state.useInOutRange = inPoint !== 0;
    panel.setExporter((_project, _name, _id, useRange) => new Promise((resolve) => {
      fs.writeFileSync(audioPath, validPcmWav());
      panel.handleExportResult(JSON.stringify({
        success: true, timelineDurationSeconds: 10.1, usedInOutRange: useRange,
        ...(useRange && { timelineInPointSeconds: inPoint }),
      }), audioPath, fs, resolve);
    }));
    await panel.startTranscription();
    assert.deepEqual(imports, [inPoint]);
    assert.equal(panel.elements.transcribeBtn.disabled, false);
    assert.equal(panel.elements.progressStatus.textContent, "");
    assert.equal(panel.elements.progressBar.classList.contains("hidden"), true);
    assert.equal(panel.elements.cancelBtn.classList.contains("hidden"), true);
  }
});

test("completion reports the exported timeline scope without changing the sequence snapshot", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-export-range-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const srt = "1\n00:00:00,000 --> 00:00:01,000\nHello\n";
  const range = Object.freeze({
    hasInOut: true, inPointSeconds: 60, outPointSeconds: 90,
    durationSeconds: 30, fullDurationSeconds: 120,
  });
  for (const [enabled, usedInOutRange, start, duration, expected] of [
    [true, true, 15, 20, "In/Out 0:15–0:35 (0:20)"],
    [true, false, 0, 120, "Full sequence 2:00, no In/Out set"],
    [false, false, 0, 120, "(Full sequence 2:00"],
    [true, true, 60, undefined, "In/Out 1:00–1:30 (0:30)"],
    [true, true, 0, 120, "(Full sequence 2:00"],
  ]) {
    const imports = [];
    const panel = transcriptionPanel(dir, {
      async transcribe(options) {
        fs.writeFileSync(options.outputPath, srt);
        return { srtPath: options.outputPath, subtitleCount: 1 };
      },
    }, (script, callback) => callback(vm.runInNewContext(script, { $: { _PPP_: {
      importSrtToTimeline(_file, _keep, offset) {
        imports.push(offset);
        return JSON.stringify({ success: true, mode: "track" });
      },
    } } })));
    panel.state.useInOutRange = enabled;
    panel.setSequenceReader(async () => ({ ...sequence, projectPath: path.join(dir, "demo.prproj"), range }));
    panel.setExporter(async () => ({
      success: true, audioPath: path.join(dir, "export.wav"), usedInOutRange,
      timelineInPointSeconds: start, timelineDurationSeconds: duration, wavDurationSeconds: 10,
    }));
    await panel.startTranscription();
    const notice = panel.elements.panelNoticeText.textContent;
    assert.ok(notice.includes(expected), notice);
    assert.equal(notice.includes("no In/Out set"), enabled && !usedInOutRange);
    assert.deepEqual(imports, [start]);
    assert.equal(panel.state.lastSequenceContext.range, range);
  }
});

test("Vocabulary saves multiline drafts and blocks export until fixed", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-vocabulary-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const saved = [];
  let payload;
  let exports = 0;
  const panel = transcriptionPanel(dir, {
    getSettings: () => ({ vocabulary: "Premiere Pro, Adobe" }),
    saveSettings: (settings) => { saved.push(settings.vocabulary); return { success: true }; },
    transcribe: async (options) => { payload = options; return { subtitleCount: 0 }; },
  });
  panel.setExporter(async () => {
    exports++;
    return { success: true, audioPath: path.join(dir, "audio.wav") };
  });
  panel.initEventListeners();
  panel.loadSettings();
  const { vocabularyInput, vocabularySection, vocabularySummary, vocabularyError } = panel.elements;
  assert.equal(vocabularyInput.value, "Premiere Pro, Adobe");
  const draft = "Adobe\nchat gpt => ";
  vocabularyInput.value = draft;
  vocabularyInput.dispatchEvent({ type: "input" });
  panel.advance(499);
  assert.deepEqual(saved, []);
  panel.advance(1);
  assert.deepEqual(saved, [draft]);
  await panel.startTranscription();
  assert.equal(exports, 0);
  assert.equal(vocabularySection.open, true);
  assert.equal(vocabularyInput.focused, true);
  assert.equal(vocabularyInput.attributes["aria-invalid"], "true");
  assert.equal(vocabularyError.textContent, "Invalid Vocabulary rule on line 2. Use a unique source => replacement.");
  assert.equal(vocabularySummary.textContent, vocabularyError.textContent);

  const corrected = " Adobe\nChatGPT\n";
  vocabularyInput.value = corrected;
  vocabularyInput.dispatchEvent({ type: "input" });
  assert.equal(vocabularySummary.textContent, "Auto Replace: 2");
  assert.equal(vocabularyError.textContent, "");
  assert.equal(vocabularyInput.attributes["aria-invalid"], "false");
  panel.advance(500);
  assert.deepEqual(saved, [draft, corrected]);
  await panel.startTranscription();
  assert.equal(exports, 1);
  assert.equal(payload.prompt, corrected);
});

test("no detected speech skips Premiere import and the duplicate caption warning", async () => {
  let imports = 0;
  const panel = loadPanel({}, (_script, callback) => {
    imports++;
    callback(JSON.stringify({ success: true, mode: "track" }));
  });
  for (const save of [false, true]) {
    panel.state.saveSrtEnabled = save;
    await panel.handleTranscriptionComplete({ subtitleCount: 0 }, {}, sequence);
    assert.match(panel.elements.panelNoticeText.textContent, /No captions detected/);
    assert.equal(panel.state.captionedSequenceIds.size, 0);
  }
  assert.equal(imports, 0);
});

test("independent panels reserve different SRT versions through import and preserve crash leftovers", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-reservation-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outputDir = path.join(dir, "SubtitlePilot");
  fs.mkdirSync(outputDir);
  const existing = path.join(outputDir, "Main_1.srt");
  const orphan = path.join(outputDir, "Main_2.srt.lock");
  fs.writeFileSync(existing, "saved captions");
  fs.writeFileSync(orphan, "crashed panel");
  const firstJob = deferred();
  const secondJob = deferred();
  let firstPath;
  let secondPath;
  let finishImport;
  const first = transcriptionPanel(dir, {
    transcribe: (options) => { firstPath = options.outputPath; return firstJob.promise; },
  }, (_script, callback) => { finishImport = callback; });
  const second = transcriptionPanel(dir, {
    transcribe: (options) => { secondPath = options.outputPath; return secondJob.promise; },
  });
  const firstOperation = first.startTranscription();
  const secondOperation = second.startTranscription();
  await new Promise(setImmediate);
  assert.equal(path.basename(firstPath), "Main_3.srt");
  assert.equal(first.confirmations, 1, "an existing SRT for the sequence asks before adding another caption track");
  assert.equal(path.basename(secondPath), "Main_4.srt");
  assert.equal(fs.existsSync(firstPath), false, "reservation must not create a fake SRT");
  assert.equal(fs.existsSync(`${firstPath}.lock`), true);
  assert.equal(fs.existsSync(`${secondPath}.lock`), true);
  fs.writeFileSync(firstPath, "kept captions");
  firstJob.resolve({ srtPath: firstPath, subtitleCount: 1 });
  await new Promise(setImmediate);
  assert.equal(typeof finishImport, "function");
  assert.equal(fs.existsSync(`${firstPath}.lock`), true, "claim stays held during host import");
  finishImport(JSON.stringify({ success: true, mode: "track", cleanupResult: "removed" }));
  await firstOperation;
  assert.equal(fs.readFileSync(firstPath, "utf8"), "kept captions", "Keep SRT file keeps the reserved SRT");
  assert.equal(fs.existsSync(`${firstPath}.lock`), false);
  secondJob.reject(new Error("Transcription failed"));
  await secondOperation;
  assert.equal(fs.existsSync(`${secondPath}.lock`), false);
  assert.equal(fs.readFileSync(existing, "utf8"), "saved captions");
  assert.equal(fs.readFileSync(orphan, "utf8"), "crashed panel");
});

for (const scenario of [
  { reply: { success: true, mode: "track", cleanupResult: "removed" }, projectFiles: [] },
  { reply: { success: false, mode: "track", message: "importFiles returned false" }, projectFiles: ["Main_1.srt"] },
]) {
  test(`Keep SRT off writes nothing next to the project unless import ${scenario.reply.success ? "succeeds" : "fails"}`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-keep-off-"));
    let outputPath;
    t.after(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      if (outputPath) fs.rmSync(outputPath, { force: true });
    });
    const panel = transcriptionPanel(dir, {
      async transcribe(options) {
        outputPath = options.outputPath;
        fs.writeFileSync(outputPath, "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
        return { srtPath: outputPath, subtitleCount: 1 };
      },
    }, (_script, callback) => callback(JSON.stringify(scenario.reply)));
    panel.state.saveSrtEnabled = false;
    await panel.startTranscription();
    assert.equal(path.resolve(path.dirname(outputPath)), path.resolve(os.tmpdir()));
    const projectDir = path.join(dir, "SubtitlePilot");
    assert.deepEqual(fs.existsSync(projectDir) ? fs.readdirSync(projectDir) : [], scenario.projectFiles);
  });
}

for (const cancelled of [false, true]) {
  test(`SRT reservation releases on ${cancelled ? "cancellation" : "failure"} without deleting output`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-reservation-release-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const job = deferred();
    let outputPath;
    const panel = transcriptionPanel(dir, {
      transcribe: (options) => { outputPath = options.outputPath; return job.promise; },
    });
    const operation = panel.startTranscription();
    await new Promise(setImmediate);
    assert.equal(fs.existsSync(`${outputPath}.lock`), true);
    fs.writeFileSync(outputPath, "real output must survive");
    if (cancelled) panel.cancelTranscription();
    job.reject(new Error(cancelled ? "Transcription cancelled" : "Whisper failed"));
    await operation;
    assert.equal(fs.existsSync(`${outputPath}.lock`), false);
    assert.equal(fs.readFileSync(outputPath, "utf8"), "real output must survive");
    assert.equal(panel.state.operationInProgress, false);
    assert.equal(panel.state.currentJobId, null);
    assert.equal(panel.elements.transcribeBtn.disabled, false);
    const failures = panel.elements.logContainer.children.filter(
      (entry) => entry.children[1].textContent.startsWith(" Transcription failed"),
    );
    assert.equal(failures.length, cancelled ? 0 : 1, "only the outer handler logs failure");
  });
}

test("reservation release does not unlink a different owner's lock", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-reservation-owner-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const job = deferred();
  let outputPath;
  const panel = transcriptionPanel(dir, {
    transcribe: (options) => { outputPath = options.outputPath; return job.promise; },
  });
  const operation = panel.startTranscription();
  await new Promise(setImmediate);
  fs.unlinkSync(`${outputPath}.lock`);
  fs.writeFileSync(`${outputPath}.lock`, "another owner");
  job.reject(new Error("Whisper failed"));
  await operation;
  assert.equal(fs.readFileSync(`${outputPath}.lock`, "utf8"), "another owner");
});

for (const save of [false, true]) {
  test(`Save SRT=${save} stays authoritative when toggled during import`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-srt-toggle-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const srtPath = path.join(dir, "captions.srt");
    fs.writeFileSync(srtPath, "captions");
    let finishImport;
    let keepInBin;
    const panel = loadPanel({}, (script, callback) => {
      vm.runInNewContext(script, { $: { _PPP_: {
        importSrtToTimeline(_path, keep) { keepInBin = keep; },
      } } });
      finishImport = callback;
    });
    panel.state.saveSrtEnabled = save;
    const importing = panel.handleTranscriptionComplete({ srtPath, subtitleCount: 1 }, {}, sequence);
    assert.equal(keepInBin, save);
    panel.state.saveSrtEnabled = !save;
    finishImport(JSON.stringify({ success: true, mode: "track", cleanupResult: save ? "kept" : "removed" }));
    await importing;
    assert.equal(fs.existsSync(srtPath), save);
  });
}

test("a corrupt model failure blocks transcription and offers a fresh model download", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-corrupt-model-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const panel = transcriptionPanel(dir, {
    async transcribe() { throw new Error("Model base is not downloaded (invalid or corrupt model file)"); },
    getDownloadedModels: () => [{ key: "base", sizeMB: 142 }],
  });
  const row = element();
  const option = element("button");
  row.appendChild(option);
  option.dataset = { value: "base" };
  option.querySelector = () => ({ textContent: "Base" });
  panel.elements.modelOptions.querySelectorAll = () => [option];
  panel.state.selectedModel = "base";
  await panel.startTranscription();
  assert.equal(panel.state.modelReady, false);
  assert.equal(panel.elements.serverStatusText.textContent, "Model required");
  assert.equal(panel.elements.transcribeBtn.dataset.action, "download");
  assert.equal(panel.state.currentJobId, null);
  const download = row.children.find((child) => child.className === "option-btn download");
  assert.ok(download, "selected corrupt model offers a fresh download");
  assert.equal(download.type, "button");
  assert.equal(typeof download.onclick, "function");
  assert.equal(download.attributes["aria-label"], "Download Base model");
  assert.equal(option.contains(download), false);
});

test("Premiere brightness preserves host backgrounds with legible text and no palette drift", () => {
  const skin = {};
  const panel = loadPanel({}, undefined, skin);
  const { body } = panel.document;
  body.style.setProperty = (key, value) => { body.style[key] = value; };
  panel.applyHostTheme();
  assert.equal(body.style["--bg-color"], undefined);
  assert.equal(body.classList.contains("light-theme"), false);

  function luminance(hex) {
    return hex.slice(1).match(/../g).reduce((sum, pair, i) => {
      const c = parseInt(pair, 16) / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] *
        (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  let dark;
  for (const gray of [0x10, 0x1e, 0x36, 0x48, 0x77, 0x88, 0xfa, 0x10]) {
    skin.panelBackgroundColor = { color: { red: gray, green: gray, blue: gray } };
    panel.applyHostTheme();
    const background = `#${gray.toString(16).repeat(3)}`;
    assert.equal(body.classList.contains("light-theme"), gray >= 0x77);
    assert.equal(body.style["--bg-color"], background);
    assert.equal(body.style["--bg-solid"], background);
    for (const token of ["--bg-color", "--surface-color", "--bg-elevated", "--surface-hover", "--surface-active"]) {
      const a = luminance(body.style[token]) + 0.05;
      const b = luminance(body.style["--text-secondary"]) + 0.05;
      assert.ok(Math.max(a, b) / Math.min(a, b) >= 4.5, `${background} ${token}`);
    }
    if (!dark) dark = { ...body.style };
    else if (gray === 0x10) assert.deepEqual(body.style, dark);
  }
});

test("dropdowns position within the viewport and close only on outside focus", () => {
  const panel = loadPanel();
  const dropdown = element();
  const selected = element();
  const popup = element();
  dropdown.appendChild(selected);
  dropdown.appendChild(popup);
  dropdown.querySelector = (selector) => selector === ".dropdown-options" ? popup : null;
  panel.elements.transcribeView.getBoundingClientRect = () => ({ top: 30, bottom: 360 });
  let top = 40;
  selected.getBoundingClientRect = () => ({ top, bottom: top + 34, left: 10, width: 260 });
  panel.initDropdownKeyboard(dropdown, selected, popup, () => {});
  const open = () => selected.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} });
  open();
  assert.equal(popup.style.top, "78px");
  assert.equal(popup.style.maxHeight, "240px");
  for (const relatedTarget of [popup, null]) {
    dropdown.dispatchEvent({ type: "focusout", relatedTarget });
    assert.equal(selected.attributes["aria-expanded"], "true");
  }
  const next = element();
  dropdown.dispatchEvent({ type: "focusout", relatedTarget: next });
  assert.equal(selected.attributes["aria-expanded"], "false");
  assert.equal(selected.focused, undefined);
  top = 320;
  dropdown.classList.add("simple");
  open();
  assert.equal(popup.style.top, "auto");
  assert.equal(popup.style.bottom, "84px");
  assert.equal(popup.style.maxHeight, "220px");
  selected.getBoundingClientRect = () => ({ top, bottom: top + 34, left: 166, width: 140 });
  for (const [viewport, left, width] of [[320, "52px", "260px"], [250, "8px", "234px"]]) {
    panel.window.innerWidth = viewport;
    open(); // Close before reopening at the new viewport width.
    open();
    assert.equal(popup.style.left, left);
    assert.equal(popup.style.width, width);
  }
});

test("header shows the device only while ready and restores it after transcription", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-device-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const panel = transcriptionPanel(dir, {
    async transcribe(options, progress) {
      assert.equal(options.useGpu, true);
      progress(45, "Transcribing: 0%", { phase: "transcribing", progress: 0, processingMode: "cuda" });
      assert.equal(status(), "Ready (GPU)");
      progress(45, "Transcribing: 0%", { phase: "transcribing", progress: 0, processingMode: "cpu" });
      assert.equal(status(), "Ready (CPU)");
      fs.writeFileSync(options.outputPath, "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
      return { srtPath: options.outputPath, subtitleCount: 1 };
    },
  }, (_script, callback) => callback(JSON.stringify({ success: true, mode: "track" })));
  const { state, elements } = panel;
  const status = () => elements.serverStatusText.textContent;
  panel.updateUI(true);
  assert.equal(status(), "Ready");
  Object.assign(state, { gpuAvailabilityKnown: true, gpuAvailable: true, cudaAvailable: true });
  panel.applyDeviceSelectionToUI();
  assert.equal(status(), "Ready (GPU)");
  Object.assign(state, { manualDeviceEnabled: true, selectedDevice: "cpu" });
  panel.applyDeviceSelectionToUI();
  assert.equal(status(), "Ready (CPU)");
  state.manualDeviceEnabled = false;
  panel.applyDeviceSelectionToUI();
  await panel.startTranscription();
  assert.match(elements.panelNoticeText.textContent, /CPU/);
  assert.equal(status(), "Ready (GPU)");
  Object.assign(state, { manualDeviceEnabled: false, cudaAvailable: false });
  panel.applyDeviceSelectionToUI();
  assert.equal(status(), "Ready (CPU)");
  state.modelReady = false;
  panel.updateUI(true);
  panel.applyDeviceSelectionToUI();
  assert.equal(status(), "Model required");
  panel.updateUI(false);
  panel.applyDeviceSelectionToUI();
  assert.equal(status(), "Error");
});

test("native model buttons retain Enter/Space activation and option navigation", () => {
  const panel = loadPanel();
  const selected = element("button");
  const options = element();
  const first = element("button");
  const second = element("button");
  options.querySelectorAll = () => [first, second];
  let selections = 0;
  panel.initDropdownKeyboard(element(), selected, options, () => { selections++; });
  for (const button of [selected, first]) {
    for (const key of ["Enter", " "]) {
      button.dispatchEvent({
        type: "keydown", key,
        preventDefault() { assert.fail(`${key} must produce a single native click`); },
      });
      assert.equal(selections, 0);
    }
  }
  first.dispatchEvent({ type: "keydown", key: "ArrowDown", preventDefault() {} });
  assert.equal(second.focused, true);
});

for (const result of ["success", "failure", "focus moved"]) {
  test(`row download keeps Base selected and handles focus after ${result}`, async () => {
    const pending = deferred();
    const requested = [];
    const downloaded = [{ key: "base", sizeMB: 142 }];
    const panel = loadPanel({
      getDownloadedModels: () => downloaded,
      downloadModel(key) { requested.push(key); return pending.promise; },
    });
    const { modelOptions, modelSelect, modelSelected, modelDropdown, cancelBtn } = panel.elements;
    const rows = ["Tiny", "Base"].map((name) => {
      const row = element();
      const option = element("button");
      option.dataset.value = name.toLowerCase();
      option.querySelector = () => ({ textContent: name });
      option.querySelectorAll = () => option.children.filter((child) => child.classList.contains("option-status"));
      row.querySelectorAll = () => row.children.filter((child) => child.classList.contains("option-btn"));
      row.appendChild(option);
      return row;
    });
    const [tiny, base] = rows.map((row) => row.children[0]);
    modelOptions.querySelectorAll = () => [tiny, base];
    modelSelect.value = panel.state.selectedModel = "base";
    panel.initModelDropdown();
    panel.updateModelDropdownIcons();
    const button = rows[0].children[1];

    modelDropdown.classList.add("open");
    modelSelected.setAttribute("aria-expanded", "true");
    let escaped = false;
    modelOptions.dispatchEvent({
      type: "keydown", key: "Escape", target: button,
      preventDefault() { escaped = true; }, stopPropagation() {},
    });
    assert.equal(escaped, true);
    assert.equal(modelSelected.attributes["aria-expanded"], "false");
    assert.equal(panel.document.activeElement, modelSelected);

    modelDropdown.classList.add("open");
    const job = button.onclick({ stopPropagation() {} });
    assert.deepEqual(requested, ["tiny"]);
    assert.equal(panel.state.downloadingModel, "tiny");
    assert.equal(cancelBtn.classList.contains("hidden"), false);
    assert.equal(panel.document.activeElement, cancelBtn);
    if (result === "focus moved") panel.elements.settingsBtn.focus();
    if (result === "failure") pending.reject(new Error("offline"));
    else {
      downloaded.push({ key: "tiny", sizeMB: 75 });
      pending.resolve();
    }
    await job;
    assert.equal(modelSelect.value, "base");
    assert.equal(panel.state.selectedModel, "base");
    assert.equal(base.attributes["aria-pressed"], "true");
    assert.equal(tiny.attributes["aria-pressed"], "false");
    assert.equal(panel.state.modelReady, true);
    assert.equal(panel.state.downloadingModel, null);
    assert.equal(cancelBtn.classList.contains("hidden"), true);
    assert.equal(panel.document.activeElement, result === "focus moved" ? panel.elements.settingsBtn : modelSelected);
    assert.equal(rows[0].children.length, 2);
    assert.equal(rows[0].children[1].className, `option-btn ${result === "failure" ? "download" : "downloaded"}`);
  });
}
