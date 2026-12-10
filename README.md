<p align="center">
  <img src="./assets/logo.svg" width="96" alt="">
</p>

<h1 align="center">SubtitlePilot</h1>

<p align="center">
  <strong>Turn spoken audio into captions without leaving Premiere Pro.</strong><br>
  SubtitlePilot runs whisper.cpp on your computer. Your audio stays on your machine.
</p>

<p align="center">
  <a href="#compatibility">Compatibility</a> ·
  <a href="#install-on-windows">Install</a> ·
  <a href="#create-your-first-captions">Create captions</a> ·
  <a href="#find-your-srt-file">Find your SRT</a> ·
  <a href="#choose-a-whisper-model">Choose a model</a> ·
  <a href="#troubleshooting">Get help</a>
</p>

<p align="center">
  <img src="./assets/preview.png" width="388" alt="SubtitlePilot panel with model and language selectors, subtitle formatting controls, and a Transcribe Sequence button">
</p>

## Compatibility

- **Operating system:** Windows on an Intel or AMD 64-bit processor (x64). The included installer doesn’t target Windows on ARM, macOS, or Linux.
- **Premiere Pro:** Version 2022 or later, with support for CEP 11 or newer. SubtitlePilot is a CEP extension, not a UXP plugin.
- **Graphics:** A dedicated GPU isn’t required. For faster transcription on an NVIDIA GPU, use a driver that supports CUDA 12.4.

The ZXP includes the Whisper runtime. An internet connection is still needed to download a Whisper model before you can transcribe offline.

## Install on Windows

1. **Download SubtitlePilot.** Open [GitHub Releases](https://github.com/mtianms/SubtitlePilot/releases), choose a release, and download the `SubtitlePilot-<version>-win-x64.zxp` file under **Assets**. Do not download the **Source code** ZIP for this method.
2. **Install a ZXP installer.** Download and install the Windows version of [aescripts ZXP/UXP Installer](https://aescripts.com/learn/zxp-installer/).
3. **Install the package.** Close Premiere Pro if it’s open. Launch ZXP/UXP Installer, choose **File → Open**, and select the downloaded `.zxp`. Follow the prompts and wait for the installation to finish. Don’t unzip the `.zxp` itself.
4. **Open SubtitlePilot.** Launch Premiere Pro and go to **Window → Extensions → SubtitlePilot**.

The ZXP already includes the Whisper runtime, so you don’t need to run `setup.bat` or copy plugin files. When you first use the panel, [download a Whisper model](#create-your-first-captions) before transcribing.

## Create your first captions

1. **Save your Premiere project** and open the sequence you want to caption. Check that its name appears at the top of the SubtitlePilot panel.
2. **Start with Base and Auto Detect.** If the panel shows **Download Base**, click it and wait for the model to finish downloading.
3. Click **Transcribe Sequence**. SubtitlePilot exports the audio, transcribes it on your computer, and tries to add a caption track to your timeline.
4. **Review the captions in Premiere**, especially names, timing, and the last line. SubtitlePilot removes common closing phrases such as “Thanks for watching” when they’re the final caption, even if they were spoken. Add them back if needed.

| If you want to… | Use this control |
| --- | --- |
| Caption just one part of the sequence | Set In and Out points in Premiere, then turn on **Use In/Out**. Leave it off to caption the whole sequence. |
| Set the spoken language yourself | Change **Language** from **Auto Detect** to the language spoken in the clip. |
| Change how the captions read | Open **Subtitle Format**. Leave **Words/line** on **Auto** for automatic wrapping, or choose a word limit. You can also adjust punctuation and sentence capitalization. |
| Help Whisper recognize names or jargon | Enter a short list in **Vocabulary**, up to 400 characters. |
| Keep a separate subtitle file | Check **Keep SRT file** before you start. |

The status above the main button shows progress or tells you what went wrong. You can select **Cancel**; if Premiere is still exporting audio, the panel waits for the export to finish before cleaning up.

## Find your SRT file

With **Keep SRT file** enabled, open the `SubtitlePilot` folder next to your saved `.prproj` file:

```text
<Project Folder>\SubtitlePilot\<SequenceName>_1.srt
```

New exports use the next available number instead of overwriting existing files. If you transcribe the same sequence again during the same panel session, or if it already has a saved SRT, SubtitlePilot asks before adding another caption track.

> [!TIP]
> **No captions on the timeline?** If automatic import fails, SubtitlePilot saves the SRT in the project’s `SubtitlePilot` folder even when **Keep SRT file** is off. In Premiere, use **File → Import** to open the SRT, then drag it from the **Project** panel to the timeline. Check that the captions line up with the audio.

## Choose a Whisper model

**Base** is the default and a good place to start. Try **Small** if Base misses too many words, or **Tiny** if speed matters more than accuracy.

| Model | Download size | When to try it |
| --- | ---: | --- |
| Tiny | 75 MB | Fast draft on a slower computer |
| Base | 142 MB | Everyday editing |
| Small | 466 MB | Better accuracy without a large download |
| Medium | 1.5 GB | When accuracy matters more than speed |
| Large | 3 GB | When you can spare more time and memory |

Models download from Hugging Face when you choose **Download**. The panel doesn’t download them automatically. Once your model is ready, you can transcribe offline.

Models are stored in `%APPDATA%\SubtitlePilot\models` by default. To free space, open the gear icon and go to **Storage Management**. To move completed downloads to another drive, use **Settings → Models Location → Change Location…**. If that drive is disconnected when the panel opens, SubtitlePilot warns you and uses the default folder.

## Troubleshooting

| What you see | What to try |
| --- | --- |
| The ZXP installer reports an error | Make sure you opened the `.zxp` from the release’s **Assets**, not the source ZIP. Try downloading it again if it won’t unpack, or check the [installer FAQ](https://aescripts.com/faq/article/view/faq/zxp-installer-faq) for the exact error. |
| SubtitlePilot isn’t in the Extensions menu | Confirm the installer finished successfully, fully restart Premiere, and check **Window → Extensions** again. Make sure your Premiere version supports [CEP extensions](#compatibility). |
| **No active sequence** or a bridge error | Open the sequence in the Timeline and click inside it. If the bridge error persists, close Premiere and reinstall the ZXP. |
| **Whisper binary not found** | Reinstall the ZXP from [GitHub Releases](https://github.com/mtianms/SubtitlePilot/releases). If you installed from source, follow the [manual setup](#development) instead. |
| The model won’t download | Check your connection and choose **Download** again. Interrupted downloads can resume; **Cancel** discards the partial file. |
| The GPU isn’t detected | Update your NVIDIA driver or select CPU under **Settings → Manual Device Selection**. If the GPU runs out of memory, SubtitlePilot tries once more on the CPU. |
| **Model storage is busy** | Wait for the download, transcription, or model operation in another panel to finish, then try again. |
| The panel reports an error you can’t identify | Open **Settings → Diagnostics** to check the installation, or **System Logs** to see what failed. |

> [!WARNING]
> If Premiere stops importing **all media** after a transcription, don’t start another run. Save your project if you can, restart Premiere, and try importing a file without using SubtitlePilot. A timeout in the panel doesn’t stop a script still running in Premiere.

<details>
<summary>Temporary files and crash recovery</summary>

- When **Keep SRT file** is off and the import succeeds, the SRT stays in `%APPDATA%\SubtitlePilot\temp` for up to seven days so Premiere can relink it if needed.
- If the panel times out while waiting for Premiere to export audio, it leaves the WAV in `temp` rather than deleting a file Premiere may still be writing. WAV exports older than 24 hours are cleaned up when the panel starts.
- If a crash leaves an `.srt.lock` or `settings.json.lock` file behind, close all SubtitlePilot panels and Premiere and make sure Whisper has stopped before removing the stale lock. Don’t delete an `.srt` file. Stale locks for model storage are cleared automatically when their owning process is no longer running.

</details>

## Development

<details>
<summary>Install manually from source without a ZXP</summary>

1. Run [setup.bat](setup.bat) from the repository root to download the Whisper runtime.
2. Copy the contents of `plugin` into `%APPDATA%\Adobe\CEP\extensions\com.mtianms.subtitlepilot`. Make sure `CSXS\manifest.xml` is directly inside that extension folder.
3. For the unsigned source install, enable `PlayerDebugMode` for your version of CEP. For example, run this in Command Prompt for CEP 11; replace `11` with your installed CEP major version if it differs:

   ```bat
   reg add HKCU\Software\Adobe\CSXS.11 /v PlayerDebugMode /t REG_SZ /d 1 /f
   ```

   This allows unsigned CEP extensions to load. Only enable it if you trust the unsigned extensions you’ve installed.

4. Restart Premiere and open **Window → Extensions → SubtitlePilot**.

</details>

### Build the ZXP on GitHub

In the GitHub repository, open **Actions → Bundle ZXP → Run workflow**. When the run completes, download **SubtitlePilot-ZXP-win-x64** under **Artifacts** and extract the `.zxp` from the ZIP. The artifact is available for seven days. Each build uses a new self-signed certificate; no repository secrets are required.

<details>
<summary>Project layout, runtime, and checks</summary>

| Path | Purpose |
| --- | --- |
| [`plugin/CSXS/manifest.xml`](plugin/CSXS/manifest.xml) | CEP extension manifest |
| [`plugin/client/`](plugin/client/) | Panel UI and the WAV export preset |
| [`plugin/host/jsx/premiere.jsx`](plugin/host/jsx/premiere.jsx) | Bridge for Premiere sequence, export, and import operations |
| [`plugin/lib/`](plugin/lib/) | Local Whisper runner, model management, and SRT formatting |
| [`test/`](test/) | Regression tests and runtime self-check |

`setup.bat` checks the archive checksum before installing whisper.cpp v1.9.5 ([build b5454](https://github.com/ggml-org/whisper.cpp/releases/tag/b5454), Windows x64 with CUDA 12.4) in `plugin/bin/`. A runtime update replaces that directory but keeps downloaded models. The panel exports a 48 kHz mono WAV and calls the Whisper CLI directly through Node.js; it doesn’t run an HTTP server.

From the repository root, run the checks in Command Prompt with Node.js installed:

```bat
node --test test/srt.test.js test/panel.test.js test/settings.test.js ^
  test/caption-import.test.js test/model-storage.test.js ^
  test/premiere-range.test.js test/audio-levels.test.js
node test\self-check.js
```

The automated tests don’t run Premiere Pro. Check actual audio export and caption import in the host when changing either workflow.

</details>
