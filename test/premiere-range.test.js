"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../plugin/host/jsx/premiere.jsx"), "utf8");

// Premiere returns In/Out as strings of seconds; tick strings (> 1e6) also occur.
for (const [label, inPoint] of [["seconds", "2"], ["ticks", "508032000000"]]) {
  test(`sequence context range from ${label} strings, no-JSON serializer`, () => {
    const context = {
      $: {},
      JSON: undefined,
      app: { project: { path: 'C:/Project "Test".prproj', activeSequence: {
        sequenceID: "sequence-1",
        name: "Main\nSequence",
        end: "2540160000000",
        getInPoint: () => inPoint,
        getOutPoint: () => "7",
      } } },
    };
    vm.runInNewContext(source, context);
    assert.deepEqual(JSON.parse(context.$._PPP_.getActiveSequenceContext()), {
      success: true,
      projectPath: 'C:/Project "Test".prproj',
      sequenceId: "sequence-1",
      sequenceName: "Main\nSequence",
      range: { hasInOut: true, inPointSeconds: 2, outPointSeconds: 7, durationSeconds: 5, fullDurationSeconds: 10 },
    });
  });
}

function mockFileClass(files) {
  return class MockFile {
    constructor(filePath) {
      this.fsName = decodeURI(String(filePath));
      this.opened = false;
      this.parent = { exists: true, create: () => true };
    }
    get name() { return this.fsName.slice(this.fsName.lastIndexOf("/") + 1); }
    get exists() { return files.has(this.fsName); }
    open() { this.opened = true; files.set(this.fsName, ""); return true; }
    write(value) { files.set(this.fsName, (files.get(this.fsName) || "") + value); return true; }
    close() { this.opened = false; return true; }
    rename(name) {
      const target = `${this.fsName.slice(0, this.fsName.lastIndexOf("/") + 1)}${name}`;
      files.set(target, files.get(this.fsName));
      files.delete(this.fsName);
      this.fsName = target;
      return true;
    }
    remove() { files.delete(this.fsName); return true; }
  };
}

test("direct export writes an atomic marker with the actual range result after Premiere returns", () => {
  const files = new Map([["C:/assets/AudioWav.epr", "preset"]]);
  let directExportReturned = false;
  const context = {
    $: {},
    File: mockFileClass(files),
    JSON,
    app: { project: {
      path: "C:/Project/Test.prproj",
      activeSequence: {
        sequenceID: "sequence-1",
        end: "2540160000000",
        getInPoint: () => "2",
        getOutPoint: () => "7",
        exportAsMediaDirect: () => { directExportReturned = true; return true; },
      },
    } },
  };
  vm.runInNewContext(source, context);
  const raw = context.$._PPP_.exportSequenceAudio(
    "sequence-1", "C:/Project/Test.prproj", "C:/temp/export.wav",
    "C:/assets/AudioWav.epr", true, "export-1", "C:/temp/export.marker.json",
  );
  assert.equal(directExportReturned, true);
  assert.deepEqual(JSON.parse(raw), {
    success: true,
    message: "Premiere direct export completed",
    exportMode: "premiere-direct",
    debug: ["Starting exportSequenceAudio", "Out: C:/temp/export.wav", "Preset: C:/assets/AudioWav.epr", "Work area type: 1", "Using Premiere exportAsMediaDirect"],
    timelineDurationSeconds: 5,
    timelineInPointSeconds: 2,
    usedInOutRange: true,
  });
  assert.equal(files.has("C:/temp/export.marker.json.tmp"), false, "temporary marker is renamed away");
  assert.deepEqual(JSON.parse(files.get("C:/temp/export.marker.json")), {
    exportId: "export-1",
    sequenceId: "sequence-1",
    outputPath: "C:/temp/export.wav",
    result: JSON.parse(raw),
  });
});

test("a false direct export writes a failure marker after the host call returns", () => {
  const files = new Map([["C:/assets/AudioWav.epr", "preset"]]);
  const context = {
    $: {}, File: mockFileClass(files), JSON,
    app: { project: { path: "C:/Project/Test.prproj", activeSequence: {
      sequenceID: "sequence-1", end: "2540160000000", exportAsMediaDirect: () => false,
    } } },
  };
  vm.runInNewContext(source, context);
  const raw = context.$._PPP_.exportSequenceAudio(
    "sequence-1", "C:/Project/Test.prproj", "C:/temp/export.wav",
    "C:/assets/AudioWav.epr", false, "export-2", "C:/temp/export.marker.json",
  );
  assert.equal(JSON.parse(raw).success, false);
  assert.equal(JSON.parse(files.get("C:/temp/export.marker.json")).result.success, false);
});

test("validation failures also write a completion marker for the requested sequence", () => {
  const files = new Map();
  const context = {
    $: {}, File: mockFileClass(files), JSON,
    app: { project: { path: "C:/Project/Test.prproj", activeSequence: null } },
  };
  vm.runInNewContext(source, context);
  const raw = context.$._PPP_.exportSequenceAudio(
    "sequence-1", "C:/Project/Test.prproj", "C:/temp/export.wav",
    "C:/assets/AudioWav.epr", false, "export-3", "C:/temp/export.marker.json",
  );
  assert.equal(JSON.parse(raw).success, false);
  const marker = JSON.parse(files.get("C:/temp/export.marker.json"));
  assert.equal(marker.exportId, "export-3");
  assert.equal(marker.sequenceId, "sequence-1");
  assert.equal(marker.result.message, "No active sequence");
});
