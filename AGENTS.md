# SubtitlePilot agent instructions

## Scope

- These rules apply repository-wide. MUST and MUST NOT mark requirements. SHOULD marks a default. IF a condition holds, THEN apply its rule.
- Follow higher-priority instructions first. A current explicit user request overrides repository defaults and historical preferences. Preserve existing behavior unless the requested change explicitly replaces it.
- MUST keep the root `AGENTS.md` local. Never stage, force-add, or commit it.
- SHOULD use English for agent instructions, UI text, README, and changelog entries. Follow the user's requested language for replies.
- MUST obtain explicit authorization for the current merge, push, branch deletion, or release. Prior chats are not authorization.

## Runtime boundaries

Target: Adobe Premiere Pro 22+ on Windows x64, CEP 11, embedded CEF with Node mixed context. Run whisper.cpp locally. No HTTP server, bundler, or `npm install` step is required.

- For production changes, MUST edit source under `plugin/`, not temporary mockups. Only `plugin/` ships in the extension.
- MUST NOT hand-edit or commit generated packages, downloaded runtimes, or partial downloads (`dist/`, `plugin/bin/`, `runtime.zip`, `*.part`). Change the setup or build scripts instead.
- MUST NOT overwrite or delete local skills (`.agents/skills/`), user inputs (`.orca/drops/`), or existing assets and mockups unless explicitly requested.

| Change | Start here (relative to `plugin/`) |
| --- | --- |
| Host compatibility, entry points, panel dimensions, CEF flags | `CSXS/manifest.xml` |
| Panel markup and layout | `client/index.html`, `client/css/style.css` |
| Panel state, progress, cancellation, job orchestration | `client/js/main.js` |
| CEP bridge and Premiere operations | `client/js/CSInterface.js`, `host/jsx/premiere.jsx` |
| Panel-to-Node API | `lib/api.js` (`DirectAPI`, CommonJS) |
| Whisper process and device selection | `lib/transcribe.js`, `lib/gpu-detect.js` |
| Word timestamps, VAD time mapping, WAV analysis, caption formatting | `lib/whisper-timing.js`, `lib/audio-levels.js`, `lib/srt.js` |
| Settings, model storage, downloads | `lib/api.js`, `lib/paths.js`, `lib/model-storage.js`, `lib/downloader.js`, `lib/utils.js` |

Use ES3-compatible ExtendScript in `plugin/host/jsx/premiere.jsx`. Do not use Node APIs there. When changing an `evalScript` contract, check both the JSX handler and its callers in `main.js` for argument escaping, result serialization, errors, and timeouts.

## Preserve these behaviors

### Export and import

1. Capture the active sequence identity and the requested range (full sequence or In/Out).
2. Export 48 kHz mono WAV using `plugin/client/assets/AudioWav.epr`. If the user cancels during export, wait for Premiere to finish before deleting temporary files.
3. Transcribe locally and generate SRT. Verify the target sequence before import. Apply the range offset exactly once.
4. Preserve the confirmation prompt before adding a duplicate caption track.
5. IF `Keep SRT file` is enabled or timeline import fails, THEN save the SRT at `<project-folder>/SubtitlePilot/<SequenceName>_N.srt`. Increment `N` instead of overwriting an existing file. A bin-only import is not a timeline success.
6. IF recovery to the project folder fails, THEN MUST preserve the temporary SRT, keep the `Show temporary SRT (7 days)` action visible, and state that retention is **up to** seven days. Never report the file as saved in the project folder.

### Timing and model storage

- For timing changes, compare the same speech with and without background music or effects. Preserve pauses before speech and the ends of spoken words. Keep captions ordered, non-overlapping, and within the selected range. Do not add fixed padding to every caption or tune thresholds to one recording.
- Preserve checksum verification, model locks, and recovery after failed downloads or moves. Never delete user models to run tests.

### Panel UI

- For a layout redesign, show visual alternatives before implementation. Match Premiere themes and spacing. Use CSS supported by the target CEF version.
- Keep sequence names on one line. Truncate overflow with an ellipsis.
- Check 280×400 and 350×600 px panels. Test widths on both sides of each breakpoint: 319/320 and 399/400 px.
- Check long sequence names, In/Out and Keep SRT controls, Settings, keyboard focus, progress, errors, and primary action visibility while scrolling.

## Verification

- IF only documentation or agent instructions changed, THEN check referenced paths and commands against the repository. Skip Node tests and ZXP builds.
- Before running Node checks, MUST run `node --version` from the repository root. IF Node is unavailable, THEN report which checks are blocked. Static inspection does not count as a passing test.
- For code changes, run the relevant targeted tests below from the repository root. Combine overlapping file lists without running a file twice. Run the full regression command instead only when explicitly requested or when no narrower selection covers the change.

| Change | Command |
| --- | --- |
| Panel or preferences | `node --test test/panel.test.js test/settings.test.js` |
| Export or import | `node --test test/premiere-range.test.js test/caption-import.test.js test/panel.test.js` |
| Timing or formatting | `node --test test/whisper-timing.test.js test/audio-levels.test.js test/srt.test.js` |
| Transcription or timing integration, including VAD and missing word JSON | `node --test test/model-storage.test.js test/whisper-timing.test.js test/audio-levels.test.js test/srt.test.js` |
| Models or runtime | `node --test test/model-storage.test.js test/settings.test.js && node test/self-check.js` |
| Full regression (Bash) | `node --test test/*.test.js && node test/self-check.js` |

IF a change affects the host bridge, audio export, or caption import, THEN verify export and import in Premiere on Windows for both full-sequence and In/Out ranges when available. Node tests do not launch Premiere. MUST report commands, results, and any skipped or blocked checks.

## Packaging and versioning

- Windows: `setup.bat` installs the runtime into `plugin/bin/`. Run `build-zxp.bat` for a local ZXP.
- Linux ARM64: `./setup.sh` stages the runtime under `dist/`. `./build-zxp.sh` uses Docker, emulation, and Wine to sign a Windows x64 ZXP.
- CI: preserve Jakarta time in ZXP filenames in `.github/workflows/bundle-zxp.yml`. Distinguish the signed `.zxp` from the GitHub Actions artifact ZIP. `compression-level: 0` disables compression, not ZIP wrapping.
- When asked to bump the version, review changes since the previous release. Update `ExtensionBundleVersion` and `ExtensionList/Extension/@Version` in `plugin/CSXS/manifest.xml`, `header-version` in `plugin/client/index.html`, and the status version in `plugin/lib/api.js`. Do not change the manifest schema version. Separate `Plugin` and `Repository` changes in `CHANGELOG.md`.
