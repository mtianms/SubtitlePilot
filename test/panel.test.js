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
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function element() {
  const classes = new Set();
  return {
    disabled: false,
    style: {},
    children: [],
    textContent: "",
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
    setAttribute() {},
    appendChild(child) { this.children.push(child); },
  };
}

function loadPanel(apiOverrides = {}, evalScript = (_script, callback) => callback("OK")) {
  let now = 0;
  let nextTimer = 0;
  const timers = new Map();
  const nodes = new Map();
  const api = {
    init() {},
    getStatus: () => ({ activeJobs: [] }),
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
      evalScript(script, callback) { evalScript(script, callback); }
    },
    SystemPath: { EXTENSION: "extension" },
    process,
    Buffer,
    Date: ClockDate,
    console: { debug() {}, log() {}, warn() {}, error() {} },
    document: {
      readyState: "loading",
      addEventListener() {},
      getElementById(id) {
        if (id === "device-selector") return null;
        if (!nodes.has(id)) nodes.set(id, element());
        return nodes.get(id);
      },
      createElement: element,
      createTextNode: (text) => ({ textContent: text }),
    },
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
    state, elements, startTranscription, cancelTranscription, handleExportResult,
    exportSequenceAudio, deleteIndividualModel, deleteModelsCache, handleTranscriptionComplete,
    setSequenceReader(fn) { getActiveSequenceContext = fn; },
    setExporter(fn) { exportSequenceAudio = fn; },
    setConfirmation(fn) { showConfirmDialog = fn; }
  };`;
  vm.runInNewContext(source.slice(0, end) + exposed + source.slice(end), context);
  const panel = context.panel;
  Object.assign(panel.state, {
    apiReady: true, setupComplete: true, startupReady: true, modelReady: true,
  });
  return {
    ...panel,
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

const sequence = {
  success: true, sequenceName: "Main", sequenceId: "sequence-1",
  projectPath: "C:/Project/demo.prproj", range: {},
};

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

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
  panel.cancelTranscription();
  await panel.startTranscription();
  assert.equal(panel.state.operationInProgress, true);
  assert.equal(panel.elements.transcribeBtn.disabled, true);
  exporting.resolve({ success: false });
  await operation;
  assert.equal(panel.state.operationInProgress, false);
  assert.equal(panel.elements.transcribeBtn.disabled, false);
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
    }),
  }, (script, callback) => {
    if (!script.includes("$._PPP_.exportSequenceAudio(")) return callback("OK");
    const result = vm.runInNewContext(script, { $: { _PPP_: { exportSequenceAudio: onExport } } });
    if (result !== undefined) callback(result);
  });
}

test("a confirmed direct export releases a valid WAV without a stability delay", async (t) => {
  const wav = Buffer.alloc(2044);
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

test("a confirmed export still waits for an incomplete WAV before releasing it", async (t) => {
  let outputPath;
  const wav = Buffer.alloc(2044);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVE", 8);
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
  panel.advance(1000);
  const result = await exporting;
  assert.equal(result.success, true);
  assert.deepEqual(fs.readFileSync(result.audioPath), wav);
});

test("a timed-out host export retains audio that Premiere may still be writing", async (t) => {
  let outputPath;
  const panel = exportPanel(t, (_sequenceId, _project, output) => {
    outputPath = output;
    fs.writeFileSync(output, "Premiere is still writing");
  });
  panel.setSequenceReader(async () => sequence);
  const operation = panel.startTranscription();
  await new Promise(setImmediate);
  panel.advance(3 * 60 * 60 * 1000);
  await operation;
  assert.equal(fs.readFileSync(outputPath, "utf8"), "Premiere is still writing");
  assert.equal(panel.state.operationInProgress, false);
  assert.equal(panel.elements.transcribeBtn.disabled, false);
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
  assert.equal(held.elements.transcribeBtn.disabled, true);
});

for (const scenario of [
  { save: false, reply: { success: true, mode: "track" }, keep: false },
  { save: true, reply: { success: true, mode: "track" }, keep: true },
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
