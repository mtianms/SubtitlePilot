"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const libDir = path.resolve(__dirname, "../plugin/lib");

function runScenario(scenario) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), "subtitlepilot-models-"));
  try {
    const result = spawnSync(process.execPath, ["-e", `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const path = require("node:path");
      const crypto = require("node:crypto");
      const https = require("node:https");
      const childProcess = require("node:child_process");
      const { EventEmitter } = require("node:events");
      const { PassThrough } = require("node:stream");
      const libDir = ${JSON.stringify(libDir)};
      const paths = require(path.join(libDir, "paths"));
      const logger = require(path.join(libDir, "logger"));
      for (const method of ["error", "warn", "info", "debug"]) logger[method] = () => {};
      paths.ensureDirectories();
      const modelPath = paths.getModelPath("tiny");
      const lockPath = path.join(paths.MODELS_DIR, ".subtitlepilot.lock");
      const payload = Buffer.from("fixture whisper model");
      const storage = require(path.join(libDir, "model-storage"));
      storage.MODEL_SHA256.tiny = crypto.createHash("sha256").update(payload).digest("hex");
      const utils = require(path.join(libDir, "utils"));
      utils.MODEL_INFO.tiny.expectedSize = payload.length / (1024 * 1024);
      utils.estimateAudioDuration = async () => 1;
      const audioPath = path.join(paths.TEMP_DIR, "audio.wav");
      const outputPath = path.join(paths.TEMP_DIR, "captions.srt");
      fs.writeFileSync(modelPath, payload);
      fs.writeFileSync(audioPath, "audio fixture");
      paths.getRuntimeStatus = () => ({ complete: true, missingFiles: [] });
      const gpu = require(path.join(libDir, "gpu-detect"));
      gpu.getBestWhisperBinary = () => ({ type: "cpu", path: "whisper-cli.exe" });
      let proc;
      let onSpawn;
      const artifact = (ext) => proc.args[proc.args.indexOf("-of") + 1] + ext;
      const writeSrt = (content) => fs.writeFileSync(artifact(".srt"), content);
      const writeClock = () => proc.stderr.write("vad_segment_info: orig_start: 0.00, orig_end: 1.00, vad_start: 0.00, vad_end: 1.00\\n");
      const assertClean = () => assert.ok(!fs.readdirSync(paths.TEMP_DIR).some((name) => name.startsWith(".subtitlepilot-")));
      childProcess.exec = () => {};
      childProcess.spawn = (_command, args) => {
        proc = new EventEmitter();
        proc.args = args;
        proc.stdout = new PassThrough();
        proc.stderr = new PassThrough();
        proc.pid = 12345;
        proc.killed = false;
        proc.kill = () => { proc.killed = true; return true; };
        if (onSpawn) onSpawn();
        return proc;
      };
      const api = require(path.join(libDir, "api"));
      const transcribe = require(path.join(libDir, "transcribe"));
      const downloader = require(path.join(libDir, "downloader"));
      const options = { audioPath, outputPath, model: "tiny" };
      const startTranscription = (onProgress, transcribeOptions = options) => {
        const started = new Promise((resolve) => { onSpawn = resolve; });
        const pending = api.transcribe(transcribeOptions, onProgress);
        return { started, pending };
      };
      const contend = () => {
        const contender = childProcess.spawnSync(process.execPath, ["-e", \`
          const assert = require("node:assert/strict");
          const fs = require("node:fs");
          const path = require("node:path");
          const api = require(path.join(\${JSON.stringify(libDir)}, "api"));
          const paths = require(path.join(\${JSON.stringify(libDir)}, "paths"));
          const downloader = require(path.join(\${JSON.stringify(libDir)}, "downloader"));
          const transcribe = require(path.join(\${JSON.stringify(libDir)}, "transcribe"));
          (async () => {
            const before = fs.readFileSync(paths.getModelPath("tiny"));
            const result = await api.deleteModel("tiny");
            assert.equal(result.success, false);
            assert.match(result.message, /Model storage is busy/);
            assert.ok(result.message.includes(path.join(paths.MODELS_DIR, ".subtitlepilot.lock")));
            const busy = { code: "MODEL_STORAGE_BUSY" };
            await assert.rejects(api.cleanupModels(), busy);
            await assert.rejects(api.prepareModel("tiny"), busy);
            await assert.rejects(api.transcribe(\${JSON.stringify(options)}), busy);
            await assert.rejects(downloader.downloadModel("tiny", paths.MODELS_DIR), busy);
            await assert.rejects(downloader.isModelDownloaded("tiny", paths.MODELS_DIR), busy);
            assert.deepEqual(transcribe.getActiveJobs(), []);
            assert.deepEqual(fs.readFileSync(paths.getModelPath("tiny")), before);
            assert.equal(fs.existsSync(path.join(paths.MODELS_DIR, ".subtitlepilot.lock")), true);
          })().catch((error) => { console.error(error); process.exitCode = 1; });
        \`], { env: process.env, encoding: "utf8", timeout: 10000 });
        assert.ifError(contender.error);
        assert.equal(contender.status, 0, contender.stderr || contender.stdout);
      };
      const holdDownload = () => {
        let calls = 0;
        let respond;
        let request;
        https.get = (url, options, callback) => {
          calls++;
          request = new EventEmitter();
          request.destroy = () => { request.destroyed = true; };
          respond = (statusCode = 200) => {
            const response = new PassThrough();
            response.statusCode = statusCode;
            response.headers = { "content-length": String(payload.length) };
            callback(response);
            if (statusCode === 200) response.end(payload);
          };
          return request;
        };
        return {
          get calls() { return calls; },
          get request() { return request; },
          respond: (status) => respond(status),
        };
      };
      (async () => { await (${scenario.toString()})(); })()
        .catch((error) => { console.error(error); process.exitCode = 1; });
    `], {
      env: { ...process.env, APPDATA: appData },
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
}

test("a real held download blocks every public model entrypoint across processes and stays single-flight", () => {
  runScenario(async () => {
    fs.unlinkSync(modelPath);
    const network = holdDownload();
    const pending = downloader.downloadModel("tiny", paths.MODELS_DIR);
    const same = downloader.downloadModel("tiny", paths.MODELS_DIR);
    assert.equal(network.calls, 1);
    assert.equal(fs.existsSync(lockPath), true);
    // The contender checks this existing file while the real download owns the lock.
    fs.writeFileSync(modelPath, payload);
    contend();
    network.respond();
    assert.equal(await pending, modelPath);
    assert.equal(await same, modelPath);
    assert.deepEqual(fs.readFileSync(modelPath), payload);
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(downloader.hasActiveDownloads(), false);
    assert.equal((await api.deleteModel("tiny")).success, true);
    await api.cleanupModels();
    assert.equal(fs.existsSync(lockPath), false);
    assert.deepEqual(fs.readdirSync(paths.MODELS_DIR), []);
  });
});

test("download failure and cancellation release the lock only after file cleanup", () => {
  runScenario(async () => {
    fs.unlinkSync(modelPath);
    const network = holdDownload();
    const failed = downloader.downloadModel("tiny", paths.MODELS_DIR);
    network.respond(503);
    await assert.rejects(failed, /HTTP 503/);
    assert.equal(fs.existsSync(lockPath), false);
    assert.deepEqual(fs.readdirSync(paths.MODELS_DIR), []);

    const cancelled = downloader.downloadModel("tiny", paths.MODELS_DIR);
    assert.equal(downloader.cancelModelDownload("tiny"), true);
    assert.equal(fs.existsSync(lockPath), true);
    fs.writeFileSync(modelPath, payload);
    contend();
    await assert.rejects(cancelled, { code: "ABORT_ERR" });
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(downloader.hasActiveDownloads(), false);
    assert.deepEqual(fs.readdirSync(paths.MODELS_DIR), ["ggml-tiny.bin"]);
    assert.equal((await api.deleteModel("tiny")).success, true);
  });
});

test("an existing lock is never removed by failed acquisition", () => {
  runScenario(async () => {
    fs.writeFileSync(lockPath, "another owner's lock");
    contend();
    assert.equal(fs.readFileSync(lockPath, "utf8"), "another owner's lock");
    assert.deepEqual(transcribe.getActiveJobs(), []);
  });
});

test("a lock left by a dead process is recovered", () => {
  runScenario(async () => {
    const dead = childProcess.spawnSync(process.execPath, ["-e", "0"]);
    fs.writeFileSync(lockPath, String(dead.pid));
    assert.equal((await api.deleteModel("tiny")).success, true);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("public prepare and checksum boundaries hold the lock through actual file reads", () => {
  runScenario(async () => {
    const createReadStream = fs.createReadStream;
    let reads = 0;
    fs.createReadStream = function (file, ...args) {
      const stream = createReadStream.call(this, file, ...args);
      if (file === modelPath) stream.once("data", () => { reads++; contend(); });
      return stream;
    };
    try {
      assert.equal((await api.prepareModel("tiny")).ready, true);
      assert.equal(reads, 1);
      assert.equal(fs.existsSync(lockPath), false);
      assert.equal((await api.prepareModel("tiny")).cached, true);
      assert.equal(fs.existsSync(lockPath), false);
      fs.utimesSync(modelPath, new Date(1000), new Date(1000));
      assert.equal(await downloader.isModelDownloaded("tiny", paths.MODELS_DIR), true);
      assert.equal(reads, 2);
      assert.equal(fs.existsSync(lockPath), false);
    } finally {
      fs.createReadStream = createReadStream;
    }
  });
});

test("prepare cancellation, callback failure and missing model release their owned lock", () => {
  runScenario(async () => {
    let cancelled = false;
    const createReadStream = fs.createReadStream;
    fs.createReadStream = function (file, ...args) {
      const stream = createReadStream.call(this, file, ...args);
      if (file === modelPath) stream.once("data", () => { cancelled = true; contend(); });
      return stream;
    };
    try {
      await assert.rejects(transcribe.prepareModel("tiny", null, null, () => cancelled), /cancelled/);
    } finally {
      fs.createReadStream = createReadStream;
    }
    assert.equal(fs.existsSync(lockPath), false);
    await assert.rejects(api.prepareModel("tiny", () => { throw new Error("callback failed"); }), /callback failed/);
    assert.equal(fs.existsSync(lockPath), false);
    fs.unlinkSync(modelPath);
    assert.equal((await api.prepareModel("tiny")).ready, false);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("transcription validation and runtime failures leave no active job or lock", () => {
  runScenario(async () => {
    await assert.rejects(api.transcribe({ ...options, audioPath: "missing.wav" }), /Audio file not found/);
    assert.equal(fs.existsSync(lockPath), false);
    assert.deepEqual(transcribe.getActiveJobs(), []);
    paths.getRuntimeStatus = () => ({ complete: false, missingFiles: ["whisper.dll"] });
    await assert.rejects(api.transcribe(options), /Whisper runtime is incomplete/);
    assert.equal(fs.existsSync(lockPath), false);
    assert.deepEqual(transcribe.getActiveJobs(), []);
  });
});

for (const outcome of ["cancel", "callback", "error"]) {
  test(`transcription ${outcome} retains the lock until child close and then releases it`, () => {
    runScenario((async () => {
      const outcome = OUTCOME;
      let interval;
      const setInterval = global.setInterval;
      global.setInterval = (callback) => { interval = callback; return null; };
      const operation = startTranscription((percent) => {
        if (outcome === "callback" && percent > 45 && percent < 100) throw new Error("progress failed");
      });
      await operation.started;
      contend();
      let settled = false;
      operation.pending.then(() => { settled = true; }, () => { settled = true; });
      if (outcome === "cancel") api.cancelTranscription();
      else if (outcome === "error") proc.emit("error", new Error("child failed"));
      else {
        proc.stdout.emit("data", Buffer.from("whisper_print_progress_callback: progress = 50%"));
        interval();
      }
      await Promise.resolve();
      assert.equal(settled, false);
      assert.equal(fs.existsSync(lockPath), true);
      assert.equal(transcribe.getActiveJobs().length, 1);
      contend();
      proc.emit("close", 1);
      await assert.rejects(operation.pending, /cancelled|progress failed|child failed/);
      global.setInterval = setInterval;
      assert.equal(fs.existsSync(lockPath), false);
      assert.deepEqual(transcribe.getActiveJobs(), []);
      assert.equal((await api.deleteModel("tiny")).success, true);
    }).toString().replace("OUTCOME", JSON.stringify(outcome)));
  });
}

test("successful transcription counts numeric captions, empty output and oversized output without sentinel counts", () => {
  runScenario(async () => {
    const records = "1\r\n00:00:00,000 --> 00:00:01,000\r\n123\r\n456\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,000\r\n789";
    for (const [content, count, large] of [
      [records, 2, false],
      ["", 0, false],
      ["1\n00:00:00,000 --> 00:00:01,000\n" + "numeric dialogue 123\n".repeat(550000) + "\n2\n00:00:01,000 --> 00:00:02,000\n456", 2, true],
    ]) {
      const operation = startTranscription();
      await operation.started;
      writeSrt(content);
      proc.emit("close", 0);
      const result = await operation.pending;
      assert.equal(result.subtitleCount, count);
      assert.equal(result.success, true);
      assert.equal(result.srtContent.startsWith("[File too large to display:"), large);
      assert.equal(fs.existsSync(lockPath), false);
      assert.deepEqual(transcribe.getActiveJobs(), []);
      if (large) assert.equal(fs.readFileSync(outputPath, "utf8"), content);
    }
  });
});

test("optional Whisper sidecar never replaces project JSON and cleans up after close", () => {
  runScenario(async () => {
    const userJson = outputPath.replace(/\.srt$/, ".json");
    const bytes = Buffer.from([0, 255, 100]);
    fs.writeFileSync(userJson, bytes);
    for (const variant of ["missing", "invalid", "oversized", "no clock", "cancel", "error"]) {
      const operation = startTranscription(null, { ...options, maxWordsPerLine: 1 });
      await operation.started;
      writeSrt("1\n00:00:00,000 --> 00:00:01,000\none two three");
      if (variant !== "no clock") writeClock();
      if (variant !== "missing") fs.writeFileSync(artifact(".json"), "{");
      if (variant === "oversized") fs.truncateSync(artifact(".json"), 64 * 1024 * 1024 + 1);
      if (variant === "cancel") {
        api.cancelTranscription();
        assert.equal(fs.existsSync(artifact(".srt")), true);
      }
      proc.emit("close", variant === "error" ? 1 : 0);
      if (variant === "cancel" || variant === "error") {
        await assert.rejects(operation.pending, /cancelled|Transcription error/);
      } else {
        const result = await operation.pending;
        assert.equal(result.srtPath, outputPath);
        assert.equal(result.subtitleCount, 2);
        assert.match(fs.readFileSync(outputPath, "utf8"), /one\ntwo/);
      }
      assertClean();
      assert.deepEqual(fs.readFileSync(userJson), bytes);
    }
  });
});

test("one Whisper pass aligns both layouts to speech early and late, with bounded reading time", () => {
  runScenario(async () => {
    const { formatTime, captionWindows } = require(path.join(libDir, "srt"));
    const words = ["saya", "mau", "pergi", "sekarang"];
    const bounds = [[100, 300], [350, 600], [1700, 2100], [2200, 2800]];
    const lateBase = 3603000;
    for (const maxWordsPerLine of [0, 1]) {
      for (const trim of [false, true]) {
        const operation = startTranscription(null, {
          ...options, maxWordsPerLine, ...(trim && { maxSubtitleEndTime: (lateBase + 2750) / 1000 }),
        });
        await operation.started;
        const segments = [];
        const cues = [];
        let clock = "";
        for (let i = 0; i <= 1000; i++) {
          const original = i === 1000 ? lateBase / 1000 : 3.5 * i;
          const vad = 3.25 * i;
          clock += "vad_segment_info: orig_start: " + original + ", orig_end: " + (original + 3) +
            ", vad_start: " + vad + ", vad_end: " + (vad + 3) + "\n";
          if (i !== 0 && i !== 1000) continue;
          const text = words.join(" ");
          let from = original * 1000;
          const to = from + 3000;
          cues.push(cues.length + 1 + "\n" + formatTime(from / 1000) + " --> " + formatTime(to / 1000) + "\n" + text);
          segments.push({ text, offsets: { from, to }, tokens: words.map((word, j) => ({
            text: " " + word, offsets: { from: vad * 1000 + bounds[j][0], to: vad * 1000 + bounds[j][1] },
          })) });
        }
        for (let from = 0; from < clock.length; from += 1024) proc.stderr.write(clock.slice(from, from + 1024));
        writeSrt(cues.join("\n\n"));
        fs.writeFileSync(artifact(".json"), JSON.stringify({ transcription: segments }));
        proc.emit("close", 0);
        const result = await operation.pending;
        const windows = captionWindows(result.srtContent);
        assert.deepEqual(windows.map(({start,end}) => [Math.round(start*1000),Math.round(end*1000)]), [
          [100,800], [1700,2800], [lateBase+100,lateBase+800], [lateBase+1700,lateBase+(trim ? 2750 : 2800)],
        ]);
        assert.ok(windows.every((cue, i) => cue.end > cue.start && (!i || cue.start >= windows[i-1].end)));
        assert.deepEqual(result.srtContent.split("\n\n").map((block) => block.split("\n").slice(2).join(" ")),
          ["saya mau", "pergi sekarang", "saya mau", "pergi sekarang"]);
        if (maxWordsPerLine) assert.match(result.srtContent, /saya\nmau/);
        assert.equal(result.srtPath, outputPath);
        assertClean();
      }
    }
  });
});

test("Whisper without word JSON preserves the VAD gap in both layouts", () => {
  runScenario(async () => {
    const { captionWindows } = require(path.join(libDir, "srt"));
    for (const maxWordsPerLine of [0, 3]) {
      const operation = startTranscription(null, { ...options, maxWordsPerLine });
      await operation.started;
      proc.stderr.write("vad_segment_info: orig_start: 0, orig_end: 1, vad_start: 0, vad_end: 1\n");
      proc.stderr.write("vad_segment_info: orig_start: 3, orig_end: 5, vad_start: 1, vad_end: 3\n");
      writeSrt("1\n00:00:00,000 --> 00:00:01,000\nkarena sistem\n\n" +
        "2\n00:00:01,000 --> 00:00:05,000\nslot sangat terbatas");
      proc.emit("close", 0);
      const result = await operation.pending;
      assert.deepEqual(captionWindows(result.srtContent), [{ start: 0, end: 1 }, { start: 3, end: 5 }]);
      assert.deepEqual(result.srtContent.split("\n\n").map((block) => block.split("\n").slice(2).join(" ")),
        ["karena sistem", "slot sangat terbatas"]);
    }
  });
});

test("Whisper without word JSON splits Short captions after the speech onset", () => {
  runScenario(async () => {
    const { captionWindows } = require(path.join(libDir, "srt"));
    const operation = startTranscription(null, {
      ...options, maxWordsPerLine: 3, maxLines: 1, maxSubtitleEndTime: 4.5,
    });
    await operation.started;
    proc.stderr.write("vad_segment_info: orig_start: 0, orig_end: 1, vad_start: 0, vad_end: 1\n");
    proc.stderr.write("vad_segment_info: orig_start: 3, orig_end: 5, vad_start: 1, vad_end: 3\n");
    writeSrt("1\n00:00:00,000 --> 00:00:01,000\nkarena sistem\n\n" +
      "2\n00:00:01,000 --> 00:00:05,000\nsatu dua tiga empat lima enam");
    proc.emit("close", 0);
    const result = await operation.pending;
    assert.deepEqual(captionWindows(result.srtContent), [
      { start: 0, end: 1 }, { start: 3, end: 4 }, { start: 4, end: 4.5 },
    ]);
    assert.deepEqual(result.srtContent.split("\n\n").map((block) => block.split("\n").slice(2).join(" ")),
      ["karena sistem", "satu dua tiga", "empat lima enam"]);
  });
});

test("unreadable WAV during speech tail analysis preserves the formatted SRT", () => {
  runScenario(async () => {
    const warnings = [];
    logger.warn = (message) => warnings.push(message);
    const operation = startTranscription(null, { ...options, maxWordsPerLine: 1 });
    await operation.started;
    writeSrt("1\n00:00:00,000 --> 00:00:04,000\nkata–sambung lagi");
    writeClock();
    fs.unlinkSync(audioPath);
    proc.emit("close", 0);

    const result = await operation.pending;
    assert.ok(warnings.some((message) => /^Speech tail check skipped: .*ENOENT/.test(message)), warnings.join("\n"));
    assert.equal(result.srtContent, [
      "1\n00:00:00,000 --> 00:00:02,000\nkata\nsambung",
      "2\n00:00:02,000 --> 00:00:04,000\nlagi",
    ].join("\n\n"));
    assert.equal(fs.readFileSync(result.srtPath, "utf8"), result.srtContent);
  });
});

test("transcription normalizes before manual word wrapping and preserves Auto formatting", () => {
  runScenario(async () => {
    const whisperOutput = "1\n00:00:00,000 --> 00:00:04,000\nkata–sambung lagi";
    let operation = startTranscription(null, { ...options, maxWordsPerLine: 1 });
    await operation.started;
    writeSrt(whisperOutput);
    proc.emit("close", 0);
    const manual = await operation.pending;
    assert.equal(manual.srtContent, [
      "1\n00:00:00,000 --> 00:00:02,000\nkata\nsambung",
      "2\n00:00:02,000 --> 00:00:04,000\nlagi",
    ].join("\n\n"));
    assert.deepEqual(fs.readFileSync(outputPath), Buffer.from(manual.srtContent, "utf8"));

    operation = startTranscription(null, { ...options, maxWordsPerLine: 0 });
    await operation.started;
    writeSrt(whisperOutput);
    proc.emit("close", 0);
    const automatic = await operation.pending;
    assert.equal(
      automatic.srtContent,
      "1\n00:00:00,000 --> 00:00:04,000\nkata sambung lagi",
    );
    assert.deepEqual(fs.readFileSync(outputPath), Buffer.from(automatic.srtContent, "utf8"));
  });
});

test("Vocabulary sends only hints to Whisper, corrects both layouts and preserves the final trim", () => {
  runScenario(async () => {
    await assert.rejects(transcribe.transcribe({ ...options, prompt: "Adobe\nchat =>" }), /line 2/);
    assert.equal(proc, undefined);
    for (const [prompt, maxWordsPerLine, input, text] of [
      ["Adobe\nchat gpt => ChatGPT", 1, "chat gpt", "ChatGPT\nbagus"],
      ["Adobe\nChatGPT", 0, "chat-gpt", "ChatGPT bagus"],
    ]) {
      const operation = startTranscription(null, {
        ...options, prompt, maxWordsPerLine, maxSubtitleEndTime: 0.75,
        formatterOptions: { removePunctuation: true },
      });
      await operation.started;
      const args = proc.args;
      assert.equal(args[args.indexOf("--prompt") + 1], "Adobe, ChatGPT");
      writeSrt(`1\n00:00:00,000 --> 00:00:01,000\n${input} bagus.`);
      proc.emit("close", 0);
      const result = await operation.pending;
      assert.equal(result.srtContent, "1\n00:00:00,000 --> 00:00:00,750\n" + text);
      assert.equal(fs.readFileSync(outputPath, "utf8"), result.srtContent);
    }
  });
});

test("one-line transcription applies Vocabulary and preserves all words", () => {
  runScenario(async () => {
    const layout = { maxWordsPerLine: 3, maxLines: 1, formatterOptions: { removePunctuation: true } };
    const operation = startTranscription(null, { ...options, ...layout, prompt: "editing => mengedit" });
    await operation.started;
    writeSrt("1\n00:00:00,000 --> 00:00:05,000\nHari ini kita belajar editing video. besok kita latihan lagi!");
    proc.emit("close", 0);
    const result = await operation.pending;
    const cues = result.srtContent.split("\n\n").map((cue) => cue.split("\n").slice(2).join("\n"));
    assert.equal(cues.join(" "), "Hari ini kita belajar mengedit video besok kita latihan lagi");
    assert.equal(cues.length, 4);
    assert.ok(cues.every((text) => !/[\n.!]/.test(text) && text.split(" ").length <= 3));
    assert.match(cues.join(" "), /belajar mengedit video/);
  });
});

test("only whisper progress lines move transcription progress", () => {
  runScenario(async () => {
    let interval;
    const setInterval = global.setInterval;
    global.setInterval = (callback) => { interval = callback; return null; };
    const seen = [];
    const operation = startTranscription((percent, message, meta) => {
      if (meta && meta.phase === "transcribing") seen.push(meta.progress);
    });
    await operation.started;
    proc.stderr.emit("data", Buffer.from("loading C:\\100% real\\audio.wav\n"));
    interval();
    assert.ok(!seen.includes(100), String(seen));
    proc.stderr.emit("data", Buffer.from("whisper_print_progress_callback: progress = 30%\n"));
    interval();
    assert.ok(seen[seen.length - 1] >= 30, String(seen));
    writeSrt("");
    proc.emit("close", 0);
    await operation.pending;
    global.setInterval = setInterval;
  });
});

test("changing the models folder moves old models, persists, and never touches unrelated files", () => {
  runScenario(async () => {
    const custom = path.join(path.dirname(paths.SUBTITLEPILOT_DATA_DIR), "My Models");
    fs.mkdirSync(custom);
    fs.writeFileSync(path.join(custom, "keep.txt"), "user file");
    fs.writeFileSync(path.join(custom, "ggml-other.bin"), "user model");
    fs.writeFileSync(path.join(custom, "ggml-base.dll"), "user dll");
    const userFiles = ["ggml-base.dll", "ggml-other.bin", "keep.txt"];
    const savedDir = () => JSON.parse(fs.readFileSync(paths.SETTINGS_PATH, "utf8")).modelsDir;

    const modelBytes = fs.readFileSync(modelPath);
    assert.deepEqual(await api.changeModelsDir(custom), { success: true, modelsDir: custom });
    assert.equal(fs.existsSync(modelPath), false);
    const movedModel = path.join(custom, "ggml-tiny.bin");
    assert.deepEqual(fs.readFileSync(movedModel), modelBytes);
    // Remove the moved copy so the next step proves new downloads land in the new folder.
    fs.rmSync(movedModel);
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(savedDir(), custom);

    const network = holdDownload();
    const pending = api.downloadModel("tiny");
    network.respond();
    await pending;
    assert.equal(paths.getModelPath("tiny"), path.join(custom, "ggml-tiny.bin"));
    assert.deepEqual(fs.readFileSync(path.join(custom, "ggml-tiny.bin")), payload);

    await api.cleanupModels();
    assert.deepEqual(fs.readdirSync(custom).sort(), userFiles);

    assert.equal((await api.changeModelsDir("relative/models")).success, false);
    assert.equal(paths.MODELS_DIR, custom);

    assert.equal((await api.changeModelsDir("")).success, true);
    assert.equal(paths.MODELS_DIR, paths.DEFAULT_MODELS_DIR);
    assert.equal(savedDir(), "");
    assert.deepEqual(fs.readdirSync(custom).sort(), userFiles);
  });
});

test("changing folders preserves the source model when a same-name destination is invalid", () => {
  runScenario(async () => {
    const custom = path.join(path.dirname(paths.SUBTITLEPILOT_DATA_DIR), "Conflicting Models");
    fs.mkdirSync(custom);
    const target = path.join(custom, path.basename(modelPath));
    fs.writeFileSync(target, "different destination file");
    const result = await api.changeModelsDir(custom);
    assert.equal(result.success, true);
    assert.match(result.message, /ggml-tiny.bin/);
    assert.equal(paths.MODELS_DIR, custom);
    assert.deepEqual(fs.readFileSync(modelPath), payload);
    assert.equal(fs.readFileSync(target, "utf8"), "different destination file");
  });
});

test("changing folders removes a duplicate only after both models pass checksum validation", () => {
  runScenario(async () => {
    const custom = path.join(path.dirname(paths.SUBTITLEPILOT_DATA_DIR), "Identical Models");
    fs.mkdirSync(custom);
    fs.copyFileSync(modelPath, path.join(custom, path.basename(modelPath)));
    const result = await api.changeModelsDir(custom);
    assert.deepEqual(result, { success: true, modelsDir: custom });
    assert.equal(fs.existsSync(modelPath), false);
    assert.deepEqual(fs.readFileSync(path.join(custom, path.basename(modelPath))), payload);
  });
});

test("post-commit model cleanup failure reports the active location as a partial success", () => {
  runScenario(async () => {
    const custom = path.join(path.dirname(paths.SUBTITLEPILOT_DATA_DIR), "Cleanup Warning Models");
    fs.mkdirSync(path.join(paths.MODELS_DIR, "ggml-tiny.bin.old"));
    const result = await api.changeModelsDir(custom);
    assert.equal(result.success, true);
    assert.equal(result.modelsDir, custom);
    assert.match(result.message, /cleanup did not finish/);
    assert.equal(paths.MODELS_DIR, custom);
    assert.equal(JSON.parse(fs.readFileSync(paths.SETTINGS_PATH, "utf8")).modelsDir, custom);
    assert.deepEqual(fs.readFileSync(path.join(custom, path.basename(modelPath))), payload);
  });
});

test("a failed settings save keeps the old models and folder", () => {
  runScenario(async () => {
    const custom = path.join(path.dirname(paths.SUBTITLEPILOT_DATA_DIR), "Other Models");
    fs.writeFileSync(paths.SETTINGS_PATH + ".lock", "held");
    const result = await api.changeModelsDir(custom);
    assert.equal(result.success, false);
    assert.equal(fs.existsSync(modelPath), true);
    assert.equal(paths.MODELS_DIR, paths.DEFAULT_MODELS_DIR);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("cancellation requested at final progress rejects before reporting transcription success", () => {
  runScenario(async () => {
    const operation = startTranscription((percent) => {
      if (percent === 100) api.cancelTranscription();
    });
    await operation.started;
    writeSrt("1\n00:00:00,000 --> 00:00:01,000\nhello\n");
    proc.emit("close", 0);
    await assert.rejects(operation.pending, /Transcription cancelled/);
    assert.deepEqual(transcribe.getActiveJobs(), []);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

test("an interrupted download resumes from the partial file with a Range request", () => {
  runScenario(async () => {
    fs.unlinkSync(modelPath);
    const ranges = [];
    https.get = (url, options, callback) => {
      const first = ranges.length === 0;
      ranges.push(options.headers.Range || null);
      const request = new EventEmitter();
      request.destroy = () => {};
      const response = new PassThrough();
      response.statusCode = first ? 200 : 206;
      const body = first ? payload.subarray(0, 8) : payload.subarray(8);
      response.headers = { "content-length": String(first ? payload.length : payload.length - 8) };
      setImmediate(() => { callback(response); response.end(body); });
      return request;
    };
    const progress = [];
    assert.equal(await downloader.downloadModel("tiny", paths.MODELS_DIR, (percent) => progress.push(percent)), modelPath);
    assert.deepEqual(ranges, [null, "bytes=8-"]);
    assert.deepEqual(fs.readFileSync(modelPath), payload);
    assert.deepEqual(progress, [...new Set(progress)], "one progress callback per percent");
    assert.deepEqual(fs.readdirSync(paths.MODELS_DIR), ["ggml-tiny.bin"]);
  });
});

test("a lock stays held while any recorded owner process is alive", () => {
  runScenario(async () => {
    const dead = childProcess.spawnSync(process.execPath, ["-e", "0"]);
    fs.writeFileSync(lockPath, `${dead.pid} ${process.ppid}`);
    assert.equal((await api.deleteModel("tiny")).success, false);
    assert.equal(fs.existsSync(modelPath), true);
    fs.writeFileSync(lockPath, `${dead.pid} ${dead.pid}`);
    assert.equal((await api.deleteModel("tiny")).success, true);
  });
});

test("a GPU out-of-memory failure retries once on CPU with the same audio", () => {
  runScenario(async () => {
    gpu.getBestWhisperBinary = () => ({ type: "cuda", path: "whisper-cli.exe" });
    const spawned = [];
    const baseSpawn = childProcess.spawn;
    childProcess.spawn = (command, args, spawnOptions) => {
      spawned.push(args);
      return baseSpawn(command, args, spawnOptions);
    };
    delete require.cache[require.resolve(path.join(libDir, "transcribe"))];
    const gpuTranscribe = require(path.join(libDir, "transcribe"));
    const modes = [];
    let started = new Promise((resolve) => { onSpawn = resolve; });
    const pending = gpuTranscribe.transcribe(options, (_percent, _message, meta) => {
      if (meta?.phase === "transcribing" && meta.progress === 0) modes.push(meta.processingMode);
    });
    await started;
    started = new Promise((resolve) => { onSpawn = resolve; });
    writeClock();
    writeSrt("stale GPU output");
    fs.writeFileSync(artifact(".json"), '{"stale":true}');
    proc.stderr.emit("data", Buffer.from("CUDA error: out of memory\n"));
    proc.emit("close", 1);
    await started;
    const modesAtCpuSpawn = modes.slice();
    assert.equal(path.basename(artifact(".json")), "cpu.json");
    assert.equal(fs.existsSync(artifact(".json")), false);
    writeSrt("1\n00:00:00,000 --> 00:00:01,000\nhi\n");
    proc.emit("close", 0);
    const result = await pending;
    assert.equal(result.processingMode, "cpu");
    assert.equal(result.srtPath, outputPath);
    assert.match(result.srtContent, /hi/);
    assertClean();
    assert.deepEqual(spawned.map((args) => args.includes("-ng")), [false, true]);
    assert.deepEqual(modesAtCpuSpawn, ["cuda", "cpu"]);
    const cancelStarted = new Promise((resolve) => { onSpawn = resolve; });
    const cancelled = gpuTranscribe.transcribe(options, (_percent, _message, meta) => {
      if (meta?.phase === "transcribing" && meta.progress === 0 && meta.processingMode === "cpu") {
        gpuTranscribe.cancelAll();
      }
    });
    await cancelStarted;
    onSpawn = () => { throw new Error("Spawned after cancellation callback"); };
    proc.stderr.emit("data", Buffer.from("CUDA error: out of memory\n"));
    proc.emit("close", 1);
    await assert.rejects(cancelled, /Transcription cancelled/);
    assert.equal(spawned.length, 3);
    for (const args of spawned) {
      assert.ok(args.includes("--vad"));
      assert.ok(args.includes("-osrt"));
      assert.ok(args.includes("-ojf"));
      assert.equal(args[args.indexOf("--vad-model") + 1], path.join(paths.BIN_DIR, paths.VAD_MODEL));
    }
    assert.equal(fs.existsSync(lockPath), false);
  });
});
