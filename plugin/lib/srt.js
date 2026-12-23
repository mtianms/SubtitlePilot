/**
 * AutoCaption - SRT Helpers
 * Pure functions for parsing, formatting, and cleaning SRT blocks.
 * Extracted for testability and to keep lib/transcribe.js focused on the
 * transcription flow.
 */

const { normalizeFormatterOptions } = require("./utils");

/**
 * Parse SRT timestamp to seconds
 * @param {string} timeStr - Timestamp string (HH:MM:SS,mmm)
 * @returns {number} Time in seconds
 */
function parseTime(timeStr) {
  if (!timeStr) return 0;
  const parts = timeStr.trim().split(":");
  if (parts.length < 3) return 0;
  const [h, m, s] = parts;
  const [sec, ms] = s.split(",");
  return (
    parseInt(h) * 3600 +
    parseInt(m) * 60 +
    parseInt(sec) +
    parseInt(ms || 0) / 1000
  );
}

/**
 * Format seconds to SRT timestamp
 * @param {number} seconds - Time in seconds
 * @returns {string} Timestamp string (HH:MM:SS,mmm)
 */
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

// Auto wraps at about 42 characters per line; both modes keep two lines per caption.
const AUTO_LINE_CHARS = 42;
const MAX_LINES = 2;
const MIN_CAPTION_SECONDS = 5 / 6;
const CHAIN_GAP_SECONDS = 0.25;
// Scripts written without spaces between words; captions there break between characters.
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// shortcut: unspaced scripts get 40% of the Latin line length (CJK guides use ~13-16); tune per language if needed.
const UNSPACED_LINE_FACTOR = 0.4;
// Sentence endings outrank clause punctuation, but both remain soft break preferences.
const SENTENCE_BREAK_AFTER = /[.!?…！？。]["'”’»)\]]*$/u;
const CLAUSE_BREAK_AFTER = /[,;:，、]["'”’»)\]]*$/u;
// Whisper invents subtitle credits over music and silence; real dialogue does not contain these.
const CREDIT_HALLUCINATION = /amara\.org|subtitles by the amara/i;
// Trained on YouTube, Whisper also ends transcripts with an outro nobody said, over trailing silence or music.
const OUTRO_HALLUCINATIONS = [
  "terima kasih telah menonton",
  "terima kasih sudah menonton",
  "terima kasih telah menyaksikan",
  "terima kasih sudah menyaksikan",
  "terima kasih telah mendengarkan",
  "terima kasih sudah mendengarkan",
  "jangan lupa like dan subscribe",
  "jangan lupa like comment dan subscribe",
  "jangan lupa subscribe",
  "sampai jumpa di video berikutnya",
  "sampai jumpa di video selanjutnya",
  "sampai jumpa lagi",
  "thank you for watching",
  "thanks for watching",
  "see you in the next video",
  "please subscribe",
];

// A caption that is only an outro phrase, allowing a short tail such as "video ini" or "and see you".
function isOutroHallucination(text) {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  return OUTRO_HALLUCINATIONS.some((phrase) => {
    if (!normalized.startsWith(phrase)) return false;
    const rest = normalized.slice(phrase.length).trim();
    return rest === "" || rest.split(" ").length <= 3;
  });
}

// shortcut: sentence-initial names are ambiguous, use local NER when that distinction is required.
function removeSentenceCapitalization(text, startsSentence = true) {
  return String(text || "").replace(
    /(^|[.!?。！？…]\s*)(\p{Lu})/gu,
    (match, boundary, letter, offset, whole) => {
      if (!startsSentence && offset === 0) return match;
      // English "I" (I, I'm, I've) is never lowercased.
      if (letter === "I" && !/\p{L}/u.test(whole.charAt(offset + match.length))) return match;
      return `${boundary}${letter.toLowerCase()}`;
    },
  );
}

function capitalizeSentenceStarts(text, startsSentence = true) {
  return String(text || "").replace(
    /(^\s*|[.!?。！？…]\s+)(\p{Ll})/gu,
    (match, boundary, letter, offset) =>
      !startsSentence && offset === 0 ? match : `${boundary}${letter.toUpperCase()}`,
  );
}

// Only punctuation at word edges goes; marks inside words and numbers (2,5 · 10:30 · anak-anak · don't)
// carry meaning. Percent signs stay because "50" and "50%" differ.
function stripEdgePunctuation(text) {
  return text
    .replace(/[\u2013\u2014]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^(?:(?!%)\p{P})+|(?:(?!%)\p{P})+$/gu, ""))
    .filter(Boolean)
    .join(" ");
}

function endsSentence(text) {
  return /[.!?。！？…]["'”’»)\]]*\s*$/u.test(text);
}

function cleanSubtitleText(
  text,
  formatter = normalizeFormatterOptions(),
  startsSentence = true,
) {
  let cleaned = String(text || "").trim().replace(/\s+/g, " ");

  // Case changes run first: they need the sentence punctuation that may be stripped next.
  if (formatter.removeCapitalization) {
    cleaned = removeSentenceCapitalization(cleaned, startsSentence);
  }
  if (formatter.capitalizeSentences) {
    cleaned = capitalizeSentenceStarts(cleaned, startsSentence);
  }
  if (formatter.removePunctuation) {
    cleaned = stripEdgePunctuation(cleaned);
  }

  return cleaned;
}

function tokenize(text) {
  if (!/\s/.test(text) && UNSPACED_SCRIPT.test(text)) {
    return { units: Array.from(text), separator: "" };
  }
  return { units: text.split(/\s+/).filter(Boolean), separator: " " };
}

// Cuts `units` into balanced groups, preferring sentence endings over clause punctuation and
// avoiding groups longer than `maxLength` whenever another cut allows it.
function splitBalanced(units, separator, parts, maxLength = Infinity) {
  if (parts <= 1 || units.length <= 1) return [units];
  const prefix = [0];
  for (const unit of units) prefix.push(prefix[prefix.length - 1] + unit.length + separator.length);
  const total = prefix[prefix.length - 1];
  const overflow = (length) => Math.max(0, length - separator.length - maxLength) * 1000;
  const groups = [];
  let start = 0;
  for (let part = 1; part < parts; part++) {
    const target = (total * part) / parts;
    let best = start;
    let bestScore = Infinity;
    for (let i = start; i < units.length - (parts - part); i++) {
      const weight = SENTENCE_BREAK_AFTER.test(units[i])
        ? 0.6
        : CLAUSE_BREAK_AFTER.test(units[i])
          ? 0.3
          : 0;
      const bonus = (total / parts) * weight;
      const tail = part === parts - 1 ? overflow(total - prefix[i + 1]) : 0;
      const score = Math.abs(prefix[i + 1] - target) - bonus + overflow(prefix[i + 1] - prefix[start]) + tail;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    groups.push(units.slice(start, best + 1));
    start = best + 1;
  }
  groups.push(units.slice(start));
  return groups;
}

/**
 * Re-cut Whisper segments into two-line captions using automatic text wrapping or a maximum
 * number of words per line.
 * @param {string} srtContent - SRT content
 * @param {object} [options] - { maxWordsPerLine }
 * @returns {string} SRT content
 */
function layoutCaptions(srtContent, { maxWordsPerLine = 0 } = {}) {
  const parsed = parseSrtBlocks(srtContent)
    .filter((block) => block.endTime > block.startTime)
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
  const blocks = [];
  for (const block of parsed) {
    const previous = blocks[blocks.length - 1];
    if (previous && previous.startTime === block.startTime) {
      previous.endTime = Math.max(previous.endTime, block.endTime);
      previous.text = `${previous.text} ${block.text}`;
      previous.forceAutomatic = true;
    } else {
      blocks.push({ ...block });
    }
  }
  if (blocks.length === 0) return srtContent;

  const captions = [];
  let wordSegmenter;
  let segmenterChecked = false;
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
    const block = blocks[blockIndex];
    const tokenized = tokenize(block.text);
    let { units } = tokenized;
    const { separator } = tokenized;
    let automatic = maxWordsPerLine <= 0 || block.forceAutomatic;
    const nextBlock = blocks[blockIndex + 1];

    if (
      !automatic &&
      ((nextBlock && nextBlock.startTime === block.startTime) ||
        (blockIndex > 0 && blocks[blockIndex - 1].startTime === block.startTime))
    ) {
      automatic = true;
    }

    if (!automatic && !separator) {
      if (!segmenterChecked) {
        segmenterChecked = true;
        if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
          wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
        }
      }
      if (!wordSegmenter) {
        automatic = true;
      } else {
        const words = [];
        let leading = "";
        for (const item of wordSegmenter.segment(block.text)) {
          if (item.isWordLike) {
            words.push(leading + item.segment);
            leading = "";
          } else if (words.length) {
            words[words.length - 1] += item.segment;
          } else {
            leading += item.segment;
          }
        }
        if (words.length) {
          units = words;
        } else {
          automatic = true;
        }
      }
    }

    const cueCount = automatic
      ? 0
      : Math.ceil(units.length / (2 * maxWordsPerLine));
    const effectiveEnd = nextBlock &&
      nextBlock.startTime > block.startTime &&
      nextBlock.startTime < block.endTime
      ? nextBlock.startTime
      : block.endTime;
    const span = effectiveEnd - block.startTime;
    if (!automatic && span / cueCount < 0.002) automatic = true;

    if (automatic) {
      const lineLimit = separator
        ? AUTO_LINE_CHARS
        : Math.max(8, Math.round(AUTO_LINE_CHARS * UNSPACED_LINE_FACTOR));
      const textLength = units.join(separator).length;
      const duration = block.endTime - block.startTime;
      const wanted = Math.ceil(textLength / (lineLimit * MAX_LINES));
      const affordable = Math.max(1, Math.floor(duration / MIN_CAPTION_SECONDS));
      const groups = splitBalanced(
        units,
        separator,
        Math.min(wanted, affordable, units.length),
        lineLimit * MAX_LINES,
      );
      const lengths = groups.map((group) => group.join(separator).length);
      const lengthSum = lengths.reduce((sum, length) => sum + length, 0) || 1;
      let start = block.startTime;
      groups.forEach((group, index) => {
        const end = index === groups.length - 1
          ? block.endTime
          : start + duration * (lengths[index] / lengthSum);
        const lineCount = Math.min(group.length, Math.ceil(lengths[index] / lineLimit));
        const lines = splitBalanced(group, separator, lineCount, lineLimit)
          .map((line) => line.join(separator));
        captions.push({ start, end, lines });
        start = end;
      });
      continue;
    }

    for (let cueIndex = 0; cueIndex < cueCount; cueIndex++) {
      const group = units.slice(
        cueIndex * 2 * maxWordsPerLine,
        (cueIndex + 1) * 2 * maxWordsPerLine,
      );
      const start = block.startTime + cueIndex * span / cueCount;
      const end = cueIndex === cueCount - 1
        ? effectiveEnd
        : block.startTime + (cueIndex + 1) * span / cueCount;
      const lines = [];
      for (let wordIndex = 0; wordIndex < group.length; wordIndex += maxWordsPerLine) {
        lines.push(group.slice(wordIndex, wordIndex + maxWordsPerLine).join(separator));
      }
      captions.push({ start, end, lines });
    }
  }

  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i];
    const next = captions[i + 1];
    if (next && caption.end > next.start) caption.end = next.start;
    if (caption.end - caption.start < MIN_CAPTION_SECONDS) {
      const limit = next ? Math.max(next.start, caption.end) : Infinity;
      caption.end = Math.min(caption.start + MIN_CAPTION_SECONDS, limit);
    }
    if (next && next.start > caption.end && next.start - caption.end < CHAIN_GAP_SECONDS) {
      caption.end = next.start;
    }
  }

  return captions
    .filter((caption) => caption.end > caption.start)
    .map((caption, index) =>
      `${index + 1}\n${formatTime(caption.start)} --> ${formatTime(caption.end)}\n${caption.lines.join("\n")}`,
    )
    .join("\n\n");
}

/**
 * Time range of every caption, in the order removeHallucinations sees them.
 * @param {string} srtContent - SRT content
 * @returns {Array<{start: number, end: number}>} Seconds
 */
function captionWindows(srtContent) {
  return parseSrtBlocks(srtContent).map((block) => ({ start: block.startTime, end: block.endTime }));
}

/**
 * Drop captions Whisper invents: subtitle credits anywhere, any caption over silent audio, and
 * outro phrases ("Terima kasih telah menonton") that end the transcript.
 * @param {string} srtContent - SRT content
 * @param {boolean[]|null} [silent] - Per caption (captionWindows order): true when its audio is silent
 * @returns {string} SRT content
 */
function removeHallucinations(srtContent, silent = null) {
  const blocks = parseSrtBlocks(srtContent);
  const kept = blocks.filter((block, index) =>
    !CREDIT_HALLUCINATION.test(block.text) && !(silent && silent[index]),
  );
  // shortcut: without speech detection, a trailing outro over music cannot be told from a spoken one;
  // both go. Mid-video outros stay unless their audio is silent.
  while (kept.length && isOutroHallucination(kept[kept.length - 1].text)) kept.pop();
  return kept.length === blocks.length ? srtContent : renumberSrtBlocks(kept);
}

/**
 * Normalize caption text without touching SRT indices or timestamps.
 * Removes Unicode punctuation and normalizes whitespace when enabled.
 * @param {string} srtContent - Original SRT content
 * @returns {string} Cleaned SRT content
 */
function normalizeSrtTextLines(srtContent, formatter = normalizeFormatterOptions()) {
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);

  if (blocks.length === 0) return srtContent;

  let startsSentence = true;
  const items = blocks.map((block) => {
    const lines = block.split("\n");
    const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeLineIndex === -1) return { block, empty: false };

    const text = [];
    for (const textLine of lines.slice(timeLineIndex + 1)) {
      const cleaned = cleanSubtitleText(textLine, formatter, startsSentence);
      if (textLine.trim()) startsSentence = endsSentence(textLine);
      // A blank line inside a block would end the SRT record early.
      if (cleaned) text.push(cleaned);
    }

    return { block: [...lines.slice(0, timeLineIndex + 1), ...text].join("\n"), empty: text.length === 0 };
  });
  // A caption that was only punctuation (e.g. a "..." hallucination) would import as an empty caption.
  const kept = items.filter((item) => !item.empty);
  return kept.length === items.length
    ? kept.map((item) => item.block).join("\n\n")
    : renumberSrtBlocks(kept);
}

function parseSrtBlocks(srtContent) {
  const content = srtContent.replace(/\r\n/g, "\n");
  if (!content.trim()) return [];

  return content
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      const timeLine = timeLineIndex >= 0 ? lines[timeLineIndex] : "";
      const timeMatch = timeLine.match(
        /(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})/,
      );
      const text =
        timeLineIndex >= 0
          ? lines
              .slice(timeLineIndex + 1)
              .join(" ")
              .replace(/\s+/g, " ")
              .trim()
          : "";

      return {
        block,
        lines,
        timeLineIndex,
        timeLine,
        startTime: timeMatch ? parseTime(timeMatch[1]) : null,
        endTime: timeMatch ? parseTime(timeMatch[2]) : null,
        text,
      };
    })
    .filter((item) => item.text);
}

function countSrtCaptions(srtContent) {
  return parseSrtBlocks(srtContent).filter((block) =>
    Number.isFinite(block.startTime) &&
    Number.isFinite(block.endTime) &&
    block.endTime >= block.startTime,
  ).length;
}

async function countSrtFile(filePath) {
  const input = require("fs").createReadStream(filePath, { encoding: "utf8" });
  const lines = require("readline").createInterface({ input, crlfDelay: Infinity });
  let timeLine = null;
  let hasText = false;
  let count = 0;
  try {
    return await new Promise((resolve, reject) => {
      input.once("error", reject);
      lines.once("error", reject);
      lines.on("line", (line) => {
        if (!line.trim()) {
          timeLine = null;
          hasText = false;
        } else if (timeLine === null && line.includes("-->")) {
          timeLine = line;
        } else if (timeLine !== null && !hasText) {
          count += countSrtCaptions(`${timeLine}\n${line}`);
          hasText = true;
        }
      });
      lines.once("close", () => resolve(count));
    });
  } finally {
    lines.close();
    input.destroy();
  }
}

function trimSrtToMaxEndTime(srtContent, maxEndTime) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length === 0) return srtContent;

  const boundedBlocks = [];
  let changed = false;

  for (const block of blocks) {
    if (
      typeof block.startTime !== "number" ||
      typeof block.endTime !== "number"
    ) {
      boundedBlocks.push(block);
      continue;
    }

    if (block.startTime >= maxEndTime) {
      changed = true;
      continue;
    }

    if (block.endTime > maxEndTime && block.startTime < maxEndTime) {
      const lines = block.lines.slice();
      lines[block.timeLineIndex] =
        `${formatTime(block.startTime)} --> ${formatTime(maxEndTime)}`;
      boundedBlocks.push(Object.assign({}, block, { block: lines.join("\n") }));
      changed = true;
      continue;
    }

    boundedBlocks.push(block);
  }

  if (!changed && boundedBlocks.length === blocks.length) return srtContent;
  return renumberSrtBlocks(boundedBlocks);
}

function removeDuplicateCaptions(srtContent) {
  const blocks = parseSrtBlocks(srtContent);
  const seen = new Set();
  const kept = blocks.filter((block) => {
    if (!Number.isFinite(block.startTime) || !Number.isFinite(block.endTime)) {
      return true;
    }
    const text = block.lines.slice(block.timeLineIndex + 1).join("\n").replace(/\n+$/, "");
    const key = JSON.stringify([block.startTime, block.endTime, text]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return kept.length === blocks.length ? srtContent : renumberSrtBlocks(kept);
}

function renumberSrtBlocks(blocks) {
  return blocks
    .map((item, index) => {
      const lines = item.block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return item.block;

      return [String(index + 1), ...lines.slice(timeLineIndex)].join("\n");
    })
    .join("\n\n");
}


module.exports = {
  parseTime,
  formatTime,
  layoutCaptions,
  captionWindows,
  removeHallucinations,
  normalizeSrtTextLines,
  trimSrtToMaxEndTime,
  removeDuplicateCaptions,
  countSrtCaptions,
  countSrtFile,
};
