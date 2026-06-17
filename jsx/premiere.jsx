/**
 * AutoCaption - Premiere Pro ExtendScript
 * Handles direct communication with Premiere Pro API
 */

// Create global namespace for functions
$._PPP_ = {
  /**
   * Export audio from sequence with explicit output path
   * Called from main.js: exportSequenceAudio(seqName, output, presetPath)
   */
  exportSequenceAudio: function (seqName, outputPath, presetPath) {
    var debugSteps = [];
    debugSteps.push("Starting exportSequenceAudio");

    try {
      var seq = app.project.activeSequence;
      if (!seq)
        return JSON.stringify({
          success: false,
          message: "No active sequence"
        });

      function secondsFromTime(value) {
        var TICKS_PER_SECOND = 254016000000;
        if (value === undefined || value === null) return null;
        if (typeof value === "number") {
          return value > 1000000 ? value / TICKS_PER_SECOND : value;
        }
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
          return isNaN(ticks) ? null : ticks / 254016000000;
        }
        return null;
      }

      function getSequenceDurationSeconds(seq) {
        var inSeconds = null;
        var outSeconds = null;
        try {
          if (typeof seq.getInPoint === "function") {
            inSeconds = secondsFromTime(seq.getInPoint());
          }
          if (typeof seq.getOutPoint === "function") {
            outSeconds = secondsFromTime(seq.getOutPoint());
          }
        } catch (rangeErr) {
          debugSteps.push("Range read error: " + rangeErr.toString());
        }

        if (outSeconds !== null && outSeconds > 0) {
          if (inSeconds !== null && outSeconds > inSeconds) {
            return outSeconds - inSeconds;
          }
          return outSeconds;
        }

        var endSeconds = secondsFromTime(seq.end);
        if (endSeconds !== null && endSeconds > 0) return endSeconds;

        var durationSeconds = secondsFromTime(seq.duration);
        if (durationSeconds !== null && durationSeconds > 0) {
          return durationSeconds;
        }

        return null;
      }

      var timelineDurationSeconds = getSequenceDurationSeconds(seq);

      // Prepare Paths (Force Native OS Separators)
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

      // STRATEGY 1: Direct Export (PRIORITY)
      if (typeof seq.exportAsMediaDirect === "function") {
        debugSteps.push("Using exportAsMediaDirect");

        var range = 1;
        if (app.encoder && app.encoder.ENCODE_IN_TO_OUT !== undefined) {
          range = app.encoder.ENCODE_IN_TO_OUT;
        }

        try {
          seq.exportAsMediaDirect(outFsName, presetFsName, range);
        } catch (directErr) {
          debugSteps.push("Direct export error: " + directErr.toString());
        }

        // Wait loop
        for (var w = 0; w < 20; w++) {
          if (outFile.exists) {
            $.sleep(500);
            return JSON.stringify({
              success: true,
              message: "Export OK",
              debug: debugSteps,
              timelineDurationSeconds: timelineDurationSeconds
            });
          }
          $.sleep(500);
        }

        // Retry with Range 0
        if (!outFile.exists) {
          debugSteps.push("Retry with Range 0");
          try {
            seq.exportAsMediaDirect(outFsName, presetFsName, 0);
            for (var w2 = 0; w2 < 10; w2++) {
              if (outFile.exists) {
                $.sleep(500);
                return JSON.stringify({
                  success: true,
                  message: "Export OK",
                  debug: debugSteps,
                  timelineDurationSeconds: timelineDurationSeconds
                });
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

      // STRATEGY 2: AME Fallback
      if (!outFile.exists && app.encoder) {
        debugSteps.push("Trying AME fallback");
        app.encoder.launchEncoder();
        try {
          var jobID = app.encoder.encodeSequence(
            seq,
            outFsName,
            presetFsName,
            0,
            1
          );
          if (jobID) {
            app.encoder.startBatch();
            for (var k = 0; k < 40; k++) {
              if (outFile.exists) {
                $.sleep(1500);
                return JSON.stringify({
                  success: true,
                  message: "AME Export OK",
                  debug: debugSteps,
                  timelineDurationSeconds: timelineDurationSeconds
                });
              }
              $.sleep(1000);
            }
          }
        } catch (ameErr) {
          debugSteps.push("AME Error: " + ameErr.toString());
        }
      }

      return JSON.stringify({
        success: false,
        message: "Export failed",
        debug: debugSteps
      });
    } catch (e) {
      return JSON.stringify({
        success: false,
        message: "Exception: " + e.toString(),
        debug: debugSteps
      });
    }
  },
};
