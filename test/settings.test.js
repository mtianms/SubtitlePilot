"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const apiPath = path.resolve(__dirname, "../plugin/lib/api.js");
const pathsPath = path.resolve(__dirname, "../plugin/lib/paths.js");
const loggerPath = path.resolve(__dirname, "../plugin/lib/logger.js");
const gpuPath = path.resolve(__dirname, "../plugin/lib/gpu-detect.js");

function runScenario(scenario) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-settings-"));
  try {
    const result = spawnSync(process.execPath, ["-e", `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const { spawnSync } = require("node:child_process");
      const apiPath = ${JSON.stringify(apiPath)};
      const paths = require(${JSON.stringify(pathsPath)});
      const logger = require(${JSON.stringify(loggerPath)});
      const errors = [];
      logger.error = (message, error) => errors.push(message + " " + (error ? error.message : ""));
      logger.warn = () => {};
      const gpu = require(${JSON.stringify(gpuPath)});
      gpu.detectGPU = () => ({ available: false });
      paths.ensureDirectories();
      const settingsPath = paths.SETTINGS_PATH;
      const lockPath = settingsPath + ".lock";
      const read = () => JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      const seed = (settings) => fs.writeFileSync(settingsPath, JSON.stringify(settings));
      const newApi = () => {
        delete require.cache[apiPath];
        return require(apiPath);
      };
      (${scenario.toString()})();
    `], {
      env: { ...process.env, APPDATA: appData },
      encoding: "utf8",
      timeout: 15000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
}

test("Vocabulary parses legacy terms and mixed rules with original line numbers", () => {
  const { parseVocabulary, validateTranscribeOptions } = require("../plugin/lib/utils");
  assert.deepEqual(parseVocabulary(), { prompt: "", rules: [], error: "" });
  assert.deepEqual(parseVocabulary(" Premiere Pro, Adobe "), {
    prompt: "Premiere Pro, Adobe",
    rules: [
      { from: "Premiere Pro", to: "Premiere Pro", automatic: true },
      { from: "Adobe", to: "Adobe", automatic: true },
    ],
    error: "",
  });
  assert.deepEqual(parseVocabulary("Adobe\r\n\r\n chat   gpt => ChatGPT \r\na → A   B"), {
    prompt: "Adobe, ChatGPT, A B",
    rules: [
      { from: "chat gpt", to: "ChatGPT" }, { from: "a", to: "A B" },
      { from: "Adobe", to: "Adobe", automatic: true },
    ],
    error: "",
  });
  for (const input of ["a => b\nA → c", "Adobe\n=> b", "Adobe\na → ", "Adobe\na => b → c"]) {
    assert.deepEqual(parseVocabulary(input), {
      prompt: "", rules: [], error: "Invalid Vocabulary rule on line 2. Use a unique source => replacement.",
    });
  }
  const prompt = "x".repeat(398) + "\ny";
  assert.equal(parseVocabulary(prompt).prompt, "x".repeat(398) + " y");
  const options = { audioPath: __filename, outputPath: "captions.srt", prompt };
  assert.equal(validateTranscribeOptions(options).valid, true);
  assert.equal(validateTranscribeOptions({ ...options, prompt: prompt + "y" }).valid, false);
});

test("maxLines accepts only integer 1 and 2 and persists both values", () => {
  const { validateTranscribeOptions } = require("../plugin/lib/utils");
  const options = { audioPath: __filename, outputPath: "captions.srt" };
  for (const maxLines of [1, 2]) assert.equal(validateTranscribeOptions({ ...options, maxLines }).valid, true);
  for (const maxLines of [0, 3, "1", 1.5]) {
    assert.deepEqual(validateTranscribeOptions({ ...options, maxLines }).errors, ["maxLines must be 1 or 2"]);
  }
  runScenario(() => {
    for (const maxLines of [1, 2]) {
      assert.deepEqual(newApi().saveSettings({ maxLines }), { success: true });
      assert.equal(newApi().getSettings().maxLines, maxLines);
    }
  });
});

test("multiline Vocabulary survives a settings reload including an invalid draft", () => {
  runScenario(() => {
    const vocabulary = "Adobe\n chat gpt => ChatGPT\nunfinished => ";
    assert.deepEqual(newApi().saveSettings({ vocabulary }), { success: true });
    const api = newApi();
    assert.equal(api.getSettings().vocabulary, vocabulary);
    assert.match(api.parseVocabulary(vocabulary).error, /line 3/);
  });
});

test("independent API contexts merge the latest settings and refresh reads/logging", () => {
  runScenario(() => {
    seed({ maxWords: 7, saveSrt: true, verboseLogging: false });
    const a = newApi();
    const b = newApi();
    assert.equal(a.getSettings().maxWords, 7);
    assert.equal(b.getSettings().maxWords, 7);
    assert.deepEqual(a.saveSettings({ maxWords: 12, verboseLogging: true }), { success: true });
    assert.deepEqual(b.saveSettings({ saveSrt: false }), { success: true });
    assert.deepEqual(read(), { maxWords: 12, saveSrt: false, verboseLogging: true });
    logger.setVerboseEnabled(false);
    assert.equal(b.getSettings().maxWords, 12);
    assert.equal(logger.getLogLevel(), logger.LOG_LEVELS.DEBUG);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("an existing lock rejects a save without touching either file", () => {
  runScenario(() => {
    seed({ maxWords: 12, saveSrt: true });
    const original = fs.readFileSync(settingsPath, "utf8");
    fs.writeFileSync(lockPath, "another panel owns this lock");
    const api = newApi();
    assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: false });
    assert.equal(fs.readFileSync(settingsPath, "utf8"), original);
    assert.equal(fs.readFileSync(lockPath, "utf8"), "another panel owns this lock");
    assert.ok(errors.some((message) => message.includes(lockPath)));
    fs.unlinkSync(lockPath);
    assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: true });
    assert.deepEqual(read(), { maxWords: 12, saveSrt: false });
  });
});

test("a second process cannot overwrite an in-flight atomic save", () => {
  runScenario(() => {
    seed({ maxWords: 7, saveSrt: true });
    const original = fs.readFileSync(settingsPath, "utf8");
    const api = newApi();
    const rename = fs.renameSync;
    let contended = false;
    fs.renameSync = function (from, to) {
      if (to === settingsPath) {
        contended = true;
        const contender = spawnSync(process.execPath, ["-e", `
          const assert = require("node:assert/strict");
          const fs = require("node:fs");
          const api = require(${JSON.stringify(apiPath)});
          assert.equal(api.getSettings().maxWords, 7);
          assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: false });
          assert.equal(fs.readFileSync(${JSON.stringify(settingsPath)}, "utf8"), ${JSON.stringify(original)});
          assert.equal(fs.existsSync(${JSON.stringify(lockPath)}), true);
        `], { env: process.env, encoding: "utf8", timeout: 5000 });
        assert.ifError(contender.error);
        assert.equal(contender.status, 0, contender.stderr);
      }
      return rename.call(this, from, to);
    };
    try {
      assert.deepEqual(api.saveSettings({ maxWords: 12 }), { success: true });
    } finally {
      fs.renameSync = rename;
    }
    assert.equal(contended, true);
    assert.deepEqual(read(), { maxWords: 12, saveSrt: true });
    assert.deepEqual(newApi().saveSettings({ saveSrt: false }), { success: true });
    assert.deepEqual(read(), { maxWords: 12, saveSrt: false });
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("a failed atomic write closes and removes only its owned lock", () => {
  runScenario(() => {
    seed({ maxWords: 12 });
    const original = fs.readFileSync(settingsPath, "utf8");
    const api = newApi();
    const open = fs.openSync;
    const rename = fs.renameSync;
    let lockFd;
    fs.openSync = function (file, ...args) {
      const fd = open.call(this, file, ...args);
      if (file === lockPath) lockFd = fd;
      return fd;
    };
    fs.renameSync = function (from, to) {
      if (to === settingsPath) throw Object.assign(new Error("write denied"), { code: "EACCES" });
      return rename.call(this, from, to);
    };
    try {
      assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: false });
    } finally {
      fs.openSync = open;
      fs.renameSync = rename;
    }
    assert.equal(fs.readFileSync(settingsPath, "utf8"), original);
    assert.equal(fs.existsSync(lockPath), false);
    assert.throws(() => fs.fstatSync(lockFd), { code: "EBADF" });
    assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: true });
    assert.deepEqual(read(), { maxWords: 12, saveSrt: false });
  });
});

test("malformed and invalid existing settings survive failed saves", () => {
  runScenario(() => {
    const api = newApi();
    for (const original of ['{"maxWordsPerLine":', "null", "[]", '{"maxWordsPerLine":"invalid","keep":"value"}']) {
      fs.writeFileSync(settingsPath, original);
      assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: false });
      assert.equal(fs.readFileSync(settingsPath, "utf8"), original);
      assert.equal(fs.existsSync(lockPath), false);
    }
    seed({ maxChars: 30, saveSrt: true });
    const legacy = fs.readFileSync(settingsPath, "utf8");
    assert.deepEqual(api.getSettings(), { saveSrt: true });
    assert.equal(fs.readFileSync(settingsPath, "utf8"), legacy);
    assert.deepEqual(api.saveSettings({ maxWordsPerLine: 3 }), { success: true });
    assert.deepEqual(read(), { saveSrt: true, maxWordsPerLine: 3 });
    assert.deepEqual(newApi().saveSettings({ maxWordsPerLine: 0 }), { success: true });
    assert.deepEqual(newApi().getSettings(), { saveSrt: true, maxWordsPerLine: 0 });
  });
});

test("unreadable existing settings are not replaced with defaults", () => {
  runScenario(() => {
    seed({ maxWords: 12 });
    const original = fs.readFileSync(settingsPath, "utf8");
    const api = newApi();
    const readFile = fs.readFileSync;
    fs.readFileSync = function (file, ...args) {
      if (file === settingsPath) throw Object.assign(new Error("read denied"), { code: "EACCES" });
      return readFile.call(this, file, ...args);
    };
    try {
      assert.deepEqual(api.saveSettings({ saveSrt: false }), { success: false });
    } finally {
      fs.readFileSync = readFile;
    }
    assert.equal(fs.readFileSync(settingsPath, "utf8"), original);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("diagnostics never rewrites settings even when another context saves during its read", () => {
  runScenario(() => {
    seed({ maxWords: 7, saveSrt: true });
    const api = newApi();
    const other = newApi();
    const readFile = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function (file, ...args) {
      const data = readFile.call(this, file, ...args);
      if (file === settingsPath && ++reads === 2) {
        assert.deepEqual(other.saveSettings({ maxWords: 12 }), { success: true });
      }
      return data;
    };
    let diagnostics;
    try {
      diagnostics = api.runDiagnostics();
    } finally {
      fs.readFileSync = readFile;
    }
    assert.ok(reads >= 2);
    assert.equal(diagnostics.checks.find((check) => check.label === "Settings file").status, "ok");
    assert.deepEqual(read(), { maxWords: 12, saveSrt: true });
    assert.equal(fs.existsSync(lockPath), false);
    fs.unlinkSync(settingsPath);
    api.runDiagnostics();
    assert.equal(fs.existsSync(settingsPath), false);
  });
});

test("a saved models folder is applied on startup; invalid values fall back to the default", () => {
  runScenario(() => {
    const custom = require("node:path").join(paths.SUBTITLEPILOT_DATA_DIR, "custom-models");
    seed({ modelsDir: custom });
    newApi().initPaths();
    assert.equal(paths.MODELS_DIR, custom);
    assert.equal(fs.existsSync(custom), true);
    seed({ modelsDir: "relative/models" });
    newApi().getSettings();
    assert.equal(paths.MODELS_DIR, paths.DEFAULT_MODELS_DIR);
  });
});

test("an unreachable saved models folder falls back to the default and Reset clears it", () => {
  runScenario(async () => {
    const path = require("node:path");
    const blocker = path.join(paths.SUBTITLEPILOT_DATA_DIR, "not-a-folder");
    fs.writeFileSync(blocker, "a file where the folder's parent should be");
    seed({ modelsDir: path.join(blocker, "models") });
    const api = newApi();
    api.initPaths();
    assert.equal(paths.MODELS_DIR, paths.DEFAULT_MODELS_DIR);
    assert.match(api.getStatus().modelsDirWarning, /unavailable/);
    assert.equal((await api.changeModelsDir("")).success, true);
    assert.equal(read().modelsDir, "");
    assert.equal(api.getPaths().modelsDirWarning, "");
  });
});
