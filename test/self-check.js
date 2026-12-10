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

const settings = utils.validateSettings({ model: "base", maxChars: 42, badModel: true, device: "gpu" });
assert.equal(settings.valid, true);
assert.equal(settings.sanitized.model, "base");
assert.equal(settings.sanitized.maxChars, 42);
assert.equal(settings.sanitized.badModel, true);
assert.equal(settings.sanitized.device, "gpu");
assert.equal(utils.validateSettings({ useInOutRange: false }).sanitized.useInOutRange, false);

const invalid = utils.validateSettings({ model: "nope", maxChars: 99, device: "quantum" });
assert.equal(invalid.valid, false);
assert.equal("model" in invalid.sanitized, false);
assert.equal("maxChars" in invalid.sanitized, false);
assert.equal("device" in invalid.sanitized, false);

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
