/**
 * SubtitlePilot - Audio level probe
 * Measures how loud the exported WAV is under each caption, so captions over silence can be
 * recognised as Whisper hallucinations.
 */

const fs = require("fs");

const FRAME_SECONDS = 0.05;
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

/**
 * Loudest 50 ms RMS level (dBFS) inside each time window of a WAV file.
 * @param {string} audioPath - WAV file
 * @param {Array<{start: number, end: number}>} windows - Seconds
 * @returns {Promise<number[]|null>} One level per window, or null when the file format is not supported
 */
async function peakLevelsDb(audioPath, windows) {
  const handle = await fs.promises.open(audioPath, "r");
  try {
    const { size } = await handle.stat();
    const wav = await readWavFormat(handle, size);
    const read = wav && wav.channels > 0 && wav.sampleRate > 0 ? sampleReader(wav) : null;
    if (!read) return null;

    const bytesPerSample = wav.bits / 8;
    const frameBytes = bytesPerSample * wav.channels;
    const totalFrames = Math.floor(wav.dataSize / frameBytes);
    const framesPerBlock = Math.max(1, Math.round(wav.sampleRate * FRAME_SECONDS));
    const levels = [];

    for (const { start, end } of windows) {
      const first = Math.max(0, Math.floor(start * wav.sampleRate));
      const last = Math.min(
        totalFrames,
        Math.floor(Math.min(end, Math.max(start, 0) + MAX_WINDOW_SECONDS) * wav.sampleRate),
      );
      if (last <= first) {
        levels.push(-Infinity);
        continue;
      }
      const buffer = Buffer.alloc((last - first) * frameBytes);
      await handle.read(buffer, 0, buffer.length, wav.dataOffset + first * frameBytes);

      let peak = 0;
      for (let block = 0; block < last - first; block += framesPerBlock) {
        const blockEnd = Math.min(block + framesPerBlock, last - first);
        let sum = 0;
        let count = 0;
        for (let frame = block; frame < blockEnd; frame += SAMPLE_STRIDE) {
          for (let channel = 0; channel < wav.channels; channel++) {
            const value = read(buffer, frame * frameBytes + channel * bytesPerSample);
            sum += value * value;
            count++;
          }
        }
        if (count) peak = Math.max(peak, Math.sqrt(sum / count));
      }
      levels.push(peak > 0 ? 20 * Math.log10(peak) : -Infinity);
    }
    return levels;
  } finally {
    await handle.close();
  }
}

module.exports = { peakLevelsDb };
