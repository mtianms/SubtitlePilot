"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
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

test("processSrtCaptions splits long blocks into balanced chunks", () => {
  const srtContent = [
    "1",
    "00:00:00,000 --> 00:00:04,000",
    "one two three four five six seven eight nine ten",
  ].join("\n");

  const result = srt.processSrtCaptions(
    srtContent,
    4,
    normalizeFormatterOptions({ removePunctuation: false }),
  );
  const blocks = result.split(/\n\s*\n/);
  assert.equal(blocks.length, 3, "10 words / 4 = 3 chunks");

  for (const block of blocks) {
    const textLine = block.split("\n").pop();
    const words = textLine.split(" ").filter(Boolean);
    assert.ok(words.length <= 4, `chunk should have <=4 words: ${textLine}`);
  }
});

test("processSrtCaptions leaves short blocks untouched", () => {
  const srtContent = [
    "1",
    "00:00:00,000 --> 00:00:01,000",
    "short caption",
  ].join("\n");

  const result = srt.processSrtCaptions(
    srtContent,
    7,
    normalizeFormatterOptions(),
  );
  assert.match(result, /short caption/);
  assert.equal(result.split(/\n\s*\n/).length, 1);
});

test("normalizeSrtTextLines removes Unicode punctuation and separates dash-joined words", () => {
  const input = "7\n00:00:00,000 --> 00:00:02,000\n  Hello, world! (test). state-of-the-art kata\u2013sambung\u2011kata.  ";
  assert.equal(
    srt.normalizeSrtTextLines(input, normalizeFormatterOptions({ removePunctuation: true })),
    "7\n00:00:00,000 --> 00:00:02,000\nHello world test state of the art kata sambung kata",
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

  const split = srt.processSrtCaptions(
    "1\n00:00:00,000 --> 00:00:06,000\nHello there. I met New York",
    2,
    normalizeFormatterOptions({ removeCapitalization: true }),
  );
  assert.equal(split, [
    "1\n00:00:00,000 --> 00:00:02,000\nhello there",
    "2\n00:00:02,000 --> 00:00:04,000\ni met",
    "3\n00:00:04,000 --> 00:00:06,000\nNew York",
  ].join("\n\n"));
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

test("processSrtCaptions applies punctuation and capitalization options to split text", () => {
  const input = "1\n00:00:00,000 --> 00:00:04,000\nhello, world! goodbye, world!";
  const cleaned = srt.processSrtCaptions(input, 2, normalizeFormatterOptions({
    removePunctuation: true,
    capitalizeSentences: true,
  }));
  assert.equal(cleaned, [
    "1\n00:00:00,000 --> 00:00:02,000\nHello world",
    "2\n00:00:02,000 --> 00:00:04,000\nGoodbye world",
  ].join("\n\n"));
  const preserved = srt.processSrtCaptions(input, 2, normalizeFormatterOptions({
    removePunctuation: false,
  }));
  assert.equal(preserved, [
    "1\n00:00:00,000 --> 00:00:02,000\nhello, world!",
    "2\n00:00:02,000 --> 00:00:04,000\ngoodbye, world!",
  ].join("\n\n"));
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
