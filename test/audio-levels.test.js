"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { peakLevelsDb } = require("../plugin/lib/audio-levels");
const srt = require("../plugin/lib/srt");

// 16-bit stereo PCM: one second of silence, then one second of a 0.3-amplitude tone.
function writeWav(file, { extensible = false } = {}) {
  const sampleRate = 8000;
  const channels = 2;
  const frames = sampleRate * 2;
  const data = Buffer.alloc(frames * channels * 2);
  for (let frame = sampleRate; frame < frames; frame++) {
    const value = Math.round(Math.sin((frame / sampleRate) * 2 * Math.PI * 440) * 0.3 * 32767);
    for (let channel = 0; channel < channels; channel++) data.writeInt16LE(value, (frame * channels + channel) * 2);
  }
  const fmt = Buffer.alloc(extensible ? 40 : 16);
  fmt.writeUInt16LE(extensible ? 0xfffe : 1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * channels * 2, 8);
  fmt.writeUInt16LE(channels * 2, 12);
  fmt.writeUInt16LE(16, 14);
  if (extensible) fmt.writeUInt16LE(1, 24);
  const chunk = (id, body) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, "ascii");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  const body = Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", fmt), chunk("LIST", Buffer.alloc(6)), chunk("data", data)]);
  fs.writeFileSync(file, Buffer.concat([chunk("RIFF", body)]));
}

for (const extensible of [false, true]) {
  test(`peakLevelsDb tells silence from sound (extensible=${extensible})`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-levels-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "audio.wav");
    writeWav(file, { extensible });
    const [silence, tone, past] = await peakLevelsDb(file, [
      { start: 0, end: 0.9 },
      { start: 1.1, end: 2 },
      { start: 5, end: 6 },
    ]);
    assert.equal(silence, -Infinity);
    assert.ok(Math.abs(tone - 20 * Math.log10(0.3 / Math.SQRT2)) < 0.5, String(tone));
    assert.equal(past, -Infinity, "windows past the end read nothing");
  });
}

test("peakLevelsDb returns null for files it cannot measure", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-levels-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "audio.wav");
  fs.writeFileSync(file, "not a wav");
  assert.equal(await peakLevelsDb(file, [{ start: 0, end: 1 }]), null);
});

test("removeHallucinations drops any caption whose audio is silent", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:02,000\nReal dialogue",
    "2\n00:00:10,000 --> 00:00:12,000\nTerima kasih.",
    "3\n00:00:20,000 --> 00:00:22,000\nMore dialogue",
  ].join("\n\n");
  assert.deepEqual(srt.captionWindows(input).map((w) => w.start), [0, 10, 20]);
  assert.equal(srt.removeHallucinations(input, [false, true, false]), [
    "1\n00:00:00,000 --> 00:00:02,000\nReal dialogue",
    "2\n00:00:20,000 --> 00:00:22,000\nMore dialogue",
  ].join("\n\n"));
});
