const assert = require("assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const utils = require("../plugin/lib/utils");
const paths = require("../plugin/lib/paths");

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autocaption-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const settings = utils.validateSettings({
  model: "base",
  maxChars: 42,
  maxWordsPerLine: 0,
  badModel: true,
  device: "gpu",
});
assert.equal(settings.valid, true);
assert.equal(settings.sanitized.model, "base");
assert.equal(settings.sanitized.maxWordsPerLine, 0);
assert.equal("maxChars" in settings.sanitized, false);
assert.equal(settings.sanitized.badModel, true);
assert.equal(settings.sanitized.device, "gpu");
assert.equal(utils.validateSettings({ useInOutRange: false }).sanitized.useInOutRange, false);

const transcriptionOptions = { audioPath: __filename, outputPath: "captions.srt" };
assert.equal(utils.validateSettings({}).valid, true);
assert.equal(utils.validateTranscribeOptions(transcriptionOptions).valid, true);
for (const value of [0, 1, 12]) {
  assert.equal(utils.validateSettings({ maxWordsPerLine: value }).valid, true);
  assert.equal(
    utils.validateTranscribeOptions({ ...transcriptionOptions, maxWordsPerLine: value }).valid,
    true,
  );
}
for (const value of [-1, 13, 2.5, "3", null]) {
  const invalidSettings = utils.validateSettings({ maxWordsPerLine: value });
  assert.equal(invalidSettings.valid, false);
  assert.equal("maxWordsPerLine" in invalidSettings.sanitized, false);
  const invalidTranscription = utils.validateTranscribeOptions({
    ...transcriptionOptions,
    maxWordsPerLine: value,
  });
  assert.equal(invalidTranscription.valid, false);
  assert.ok(invalidTranscription.errors.includes(
    "maxWordsPerLine must be an integer between 0 and 12",
  ));
}

withTempDir((dir) => {
  const file = path.join(dir, "settings.json");
  utils.writeFileAtomic(file, JSON.stringify({ ok: true }));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { ok: true });
});

const originalPluginDir = paths.PLUGIN_DIR;
withTempDir((dir) => {
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir);
  fs.writeFileSync(path.join(binDir, "whisper-cli.exe"), "binary");
  assert.equal(paths.init(dir), undefined);
  assert.equal(paths.getRuntimeStatus().complete, false);
  for (const fileName of [
    "whisper.dll",
    "ggml.dll",
    "ggml-base.dll",
    "ggml-cpu-x64.dll",
    paths.VAD_MODEL,
  ]) {
    fs.writeFileSync(path.join(binDir, fileName), "runtime");
  }
  assert.equal(paths.getRuntimeStatus().complete, true);
});
paths.init(originalPluginDir);

if (process.platform === "win32") {
  withTempDir((dir) => {
    for (const fileName of ["ggml-cuda.dll", "cublas64_12.dll"]) {
      fs.writeFileSync(path.join(dir, fileName), "runtime");
    }
    assert.equal(paths.hasCudaRuntime(dir), false);
    for (const fileName of [
      "cublasLt64_12.dll",
      "cudart64_12.dll",
      "nvrtc64_120_0.dll",
      "nvrtc-builtins64_124.dll",
    ]) {
      fs.writeFileSync(path.join(dir, fileName), "runtime");
    }
    assert.equal(paths.hasCudaRuntime(dir), true);
  });
}
paths.init(originalPluginDir);

console.log("self-check ok");
