/**
 * AutoCaption - SRT Helpers
 * Pure functions for parsing, formatting, and cleaning SRT blocks.
 * Extracted for testability and to keep lib/transcribe.js focused on the
 * transcription flow.
 */

const { normalizeFormatterOptions } = require("./utils");
const { timingKey, splitWordRange } = require("./whisper-timing");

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
  const totalMs = Math.round(seconds * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

// Auto wraps at about 42 characters per line; both modes keep two lines per caption.
const AUTO_LINE_CHARS = 42;
const MAX_LINES = 2;
const MIN_CAPTION_SECONDS = 5 / 6;
const MAX_SMART_SECONDS = 6;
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

function smartGroups(units, separator, lineLimit, span, smart) {
  let wanted = Math.ceil(units.join(separator).length / (lineLimit * MAX_LINES));
  if (smart) {
    wanted = Math.max(wanted, Math.ceil(span / MAX_SMART_SECONDS));
    if (span >= 3 && units.some((unit, index) =>
      index >= 1 && index < units.length - 2 && SENTENCE_BREAK_AFTER.test(unit))) {
      wanted = Math.max(wanted, 2);
    }
  }
  const affordable = Math.max(1, Math.floor(span / MIN_CAPTION_SECONDS));
  return splitBalanced(units, separator, Math.min(wanted, affordable, units.length), lineLimit * MAX_LINES);
}

function smartLines(group, separator, lineLimit, length) {
  const lineCount = Math.min(MAX_LINES, group.length, Math.ceil(length / lineLimit));
  return splitBalanced(group, separator, lineCount, lineLimit).map((line) => line.join(separator));
}

function manualLines(group, separator, maxWordsPerLine) {
  const lines = [];
  for (let i = 0; i < group.length; i += maxWordsPerLine) {
    lines.push(group.slice(i, i + maxWordsPerLine).join(separator));
  }
  return lines;
}

function timedCaptions(words, maxWordsPerLine, endMs) {
  for (let i = 0; i < words.length; i++) {
    const { start, end } = words[i];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        Math.min(end, endMs) <= start || (i && start < words[i - 1].end)) return null;
  }

  const result = [];
  let first = 0;
  for (let i = 1; i <= words.length; i++) {
    if (i < words.length && words[i].start - words[i - 1].end < 500) continue;
    const units = words.slice(first, i).map((word) => word.text);
    if (maxWordsPerLine > 0) {
      for (let at = 0; at < units.length; at += 2 * maxWordsPerLine) {
        const group = units.slice(at, at + 2 * maxWordsPerLine);
        emit(group, manualLines(group, " ", maxWordsPerLine));
      }
    } else {
      const span = (Math.min(endMs, words[i - 1].end) - words[first].start) / 1000;
      for (const group of smartGroups(units, " ", AUTO_LINE_CHARS, span, true)) {
        emit(group, smartLines(group, " ", AUTO_LINE_CHARS, group.join(" ").length));
      }
    }
  }
  function emit(group, lines) {
    const start = words[first].start / 1000;
    first += group.length;
    const speechEndMs = Math.min(endMs, words[first - 1].end);
    result.push({ start, end: speechEndMs / 1000, speechEndMs, lines });
  }
  return result;
}

/**
 * Re-cut Whisper segments into two-line captions using automatic text wrapping or a maximum
 * number of words per line.
 * @param {string} srtContent - SRT content
 * @param {object} [options] - { maxWordsPerLine, timings, maxSubtitleEndTime, timingStats }
 * @returns {string} SRT content
 */
function layoutCaptions(srtContent, { maxWordsPerLine = 0, timings, maxSubtitleEndTime, timingStats } = {}) {
  const parsed = parseSrtBlocks(srtContent)
    .filter((block) => block.endTime > block.startTime)
    .map((block) => {
      const words = timings?.get(blockTimingKey(block));
      if (matchingWords(words, block.text) && tokenize(block.text).separator) block.words = words;
      block.sourceCount = 1;
      return block;
    })
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
  const blocks = [];
  for (const block of parsed) {
    const previous = blocks[blocks.length - 1];
    if (previous && previous.startTime === block.startTime) {
      previous.endTime = Math.max(previous.endTime, block.endTime);
      previous.text = `${previous.text} ${block.text}`;
      previous.forceAutomatic = true;
      previous.words = null;
      previous.sourceCount += block.sourceCount;
    } else {
      blocks.push({ ...block });
    }
  }
  if (blocks.length === 0) return srtContent;

  const smart = maxWordsPerLine === 0;
  if (smart) {
    let count = 0;
    for (const block of blocks) {
      const previous = blocks[count - 1];
      if (previous && !previous.forceAutomatic && !block.forceAutomatic) {
        const bothTimed = previous.words && block.words;
        const gap = bothTimed
          ? (block.words[0].start - previous.words[previous.words.length - 1].end) / 1000
          : Math.round((block.startTime - previous.endTime) * 1000) / 1000;
        if (Boolean(previous.words) === Boolean(block.words) &&
            gap >= 0 && gap < CHAIN_GAP_SECONDS &&
            !endsSentence(previous.text) &&
            (previous.endTime - previous.startTime < MIN_CAPTION_SECONDS ||
              block.endTime - block.startTime < MIN_CAPTION_SECONDS) &&
            block.endTime - previous.startTime <= MAX_SMART_SECONDS &&
            tokenize(previous.text).separator && tokenize(block.text).separator) {
          const { units } = tokenize(`${previous.text} ${block.text}`);
          const text = units.join(" ");
          if (text.length <= AUTO_LINE_CHARS ||
              (text.length <= AUTO_LINE_CHARS * MAX_LINES + 1 &&
                splitBalanced(units, " ", MAX_LINES, AUTO_LINE_CHARS)
                  .every((line) => line.join(" ").length <= AUTO_LINE_CHARS))) {
            previous.text = text;
            previous.endTime = Math.max(previous.endTime, block.endTime);
            if (bothTimed) previous.words = previous.words.concat(block.words);
            previous.sourceCount += block.sourceCount;
            continue;
          }
        }
      }
      blocks[count++] = block;
    }
    blocks.length = count;
  }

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
    if (block.words && !block.forceAutomatic) {
      const endMs = Math.round(Math.min(effectiveEnd, maxSubtitleEndTime ?? Infinity) * 1000);
      const aligned = timedCaptions(block.words, maxWordsPerLine, endMs);
      if (aligned) {
        if (timingStats) timingStats.matched += block.sourceCount;
        for (const caption of aligned) captions.push(caption);
        continue;
      }
    }
    if (timingStats) timingStats.fallback += block.sourceCount;
    const span = effectiveEnd - block.startTime;
    if (!automatic && span / cueCount < 0.002) automatic = true;

    if (automatic) {
      const lineLimit = separator
        ? AUTO_LINE_CHARS
        : Math.max(8, Math.round(AUTO_LINE_CHARS * UNSPACED_LINE_FACTOR));
      const groups = smartGroups(units, separator, lineLimit, span, smart);
      const lengths = groups.map((group) => group.join(separator).length);
      const lengthSum = lengths.reduce((sum, length) => sum + length, 0) || 1;
      let start = block.startTime;
      groups.forEach((group, index) => {
        const remaining = groups.length - index - 1;
        let end = remaining ? start + span * (lengths[index] / lengthSum) : effectiveEnd;
        if (smart && remaining) {
          let earliest = start + MIN_CAPTION_SECONDS;
          let latest = effectiveEnd - remaining * MIN_CAPTION_SECONDS;
          if (span <= groups.length * MAX_SMART_SECONDS) {
            earliest = Math.max(earliest, effectiveEnd - remaining * MAX_SMART_SECONDS);
            latest = Math.min(latest, start + MAX_SMART_SECONDS);
          }
          end = Math.max(earliest, Math.min(latest, end));
        }
        const lines = smartLines(group, separator, lineLimit, lengths[index]);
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
      const lines = manualLines(group, separator, maxWordsPerLine);
      captions.push({ start, end, lines });
    }
  }

  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i];
    const next = captions[i + 1];
    if (caption.speechEndMs !== undefined) {
      const nextMs = next ? Math.round(next.start * 1000) : Infinity;
      const limit = Math.min(nextMs, Math.round((maxSubtitleEndTime ?? Infinity) * 1000), caption.speechEndMs + 200);
      let end = Math.min(limit, Math.max(caption.speechEndMs, Math.round((caption.start + MIN_CAPTION_SECONDS) * 1000)));
      if (nextMs - end < CHAIN_GAP_SECONDS * 1000 && nextMs <= limit) end = nextMs;
      caption.end = end / 1000;
      continue;
    }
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

function blockTimingKey(block, text = block.text) {
  return timingKey(Math.round(block.startTime * 1000), Math.round(block.endTime * 1000), text);
}

function matchingWords(words, text) {
  return words && words.map((word) => word.text).join(" ") === text;
}

function timingChanges(timings) {
  if (!timings?.size) return null;
  const changed = new Set();
  const outputs = new Map();
  return {
    words(block) {
      return timings.get(blockTimingKey(block));
    },
    record(block, text, words) {
      const before = blockTimingKey(block);
      const after = blockTimingKey(block, text);
      if (before !== after) changed.add(before);
      if (text) outputs.set(after, outputs.has(after) ? null : matchingWords(words, text) ? words : null);
    },
    finish() {
      for (const key of changed) timings.delete(key);
      for (const [key, words] of outputs) {
        if (words) timings.set(key, words);
        else timings.delete(key);
      }
    },
  };
}

function replaceTimedWords(text, words, edits) {
  if (!matchingWords(words, text)) return null;
  const units = [...text.matchAll(/\S+/g)];
  const result = [];
  let cursor = 0;
  for (const { start, end, replacement } of edits) {
    let first = cursor;
    while (first < units.length && units[first].index + units[first][0].length <= start) first++;
    if (first === units.length || units[first].index > start) return null;
    let last = first;
    while (last + 1 < units.length && units[last + 1].index < end) last++;
    const unitEnd = units[last].index + units[last][0].length;
    if (end > unitEnd) return null;
    result.push(...words.slice(cursor, first));
    const texts = `${text.slice(units[first].index, start)}${replacement}${text.slice(end, unitEnd)}`
      .trim().split(/\s+/).filter(Boolean);
    result.push(...splitWordRange(texts, words[first].start, words[last].end));
    cursor = last + 1;
  }
  return result.concat(words.slice(cursor));
}

function applyVocabularyRules(srtContent, rules, timings) {
  if (!rules.length) return srtContent;
  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const variants = rules.map(({ from, to, automatic = false }) => {
    let source = escapeRegExp(from);
    if (automatic) {
      // Only vary separators at existing word boundaries, not inside ordinary words.
      const parts = from.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").split(/[\s\p{Pd}]+/u);
      if (parts.every(Boolean)) source = parts.map(escapeRegExp).join("[\\s\\p{Pd}]*");
    }
    return { source, to, automatic, letters: from.replace(/[\s\p{Pd}]/gu, "").length, size: from.length };
  }).sort((a, b) => b.letters - a.letters || a.automatic - b.automatic || b.size - a.size);
  const alternatives = variants.map(({ source }) => `(${source})`);
  const word = "\\p{L}\\p{M}\\p{N}_";
  const pattern = new RegExp(`(^|[^${word}])(?:${alternatives.join("|")})(?![${word}])`, "giu");
  const changes = timingChanges(timings);
  const content = parseSrtBlocks(srtContent).map((item) => {
    const { block, lines, timeLineIndex, text } = item;
    const words = changes?.words(item);
    const edits = [];
    const replaced = text.replace(pattern, (match, prefix, ...groups) => {
      const offset = groups[groups.length - 2];
      const index = groups.findIndex((group) => group !== undefined);
      const replacement = variants[index].to;
      if (words && match.slice(prefix.length) !== replacement) {
        edits.push({ start: offset + prefix.length, end: offset + match.length, replacement });
      }
      return prefix + replacement;
    });
    if (changes) {
      changes.record(item, replaced.replace(/\s+/g, " ").trim(),
        replaced === text || !words ? words : replaceTimedWords(text, words, edits));
    }
    return replaced === text ? block : [...lines.slice(0, timeLineIndex + 1), replaced].join("\n");
  }).join("\n\n");
  changes?.finish();
  return content;
}

/**
 * Normalize caption text without touching SRT indices or timestamps.
 * Removes Unicode punctuation and normalizes whitespace when enabled.
 * @param {string} srtContent - Original SRT content
 * @returns {string} Cleaned SRT content
 */
function normalizeSrtTextLines(srtContent, formatter = normalizeFormatterOptions(), timings) {
  const content = srtContent.replace(/\r\n/g, "\n");
  const blocks = content.trim().split(/\n\s*\n/);

  if (blocks.length === 0) return srtContent;

  let startsSentence = true;
  const changes = timingChanges(timings);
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

    if (changes) {
      const item = parseSrtBlocks(block)[0];
      if (item) {
        const cleaned = text.join(" ");
        const words = changes.words(item);
        let adjusted = words;
        if (cleaned !== item.text && matchingWords(words, item.text)) {
          const units = cleaned ? cleaned.split(" ") : [];
          let cursor = 0;
          adjusted = [];
          for (const word of words) {
            const parts = formatter.removePunctuation ? stripEdgePunctuation(word.text).split(" ").filter(Boolean) : [word.text];
            const replacements = units.slice(cursor, cursor + parts.length);
            if (replacements.length !== parts.length) {
              adjusted = null;
              break;
            }
            cursor += parts.length;
            adjusted.push(...splitWordRange(replacements, word.start, word.end));
          }
          if (cursor !== units.length) adjusted = null;
        }
        changes.record(item, cleaned, adjusted);
      }
    }

    return { block: [...lines.slice(0, timeLineIndex + 1), ...text].join("\n"), empty: text.length === 0 };
  });
  changes?.finish();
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
  applyVocabularyRules,
  normalizeSrtTextLines,
  trimSrtToMaxEndTime,
  removeDuplicateCaptions,
  countSrtCaptions,
  countSrtFile,
};
