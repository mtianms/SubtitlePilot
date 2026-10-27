"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../plugin/host/jsx/premiere.jsx"), "utf8");

for (const keep of [false, true]) {
  for (const trackCreated of [false, true]) {
    test(`caption cleanup: save=${keep}, track=${trackCreated}`, () => {
      const unrelated = { name: "User media" };
      const children = { numItems: 0 };
      const rootChildren = { 0: unrelated, numItems: 1 };
      let created = false;
      const bin = { children, deleteBin() {
        assert.equal(created, true);
        delete rootChildren[1];
        rootChildren.numItems--;
        delete children[0];
        children.numItems = 0;
        return 0;
      } };
      const item = { name: "captions.srt" };
      const root = { children: rootChildren, createBin() { rootChildren[1] = bin; rootChildren.numItems++; return bin; } };
      const seq = { sequenceID: "seq", createCaptionTrack(sourceItem, start) {
        assert.equal(sourceItem, item);
        assert.equal(start, 216.483);
        created = trackCreated;
        return trackCreated;
      } };
      const context = {
        $: {},
        File: function (file) { this.exists = true; this.fsName = file; this.name = "captions.srt"; },
        app: { project: { path: "C:/demo.prproj", activeSequence: seq, rootItem: root,
          importFiles(files, suppressUI, target) { target.children[0] = item; target.children.numItems = 1; return true; },
        } },
      };
      vm.runInNewContext(source, context);
      const result = JSON.parse(context.$._PPP_.importSrtToTimeline("C:/captions.srt", keep, 216.483, "seq", "C:/demo.prproj"));
      assert.equal(result.success, true);
      assert.equal(result.mode, trackCreated ? "track" : "bin");
      assert.equal(rootChildren[0], unrelated);
      assert.equal(rootChildren.numItems, !keep && trackCreated ? 1 : 2);
      if (trackCreated) assert.equal(result.cleanupResult, keep ? "kept" : "removed");
      const rejected = JSON.parse(context.$._PPP_.importSrtToTimeline("C:/captions.srt", keep, 0, "different", "C:/demo.prproj"));
      assert.equal(rejected.success, false);
    });
  }
}
