<p align="center">
  <img src="./assets/logo.svg" width="96" alt="">
<h1 align="center">SubtitlePilot</h1>
</p>
<p align="center">
  <strong>Turn spoken audio into captions without leaving Premiere Pro.</strong><br>
  SubtitlePilot runs whisper.cpp on your computer, so your audio never leaves your machine.
</p>

<p align="center">
  <a href="#compatibility">Compatibility</a> ·
  <a href="#install">Install</a> ·
  <a href="#create-your-first-captions">Create captions</a> ·
  <a href="#find-your-srt-file">Find your SRT</a> ·
  <a href="#choose-a-whisper-model">Choose a model</a> ·
  <a href="#troubleshooting">Get help</a>
</p>

<p align="center">
  <img src="./assets/preview.png" width="300" alt="SubtitlePilot panel with model and language selectors, subtitle formatting controls, and a Transcribe Sequence button">
</p>

## Compatibility

- **Operating system:** Windows on an Intel or AMD 64-bit processor (x64). The installer does not support Windows on ARM, macOS, or Linux.
- **Premiere Pro:** Version 2022 or later with support for CEP 11 or newer. SubtitlePilot is a CEP extension, not a UXP plugin.
- **Graphics:** A dedicated GPU is not required. For faster transcription on an NVIDIA GPU, use a driver that supports CUDA 12.4.

The ZXP package bundles Whisper and [Silero VAD](https://github.com/snakers4/silero-vad). Speech detection runs locally before transcription to reduce invented captions during silence, music, and background noise. It can miss short or quiet speech. You still need an internet connection once to download a Whisper model before transcribing offline.

## Install

1. Open [GitHub Releases](https://github.com/mtianms/SubtitlePilot/releases), pick a release, and download `SubtitlePilot-<version>-win-x64.zxp` under Assets (skip the Source code ZIP).
2. Download and install the Windows version of [aescripts ZXP/UXP Installer](https://aescripts.com/learn/zxp-installer/).
3. Close Premiere Pro if it is open. Launch ZXP/UXP Installer, go to **File → Open**, and select the `.zxp` file without unzipping it. Follow the prompts until installation finishes.
4. Open Premiere Pro and go to **Window → Extensions → SubtitlePilot**.

Because the ZXP already includes the Whisper runtime, you do not need to run `setup.bat` or copy plugin files. When you open the panel for the first time, [download a Whisper model](#create-your-first-captions) before transcribing.

## Create your first captions

1. Save your Premiere project and open the sequence you want to caption. Confirm that the sequence name appears at the top of the SubtitlePilot panel.
2. Leave the model on Base and Language on Auto Detect. If the panel shows **Download Base**, click it and wait for the download to finish.
3. Click **Transcribe Sequence**. SubtitlePilot exports the audio, transcribes it locally, and adds a caption track to your timeline.
4. Review the captions in Premiere, checking names, timing, and the final line. SubtitlePilot strips common closing phrases like “Thanks for watching” when they appear as the last caption, even if spoken, so add them back if needed.

| If you want to… | Use this control |
| --- | --- |
| Caption just one part of the sequence | Set In and Out points in Premiere, then turn on **Use In/Out**. Leave it off to caption the whole sequence. |
| Set the spoken language yourself | Change **Language** from **Auto Detect** to the language spoken in the clip. |
| Change how the captions read | Open **Subtitle format**. Leave **Words/line** on **Auto** for automatic wrapping, or choose a word limit. You can also adjust punctuation and sentence capitalization. |
| Keep names and jargon consistent | Enter preferred spellings in **Vocabulary**, one per line or separated by commas (400 characters total). `After Effects` guides Whisper and corrects variants like `after-effects` offline. To fix a different phrase, add a rule on its own line: `after effect => After Effects`. |
| Keep a separate subtitle file | Check **Keep SRT file** before you start. |

The status line above the main button tracks progress or reports errors. You can click **Cancel** at any point; if Premiere is still exporting audio, the panel waits for the export to finish before cleaning up.

## Find your SRT file

With **Keep SRT file** checked, open the `SubtitlePilot` folder next to your saved `.prproj` file:

```text
<Project Folder>\SubtitlePilot\<SequenceName>_1.srt
```

New exports increment the trailing number instead of overwriting existing files. If you transcribe the same sequence again in the same panel session, or if a saved SRT already exists for it, SubtitlePilot asks before adding another caption track.

> [!TIP]
> **No captions on the timeline?** If automatic import fails, SubtitlePilot still saves the SRT in the project’s `SubtitlePilot` folder even when **Keep SRT file** is off. In Premiere, choose **File → Import** to open the SRT, then drag it from the Project panel onto your timeline and verify that it lines up with the audio.

## Choose a Whisper model

Base is the default and handles most editing work. Switch to Small if Base misses too many words, or Tiny if speed matters more than accuracy.

| Model | Download size | When to try it |
| --- | ---: | --- |
| Tiny | 75 MB | Fast draft on a slower computer |
| Base | 142 MB | Everyday editing |
| Small | 466 MB | Better accuracy without a large download |
| Medium | 1.5 GB | When accuracy matters more than speed |
| Large | 3 GB | When you can spare more time and memory |

Clicking **Download** fetches the model from Hugging Face; the panel never downloads models in the background. Once a model finishes downloading, you can transcribe offline.

Models live in `%APPDATA%\SubtitlePilot\models` by default. To free disk space, click the gear icon and go to **Model storage**. To move downloaded models to another drive, go to **Settings → Model storage → Models Location → Change Location…**. If that drive is disconnected when the panel opens, SubtitlePilot warns you and uses the default folder.

## Troubleshooting

| What you see | What to try |
| --- | --- |
| The ZXP installer reports an error | Make sure you opened the `.zxp` from the release’s Assets, not the source ZIP. Try downloading it again if it won’t unpack, or check the [installer FAQ](https://aescripts.com/faq/article/view/faq/zxp-installer-faq) for the exact error. |
| SubtitlePilot isn’t in the Extensions menu | Confirm the installer finished successfully, fully restart Premiere, and check **Window → Extensions** again. Make sure your Premiere version supports [CEP extensions](#compatibility). |
| **No active sequence** or a bridge error | Open the sequence in the Timeline and click inside it. If the bridge error persists, close Premiere and reinstall the ZXP. |
| **Whisper binary not found** | Reinstall the ZXP from [GitHub Releases](https://github.com/mtianms/SubtitlePilot/releases). If you installed from source, follow the [manual setup](#development) instead. |
| The model won’t download | Check your connection and choose **Download** again. Interrupted downloads can resume; **Cancel** discards the partial file. |
| The GPU isn’t detected | Update your NVIDIA driver or select CPU under **Settings → Manual Device Selection**. If the GPU runs out of memory, SubtitlePilot tries once more on the CPU. |
| **Model storage is busy** | Wait for the download, transcription, or model operation in another panel to finish, then try again. |
| The panel reports an error you can’t identify | Go to **Settings → Diagnostics** to check the installation, or use **Copy log** under **System logs** to copy the visible entries. Review them for local paths before sharing. |

> [!WARNING]
> If Premiere stops importing all media after a transcription, do not start another run. Save your project if you can, restart Premiere, and try importing a file without SubtitlePilot. Timing out in the panel does not stop an ExtendScript job still running inside Premiere.

<details>
<summary>Temporary files and crash recovery</summary>

- When **Keep SRT file** is off and import succeeds, the SRT remains in `%APPDATA%\SubtitlePilot\temp` for up to seven days so Premiere can relink it if needed.
- If the panel times out while waiting for Premiere to export audio, it leaves the WAV file in `temp` rather than deleting a file Premiere may still be writing. WAV exports older than 24 hours are removed when the panel starts.
- If a crash leaves an `.srt.lock` or `settings.json.lock` file behind, close all SubtitlePilot panels and Premiere and verify that Whisper has stopped before deleting the stale lock. Do not delete `.srt` files. Stale locks for model storage clear automatically once their owning process exits.

</details>

## Development

<details>
<summary>Install manually from source without a ZXP</summary>

1. Run [setup.bat](setup.bat) from the repository root to install Whisper and the checksum-verified Silero detector. Run it again when upgrading an existing checkout.
2. Copy the contents of `plugin` into `%APPDATA%\Adobe\CEP\extensions\com.mtianms.subtitlepilot`, keeping `CSXS\manifest.xml` directly inside that folder.
3. For an unsigned source install, enable `PlayerDebugMode` for your CEP major version. For CEP 11, run this in Command Prompt (replace `11` if your CEP version differs):

   ```bat
   reg add HKCU\Software\Adobe\CSXS.11 /v PlayerDebugMode /t REG_SZ /d 1 /f
   ```

   Only enable this if you trust the unsigned extensions on your machine.

4. Restart Premiere and open **Window → Extensions → SubtitlePilot**.

</details>

### Build the ZXP on GitHub

In the GitHub repository, go to **Actions → Bundle ZXP → Run workflow**. When the run finishes, download **SubtitlePilot-ZXP-win-x64** under Artifacts and extract the `.zxp` from the ZIP. Artifacts expire after seven days. Each build signs the package with a fresh self-signed certificate and requires no repository secrets.

For local testing on Windows, run `build-zxp.bat` from Command Prompt (or double-click it in Explorer). It requires Git and internet access. The builder shows each step, prints the verified package path in `dist\`, and waits for a key before closing. The local package is self-signed; use the workflow above for distribution builds with a signed timestamp and bundled runtime licenses.

### Build a Windows x64 ZXP locally from Linux ARM64

On Ubuntu, install the tools with `sudo apt install curl unzip git python3 docker.io qemu-user-static binfmt-support`. Docker must be running and accessible through your account or `sudo`.

- `./setup.sh` downloads and verifies the pinned Windows x64 CUDA runtime and Silero detector under `dist/`.
- `./build-zxp.sh` packages the current checkout, including uncommitted plugin changes. It runs Adobe's Windows signer locally in an emulated Wine container, verifies the signature, and writes a self-signed build to `dist/`. It does not need GitHub authentication or run GitHub Actions.

The output targets Premiere Pro on Windows x64, not Linux. The Windows `.bat` scripts are unchanged.

<details>
<summary>Project layout, runtime, and checks</summary>

| Path | Purpose |
| --- | --- |
| [`plugin/CSXS/manifest.xml`](plugin/CSXS/manifest.xml) | CEP extension manifest |
| [`plugin/client/`](plugin/client/) | Panel UI and the WAV export preset |
| [`plugin/host/jsx/premiere.jsx`](plugin/host/jsx/premiere.jsx) | Bridge for Premiere sequence, export, and import operations |
| [`plugin/lib/`](plugin/lib/) | Local Whisper runner, model management, and SRT formatting |
| [`test/`](test/) | Regression tests and runtime self-check |

`setup.bat` verifies the archive checksum before installing whisper.cpp v1.9.5 ([build b5454](https://github.com/ggml-org/whisper.cpp/releases/tag/b5454), Windows x64 with CUDA 12.4) into `plugin/bin/`. A runtime update replaces that directory while keeping downloaded models. The panel exports a 48 kHz mono WAV and invokes the Whisper CLI directly through Node.js without running an HTTP server.

From the repository root, run the test suite in Command Prompt with Node.js installed:

```bat
node --test test/srt.test.js test/panel.test.js test/settings.test.js ^
  test/caption-import.test.js test/model-storage.test.js ^
  test/premiere-range.test.js test/audio-levels.test.js
node test\self-check.js
```

The automated tests do not launch Premiere Pro, so test audio export and caption import inside Premiere whenever you change either workflow.

</details>
