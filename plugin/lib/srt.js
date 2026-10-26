/**
 * AutoCaption - SRT Helpers
 * Pure functions for parsing, formatting, and cleaning SRT blocks.
 * Extracted for testability and to keep lib/transcribe.js focused on the
 * transcription flow.
 */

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

function normalizeFormatterOptions(options = {}) {
  return {
    removePeriods: options.removePeriods !== false,
    removeTrailingCommas: options.removeTrailingCommas !== false,
    trimWhitespace: options.trimWhitespace !== false,
    capitalizeSentences: options.capitalizeSentences === true,
  };
}

function capitalizeFirstLetter(text) {
  return String(text || "").replace(/^(\s*)([a-zA-ZÀ-ÿ])/, (match, space, char) => {
    return space + char.toUpperCase();
  });
}

function cleanSubtitleText(text, formatter = normalizeFormatterOptions()) {
  let cleaned = formatter.trimWhitespace
    ? String(text || "").trim().replace(/\s+/g, " ")
    : String(text || "").trimStart();

  if (formatter.removeTrailingCommas) {
    cleaned = cleaned.replace(/,+\s*$/, "");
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

  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines.length < 3) continue; // Skip invalid blocks

    // Extract ID (ignored, we rebuild counter)
    // Extract Time
    const timeLineIndex = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIndex === -1) continue;

    const timeLine = lines[timeLineIndex];
    // Extract Text (all lines after time)
    const text = lines
      .slice(timeLineIndex + 1)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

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
        `${counter++}\n${timeLine}\n${cleanSubtitleText(text, formatter)}`,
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
          formatter,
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
 * Combines period removal, leading trim, and trailing comma cleanup in one pass.
 * @param {string} srtContent - Original SRT content
 * @returns {string} Cleaned SRT content
 */
function normalizeSrtTextLines(srtContent, formatter = normalizeFormatterOptions()) {
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);

  if (blocks.length === 0) return srtContent;

  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return block;

      for (let i = timeLineIndex + 1; i < lines.length; i++) {
        let text = lines[i];
        if (formatter.trimWhitespace) {
          text = text.trim().replace(/\s+/g, " ");
        } else {
          text = text.trimStart();
        }
        if (formatter.removePeriods) {
          text = text.replace(/\./g, "");
        }
        if (formatter.capitalizeSentences) {
          text = capitalizeFirstLetter(text);
        }
        lines[i] = text;
      }

      if (formatter.removeTrailingCommas) {
        for (let i = lines.length - 1; i > timeLineIndex; i--) {
          if (lines[i].trim().length > 0) {
            lines[i] = lines[i].replace(/,+\s*$/, "");
            break;
          }
        }
      }

      return lines.join("\n");
    })
    .join("\n\n");
}

function parseSrtBlocks(srtContent) {
  const content = srtContent.replace(/\r\n/g, "\n").trim();
  if (!content) return [];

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

function trimSrtToMaxEndTime(srtContent, maxEndTime, toleranceSeconds = 0.05) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length === 0) return srtContent;

  const boundedBlocks = [];
  const hardLimit = maxEndTime + toleranceSeconds;

  for (const block of blocks) {
    if (
      typeof block.startTime !== "number" ||
      typeof block.endTime !== "number"
    ) {
      boundedBlocks.push(block);
      continue;
    }

    if (block.startTime >= hardLimit) {
      continue;
    }

    if (block.endTime > maxEndTime && block.startTime < maxEndTime) {
      const lines = block.lines.slice();
      lines[block.timeLineIndex] =
        `${formatTime(block.startTime)} --> ${formatTime(maxEndTime)}`;
      boundedBlocks.push(Object.assign({}, block, { block: lines.join("\n") }));
      continue;
    }

    boundedBlocks.push(block);
  }

  if (boundedBlocks.length === blocks.length) return srtContent;
  return renumberSrtBlocks(boundedBlocks);
}

function normalizeTextForComparison(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(text) {
  return new Set(normalizeTextForComparison(text).split(" ").filter(Boolean));
}

function getCommonPrefixLength(leftWords, rightWords) {
  const max = Math.min(leftWords.length, rightWords.length);
  let count = 0;

  while (count < max && leftWords[count] === rightWords[count]) {
    count++;
  }

  return count;
}

function isEchoOfEarlierCaption(text, earlierText) {
  const normalizedText = normalizeTextForComparison(text);
  const normalizedEarlier = normalizeTextForComparison(earlierText);
  if (!normalizedText || !normalizedEarlier) return false;

  const words = normalizedText.split(" ");
  const earlierWords = normalizedEarlier.split(" ");
  if (words.length < 5) return false;

  if (normalizedText === normalizedEarlier) return true;

  const shorterLength = Math.min(normalizedText.length, normalizedEarlier.length);
  const longerLength = Math.max(normalizedText.length, normalizedEarlier.length);
  if (
    shorterLength >= 24 &&
    shorterLength / longerLength >= 0.65 &&
    (normalizedText.includes(normalizedEarlier) ||
      normalizedEarlier.includes(normalizedText))
  ) {
    return true;
  }

  const prefixLength = getCommonPrefixLength(words, earlierWords);
  if (prefixLength >= 4 && prefixLength / words.length >= 0.5) {
    return true;
  }

  const currentTokens = tokenSet(normalizedText);
  const earlierTokens = tokenSet(normalizedEarlier);
  let overlap = 0;
  for (const token of currentTokens) {
    if (earlierTokens.has(token)) overlap++;
  }

  const unionSize = new Set([...currentTokens, ...earlierTokens]).size;
  return unionSize > 0 && overlap / unionSize >= 0.72;
}

function hasEarlierEchoMatch(blocks, index) {
  for (let i = 0; i < index; i++) {
    if (isEchoOfEarlierCaption(blocks[index].text, blocks[i].text)) {
      return true;
    }
  }

  return false;
}

function hasGapBeforeBlock(blocks, index, minGapSeconds) {
  if (index <= 0) return false;
  const current = blocks[index];
  const previous = blocks[index - 1];

  if (
    typeof current.startTime !== "number" ||
    typeof previous.endTime !== "number"
  ) {
    return false;
  }

  return current.startTime - previous.endTime >= minGapSeconds;
}

function isNearTimelineEnd(blocks, index, maxEndTime) {
  const block = blocks[index];
  if (!block || typeof block.startTime !== "number") return true;

  if (maxEndTime && maxEndTime > 0) {
    return block.startTime >= maxEndTime * 0.8;
  }

  const lastBlock = blocks[blocks.length - 1];
  if (!lastBlock || typeof lastBlock.endTime !== "number") return true;

  return block.startTime >= lastBlock.endTime * 0.8;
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

function renumberSingleBlock(block, index) {
  const lines = block.split("\n");
  const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
  if (timeLineIndex === -1) return block;
  return [String(index), ...lines.slice(timeLineIndex)].join("\n");
}

/**
 * Remove repeated hallucinated captions that appear only at the very end.
 * The guard requires at least two trailing echo blocks, so valid repeated
 * slogans/refrains are not removed just because they close the sequence.
 * @param {string} srtContent - Original SRT content
 * @param {number|null} maxEndTime - Valid timeline/audio end in seconds
 * @returns {string} SRT without trailing repeated hallucination blocks
 */
function removeTrailingEchoCaptions(srtContent, maxEndTime = null) {
  const blocks = parseSrtBlocks(srtContent);
  if (blocks.length < 3) return srtContent;

  let trimStart = blocks.length;

  for (let i = blocks.length - 1; i >= 0; i--) {
    if (!hasEarlierEchoMatch(blocks, i)) break;
    trimStart = i;
  }

  const trailingEchoCount = blocks.length - trimStart;
  if (trailingEchoCount < 2) return srtContent;
  if (!isNearTimelineEnd(blocks, trimStart, maxEndTime)) return srtContent;
  if (!hasGapBeforeBlock(blocks, trimStart, 0.5)) return srtContent;

  return renumberSrtBlocks(blocks.slice(0, trimStart));
}

module.exports = {
  parseTime,
  formatTime,
  normalizeFormatterOptions,
  capitalizeFirstLetter,
  cleanSubtitleText,
  processSrtCaptions,
  normalizeSrtTextLines,
  parseSrtBlocks,
  trimSrtToMaxEndTime,
  removeTrailingEchoCaptions,
  renumberSrtBlocks,
  // Exposed for tests
  isEchoOfEarlierCaption,
  hasEarlierEchoMatch,
  hasGapBeforeBlock,
  isNearTimelineEnd,
};
