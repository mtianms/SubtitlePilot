"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const srt = require("../plugin/lib/srt");
const { normalizeFormatterOptions } = require("../plugin/lib/utils");

test("parseTime and formatTime round-trip", () => {
  // formatTime floors to milliseconds, so assert within 1ms tolerance.
  const samples = [0, 1, 1.5, 59.999, 3661.234];
  for (const seconds of samples) {
    const formatted = srt.formatTime(seconds);
    const parsed = srt.parseTime(formatted);
    assert.ok(
      Math.abs(parsed - seconds) < 0.001,
      `expected ~${seconds}, got ${parsed} from ${formatted}`,
    );
  }
});

test("parseTime handles malformed input", () => {
  assert.equal(srt.parseTime(""), 0);
  assert.equal(srt.parseTime("00:00"), 0);
  assert.equal(srt.parseTime("not a time"), 0);
});

const caption = (index, start, end, text) => `${index}\n${start} --> ${end}\n${text}`;
const textOf = (block) => block.split("\n").slice(2);

test("layoutCaptions keeps a short segment as one caption", () => {
  const input = caption(1, "00:00:00,000", "00:00:02,000", " short caption");
  assert.equal(srt.layoutCaptions(input), caption(1, "00:00:00,000", "00:00:02,000", "short caption"));
});

test("layoutCaptions re-cuts a long segment into two-line Auto captions with time shared by length", () => {
  const text = "Saya akan pergi ke pasar besok pagi bersama ibu, lalu kami membeli sayur segar dan buah untuk makan malam keluarga kami.";
  const blocks = srt.layoutCaptions(caption(1, "00:00:00,000", "00:00:10,000", text)).split("\n\n");
  assert.equal(blocks.length, 2);
  for (const block of blocks) {
    const lines = textOf(block);
    assert.ok(lines.length <= 2, block);
    assert.ok(lines.every((line) => line.length <= 42), block);
  }
  assert.equal(blocks.map((block) => textOf(block).join(" ")).join(" "), text);
  assert.match(blocks[0], /^1\n00:00:00,000 --> /);
  assert.match(blocks[1], / --> 00:00:10,000\n/);
  assert.match(textOf(blocks[0]).join(" "), /ibu,$/, "cuts after punctuation near the middle");
});

test("Auto prefers sentence endings over commas when line balance is close", () => {
  const text = "aaa bbb ccc ddddddd, yes. ffff gggg hhhhhhhh";
  const lines = textOf(srt.layoutCaptions(
    caption(1, "00:00:00,000", "00:00:04,000", text),
  ));
  assert.deepEqual(lines, ["aaa bbb ccc ddddddd, yes.", "ffff gggg hhhhhhhh"]);
  assert.equal(lines.join(" "), text);
});

test("layoutCaptions gives short captions 5/6 s, removes overlaps, and closes flicker gaps", () => {
  const input = [
    caption(1, "00:00:00,000", "00:00:00,300", "Hi"),
    caption(2, "00:00:02,000", "00:00:03,000", "There"),
    caption(3, "00:00:03,100", "00:00:04,000", "Again"),
    caption(4, "00:00:05,000", "00:00:07,000", "First"),
    caption(5, "00:00:06,000", "00:00:08,000", "Second"),
  ].join("\n\n");
  assert.equal(srt.layoutCaptions(input), [
    caption(1, "00:00:00,000", "00:00:00,833", "Hi"),
    caption(2, "00:00:02,000", "00:00:03,100", "There"),
    caption(3, "00:00:03,100", "00:00:04,000", "Again"),
    caption(4, "00:00:05,000", "00:00:06,000", "First"),
    caption(5, "00:00:06,000", "00:00:08,000", "Second"),
  ].join("\n\n"));
});

test("layoutCaptions wraps unspaced scripts in Auto without losing characters", () => {
  const text = "今日はとても良い天気ですね明日も晴れます";
  const result = srt.layoutCaptions(caption(1, "00:00:00,000", "00:00:03,000", text));
  const lines = textOf(result);
  assert.equal(lines.length, 2);
  assert.equal(lines.join(""), text);
});

test("layoutCaptions preserves all text from captions with the same start time", () => {
  const input = [
    caption(1, "00:00:00,000", "00:00:03,000", "First speaker."),
    caption(2, "00:00:00,000", "00:00:05,000", "Second speaker."),
  ].join("\n\n");
  for (const options of [{}, { maxWordsPerLine: 2 }]) {
    const result = srt.layoutCaptions(input, options);
    assert.match(result, /First speaker\./);
    assert.match(result, /Second speaker\./);
    for (const block of result.split("\n\n")) {
      const [start, end] = block.split("\n")[1].split(" --> ").map(srt.parseTime);
      assert.ok(end > start);
    }
  }
});

test("manual layout uses up to two lines of successive words and equal cue timing", () => {
  const words = "satu dua tiga empat lima enam tujuh";
  const input = caption(1, "00:00:00,000", "00:00:04,000", words);
  const blocks = srt.layoutCaptions(input, { maxWordsPerLine: 2 }).split("\n\n");
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map(textOf), [
    ["satu dua", "tiga empat"],
    ["lima enam", "tujuh"],
  ]);
  assert.match(blocks[0], /^1\n00:00:00,000 --> 00:00:02,000\n/);
  assert.match(blocks[1], /^2\n00:00:02,000 --> 00:00:04,000\n/);

  const automatic = srt.layoutCaptions(input).split("\n\n");
  assert.equal(automatic.length, 1);
  assert.deepEqual(textOf(automatic[0]), [words]);
});

test("manual layout keeps one word per line, every word, and positive contiguous cues", () => {
  const words = ["satu", "dua", "tiga", "empat", "lima", "enam", "tujuh"];
  const blocks = srt.layoutCaptions(
    caption(1, "00:00:00,000", "00:00:01,000", words.join(" ")),
    { maxWordsPerLine: 1 },
  ).split("\n\n");
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks.flatMap(textOf), words);
  let previousEnd = 0;
  for (const block of blocks) {
    const [, start, end] = block.match(/(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})/);
    const startTime = srt.parseTime(start);
    const endTime = srt.parseTime(end);
    assert.equal(startTime, previousEnd);
    assert.ok(endTime > startTime);
    previousEnd = endTime;
  }

  assert.deepEqual(
    textOf(srt.layoutCaptions(
      caption(1, "00:00:00,000", "00:00:04,000", words.join(" ")),
      { maxWordsPerLine: 12 },
    )),
    [words.join(" ")],
  );
});

test("manual layout leaves long words intact", () => {
  const word = "supercalifragilisticexpialidocious";
  assert.deepEqual(
    textOf(srt.layoutCaptions(
      caption(1, "00:00:00,000", "00:00:02,000", word),
      { maxWordsPerLine: 1 },
    )),
    [word],
  );
});

test("manual layout segments unspaced words and falls back to Auto without Segmenter", () => {
  const text = "今日は晴れです。";
  const input = caption(1, "00:00:00,000", "00:00:04,000", text);
  const manual = srt.layoutCaptions(input, { maxWordsPerLine: 1 });
  const lines = manual.split("\n\n").flatMap(textOf);
  const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  assert.equal(lines.join(""), text);
  assert.ok(lines.every((line) =>
    Array.from(segmenter.segment(line)).filter((segment) => segment.isWordLike).length === 1,
  ));

  const isolatedModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve("../plugin/lib/srt"), "utf8"), {
    module: isolatedModule,
    exports: isolatedModule.exports,
    require: (name) => name === "./utils" ? require("../plugin/lib/utils") : require(name),
    Intl: { Segmenter: undefined },
  });
  assert.equal(
    isolatedModule.exports.layoutCaptions(input, { maxWordsPerLine: 1 }),
    srt.layoutCaptions(input),
  );
});

test("manual layout uses Auto for source blocks without safe timing slots", () => {
  const short = caption(1, "00:00:00,000", "00:00:00,001", "satu dua tiga empat");
  assert.equal(
    srt.layoutCaptions(short, { maxWordsPerLine: 1 }),
    srt.layoutCaptions(short),
  );
  const sameStart = [
    caption(1, "00:00:00,000", "00:00:04,000", "satu dua tiga empat"),
    caption(2, "00:00:00,000", "00:00:04,000", "lima enam tujuh"),
  ].join("\n\n");
  assert.equal(
    srt.layoutCaptions(sameStart, { maxWordsPerLine: 1 }),
    srt.layoutCaptions(sameStart),
  );
});

test("manual layout caps an overlapping block at the next later start", () => {
  const input = [
    caption(1, "00:00:00,000", "00:00:04,000", "satu dua tiga empat lima"),
    caption(2, "00:00:02,000", "00:00:03,000", "enam"),
  ].join("\n\n");
  const blocks = srt.layoutCaptions(input, { maxWordsPerLine: 1 }).split("\n\n");
  assert.equal(blocks[2].match(/--> (\d{2}:\d{2}:\d{2},\d{3})/)[1], "00:00:02,000");
});

test("normalizeSrtTextLines strips punctuation at word edges and splits dash-joined words", () => {
  const input = "7\n00:00:00,000 --> 00:00:02,000\n  Hello, world! (test). state-of-the-art kata\u2013sambung\u2011kata.  ";
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: true })),
    "7\n00:00:00,000 --> 00:00:02,000\nHello world test state-of-the-art kata sambung\u2011kata",
  );
});

test("punctuation removal keeps marks that carry meaning inside numbers and words", () => {
  const input = "1\n00:00:00,000 --> 00:00:02,000\nNaik 2,5% pukul 10:30. Anak-anak bilang \"don't\".";
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: true })),
    "1\n00:00:00,000 --> 00:00:02,000\nNaik 2,5% pukul 10:30 Anak-anak bilang don't",
  );
});

test("normalizeSrtTextLines preserves punctuation when disabled", () => {
  const input = "7\n00:00:00,000 --> 00:00:02,000\n  Hello, world! state-of-the-art kata\u2013sambung.  ";
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: false })),
    "7\n00:00:00,000 --> 00:00:02,000\nHello, world! state-of-the-art kata\u2013sambung.",
  );
});
test("remove capitalization lowercases only sentence starts", () => {
  const input = "1\n00:00:00,000 --> 00:00:04,000\nHello, John from New York. Welcome back, John!";
  const formatter = normalizeFormatterOptions({
    removePunctuation: false,
    removeCapitalization: true,
  });
  assert.equal(
    srt.normalizeSrtTextLines(input, formatter),
    "1\n00:00:00,000 --> 00:00:04,000\nhello, John from New York. welcome back, John!",
  );

  assert.equal(
    srt.normalizeSrtTextLines(
      "1\n00:00:00,000 --> 00:00:06,000\nHello there. I met New York. I'm fine",
      normalizeFormatterOptions({ removePunctuation: false, removeCapitalization: true }),
    ),
    "1\n00:00:00,000 --> 00:00:06,000\nhello there. I met New York. I'm fine",
    "English I is never lowercased",
  );
  const continuedSentences = [
    "1\n00:00:00,000 --> 00:00:01,000\nWe met",
    "2\n00:00:01,000 --> 00:00:02,000\nNew York yesterday.",
    "3\n00:00:02,000 --> 00:00:03,000\nThen I left.",
  ].join("\n\n");
  assert.equal(
    srt.normalizeSrtTextLines(
      continuedSentences,
      normalizeFormatterOptions({ removeCapitalization: true }),
    ),
    [
      "1\n00:00:00,000 --> 00:00:01,000\nwe met",
      "2\n00:00:01,000 --> 00:00:02,000\nNew York yesterday",
      "3\n00:00:02,000 --> 00:00:03,000\nthen I left",
    ].join("\n\n"),
  );
});

test("capitalize applies only where a sentence starts, across captions", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:02,000\nhello, world! goodbye",
    "2\n00:00:02,000 --> 00:00:04,000\nworld. see you",
  ].join("\n\n");
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: true, capitalizeSentences: true })),
    [
      "1\n00:00:00,000 --> 00:00:02,000\nHello world Goodbye",
      "2\n00:00:02,000 --> 00:00:04,000\nworld See you",
    ].join("\n\n"),
  );
});

test("removeHallucinations drops credit captions and trailing outros that Whisper invents", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:02,000\nTerima kasih telah menonton video kemarin, hari ini kita masak.",
    "2\n00:00:02,000 --> 00:00:04,000\nTerima kasih sudah menonton.",
    "3\n00:00:04,000 --> 00:00:06,000\nIni bagian terakhir.",
    "4\n00:00:06,000 --> 00:00:08,000\nSubtitles by the Amara.org community",
    "5\n00:00:30,000 --> 00:00:32,000\nTerima kasih telah menonton!",
    "6\n00:00:40,000 --> 00:00:42,000\nThanks for watching",
  ].join("\n\n");
  assert.equal(srt.removeHallucinations(input), [
    "1\n00:00:00,000 --> 00:00:02,000\nTerima kasih telah menonton video kemarin, hari ini kita masak.",
    "2\n00:00:02,000 --> 00:00:04,000\nTerima kasih sudah menonton.",
    "3\n00:00:04,000 --> 00:00:06,000\nIni bagian terakhir.",
  ].join("\n\n"), "mid-video outros and longer sentences stay; trailing outros and credits go");
});

test("trimSrtToMaxEndTime caps and renumbers", () => {
  const srtContent = [
    "1",
    "00:00:00,000 --> 00:00:02,000",
    "first",
    "",
    "2",
    "00:00:02,000 --> 00:00:05,000",
    "second",
    "",
    "3",
    "00:00:05,000 --> 00:00:08,000",
    "third",
  ].join("\n");

  const result = srt.trimSrtToMaxEndTime(srtContent, 4);
  const blocks = result.split(/\n\s*\n/).filter(Boolean);
  assert.equal(blocks.length, 2, "third block should be dropped");

  const firstBlock = blocks[0].split("\n");
  assert.equal(firstBlock[0], "1");
  const secondBlock = blocks[1].split("\n");
  assert.equal(secondBlock[0], "2", "indices renumbered after trim");
  assert.match(secondBlock[1], /00:00:02,000 --> 00:00:04,000/);
});

test("trimSrtToMaxEndTime clips a crossing caption even when none are removed", () => {
  const input = "1\n00:00:09,000 --> 00:00:12,000\nCrosses the timeline end";
  assert.equal(
    srt.trimSrtToMaxEndTime(input, 10),
    "1\n00:00:09,000 --> 00:00:10,000\nCrosses the timeline end",
  );
});

test("trimSrtToMaxEndTime removes captions starting exactly at the boundary", () => {
  assert.equal(srt.trimSrtToMaxEndTime(
    "1\n00:00:10,000 --> 00:00:12,000\nOutside the timeline",
    10,
  ), "");
});

test("removeDuplicateCaptions preserves differing negation and word order", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:02,000\nI do want to keep this caption exactly as spoken today",
    "2\n00:00:02,500 --> 00:00:04,000\nI do not want to keep this caption exactly as spoken today",
    "3\n00:00:04,500 --> 00:00:06,000\ntoday I do want to keep this caption exactly as spoken",
  ].join("\n\n");
  assert.equal(srt.removeDuplicateCaptions(input), input);
});

test("removeDuplicateCaptions preserves exact repetitions at different times including the tail", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:02,000\nOpening line with enough words",
    "2\n00:00:02,500 --> 00:00:04,000\nOpening line with enough words",
    "3\n00:00:05,000 --> 00:00:06,000\nReal middle caption here",
    "4\n00:00:12,000 --> 00:00:13,000\nOpening line with enough words",
    "5\n00:00:13,600 --> 00:00:14,000\nOpening line with enough words",
  ].join("\n\n");
  assert.equal(srt.removeDuplicateCaptions(input), input);
});

test("removeDuplicateCaptions preserves Unicode, case, punctuation, and whitespace differences at identical times", () => {
  const texts = ["café", "cafe", "cafe\u0301", "東京", "京都", "hello!", "hello?", "Hello!", "hello! "];
  const input = texts.map((text, index) =>
    `${index + 1}\n00:00:00,000 --> 00:00:02,000\n${text}`,
  ).join("\n\n");
  assert.equal(srt.removeDuplicateCaptions(input), input);
});

test("removeDuplicateCaptions removes only identical timed records and renumbers without extending speech", () => {
  const input = [
    "5\n00:00:00,000 --> 00:00:02,000\nRepeated\ncaption",
    "8\n00:00:00,000 --> 00:00:03,000\nRepeated\ncaption",
    "9\n00:00:00,000 --> 00:00:02,000\nRepeated\ncaption",
  ].join("\n\n") + "\n";
  assert.equal(srt.removeDuplicateCaptions(input), [
    "1\n00:00:00,000 --> 00:00:02,000\nRepeated\ncaption",
    "2\n00:00:00,000 --> 00:00:03,000\nRepeated\ncaption",
  ].join("\n\n"));
});

test("countSrtCaptions counts timed records instead of numeric dialogue with either newline style", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:01,000\n123\n456",
    "2\n00:00:01,000 --> 00:00:02,000\n789",
    "3\nnot a timestamp --> still invalid\n999",
    "4\n00:00:03,000 --> 00:00:02,000\nBackwards",
    "5\n00:00:04,000 --> 00:00:05,000",
  ].join("\n\n");
  assert.equal(srt.countSrtCaptions(input), 2);
  assert.equal(srt.countSrtCaptions(input.replace(/\n/g, "\r\n")), 2);
  assert.equal(srt.countSrtCaptions(""), 0);
  assert.equal(srt.countSrtCaptions("123\n456\n789"), 0);
});

test("countSrtFile agrees with the parser for numeric, invalid and empty records", async (t) => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "subtitlepilot-srt-count-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "captions.srt");
  for (const content of [
    "",
    "1\r\n00:00:00,000 --> 00:00:01,000\r\n123\r\n456\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,000\r\n789",
    "1\ninvalid --> timestamp\n123\n\n2\n00:00:03,000 --> 00:00:02,000\n456",
  ]) {
    fs.writeFileSync(file, content);
    assert.equal(await srt.countSrtFile(file), srt.countSrtCaptions(content));
  }
  await assert.rejects(srt.countSrtFile(path.join(dir, "missing.srt")), { code: "ENOENT" });
});

test("captions emptied by punctuation removal are dropped and the rest renumbered", () => {
  const input = [
    "1\n00:00:00,000 --> 00:00:01,000\nHello.",
    "2\n00:00:01,000 --> 00:00:02,000\n...",
    "3\n00:00:02,000 --> 00:00:03,000\nBye.",
  ].join("\n\n");
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: true })),
    "1\n00:00:00,000 --> 00:00:01,000\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nBye",
  );
});
