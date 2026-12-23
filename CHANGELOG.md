# Changelog

## [1.2.0] - Unreleased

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
