/**
 * AutoCaption - Premiere Pro ExtendScript
 * Handles direct communication with Premiere Pro API
 */

$._PPP_ = {
  exportSequenceAudio: function (expectedSequenceId, expectedProjectPath, outputPath, presetPath) {
    var debugSteps = [];
    debugSteps.push("Starting exportSequenceAudio");

    try {
      var seq = app.project.activeSequence;
      if (!seq) return JSON.stringify({ success: false, message: "No active sequence" });

      function normalizeProjectPath(value) {
        return String(value || "").replace(/\\/g, "/").toLowerCase();
      }

      var actualSequenceId = seq.sequenceID !== undefined ? String(seq.sequenceID) : "";
      if (!expectedSequenceId || actualSequenceId !== String(expectedSequenceId)) {
        return JSON.stringify({ success: false, message: "Active sequence changed. Please retry." });
      }
      if (expectedProjectPath && normalizeProjectPath(app.project.path) !== normalizeProjectPath(expectedProjectPath)) {
        return JSON.stringify({ success: false, message: "Premiere project changed. Please retry." });
      }

      function secondsFromTime(value) {
        var TICKS_PER_SECOND = 254016000000;
        if (value === undefined || value === null) return null;
        if (typeof value === "number") return value > 1000000 ? value / TICKS_PER_SECOND : value;
        if (typeof value === "string") {
          var parsed = parseFloat(value);
          if (isNaN(parsed)) return null;
          return parsed > 1000000 ? parsed / TICKS_PER_SECOND : parsed;
        }
        if (value.seconds !== undefined) {
          var seconds = parseFloat(value.seconds);
          return isNaN(seconds) ? null : seconds;
        }
        if (value.ticks !== undefined) {
          var ticks = parseFloat(value.ticks);
          return isNaN(ticks) ? null : ticks / TICKS_PER_SECOND;
        }
        return null;
      }

      function getFullSequenceRangeInfo(seq) {
        var endSeconds = secondsFromTime(seq.end);
        if (endSeconds !== null && endSeconds > 0) {
          return { timelineInPointSeconds: 0, timelineDurationSeconds: endSeconds, usedInOutRange: false };
        }

        var durationSeconds = secondsFromTime(seq.duration);
        if (durationSeconds !== null && durationSeconds > 0) {
          return { timelineInPointSeconds: 0, timelineDurationSeconds: durationSeconds, usedInOutRange: false };
        }

        return { timelineInPointSeconds: 0, timelineDurationSeconds: null, usedInOutRange: false };
      }

      var rangeInfo = getFullSequenceRangeInfo(seq);
      var outFile = new File(outputPath);
      var outFsName = outFile.fsName;

      var presetFile = new File(presetPath);
      if (!presetFile.exists) {
        var p2 = new File(presetPath + "/AudioWav.epr");
        if (p2.exists) presetFile = p2;
      }
      if (!presetFile.exists) {
        return JSON.stringify({ success: false, message: "Audio export preset not found" });
      }
      var presetFsName = presetFile.fsName;

      if (!outFile.parent.exists) outFile.parent.create();
      if (outFile.exists) outFile.remove();

      debugSteps.push("Out: " + outFsName);
      debugSteps.push("Preset: " + presetFsName);

      if (typeof seq.exportAsMediaDirect !== "function") {
        return JSON.stringify({ success: false, message: "Premiere direct export API unavailable", debug: debugSteps });
      }

      debugSteps.push("Using Premiere exportAsMediaDirect");
      try {
        var directResult = seq.exportAsMediaDirect(outFsName, presetFsName, 0);
        if (directResult) {
          return JSON.stringify({
            success: true,
            message: "Premiere direct export completed",
            exportMode: "premiere-direct",
            debug: debugSteps,
            timelineDurationSeconds: rangeInfo.timelineDurationSeconds,
            timelineInPointSeconds: rangeInfo.timelineInPointSeconds,
            usedInOutRange: rangeInfo.usedInOutRange
          });
        }
        debugSteps.push("Premiere direct export returned false");
      } catch (directErr) {
        debugSteps.push("Premiere direct export error: " + directErr.toString());
      }

      return JSON.stringify({ success: false, message: "Export failed", debug: debugSteps });
    } catch (e) {
      return JSON.stringify({ success: false, message: "Exception: " + e.toString(), debug: debugSteps });
    }
  },

  importSrtToTimeline: function (srtPath, keepInBin, startTimeSeconds, expectedSequenceId, expectedProjectPath) {
    var debugLog = [];
    try {
      var seq = app.project.activeSequence;
      if (!seq) return JSON.stringify({ success: false, message: "No active sequence", debug: debugLog });

      function normalizeProjectPath(value) {
        return String(value || "").replace(/\\/g, "/").toLowerCase();
      }

      if (!expectedSequenceId || String(seq.sequenceID || "") !== String(expectedSequenceId)) {
        return JSON.stringify({ success: false, message: "Active sequence changed. SRT was not imported.", debug: debugLog });
      }
      if (expectedProjectPath && normalizeProjectPath(app.project.path) !== normalizeProjectPath(expectedProjectPath)) {
        return JSON.stringify({ success: false, message: "Premiere project changed. SRT was not imported.", debug: debugLog });
      }

      var srtFile = new File(srtPath);
      if (!srtFile.exists) return JSON.stringify({ success: false, message: "SRT file not found at " + srtFile.fsName, debug: debugLog });

      var rootItem = app.project.rootItem;
      var importTarget = rootItem;
      keepInBin = !!keepInBin;
      startTimeSeconds = Math.max(0, parseFloat(startTimeSeconds) || 0);

      if (keepInBin) {
        var autoCaptionBin = null;
        for (var i = 0; i < rootItem.children.numItems; i++) {
          var child = rootItem.children[i];
          if (child.name === "AutoCaption" && child.type === 2) {
            autoCaptionBin = child;
            break;
          }
        }
        if (!autoCaptionBin) autoCaptionBin = rootItem.createBin("AutoCaption");
        importTarget = autoCaptionBin;
      }

      function cleanupImportedProjectItem(projectItem) {
        if (keepInBin || !projectItem) return "kept";
        try {
          if (typeof projectItem.remove === "function" && projectItem.remove()) return "removed";
          if (typeof projectItem.moveBin === "function" && typeof rootItem.createBin === "function") {
            var deleteBin = rootItem.createBin("AutoCaption Temp Delete " + new Date().getTime());
            if (deleteBin && typeof deleteBin.deleteBin === "function") {
              projectItem.moveBin(deleteBin);
              return deleteBin.deleteBin() ? "removed_via_temp_bin" : "temp_bin_delete_returned_false";
            }
          }
          return "remove_not_supported";
        } catch (cleanupErr) {
          return "remove_failed: " + cleanupErr.toString();
        }
      }

      var importResult = app.project.importFiles([srtFile.fsName], true, importTarget, false);
      if (!importResult) return JSON.stringify({ success: false, message: "importFiles returned false", debug: debugLog });

      var importedItem = null;
      var searchName = srtFile.name;
      try {
        searchName = decodeURI(srtFile.name);
      } catch (decodeErr) {
        debugLog.push("Filename decode skipped: " + decodeErr.toString());
      }
      var searchNameNoExt = searchName.replace(".srt", "");
      for (var j = 0; j < importTarget.children.numItems; j++) {
        var item = importTarget.children[j];
        if (item.name === searchName || item.name === searchNameNoExt) {
          importedItem = item;
          break;
        }
      }

      if (!importedItem) {
        var binItems = [];
        for (var b = 0; b < importTarget.children.numItems; b++) binItems.push(importTarget.children[b].name);
        return JSON.stringify({ success: false, message: "Imported item not found. Items in target: [" + binItems.join(", ") + "]", debug: debugLog });
      }

      if (typeof seq.createCaptionTrack === "function") {
        try {
          var result = seq.createCaptionTrack(importedItem, startTimeSeconds);
          if (result) {
            return JSON.stringify({ success: true, mode: "track", cleanupResult: cleanupImportedProjectItem(importedItem) });
          }
          debugLog.push("createCaptionTrack returned false");
        } catch (trackErr) {
          debugLog.push("createCaptionTrack failed: " + trackErr.toString());
        }
      } else {
        debugLog.push("createCaptionTrack not supported");
      }

      return JSON.stringify({ success: true, mode: "bin", message: "SRT imported to project bin", debug: debugLog });
    } catch (e) {
      return JSON.stringify({ success: false, message: "Exception: " + e.toString(), debug: debugLog });
    }
  }
};
