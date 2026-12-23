/**
 * SubtitlePilot - Premiere Pro ExtendScript
 * Handles direct communication with Premiere Pro API
 */

function autocaptionJSONStringify(value) {
  if (typeof JSON !== "undefined" && JSON && typeof JSON.stringify === "function") {
    return JSON.stringify(value);
  }

  function quote(text) {
    return "\"" + String(text).replace(/[\\\"\x00-\x1f]/g, function (character) {
      switch (character) {
        case "\\": return "\\\\";
        case "\"": return "\\\"";
        case "\b": return "\\b";
        case "\f": return "\\f";
        case "\n": return "\\n";
        case "\r": return "\\r";
        case "\t": return "\\t";
        default:
          return "\\u" + ("0000" + character.charCodeAt(0).toString(16)).slice(-4);
      }
    }) + "\"";
  }

  function serialize(item) {
    if (item === null) return "null";
    var type = typeof item;
    if (type === "string") return quote(item);
    if (type === "number") return isFinite(item) ? String(item) : "null";
    if (type === "boolean") return item ? "true" : "false";
    if (type === "undefined" || type === "function") return undefined;

    if (item instanceof Array) {
      var values = [];
      for (var i = 0; i < item.length; i++) {
        var arrayValue = serialize(item[i]);
        values.push(arrayValue === undefined ? "null" : arrayValue);
      }
      return "[" + values.join(",") + "]";
    }

    if (type === "object") {
      var properties = [];
      for (var key in item) {
        if (Object.prototype.hasOwnProperty.call(item, key)) {
          var objectValue = serialize(item[key]);
          if (objectValue !== undefined) properties.push(quote(key) + ":" + objectValue);
        }
      }
      return "{" + properties.join(",") + "}";
    }
    return undefined;
  }

  return serialize(value);
}

function autocaptionNormalizeProjectPath(value) {
  return String(value || "").replace(/\\/g, "/").toLowerCase();
}

function autocaptionSecondsFromTime(value) {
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

function autocaptionGetSequenceRangeInfo(seq) {
  var fullDurationSeconds = autocaptionSecondsFromTime(seq.end);
  if (!(fullDurationSeconds > 0)) {
    fullDurationSeconds = autocaptionSecondsFromTime(seq.duration);
  }

  var inPointSeconds = null;
  var outPointSeconds = null;
  try {
    if (typeof seq.getInPoint === "function") {
      inPointSeconds = autocaptionSecondsFromTime(seq.getInPoint());
    }
    if (typeof seq.getOutPoint === "function") {
      outPointSeconds = autocaptionSecondsFromTime(seq.getOutPoint());
    }
  } catch (rangeErr) {
    inPointSeconds = null;
    outPointSeconds = null;
  }

  var hasInOut = inPointSeconds !== null && outPointSeconds !== null &&
    inPointSeconds >= 0 && outPointSeconds > inPointSeconds;
  var durationSeconds = hasInOut
    ? outPointSeconds - inPointSeconds
    : fullDurationSeconds;

  return {
    hasInOut: hasInOut,
    inPointSeconds: hasInOut ? inPointSeconds : 0,
    outPointSeconds: hasInOut ? outPointSeconds : fullDurationSeconds,
    durationSeconds: durationSeconds > 0 ? durationSeconds : null,
    fullDurationSeconds: fullDurationSeconds > 0 ? fullDurationSeconds : null
  };
}

function autocaptionWriteExportMarker(markerPath, exportId, sequenceId, outputPath, result) {
  if (!markerPath) return;

  var markerFile = null;
  var temporaryFile = null;
  try {
    markerFile = new File(encodeURI(String(markerPath)));
    temporaryFile = new File(encodeURI(String(markerPath) + ".tmp"));
    if (markerFile.exists || temporaryFile.exists) return;

    temporaryFile.encoding = "UTF-8";
    if (!temporaryFile.open("w")) return;
    var markerText = autocaptionJSONStringify({
      exportId: String(exportId || ""),
      sequenceId: String(sequenceId || ""),
      outputPath: String(outputPath || ""),
      result: result
    });
    if (!temporaryFile.write(markerText) || !temporaryFile.close()) {
      if (temporaryFile.exists) temporaryFile.remove();
      return;
    }
    if (!temporaryFile.rename(markerFile.name) && temporaryFile.exists) temporaryFile.remove();
  } catch (e) {
    try { if (temporaryFile && temporaryFile.opened) temporaryFile.close(); } catch (closeErr) {}
    try { if (temporaryFile && temporaryFile.exists) temporaryFile.remove(); } catch (removeErr) {}
  }
}

function autocaptionFinishAudioExport(markerPath, exportId, sequenceId, outputPath, result) {
  autocaptionWriteExportMarker(markerPath, exportId, sequenceId, outputPath, result);
  return autocaptionJSONStringify(result);
}

$._PPP_ = {
  getActiveSequenceContext: function () {
    try {
      var seq = app.project && app.project.activeSequence;
      if (!seq) return autocaptionJSONStringify({ success: false, message: "No active sequence" });

      return autocaptionJSONStringify({
        success: true,
        projectPath: app.project.path ? String(app.project.path) : "",
        sequenceId: seq.sequenceID !== undefined ? String(seq.sequenceID) : "",
        sequenceName: seq.name ? String(seq.name) : "",
        range: autocaptionGetSequenceRangeInfo(seq)
      });
    } catch (e) {
      return autocaptionJSONStringify({ success: false, message: "Exception: " + e.toString() });
    }
  },

  exportSequenceAudio: function (expectedSequenceId, expectedProjectPath, outputPath, presetPath, useInOutRange, exportId, markerPath) {
    var debugSteps = [];
    debugSteps.push("Starting exportSequenceAudio");

    try {
      var seq = app.project.activeSequence;
      if (!seq) return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outputPath, { success: false, message: "No active sequence" });

      var actualSequenceId = seq.sequenceID !== undefined ? String(seq.sequenceID) : "";
      if (!expectedSequenceId || actualSequenceId !== String(expectedSequenceId)) {
        return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outputPath, { success: false, message: "Active sequence changed. Please retry." });
      }
      if (expectedProjectPath && autocaptionNormalizeProjectPath(app.project.path) !== autocaptionNormalizeProjectPath(expectedProjectPath)) {
        return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outputPath, { success: false, message: "Premiere project changed. Please retry." });
      }

      var sequenceRange = autocaptionGetSequenceRangeInfo(seq);
      var useRange = useInOutRange === true || String(useInOutRange) === "true";
      var usedInOutRange = useRange && sequenceRange.hasInOut;
      var rangeInfo = {
        timelineInPointSeconds: usedInOutRange ? sequenceRange.inPointSeconds : 0,
        timelineDurationSeconds: usedInOutRange ? sequenceRange.durationSeconds : sequenceRange.fullDurationSeconds,
        usedInOutRange: usedInOutRange
      };
      var workAreaType = usedInOutRange ? 1 : 0;
      // ExtendScript File decodes %xx; encode so literal "%" in panel paths survives.
      var outFile = new File(encodeURI(String(outputPath)));
      var outFsName = outFile.fsName;

      var presetFile = new File(encodeURI(String(presetPath)));
      if (!presetFile.exists) {
        return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outFsName, { success: false, message: "Audio export preset not found" });
      }
      var presetFsName = presetFile.fsName;

      if (!outFile.parent.exists) outFile.parent.create();
      if (outFile.exists) outFile.remove();

      debugSteps.push("Out: " + outFsName);
      debugSteps.push("Preset: " + presetFsName);
      debugSteps.push("Work area type: " + workAreaType);

      if (typeof seq.exportAsMediaDirect !== "function") {
        return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outFsName, { success: false, message: "Premiere direct export API unavailable", debug: debugSteps });
      }

      debugSteps.push("Using Premiere exportAsMediaDirect");
      var resultData;
      try {
        var directResult = seq.exportAsMediaDirect(outFsName, presetFsName, workAreaType);
        if (directResult) {
          resultData = {
            success: true,
            message: "Premiere direct export completed",
            exportMode: "premiere-direct",
            debug: debugSteps,
            timelineDurationSeconds: rangeInfo.timelineDurationSeconds,
            timelineInPointSeconds: rangeInfo.timelineInPointSeconds,
            usedInOutRange: rangeInfo.usedInOutRange
          };
        } else {
          debugSteps.push("Premiere direct export returned false");
          resultData = { success: false, message: "Export failed", debug: debugSteps };
        }
      } catch (directErr) {
        debugSteps.push("Premiere direct export error: " + directErr.toString());
        resultData = { success: false, message: "Export failed", debug: debugSteps };
      }

      return autocaptionFinishAudioExport(markerPath, exportId, actualSequenceId, outFsName, resultData);
    } catch (e) {
      return autocaptionFinishAudioExport(markerPath, exportId, expectedSequenceId, outputPath, { success: false, message: "Exception: " + e.toString(), debug: debugSteps });
    }
  },

  importSrtToTimeline: function (srtPath, keepInBin, startTimeSeconds, expectedSequenceId, expectedProjectPath) {
    var debugLog = [];
    try {
      var seq = app.project.activeSequence;
      if (!seq) return autocaptionJSONStringify({ success: false, message: "No active sequence", debug: debugLog });

      if (!expectedSequenceId || String(seq.sequenceID || "") !== String(expectedSequenceId)) {
        return autocaptionJSONStringify({ success: false, message: "Active sequence changed. SRT was not imported.", debug: debugLog });
      }
      if (expectedProjectPath && autocaptionNormalizeProjectPath(app.project.path) !== autocaptionNormalizeProjectPath(expectedProjectPath)) {
        return autocaptionJSONStringify({ success: false, message: "Premiere project changed. SRT was not imported.", debug: debugLog });
      }

      var srtFile = new File(encodeURI(String(srtPath)));
      if (!srtFile.exists) return autocaptionJSONStringify({ success: false, message: "SRT file not found at " + srtFile.fsName, debug: debugLog });

      var rootItem = app.project.rootItem;
      var importTarget = rootItem;
      keepInBin = !!keepInBin;
      startTimeSeconds = Math.max(0, parseFloat(startTimeSeconds) || 0);

      if (keepInBin) {
        var autoCaptionBin = null;
        for (var i = 0; i < rootItem.children.numItems; i++) {
          var child = rootItem.children[i];
          if (child.name === "SubtitlePilot" && child.type === 2) {
            autoCaptionBin = child;
            break;
          }
        }
        if (!autoCaptionBin) autoCaptionBin = rootItem.createBin("SubtitlePilot");
        importTarget = autoCaptionBin;
      } else {
        importTarget = rootItem.createBin("SubtitlePilot Temp " + new Date().getTime());
      }
      if (!importTarget) return autocaptionJSONStringify({ success: false, message: "Could not create SRT import bin" });


      var existingTargetItems = [];
      for (var beforeIndex = 0; beforeIndex < importTarget.children.numItems; beforeIndex++) {
        existingTargetItems.push(importTarget.children[beforeIndex]);
      }

      var importResult = app.project.importFiles([srtFile.fsName], true, importTarget, false);
      if (!importResult) {
        if (!keepInBin) try { importTarget.deleteBin(); } catch (cleanupErr) {}
        return autocaptionJSONStringify({ success: false, message: "importFiles returned false", debug: debugLog });
      }

      var importedItem = null;
      var searchName = srtFile.name;
      try {
        searchName = decodeURI(srtFile.name);
      } catch (decodeErr) {
        debugLog.push("Filename decode skipped: " + decodeErr.toString());
      }
      var searchNameNoExt = searchName.replace(/\.srt$/i, "");
      for (var j = importTarget.children.numItems - 1; j >= 0; j--) {
        var item = importTarget.children[j];
        if (item.name === searchName || item.name === searchNameNoExt) {
          var wasAlreadyPresent = false;
          for (var existingIndex = 0; existingIndex < existingTargetItems.length; existingIndex++) {
            if (existingTargetItems[existingIndex] === item) {
              wasAlreadyPresent = true;
              break;
            }
          }
          if (!wasAlreadyPresent) {
            importedItem = item;
            break;
          }
        }
      }

      if (!importedItem) {
        var binItems = [];
        for (var b = 0; b < importTarget.children.numItems; b++) binItems.push(importTarget.children[b].name);
        if (!keepInBin) try { importTarget.deleteBin(); } catch (cleanupErr) {}
        return autocaptionJSONStringify({ success: false, message: "Imported item not found. Items in target: [" + binItems.join(", ") + "]", debug: debugLog });
      }

      if (typeof seq.createCaptionTrack === "function") {
        try {
          var result = seq.createCaptionTrack(importedItem, startTimeSeconds);
          if (result) {
            var cleanupResult = "kept";
            if (!keepInBin) {
              try {
                // deleteBin's return value differs between Premiere versions, so check the project itself.
                var tempBinId = importTarget.nodeId;
                importTarget.deleteBin();
                var binRemains = false;
                for (var rootIndex = 0; rootIndex < rootItem.children.numItems; rootIndex++) {
                  if (rootItem.children[rootIndex].nodeId === tempBinId) binRemains = true;
                }
                cleanupResult = binRemains ? "failed" : "removed";
              } catch (cleanupErr) {
                cleanupResult = "failed: " + cleanupErr.toString();
              }
            }
            return autocaptionJSONStringify({ success: true, mode: "track", cleanupResult: cleanupResult });
          }
          debugLog.push("createCaptionTrack returned false");
        } catch (trackErr) {
          debugLog.push("createCaptionTrack failed: " + trackErr.toString());
        }
      } else {
        debugLog.push("createCaptionTrack not supported");
      }

      return autocaptionJSONStringify({ success: true, mode: "bin", message: "SRT imported to project bin", debug: debugLog });
    } catch (e) {
      return autocaptionJSONStringify({ success: false, message: "Exception: " + e.toString(), debug: debugLog });
    }
  }
};
