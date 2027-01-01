const normalize = (text) => text.replace(/\s+/g, ' ').trim();
const timingKey = (start, end, text) => JSON.stringify([start, end, normalize(text)]);
const record = /vad_segment_info:\s*orig_start:\s*(\d+(?:\.\d+)?),\s*orig_end:\s*(\d+(?:\.\d+)?),\s*vad_start:\s*(\d+(?:\.\d+)?),\s*vad_end:\s*(\d+(?:\.\d+)?)\s*$/;

function createVadClock() {
  const ranges = [];
  let tail = '';
  let skipping = false;
  let invalid = false;
  let clippedTail = false;
  function line(text) {
    if (!text.includes('vad_segment_info:')) return;
    const match = record.exec(text);
    if (!match) { invalid = true; return; }
    const [start, end, vadStart, vadEnd] = match.slice(1).map((n) => Math.round(Number(n) * 1000));
    const last = ranges[ranges.length - 1];
    const overhang = (end - start) - (vadEnd - vadStart);
    if (![start, end, vadStart, vadEnd].every(Number.isSafeInteger) || end <= start || vadEnd <= vadStart ||
        clippedTail || overhang < -10 || overhang > 40 ||
        (last && (start < last.end || vadStart < last.vadEnd))) {
      invalid = true;
      return;
    }
    clippedTail = overhang > 10;
    ranges.push({ vadStart, vadEnd, start, end: clippedTail ? end - overhang : end });
  }
  return {
    push(chunk) {
      const text = String(chunk);
      let from = 0;
      while (from < text.length) {
        const newline = text.indexOf('\n', from);
        const to = newline < 0 ? text.length : newline;
        if (!skipping) {
          if (tail.length + to - from <= 4096) tail += text.slice(from, to);
          else {
            invalid ||= tail.includes('vad_segment_info:') || text.slice(from, to).includes('vad_segment_info:');
            skipping = true;
            tail = '';
          }
        } else if (text.slice(from, to).includes('vad_segment_info:')) invalid = true;
        if (newline < 0) break;
        line(tail);
        tail = '';
        skipping = false;
        from = newline + 1;
      }
    },
    finish() {
      line(tail);
      tail = '';
      return !invalid && ranges.length ? ranges : null;
    },
  };
}

function mapPoint(clock, time, isStart) {
  let lo = 0;
  let hi = clock.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (clock[mid].vadStart < time) lo = mid + 1;
    else hi = mid;
  }
  const left = clock[lo - 1];
  const right = clock[lo];
  if (left && (time < left.vadEnd || (time === left.vadEnd && (!isStart || !right || time < right.vadStart)))) {
    return Math.round(left.start + (time - left.vadStart) * (left.end - left.start) / (left.vadEnd - left.vadStart));
  }
  const before = left ? time - left.vadEnd : Infinity;
  const after = right ? right.vadStart - time : Infinity;
  if ((!left || !right) && Math.min(before, after) > 100) return NaN;
  return (before < after || (before === after && !isStart)) ? left.end : right.start;
}

function splitWordRange(texts, start, end) {
  const weights = texts.map((text) => [...text].length);
  const total = weights.reduce((sum, n) => sum + n, 0);
  let used = 0;
  let edge = start;
  return texts.map((text, i) => {
    used += weights[i];
    const next = start + Math.round((end - start) * used / total);
    const word = { text, start: edge, end: next };
    edge = next;
    return word;
  });
}

function validOffsets(offsets) {
  return offsets && Number.isSafeInteger(offsets.from) && Number.isSafeInteger(offsets.to) &&
    offsets.from >= 0 && offsets.to >= offsets.from;
}

const lexical = /[^\p{P}\s]/u;
function readSegment(segment, clock) {
  const { from, to } = segment.offsets;
  if (!Array.isArray(segment.tokens)) return null;
  const words = [];
  let word;
  let lastEnd = -Infinity;
  for (const token of segment.tokens) {
    if (typeof token?.text !== 'string') return null;
    if (/^\[_[^\]]*\]$/.test(token.text.trim())) continue;
    const pieces = [...token.text.matchAll(/\s+|\S+/g)].map((m) => m[0]);
    let spans = [];
    if (pieces.some((piece) => lexical.test(piece))) {
      if (!validOffsets(token.offsets)) return null;
      const start = mapPoint(clock, token.offsets.from, true);
      const end = mapPoint(clock, token.offsets.to, false);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < lastEnd || end < start || start < from - 250 || end > to + 250) return null;
      lastEnd = end;
      spans = splitWordRange(pieces.filter((piece) => /\S/.test(piece)), Math.max(from, start), Math.min(to, end));
    }
    let i = 0;
    for (const piece of pieces) {
      if (!/\S/.test(piece)) { word = null; continue; }
      if (!word) { word = { text: '' }; words.push(word); }
      const span = spans[i++];
      word.text += piece;
      if (span && lexical.test(piece)) {
        word.start ??= span.start;
        word.end = span.end;
      }
    }
  }
  if (words.map((item) => item.text).join(' ') !== normalize(segment.text) ||
      words.some((item, i) => !(item.end > item.start) || (i && item.start < words[i - 1].end))) return null;
  for (const item of words) {
    if (item.end - item.start <= 500) continue;
    const i = clock.findIndex((range) => range.end > item.start);
    const next = clock[i + 1];
    if (i >= 0 && next && clock[i].end - item.start <= 150 &&
        next.start - clock[i].end >= 500 && item.end > next.start && item.end <= next.end) {
      item.start = next.start;
    }
  }
  return words.length ? words : null;
}

function readWordTimings(json, clock) {
  const timings = new Map();
  if (!clock?.length || !Array.isArray(json?.transcription)) return timings;
  const seen = new Set();
  for (const segment of json.transcription) {
    if (typeof segment?.text !== 'string' || !validOffsets(segment.offsets)) continue;
    const key = timingKey(segment.offsets.from, segment.offsets.to, segment.text);
    if (seen.has(key)) { timings.delete(key); continue; }
    seen.add(key);
    const words = readSegment(segment, clock);
    if (words) timings.set(key, words);
  }
  return timings;
}

module.exports = { createVadClock, readWordTimings, timingKey, splitWordRange };
