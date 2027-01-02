"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { peakLevelsDb, extendSpeechEnds } = require("../plugin/lib/audio-levels");
const { createVadClock } = require("../plugin/lib/whisper-timing");
const srt = require("../plugin/lib/srt");

// 16-bit stereo PCM: one second of silence, then one second of a 0.3-amplitude tone.
function writeWav(file, { extensible = false, durationMs = 2000, amplitude = (ms) => ms < 1000 ? 0 : 0.3 } = {}) {
  const sampleRate = 8000;
  const channels = 2;
  const frames = sampleRate * durationMs / 1000;
  const data = Buffer.alloc(frames * channels * 2);
  for (let frame = 0; frame < frames; frame++) {
    const value = Math.round(Math.sin((frame / sampleRate) * 2 * Math.PI * 440) * amplitude(frame * 1000 / sampleRate) * 32767);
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

test("peakLevelsDb ignores audio after the 30-second window limit", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-levels-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "audio.wav");
  writeWav(file, { durationMs: 31000, amplitude: (ms) => ms < 30000 ? 0 : 0.3 });
  assert.deepEqual(await peakLevelsDb(file, [{ start: 0, end: 31 }]), [-Infinity]);
});

test("peakLevelsDb returns null for files it cannot measure", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-levels-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "audio.wav");
  fs.writeFileSync(file, "not a wav");
  assert.equal(await peakLevelsDb(file, [{ start: 0, end: 1 }]), null);
});

test("speech tails: adding background audio leaves the same speech end", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-mix-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "mix.wav");
  for (const tail of [0, 200]) {
    for (const background of [0, 0.06]) {
      writeWav(file, { amplitude: (ms) => background + (ms < 1000 + tail ? 0.3 : 0) });
      const ends = await extendSpeechEnds(file, [{ start: 0, end: 1 }], [{ start: 0, end: 1450 }]);
      assert.deepEqual(ends, [1600]);
    }
  }
});

test("speech tails stay within the next caption and export with or without a quiet effect", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-mix-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "mix.wav");
  const windows = srt.captionWindows(srt.formatCaptions(
    "1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n2\n00:00:01,300 --> 00:00:02,000\nSecond",
  ));
  const clock = [{ start: 0, end: 1200 }, { start: 1300, end: 2300 }];
  const exportEnd = 2.2;
  const ends = [];
  for (const background of [0, 0.02]) {
    writeWav(file, {
      durationMs: 2500,
      amplitude: (ms) => ms < 1200 || (ms >= 1300 && ms < 2150) ? 0.3 : background,
    });
    ends.push(await extendSpeechEnds(file, windows, clock, exportEnd));
  }
  assert.deepEqual(ends[0], [1300, 2200]);
  assert.deepEqual(ends[1], ends[0]);
});

const tailCases = [
  { name: "short remaining speech range plus padding", want: 175, vadEnd: 25 },
  { name: "next caption caps the extension", want: 250, next: 250, vadEnd: 500 },
  { name: "export boundary caps the extension", want: 300, limit: 300 },
  { name: "WAV duration caps the extension", want: 350, duration: 350 },
  { name: "extension is capped at one second", want: 1000 },
  { name: "only padding can pass the VAD boundary into music", want: 350, vadEnd: 200 },
  { name: "padding stops at next caption", want: 300, vadEnd: 200, next: 300 },
  { name: "music outside VAD", vadEnd: 0 },
  { name: "missing clock", noClock: true },
  { name: "unsupported WAV", unsupported: true },
  { name: "adjacent captions", next: 0, vadEnd: 500 },
];

for (const {
  name, want, vadEnd = 1500, next, limit,
  duration = 1600, noClock, unsupported,
} of tailCases) {
  test(`speech tails: ${name}`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-tail-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "audio.wav");
    const input = "1\n00:00:00,500 --> 00:00:01,500\nSaya masih berbicara";
    const options = { maxWordsPerLine: 2 };
    const E = Math.round(srt.captionWindows(srt.formatCaptions(input, options))[0].end * 1000);
    const formatted = srt.formatCaptions(next == null ? input : `${input}\n\n2\n${
      srt.formatTime((E + next) / 1000)} --> ${srt.formatTime((E + next + 1000) / 1000)}\nKalimat berikutnya`, options);
    const windows = srt.captionWindows(formatted);
    assert.equal(Math.round(windows[0].end * 1000), E);
    assert.match(formatted, /Saya masih\nberbicara/);
    if (unsupported) fs.writeFileSync(file, "not a wav");
    else writeWav(file, { durationMs: E + duration });

    const vad = createVadClock();
    vad.push(`vad_segment_info: orig_start: 0.5, orig_end: ${(E + vadEnd) / 1000}, vad_start: 0, vad_end: ${(E + vadEnd - 500) / 1000}\n`);
    const ends = await extendSpeechEnds(file, windows, noClock ? null : vad.finish(), limit == null ? undefined : (E + limit) / 1000);
    assert.deepEqual(ends, want == null ? null : [E + want, ...windows.slice(1).map(({ end }) => Math.round(end * 1000))]);
    const output = srt.applyCaptionEnds(formatted, ends);
    assert.equal(output, want == null ? formatted : formatted.replace(
      ` --> ${srt.formatTime(E / 1000)}\n`,
      ` --> ${srt.formatTime((E + want) / 1000)}\n`,
    ));
  });
}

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
