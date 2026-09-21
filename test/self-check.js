const assert = require("assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const utils = require("../plugin/lib/utils");
const gpu = require("../plugin/lib/gpu-detect");
const paths = require("../plugin/lib/paths");
const transcribe = require("../plugin/lib/transcribe");
const downloader = require("../plugin/lib/downloader");

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autocaption-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

assert.deepEqual(utils.normalizeFormatterOptions({}), {
  removePeriods: true,
  removeTrailingCommas: true,
  trimWhitespace: true,
  capitalizeSentences: false,
});

assert.deepEqual(utils.normalizeFormatterOptions({ removePeriods: false, capitalizeSentences: true }), {
  removePeriods: false,
  removeTrailingCommas: true,
  trimWhitespace: true,
  capitalizeSentences: true,
});
assert.equal(utils.normalizeFormatterOptions({ removeTrailingCommas: false }).removeTrailingCommas, true);

const formatDeckMarkup = fs.readFileSync(
  path.join(__dirname, "..", "plugin", "client", "index.html"),
  "utf8",
);
assert.doesNotMatch(formatDeckMarkup, /formatter-remove-commas-toggle|No commas/);

const settings = utils.validateSettings({ model: "base", maxWords: 7, badModel: true, device: "gpu" });
assert.equal(settings.valid, true);
assert.equal(settings.sanitized.model, "base");
assert.equal(settings.sanitized.maxWords, 7);
assert.equal(settings.sanitized.badModel, true);
assert.equal(settings.sanitized.device, "gpu");

const invalid = utils.validateSettings({ model: "nope", maxWords: 99, device: "quantum" });
assert.equal(invalid.valid, false);
assert.equal("model" in invalid.sanitized, false);
assert.equal("maxWords" in invalid.sanitized, false);
assert.equal("device" in invalid.sanitized, false);

withTempDir((dir) => {
  const file = path.join(dir, "settings.json");
  utils.writeFileAtomic(file, JSON.stringify({ ok: true }));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { ok: true });
});

assert.equal(typeof gpu.resolveNvidiaSmi, "function");
assert.equal(downloader.hasActiveDownloads(), false);
const premiereBridge = fs.readFileSync(path.join(__dirname, "..", "plugin", "host", "jsx", "premiere.jsx"), "utf8");
assert.match(premiereBridge, /exportAsMediaDirect/);
assert.doesNotMatch(premiereBridge, /\$\.sleep/);
assert.doesNotMatch(premiereBridge, /encodeSequence|startBatch|launchEncoder/);

const duplicateSrt = `1
00:00:00,000 --> 00:00:02,000
Halo dunia ini test

2
00:00:02,500 --> 00:00:04,000
Halo dunia ini test

3
00:00:10,000 --> 00:00:12,000
Kalimat baru aman`;
const dedupedSrt = transcribe.removeNearDuplicateCaptions(duplicateSrt);
assert.equal((dedupedSrt.match(/^\d+$/gm) || []).length, 2);
assert.match(dedupedSrt, /Kalimat baru aman/);

const trailingEchoSrt = `1
00:00:00,000 --> 00:00:02,000
Opening line with enough words

2
00:00:03,000 --> 00:00:04,000
Real middle caption here

3
00:00:12,000 --> 00:00:13,000
Opening line with enough words

4
00:00:13,600 --> 00:00:14,000
Opening line with enough words`;
const trimmedEchoSrt = transcribe.removeTrailingEchoCaptions(trailingEchoSrt, 14);
assert.equal((trimmedEchoSrt.match(/^\d+$/gm) || []).length, 2);
assert.doesNotMatch(trimmedEchoSrt, /00:00:12,000/);

const boundedSrt = transcribe.trimSrtToMaxEndTime(
  `1
00:00:09,000 --> 00:00:12,000
Crosses the timeline end

2
00:00:12,000 --> 00:00:13,000
Outside the timeline`,
  10,
);
assert.match(boundedSrt, /00:00:09,000 --> 00:00:10,000/);
assert.doesNotMatch(boundedSrt, /00:00:12,000/);
assert.doesNotMatch(boundedSrt, /Outside the timeline/);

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
    "ggml-cpu.dll",
  ]) {
    fs.writeFileSync(path.join(binDir, fileName), "runtime");
  }
  assert.equal(paths.getRuntimeStatus().complete, true);
});
paths.init(originalPluginDir);

console.log("self-check ok");
