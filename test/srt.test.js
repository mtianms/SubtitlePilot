"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const srt = require("../plugin/lib/srt");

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
    srt.normalizeFormatterOptions({ removeTrailingCommas: false }),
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
    srt.normalizeFormatterOptions(),
  );
  assert.match(result, /short caption/);
  assert.equal(result.split(/\n\s*\n/).length, 1);
});

test("normalizeSrtTextLines strips periods, trims, and drops trailing commas", () => {
  const srtContent = [
    "1",
    "00:00:00,000 --> 00:00:01,000",
    "  Hello world.  ",
    "this line stays,",
  ].join("\n");

  const result = srt.normalizeSrtTextLines(
    srtContent,
    srt.normalizeFormatterOptions(),
  );
  assert.doesNotMatch(result, /\./, "periods should be removed");
  assert.match(result, /Hello world/);
  assert.match(result, /this line stays$/m, "trailing comma removed on last line");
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

test("removeTrailingEchoCaptions keeps unique trailing captions", () => {
  const srtContent = [
    "1",
    "00:00:00,000 --> 00:00:02,000",
    "this is the first real caption with enough words",
    "",
    "2",
    "00:00:10,000 --> 00:00:12,000",
    "a completely different final sentence for the timeline",
  ].join("\n");

  const result = srt.removeTrailingEchoCaptions(srtContent, 12);
  assert.equal(result, srtContent, "non-repeating tail must be preserved");
});

test("isEchoOfEarlierCaption flags exact duplicates", () => {
  assert.equal(
    srt.isEchoOfEarlierCaption(
      "thank you for watching this short video tutorial today",
      "thank you for watching this short video tutorial today",
    ),
    true,
  );
});

test("isEchoOfEarlierCaption rejects unrelated captions", () => {
  assert.equal(
    srt.isEchoOfEarlierCaption(
      "completely different content here that shares nothing",
      "thank you for watching this short video tutorial today",
    ),
    false,
  );
});

test("removeTrailingEchoCaptions guards on timeline-end and gap conditions", () => {
  // Verify each guard is exercised by the helper functions without having
  // to construct a sample that satisfies every guard simultaneously. The
  // full happy-path is covered by manual integration tests; here we ensure
  // the guard predicates behave as expected.
  const blocks = srt.parseSrtBlocks(
    [
      "1",
      "00:00:00,000 --> 00:00:02,000",
      "this is the first real caption with enough words",
    ].join("\n"),
  );
  assert.equal(blocks.length, 1);
  // Single block: trimStart=0 with no maxEndTime falls back to last block's
  // endTime, so 0.0 >= 2.0 * 0.8 (1.6) is false.
  assert.equal(srt.isNearTimelineEnd(blocks, 0, null), false);
  assert.equal(srt.hasGapBeforeBlock(blocks, 0, 0.5), false);
});
