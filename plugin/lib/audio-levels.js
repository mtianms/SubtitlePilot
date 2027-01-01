/**
 * SubtitlePilot - Audio level probe
 * Measures how loud the exported WAV is under each caption, so captions over silence can be
 * recognised as Whisper hallucinations.
 */

const fs = require("fs");

const FRAME_MS = 50;
const SILENCE_DB = -60;
const MAX_WINDOW_SECONDS = 30;
// shortcut: every 4th sample is enough for a loudness estimate; read every sample if quiet speech is missed.
const SAMPLE_STRIDE = 4;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

async function readWavFormat(handle, fileSize) {
  const header = Buffer.alloc(64 * 1024);
  const { bytesRead } = await handle.read(header, 0, header.length, 0);
  if (
    bytesRead < 12 ||
    header.toString("ascii", 0, 4) !== "RIFF" ||
    header.toString("ascii", 8, 12) !== "WAVE"
  ) {
    return null;
  }

  let fmt = null;
  let offset = 12;
  while (offset + 8 <= bytesRead) {
    const id = header.toString("ascii", offset, offset + 4);
    const size = header.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= bytesRead) {
      let format = header.readUInt16LE(body);
      if (format === WAVE_FORMAT_EXTENSIBLE && size >= 26 && body + 26 <= bytesRead) {
        format = header.readUInt16LE(body + 24);
      }
      fmt = {
        format,
        channels: header.readUInt16LE(body + 2),
        sampleRate: header.readUInt32LE(body + 4),
        bits: header.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      if (!fmt) return null;
      // Streaming writers leave the data size at 0 or 0xFFFFFFFF; the file size is the truth then.
      const available = fileSize - body;
      const dataSize = size > 0 && size <= available ? size : available;
      return { ...fmt, dataOffset: body, dataSize };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

function sampleReader(wav) {
  if (wav.format === WAVE_FORMAT_PCM && wav.bits === 16) return (buffer, pos) => buffer.readInt16LE(pos) / 32768;
  if (wav.format === WAVE_FORMAT_PCM && wav.bits === 24) return (buffer, pos) => buffer.readIntLE(pos, 3) / 8388608;
  if (wav.format === WAVE_FORMAT_FLOAT && wav.bits === 32) return (buffer, pos) => buffer.readFloatLE(pos);
  return null;
}

async function withWav(audioPath, analyze) {
  const handle = await fs.promises.open(audioPath, "r");
  try {
    const { size } = await handle.stat();
    const wav = await readWavFormat(handle, size);
    const read = wav && wav.channels > 0 && wav.sampleRate > 0 ? sampleReader(wav) : null;
    if (!read) return null;

    const bytesPerSample = wav.bits / 8;
    const frameBytes = bytesPerSample * wav.channels;
    const totalFrames = Math.floor(wav.dataSize / frameBytes);
    async function readFrames(first, last) {
      const buffer = Buffer.alloc((last - first) * frameBytes);
      await handle.read(buffer, 0, buffer.length, wav.dataOffset + first * frameBytes);
      return buffer;
    }

    function rms(buffer, first, last) {
      let sum = 0;
      let count = 0;
      for (let frame = first; frame < last; frame += SAMPLE_STRIDE) {
        for (let channel = 0; channel < wav.channels; channel++) {
          const value = read(buffer, frame * frameBytes + channel * bytesPerSample);
          sum += value * value;
          count++;
        }
      }
      return count ? Math.sqrt(sum / count) : 0;
    }

    return await analyze(wav.sampleRate, totalFrames, readFrames, rms);
  } finally {
    await handle.close();
  }
}

const toDb = (rms) => rms > 0 ? 20 * Math.log10(rms) : -Infinity;

/**
 * Loudest 50 ms RMS level (dBFS) inside each time window of a WAV file.
 * @param {string} audioPath - WAV file
 * @param {Array<{start: number, end: number}>} windows - Seconds
 * @returns {Promise<number[]|null>} One level per window, or null when the file format is not supported
 */
async function peakLevelsDb(audioPath, windows) {
  return withWav(audioPath, async (sampleRate, totalFrames, readFrames, rms) => {
    const framesPerBlock = Math.max(1, Math.round(sampleRate * (FRAME_MS / 1000)));
    const levels = [];

    for (const { start, end } of windows) {
      const first = Math.max(0, Math.floor(start * sampleRate));
      const last = Math.min(
        totalFrames,
        Math.floor(Math.min(end, Math.max(start, 0) + MAX_WINDOW_SECONDS) * sampleRate),
      );
      if (last <= first) {
        levels.push(-Infinity);
        continue;
      }
      const buffer = await readFrames(first, last);
      let peak = 0;
      for (let block = 0; block < last - first; block += framesPerBlock) {
        peak = Math.max(peak, rms(buffer, block, Math.min(block + framesPerBlock, last - first)));
      }
      levels.push(toDb(peak));
    }
    return levels;
  });
}

async function extendSpeechEnds(audioPath, windows, clock, maxSubtitleEndTime) {
  if (!clock?.length || !windows.length) return null;

  const exportEnd = maxSubtitleEndTime > 0 ? Math.round(maxSubtitleEndTime * 1000) : Infinity;
  return withWav(audioPath, async (sampleRate, totalFrames, readFrames, rms) => {
    const duration = Math.floor(totalFrames * 1000 / sampleRate);
    const frameAt = (ms) => Math.ceil(ms * sampleRate / 1000);
    const ends = windows.map(({ end }) => Math.round(end * 1000));
    let rangeIndex = 0;
    let changed = false;

    for (let i = 0; i < ends.length; i++) {
      const end = ends[i];
      while (rangeIndex < clock.length && clock[rangeIndex].end <= end) rangeIndex++;
      if (rangeIndex === clock.length) break;
      const range = clock[rangeIndex];
      if (range.start >= end) continue;

      const nextStart = i + 1 < ends.length ? Math.round(windows[i + 1].start * 1000) : Infinity;
      const hardEnd = Math.min(nextStart, exportEnd, duration, end + 1000);
      const start = Math.max(Math.round(windows[i].start * 1000), range.start, end - 300);
      const tailEnd = Math.min(hardEnd, range.end);
      if (end - start < 2 * FRAME_MS || tailEnd - end < 2 * FRAME_MS) continue;

      const first = frameAt(start);
      const buffer = await readFrames(first, frameAt(tailEnd));
      const blockRms = (ms) => rms(buffer, frameAt(ms) - first, frameAt(ms + FRAME_MS) - first);
      let peak = 0;
      let recentPeak = 0;
      for (let ms = end - FRAME_MS; ms >= start; ms -= FRAME_MS) {
        const level = blockRms(ms);
        peak = Math.max(peak, level);
        if (ms >= end - 2 * FRAME_MS) recentPeak = Math.max(recentPeak, level);
      }
      const peakDb = toDb(peak);
      if (peakDb < SILENCE_DB) continue;
      const threshold = Math.max(SILENCE_DB, peakDb - 20);
      if (toDb(recentPeak) < threshold) continue;

      // shortcut: RMS also hears music inside VAD; use vocal isolation if that causes false extensions.
      let lastActiveEnd = end;
      let activeRun = 0;
      let quietRun = 0;
      let confirmed = false;
      for (let ms = end; ms + FRAME_MS <= tailEnd; ms += FRAME_MS) {
        if (toDb(blockRms(ms)) >= threshold) {
          lastActiveEnd = ms + FRAME_MS;
          if (++activeRun === 2) confirmed = true;
          quietRun = 0;
        } else {
          activeRun = 0;
          if (++quietRun === 2) break;
        }
        if (!confirmed && ms >= end + 2 * FRAME_MS) break;
      }
      if (confirmed) {
        ends[i] = Math.min(hardEnd, lastActiveEnd + 150);
        changed = true;
      }
    }
    return changed ? ends : null;
  });
}

module.exports = { peakLevelsDb, extendSpeechEnds, SILENCE_DB };
