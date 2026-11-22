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
