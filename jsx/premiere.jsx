/**
 * AutoCaption - Premiere Pro ExtendScript
 * Handles direct communication with Premiere Pro API
 */

$._PPP_ = {
  exportSequenceAudio: function (seqName, outputPath, presetPath) {
    var debugSteps = [];
    debugSteps.push("Starting exportSequenceAudio");

    try {
      var seq = app.project.activeSequence;
      if (!seq) return JSON.stringify({ success: false, message: "No active sequence" });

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

      function getSequenceRangeInfo(seq) {
        var inSeconds = null;
        var outSeconds = null;
        try {
          if (typeof seq.getInPoint === "function") inSeconds = secondsFromTime(seq.getInPoint());
          if (typeof seq.getOutPoint === "function") outSeconds = secondsFromTime(seq.getOutPoint());
        } catch (rangeErr) {
          debugSteps.push("Range read error: " + rangeErr.toString());
        }

        if (outSeconds !== null && outSeconds > 0) {
          if (inSeconds !== null && outSeconds > inSeconds) {
            return {
              timelineInPointSeconds: inSeconds,
              timelineDurationSeconds: outSeconds - inSeconds,
              usedInOutRange: true
            };
          }
          return { timelineInPointSeconds: 0, timelineDurationSeconds: outSeconds, usedInOutRange: false };
        }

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

      var rangeInfo = getSequenceRangeInfo(seq);
      var outFile = new File(outputPath);
      var outFsName = outFile.fsName;

      var presetFile = new File(presetPath);
      if (!presetFile.exists) {
        var p2 = new File(presetPath + "/AudioWav.epr");
        if (p2.exists) presetFile = p2;
      }
      var presetFsName = presetFile.fsName;

      if (!outFile.parent.exists) outFile.parent.create();
      if (outFile.exists) outFile.remove();

      debugSteps.push("Out: " + outFsName);
      debugSteps.push("Preset: " + presetFsName);

      function exportResult(message) {
        return JSON.stringify({
          success: true,
          message: message,
          debug: debugSteps,
          timelineDurationSeconds: rangeInfo.timelineDurationSeconds,
          timelineInPointSeconds: rangeInfo.timelineInPointSeconds,
          usedInOutRange: rangeInfo.usedInOutRange
        });
      }

      if (typeof seq.exportAsMediaDirect === "function") {
        debugSteps.push("Using exportAsMediaDirect");
        var range = 1;
        if (app.encoder && app.encoder.ENCODE_IN_TO_OUT !== undefined) range = app.encoder.ENCODE_IN_TO_OUT;

        try {
          seq.exportAsMediaDirect(outFsName, presetFsName, range);
        } catch (directErr) {
          debugSteps.push("Direct export error: " + directErr.toString());
        }

        for (var w = 0; w < 20; w++) {
          if (outFile.exists) {
            $.sleep(500);
            return exportResult("Export OK");
          }
          $.sleep(500);
        }

        if (!outFile.exists) {
          debugSteps.push("Retry with Range 0");
          try {
            seq.exportAsMediaDirect(outFsName, presetFsName, 0);
            for (var w2 = 0; w2 < 10; w2++) {
              if (outFile.exists) {
                $.sleep(500);
                return exportResult("Export OK");
              }
              $.sleep(500);
            }
          } catch (retryErr) {
            debugSteps.push("Retry failed: " + retryErr.toString());
          }
        }
      } else {
        debugSteps.push("exportAsMediaDirect not available");
      }

      if (!outFile.exists && app.encoder) {
        debugSteps.push("Trying AME fallback");
        app.encoder.launchEncoder();
        try {
          var jobID = app.encoder.encodeSequence(seq, outFsName, presetFsName, 0, 1);
          if (jobID) {
            app.encoder.startBatch();
            for (var k = 0; k < 40; k++) {
              if (outFile.exists) {
                $.sleep(1500);
                return exportResult("AME Export OK");
              }
              $.sleep(1000);
            }
          }
        } catch (ameErr) {
          debugSteps.push("AME Error: " + ameErr.toString());
        }
      }

      return JSON.stringify({ success: false, message: "Export failed", debug: debugSteps });
    } catch (e) {
      return JSON.stringify({ success: false, message: "Exception: " + e.toString(), debug: debugSteps });
    }
  },

  importSrtToTimeline: function (srtPath, keepInBin, startTimeSeconds) {
    var debugLog = [];
    try {
      var seq = app.project.activeSequence;
      if (!seq) return JSON.stringify({ success: false, message: "No active sequence", debug: debugLog });

      var srtFile = new File(srtPath);
      if (!srtFile.exists) return JSON.stringify({ success: false, message: "SRT file not found at " + srtFile.fsName, debug: debugLog });

      var rootItem = app.project.rootItem;
      var importTarget = rootItem;
      keepInBin = !!keepInBin;
      startTimeSeconds = parseFloat(startTimeSeconds) || 0;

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
      var searchName = decodeURI(srtFile.name);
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
            $.sleep(500);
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
