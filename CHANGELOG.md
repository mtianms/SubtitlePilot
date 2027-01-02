# Changelog

## [1.4.0]

### Plugin

#### Added

- Added Auto, Short, Medium, and Long subtitle presets. Adjust words per line and the maximum number of lines, and see a summary of your settings before transcribing.

#### Changed

- Keep transcription controls visible while scrolling and improve readability in narrow panels and across Premiere themes.
- Show the active processing device, including CPU fallback, and report the exported range in the completion notice.
- Prefer natural caption breaks and give dense captions more reading time without overlapping the next caption or exceeding the selected range.

#### Fixed

- Align caption starts with detected speech after long pauses. When word timing is unavailable, align starts before splitting or merging captions.
- Use detected speech boundaries to extend caption ends so background audio alone does not keep captions on screen.
- Show how to find the temporary SRT and explain that it is kept for up to seven days when it cannot be saved next to the project after a failed import, a bin-only import, or cancellation before import.
- Keep the selected In/Out range visible when the total sequence duration is unknown, instead of showing `Full sequence 0:00`.

### Repository

#### Added

- Added support for building Windows x64 ZXP packages on Linux ARM64.

#### Changed

- Include the Jakarta build date and time in Windows ZXP filenames produced by GitHub Actions.

## [1.3.0]

### Added

- Added offline word-level timing in Smart and manual layout. Captions start at the first spoken word when reliable timing is available.

### Changed

- Split captions at pauses of 500 ms or longer instead of filling the word quota across a silence.
- Allow up to 200 ms of extra reading time after speech when there is room, without overlapping the next caption or running past the export.
- Keep word timing through Vocabulary replacements and manual text formatting when the edited words can still be matched reliably.

### Fixed

- Map word timestamps back to their original WAV positions after silence removal. If word timing cannot be validated, the affected captions keep segment-based timing.
- Bound caption ends by the shorter of the validated WAV and the selected timeline duration. For In/Out exports, SRT timestamps stay relative to the WAV; Premiere applies the In point only on import.

## [1.2.0]

### Added

- Added local Silero VAD to reduce captions invented during silence and background sound. The detector is checksum-verified during setup.
- Added per-export completion markers and progress warnings for Premiere direct audio export. The panel validates WAV structure and duration, can recover a missing callback from its matching marker, and keeps the export active until Premiere confirms completion.
- Added the application version to the panel header.

### Fixed

- Improved hallucination filtering with local VAD and near-silence checks scoped to each caption's time range.
- Preserved distinct captions that share a start time during SRT layout.
- Honored cancellation before Premiere imports captions and disabled cancellation while the host import is in progress.
- Skipped Premiere import when transcription produces no captions and linked recovered temporary SRT files, kept for up to seven days, from the result notice.
- Protected valid models when moving storage folders with conflicting filenames and surfaced partial migration warnings.
- Applied the latest language search before keyboard selection and corrected full-sequence labels for partial In/Out ranges.
- Reworked completion notices so result text has room beside the dismiss button and file actions appear below it.
