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


function capitalizeFirstLetter(text) {
  return String(text || "").replace(/^(\s*)([a-zA-ZÀ-ÿ])/, (match, space, char) => {
    return space + char.toUpperCase();
  });
}
// shortcut: sentence-initial names are ambiguous, use local NER when that distinction is required.
function removeSentenceCapitalization(text, startsSentence = true) {
  return String(text || "").replace(
    /(^|[.!?。！？…]\s*)(\p{Lu})/gu,
    (match, boundary, letter, offset) =>
      !startsSentence && offset === 0
        ? match
        : `${boundary}${letter.toLowerCase()}`,
  );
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

  if (formatter.removeCapitalization) {
    cleaned = removeSentenceCapitalization(cleaned, startsSentence);
  }

  if (formatter.removePunctuation) {
    cleaned = cleaned.replace(/\p{Pd}+/gu, " ").replace(/\p{P}+/gu, "").replace(/\s+/g, " ").trim();
  }

  if (formatter.capitalizeSentences) {
    cleaned = capitalizeFirstLetter(cleaned);
  }

  return cleaned;
}

/**
 * Split SRT blocks to respect maxWords per caption
 * @param {string} srtContent - Original SRT content
 * @param {number} maxWords - Maximum words per caption
 * @returns {string} Processed SRT content
 */
function processSrtCaptions(
  srtContent,
  maxWords,
  formatter = normalizeFormatterOptions(),
) {
  // Normalize newlines
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);
  let newBlocks = [];
  let counter = 1;
  let startsSentence = true;

  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines.length < 3) continue; // Skip invalid blocks

    // Extract ID (ignored, we rebuild counter)
    // Extract Time
    const timeLineIndex = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIndex === -1) continue;

    const timeLine = lines[timeLineIndex];
    // Extract Text (all lines after time)
    const rawText = lines
      .slice(timeLineIndex + 1)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const text = formatter.removeCapitalization
      ? removeSentenceCapitalization(rawText, startsSentence)
      : rawText;
    if (formatter.removeCapitalization && rawText) {
      startsSentence = endsSentence(rawText);
    }
    const cleanFormatter = formatter.removeCapitalization
      ? { ...formatter, removeCapitalization: false }
      : formatter;

    if (!text) continue;

    const timeMatch = timeLine.match(
      /(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})/,
    );
    if (!timeMatch) {
      // Keep as is if time missing (unlikely)
      newBlocks.push(`${counter++}\n${timeLine}\n${text}`);
      continue;
    }

    const startTime = parseTime(timeMatch[1]);
    const endTime = parseTime(timeMatch[2]);
    const duration = endTime - startTime;
    const words = text.split(" ");

    if (words.length <= maxWords) {
      newBlocks.push(
        `${counter++}\n${timeLine}\n${cleanSubtitleText(text, cleanFormatter)}`,
      );
    } else {
      // Needs splitting
      // Calculate optimal split to avoid orphans
      const totalWords = words.length;
      const numChunks = Math.ceil(totalWords / maxWords);
      // Re-calculate words per chunk to be balanced (e.g. 10 words / 2 chunks = 5 each, not 7 and 3)
      const balancedCount = Math.ceil(totalWords / numChunks);

      const chunkDuration = duration / numChunks;

      for (let i = 0; i < numChunks; i++) {
        const chunkStart = startTime + i * chunkDuration;
        const chunkEnd = chunkStart + chunkDuration;

        // Text slicing
        const sliceStart = i * balancedCount;
        const sliceEnd = Math.min((i + 1) * balancedCount, totalWords);

        if (sliceStart >= totalWords) break;

        const chunkText = cleanSubtitleText(
          words.slice(sliceStart, sliceEnd).join(" "),
          cleanFormatter,
        );
        const timeStr = `${formatTime(chunkStart)} --> ${formatTime(chunkEnd)}`;

        newBlocks.push(`${counter++}\n${timeStr}\n${chunkText}`);
      }
    }
  }

  return newBlocks.join("\n\n");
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
  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return block;

      for (let i = timeLineIndex + 1; i < lines.length; i++) {
        const textLine = lines[i];
        lines[i] = cleanSubtitleText(textLine, formatter, startsSentence);
        if (formatter.removeCapitalization && textLine.trim()) {
          startsSentence = endsSentence(textLine);
        }
      }

      return lines.join("\n");
    })
    .join("\n\n");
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
  processSrtCaptions,
  normalizeSrtTextLines,
  trimSrtToMaxEndTime,
  removeDuplicateCaptions,
  countSrtCaptions,
  countSrtFile,
};
