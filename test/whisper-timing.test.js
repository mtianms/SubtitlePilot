const test = require('node:test');
const assert = require('node:assert/strict');
const { createVadClock, readWordTimings, timingKey } = require('../plugin/lib/whisper-timing');
const line = (start, end, a, b) => `logger: vad_segment_info: orig_start: ${start}, orig_end: ${end}, vad_start: ${a}, vad_end: ${b}`;
const token = (text, from, to) => ({ text, offsets: { from, to } });
const segment = (text, from, to, tokens) => ({ text, offsets: { from, to }, tokens });

test('streaming clock retains absolute WAV offsets after long silences', () => {
  const reader = createVadClock();
  const log = [line(3, 5, 0, 2), line(63, 65, 2.2, 4.2), line(3603, 3605, 4.4, 6.4)].join('\r\n');
  for (let i = 0; i < log.length; i += 13) reader.push(log.slice(i, i + 13));
  const clock = reader.finish();
  const transcription = [
    segment('été été!', 3000, 5000, [token(' é', 100, 200), token('té', 200, 300), {text:' '}, {text:'[_TEST]'}, token('été', 400, 500), {text:'!'}]),
    segment('invalid', 63000, 65000, [{text:'invalid'}]),
    segment('late', 3603000, 3605000, [token('late', 4600, 4900)]),
  ];
  const result = readWordTimings({ transcription }, clock);
  assert.deepEqual(result.get(timingKey(3000, 5000, 'été été!')), [{text:'été',start:3100,end:3300},{text:'été!',start:3400,end:3500}]);
  assert.equal(result.size, 2);
  assert.deepEqual(result.get(timingKey(3603000, 3605000, 'late')), [{text:'late',start:3603200,end:3603500}]);
  const reversed = segment('a b', 3000, 5000, [token('a', 400, 500), token(' b', 200, 300)]);
  assert.equal(readWordTimings({transcription:[reversed]}, clock).size, 0);
  assert.equal(readWordTimings({transcription:[transcription[0], transcription[0]]}, clock).size, 0);
  reader.push('vad_segment_info: malformed');
  assert.equal(reader.finish(), null);
  assert.equal(createVadClock().finish(), null);
});

test('a split word straddling a long VAD gap starts with the resumed speech', () => {
  const reader = createVadClock();
  reader.push(line(0.20, 3.67, 0, 3.47) + '\n' + line(6.63, 8.45, 3.67, 5.46));
  const clock = reader.finish();
  const transcription = [segment('slot sangat terbatas', 3520, 8300, [
    token(' sl', 3320, 3630), token('ot', 3630, 3840), token(' sangat', 3840, 4390), token(' terbatas', 4460, 5310),
  ])];
  const words = readWordTimings({ transcription }, clock).get(timingKey(3520, 8300, 'slot sangat terbatas'));
  assert.equal(words[0].start, 6630);
  assert.ok(words[0].end > 6630 && words[0].end <= words[1].start);
});

test('duration mismatch tolerance is limited to a short final overhang', () => {
  for (const log of [line(0, 2, 0, 1.9), line(0, 2, 0, 2.03),
    line(0, 2, 0, 1.97) + '\n' + line(3, 4, 2, 3)]) {
    const reader = createVadClock();
    reader.push(log);
    assert.equal(reader.finish(), null);
  }
});

test('a thousand variable silences do not accumulate timing error', () => {
  const reader = createVadClock();
  let start = 0;
  const transcription = [];
  for (let i = 0; i < 1000; i++) {
    start += 2 + i % 17;
    reader.push(line(start, start + 1, i, i + 1) + '\n');
    if ([0, 499, 999].includes(i)) transcription.push(segment('a abc', start * 1000, (start + 1) * 1000, [token('a abc', i * 1000 + 99, i * 1000 + 499)]));
  }
  const result = readWordTimings({transcription}, reader.finish());
  for (const { offsets: { from, to }, text } of transcription) {
    assert.deepEqual(result.get(timingKey(from, to, text)), [{text:'a',start:from+99,end:from+199},{text:'abc',start:from+199,end:from+499}]);
  }
});
