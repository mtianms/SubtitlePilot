"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const srt = require("../plugin/lib/srt");
const { normalizeFormatterOptions, parseVocabulary } = require("../plugin/lib/utils");

function cue(text, end = "00:00:05,000") {
  return `1\n00:00:00,000 --> ${end}\n${text}`;
}

function captionText(content) {
  return content.split("\n\n").map((block) => block.split("\n").slice(2).join("\n"));
}

test("Shorts preserves natural boundaries before stripping punctuation", () => {
  const { timingKey } = require("../plugin/lib/whisper-timing");
  const text = "Halo dunia. Mari mulai sekarang!";
  const options = { maxWordsPerLine: 3, maxLines: 1, formatterOptions: { removePunctuation: true } };
  const timings = new Map([[timingKey(0, 5000, text), text.split(" ").map((text, i) =>
    ({ text, start: i * 900, end: i * 900 + 850 }))]]);
  const timingStats = { matched: 0, fallback: 0 };
  for (const alignment of [undefined, timings]) {
    assert.deepEqual(captionText(srt.formatCaptions(cue(text), { ...options, timings: alignment, timingStats })),
      ["Halo dunia", "Mari mulai sekarang"]);
  }
  assert.deepEqual(timingStats, { matched: 1, fallback: 1 });
  assert.deepEqual(captionText(srt.formatCaptions(cue("Halo—dunia ! Mari mulai sekarang!"), options)),
    ["Halo dunia", "Mari mulai sekarang"]);
  const { rules } = parseVocabulary("Adobe Premiere Pro");
  assert.deepEqual(captionText(srt.formatCaptions(cue("Coba pakai Adobe Premiere Pro"), { ...options, rules })),
    ["Coba pakai", "Adobe Premiere Pro"]);
  for (const [text, expected] of [
    ["Kita pergi dan beli kopi", ["Kita pergi", "dan beli kopi"]],
    ["We left and got coffee", ["We left", "and got coffee"]],
  ]) {
    assert.deepEqual(captionText(srt.formatCaptions(cue(text), options)), expected);
  }
  assert.deepEqual(captionText(srt.formatCaptions(cue(text, "00:00:00,002"), options)), [text.replace(/[.!]/g, "")]);
  const unspaced = "今日は字幕を編集します。明日も練習します。";
  const result = captionText(srt.formatCaptions(cue(unspaced), options));
  assert.ok(result.every((line) => !line.includes("\n")));
  assert.equal(result.join(""), unspaced.slice(0, -1));
});

const fallbackText = "slot sangat terbatas";
const fallbackSrt = cue("karena sistem", "00:00:01,000") +
  `\n\n2\n00:00:01,000 --> 00:00:05,000\n${fallbackText}`;

function fallbackClock(start, firstEnd = 1000) {
  return [
    { start: 0, end: firstEnd, vadStart: 0, vadEnd: firstEnd },
    { start, end: start + 2000, vadStart: firstEnd, vadEnd: firstEnd + 2000 },
  ];
}

for (const maxSubtitleEndTime of [undefined, 4.5]) {
  test(`Short corrects fallback onset before splitting (export end ${maxSubtitleEndTime})`, () => {
    const result = srt.formatCaptions(fallbackSrt.replace(fallbackText, "satu dua tiga empat lima enam"), {
      maxWordsPerLine: 3, maxLines: 1, clock: fallbackClock(3000), maxSubtitleEndTime,
    });
    assert.deepEqual(srt.captionWindows(result), [
      { start: 0, end: 1 }, { start: 3, end: 4 }, { start: 4, end: maxSubtitleEndTime ?? 5 },
    ]);
    assert.deepEqual(captionText(result), ["karena sistem", "satu dua tiga", "empat lima enam"]);
  });

  test(`Auto keeps the fallback speech gap before chaining (export end ${maxSubtitleEndTime})`, () => {
    const input = cue("halo", "00:00:00,700") + "\n\n2\n00:00:00,700 --> 00:00:05,000\napa kabar";
    const result = srt.formatCaptions(input, { clock: fallbackClock(3000, 700), maxSubtitleEndTime });
    const windows = srt.captionWindows(result);
    assert.deepEqual(windows.map(({ start }) => start), [0, 3]);
    assert.ok(windows[0].end >= 0.7 && windows[0].end <= 3);
    assert.equal(windows[1].end, maxSubtitleEndTime ?? 5);
    assert.deepEqual(captionText(result), ["halo", "apa kabar"]);
    assert.deepEqual(captionText(srt.formatCaptions(input, { maxSubtitleEndTime })), ["halo apa kabar"]);
  });
}

for (const maxWordsPerLine of [0, 3]) {
  test(`fallback onset preserves a VAD gap and text with ${maxWordsPerLine} words per line`, () => {
    const result = srt.formatCaptions(fallbackSrt, { maxWordsPerLine, clock: fallbackClock(3000) });
    assert.deepEqual(srt.captionWindows(result), [{ start: 0, end: 1 }, { start: 3, end: 5 }]);
    assert.deepEqual(captionText(result), ["karena sistem", fallbackText]);
  });

  test(`word timestamps take precedence over VAD with ${maxWordsPerLine} words per line`, () => {
    const { timingKey } = require("../plugin/lib/whisper-timing");
    const timings = new Map([[timingKey(1000, 5000, fallbackText), [
      { text: "slot", start: 3120, end: 3450 },
      { text: "sangat", start: 3500, end: 4000 },
      { text: "terbatas", start: 4100, end: 5000 },
    ]]]);
    const result = srt.formatCaptions(fallbackSrt, { maxWordsPerLine, clock: fallbackClock(3000), timings });
    assert.equal(srt.captionWindows(result)[1].start, 3.12);
  });
}

for (const [label, clock, maxSubtitleEndTime, start, end] of [
  ["missing clock", undefined, undefined, 1, 5],
  ["empty clock", [], undefined, 1, 5],
  ["exhausted clock", fallbackClock(3000).slice(0, 1), undefined, 1, 5],
  ["active speech", fallbackClock(3000, 1100), undefined, 1, 5],
  ["speech at cue end", fallbackClock(5000), undefined, 1, 5],
  ["speech after cue end", fallbackClock(5100), undefined, 1, 5],
  ["499 ms gap", fallbackClock(1499), undefined, 1, 5],
  ["500 ms gap", fallbackClock(1500), undefined, 1.5, 5],
  ["832 ms before export limit", fallbackClock(3000), 3.832, 1, 3.832],
  ["833 ms before export limit", fallbackClock(3000), 3.833, 3, 3.833],
]) {
  test(`fallback onset respects ${label}`, () => {
    const result = srt.formatCaptions(fallbackSrt, { clock, maxSubtitleEndTime });
    assert.deepEqual(srt.captionWindows(result), [{ start: 0, end: 1 }, { start, end }]);
  });
}

test("Smart splits at a medium pause only when eligible, and always at 500 ms", () => {
  const { timingKey } = require("../plugin/lib/whisper-timing");
  const text = "one two three four";
  for (const [gap, expected] of [[249, 1], [300, 2], [500, 2]]) {
    const starts = [0, 900, 1800 + gap, 3100];
    const ends = [850, 1800, 3000, 4000];
    const timings = new Map([[timingKey(0, 4000, text), text.split(" ").map((text, i) =>
      ({ text, start: starts[i], end: ends[i] }))]]);
    const windows = srt.captionWindows(srt.layoutCaptions(cue(text, "00:00:04,000"), { timings }));
    assert.equal(windows.length, expected);
    if (expected === 2) assert.equal(windows[1].start, (1800 + gap) / 1000);
  }
});

test("reading duration extends dense cues only within speech, range and neighboring cue limits", () => {
  const { timingKey } = require("../plugin/lib/whisper-timing");
  const text = "a".repeat(34);
  const input = cue(text, "00:00:01,000");
  const timings = new Map([[timingKey(0, 1000, text), [{ text, start: 0, end: 1000 }]]]);
  for (const timing of [timings, undefined]) {
    for (const [maxSubtitleEndTime, end] of [[undefined, 1.2], [1.1, 1.1], [0.0004, null]]) {
      assert.deepEqual(srt.captionWindows(srt.layoutCaptions(input, { timings: timing, maxSubtitleEndTime })),
        end === null ? [] : [{ start: 0, end }]);
    }
    const next = "2\n00:00:01,100 --> 00:00:02,100\nnext";
    const windows = srt.captionWindows(srt.layoutCaptions(input + "\n\n" + next, { timings: timing }));
    assert.equal(windows[0].end, windows[1].start);
  }
  const short = cue("short", "00:00:01,000");
  const next = "2\n00:00:01,100 --> 00:00:02,100\nnext";
  const shortTiming = new Map([[timingKey(0, 1000, "short"), [{ text: "short", start: 0, end: 1000 }]]]);
  assert.equal(srt.captionWindows(srt.layoutCaptions(short + "\n\n" + next, { timings: shortTiming }))[0].end, 1.1);
});

test("text corrections carry absolute word windows through filtering and word splits", () => {
  const { timingKey } = require("../plugin/lib/whisper-timing");
  const block = "3\n00:00:02,000 --> 00:00:04,000\nafter effects. go—now!";
  const input = "1\n00:00:00,000 --> 00:00:01,000\nsilent\n\n" + block + "\n\n" + block;
  const filtered = srt.removeHallucinations(srt.removeDuplicateCaptions(input), [true, false]);
  const key = (text) => timingKey(2000, 4000, text);
  const timings = new Map([[key("after effects. go—now!"), [
    {text:"after",start:2100,end:2300}, {text:"effects.",start:2350,end:2600},
    {text:"go—now!",start:2800,end:3400},
  ]]]);
  const { rules } = parseVocabulary("after effects => AfterEffects\ngo => go right");
  const corrected = srt.applyVocabularyRules(filtered, rules, timings);
  assert.equal(corrected, srt.applyVocabularyRules(filtered, rules));
  assert.deepEqual(timings.get(key("AfterEffects. go right—now!"))[0], {text:"AfterEffects.",start:2100,end:2600});
  const formatter = normalizeFormatterOptions({ capitalizeSentences: true, removePunctuation: true });
  const cleaned = srt.normalizeSrtTextLines(corrected, formatter, timings);
  assert.equal(cleaned, srt.normalizeSrtTextLines(corrected, formatter));
  assert.deepEqual(timings.get(key("AfterEffects Go right now")), [
    {text:"AfterEffects",start:2100,end:2600}, {text:"Go",start:2800,end:2900},
    {text:"right",start:2900,end:3213}, {text:"now",start:3213,end:3400},
  ]);
  assert.equal(timings.size, 1);
});

test("Smart chains only compatible speech windows and keeps a long spoken word intact", () => {
  const { timingKey } = require("../plugin/lib/whisper-timing");
  const input = "1\n00:00:00,000 --> 00:00:00,400\none\n\n2\n00:00:00,400 --> 00:00:01,300\ntwo";
  const first = [timingKey(0, 400, "one"), [{ text: "one", start: 100, end: 200 }]];
  const second = (start) => [timingKey(400, 1300, "two"), [{ text: "two", start, end: 1100 }]];
  const windows = (entries) => srt.captionWindows(srt.layoutCaptions(input, { timings: new Map(entries) }));
  assert.deepEqual(windows([first, second(420)]), [{ start: 0.1, end: 1.1 }]);
  assert.deepEqual(windows([first, second(700)]), [{ start: 0.1, end: 0.4 }, { start: 0.7, end: 1.3 }]);
  assert.deepEqual(windows([first]), [{ start: 0.1, end: 0.4 }, { start: 0.4, end: 1.3 }]);
  const long = "1\n00:00:00,000 --> 00:00:09,000\nlong";
  const timings = new Map([[timingKey(0, 9000, "long"), [{text:"long",start:250,end:8500}]]]);
  assert.deepEqual(srt.captionWindows(srt.layoutCaptions(long, { timings })), [{ start: 0.25, end: 8.5 }]);
});

test("parseTime and formatTime round-trip", () => {
  for (const seconds of [0, 1.001, 59.999, 3600.123]) {
    assert.equal(srt.parseTime(srt.formatTime(seconds)), seconds);
  }
  assert.equal(srt.formatTime(59.9996), "00:01:00,000");
});

test("parseTime handles malformed input", () => {
  assert.equal(srt.parseTime(""), 0);
  assert.equal(srt.parseTime("00:00"), 0);
  assert.equal(srt.parseTime("not a time"), 0);
});

const caption = (index, start, end, text) => `${index}\n${start} --> ${end}\n${text}`;
const textOf = (block) => block.split("\n").slice(2);

test("Vocabulary replaces longest terms once and respects Unicode and cue boundaries", () => {
  const rules = [
    { from: "chat", to: "pesan" },
    { from: "chat gpt", to: "ChatGPT" },
    { from: "ChatGPT", to: "bot" },
    { from: "C++", to: "$1" },
  ];
  const timed = "00:00:00,125 --> 00:00:01,000";
  const input = `7\n${timed}\nCHAT\nGPT, chat chatting ChatGPT\n\n9\n${timed}\nC++ échat chat\u0301 chatⅣ chat_ chat`;
  assert.equal(srt.applyVocabularyRules(input, rules),
    `7\n${timed}\nChatGPT, pesan chatting bot\n\n9\n${timed}\n$1 échat chat\u0301 chatⅣ chat_ pesan`);
  assert.equal(srt.applyVocabularyRules(`7\n${timed}\nchat\n\n9\n${timed}\ngpt`, rules),
    `7\n${timed}\npesan\n\n9\n${timed}\ngpt`);
});

test("preferred spellings match local variants without guessing or overriding explicit rules", () => {
  const time = "00:00:00,000";
  const end = "00:00:01,000";
  const cue = (text) => caption(1, time, end, text);
  const { rules } = parseVocabulary("ChatGPT, Premiere Pro, C++\nchat-gpt => exact");
  assert.equal(srt.applyVocabularyRules(cue(
    "chat\nGPT, chat-gpt chat–gpt CHATGPT; premierepro c++; cat GPT, xChatGPT, ChatGPT2",
  ), rules), cue(
    "ChatGPT, exact ChatGPT ChatGPT; Premiere Pro C++; cat GPT, xChatGPT, ChatGPT2",
  ));
});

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
    caption(1, "00:00:00,000", "00:00:02,000", text),
  ));
  assert.deepEqual(lines, ["aaa bbb ccc ddddddd, yes.", "ffff gggg hhhhhhhh"]);
  const cues = srt.layoutCaptions(caption(1, "00:00:00,000", "00:00:04,000", text));
  assert.deepEqual(cues.split("\n\n").map(textOf), lines.map((line) => [line]));
});

test("Smart joins only eligible neighbors", () => {
  for (const [left, nextStart, expected] of [
    ["Saya", "00:00:00,600", [["Saya mau pergi"]]],
    ["Saya", "00:00:00,750", [["Saya"], ["mau pergi"]]],
    ["Saya.", "00:00:00,600", [["Saya."], ["mau pergi"]]],
    ["東京", "00:00:00,600", [["東京"], ["mau pergi"]]],
  ]) {
    const input = [
      caption(1, "00:00:00,000", "00:00:00,500", left),
      caption(2, nextStart, "00:00:02,000", "mau pergi"),
    ].join("\n\n");
    const result = srt.layoutCaptions(input);
    assert.deepEqual(result.split("\n\n").map(textOf), expected);
    if (expected.length === 1) {
      assert.equal(result, caption(1, "00:00:00,000", "00:00:02,000", "Saya mau pergi"));
    }
    assert.equal(srt.layoutCaptions(input, { maxWordsPerLine: 2 }).split("\n\n").length, 2);
  }
});

test("Smart cuts short text at sentence and duration boundaries", () => {
  const sentence = caption(1, "00:00:00,000", "00:00:04,000", "Kami datang. Mereka pergi.");
  assert.deepEqual(srt.layoutCaptions(sentence).split("\n\n").map(textOf), [
    ["Kami datang."], ["Mereka pergi."],
  ]);
  const long = caption(1, "00:00:00,000", "00:00:10,000", "satu dua tiga empat");
  const cues = srt.layoutCaptions(long).split("\n\n");
  assert.equal(cues.length, 2);
  for (const cue of cues) {
    const [start, end] = cue.split("\n")[1].split(" --> ").map(srt.parseTime);
    assert.ok(end > start && end - start <= 6);
  }
});

test("Smart retains dense and overlapping text in at most two lines per cue", () => {
  const text = "satu dua tiga empat ".repeat(12).trim();
  for (const end of ["00:00:01,000", "00:00:10,000"]) {
    const dense = caption(1, "00:00:00,000", end, text);
    const next = caption(2, "00:00:01,000", "00:00:03,000", "terakhir");
    const cues = srt.layoutCaptions(`${dense}\n\n${next}`).split("\n\n");
    assert.equal(cues.length, 2);
    assert.ok(textOf(cues[0]).length <= 2);
    assert.equal(textOf(cues[0]).join(" "), text);
    assert.deepEqual(textOf(cues[1]), ["terakhir"]);
  }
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
    require: require("node:module").createRequire(require.resolve("../plugin/lib/srt")),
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

test("applyCaptionEnds ignores mismatched results and never shortens a caption", () => {
  const input = "1\n00:00:00,000 --> 00:00:02,000\nHello\nworld";
  assert.equal(srt.applyCaptionEnds(input, [2500, 3000]), input);
  assert.equal(srt.applyCaptionEnds(input, [1500]), input);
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
