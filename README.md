# SubtitlePilot

Panel Adobe Premiere Pro untuk membuat subtitle otomatis dari sequence aktif memakai Whisper.cpp lokal.

SubtitlePilot mengekspor audio ke WAV, menjalankan Whisper.cpp tanpa server HTTP, membuat file SRT, lalu mencoba mengimpor subtitle ke timeline Premiere Pro.

## Quick Start

1. Siapkan runtime Whisper untuk development dari root project:

   ```bat
   setup.bat
   ```

2. Salin isi folder `plugin` ke folder CEP extension:

   ```text
   %APPDATA%\Adobe\CEP\extensions\com.mtianms.subtitlepilot
   ```

3. Aktifkan unsigned CEP extension bila panel belum muncul:

   ```bat
   reg add HKCU\Software\Adobe\CSXS.11 /v PlayerDebugMode /t REG_SZ /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.12 /v PlayerDebugMode /t REG_SZ /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.13 /v PlayerDebugMode /t REG_SZ /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.14 /v PlayerDebugMode /t REG_SZ /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.15 /v PlayerDebugMode /t REG_SZ /d 1 /f
   ```

4. Restart Premiere Pro.
5. Buka panel:

   ```text
   Window > Extensions > SubtitlePilot
   ```

6. Buka project dan sequence, klik `Transcribe Sequence`.

## Kebutuhan

| Kebutuhan | Catatan |
| --- | --- |
| Windows | Target utama extension |
| Adobe Premiere Pro | 2022 atau lebih baru |
| CEP runtime | Node.js enabled |
| Internet | Diperlukan saat download model pertama kali |
| NVIDIA GPU | Opsional, untuk mode CUDA |

## Fitur

- Transkripsi lokal lewat Whisper.cpp; tidak perlu server HTTP.
- Pilihan model Whisper: Tiny, Base, Small, Medium, Large.
- Deteksi bahasa otomatis atau pilih bahasa manual.
- Mode CUDA bila NVIDIA GPU dan runtime CUDA tersedia.
- Fallback CPU bila GPU tidak tersedia atau dipilih manual.
- Formatting subtitle:
  - batas kata per caption,
  - hapus tanda baca (tanda hubung dan tanda pisah antar-kata diganti spasi),
  - trim spasi,
  - kapitalisasi awal kalimat.
- Simpan file SRT opsional.
- Auto-import SRT ke timeline Premiere Pro bila API caption tersedia.
- Manajemen model: lihat ukuran model, hapus model tertentu, hapus semua model.
- Diagnostics untuk cek binary, CUDA, folder data, model, dan bridge JSX.
- Logging normal dan verbose untuk debugging.

## Cara Pakai

1. Buka project Premiere Pro.
2. Save project terlebih dahulu.
3. Buka sequence yang ingin dibuat subtitle.
4. Buka panel `SubtitlePilot`.
5. Pilih model Whisper.
6. Pilih bahasa atau biarkan `Auto Detect`.
7. Atur format subtitle bila perlu.
8. Klik `Transcribe Sequence`.
9. Jika model belum tersedia, tunggu unduhan otomatis saat startup selesai; model tambahan dapat diunduh dari dropdown.
10. Pilih `Use Sequence In/Out` bila hanya ingin memproses range In/Out yang terdeteksi.
11. Klik `Transcribe Sequence`, lalu tunggu export audio, transkripsi, dan import caption.

Output SRT disimpan di folder project Premiere:

```text
<Project Folder>\SubtitlePilot\<SequenceName>_1.srt
<Project Folder>\SubtitlePilot\<SequenceName>_2.srt
...
```

Jika `Save SRT` dimatikan, file SRT sementara dihapus setelah caption berhasil masuk ke timeline.

## Konfigurasi

### Settings panel

Buka tombol Settings di kanan atas panel.

| Pengaturan | Fungsi |
| --- | --- |
| Storage Management | Hapus model yang sudah di-download |
| Diagnostics | Cek folder, binary, CUDA, GPU, model, dan JSX bridge |
| Manual Device Selection | Paksa GPU atau CPU |
| Use Sequence In/Out | Gunakan marker In/Out sequence bila terdeteksi; jika mati, proses full sequence |
| Verbose Logging | Tampilkan log teknis detail |
| System Logs | Lihat proses dan error |

### Data user

Data user disimpan di folder aplikasi berikut:

```text
%APPDATA%\SubtitlePilot\
├─ models\        # model ggml-*.bin
├─ temp\          # file WAV sementara
├─ items\         # file pendukung Premiere
└─ settings.json  # pengaturan panel
```

### Model Whisper

| Model | Ukuran | Catatan |
| --- | ---: | --- |
| Tiny | 75 MB | Paling cepat, akurasi terbatas |
| Base | 142 MB | Seimbang untuk kecepatan dan akurasi |
| Small | 466 MB | Lebih akurat, masih cukup cepat |
| Medium | 1.5 GB | Akurat, lebih lambat |
| Large | 3 GB | Paling akurat, paling berat |

Model di-download dari Hugging Face. Pada instalasi baru, startup otomatis mengunduh model terpilih (default `Base`) dan panel baru dibuka setelah model siap; model tambahan dapat diunduh melalui dropdown. Startup hanya mengecek ukuran file; checksum penuh diverifikasi saat transkripsi dimulai. File model disimpan di `%APPDATA%\SubtitlePilot\models`.

## Runtime Whisper

`setup.bat` membuat atau memperbarui runtime di `plugin/bin/`, memakai `plugin/bin.tmp` untuk ekstraksi sementara, lalu swap ke `plugin/bin/`.

Runtime dianggap siap bila `plugin/bin/` berisi salah satu binary ini:

- `whisper-cli.exe`
- `main.exe`
- `whisper.exe`

Runtime juga wajib memiliki:

- `whisper.dll`
- `ggml.dll`
- `ggml-base.dll`
- `ggml-cpu.dll`

CUDA dianggap tersedia bila `plugin/bin/` memiliki `ggml-cuda.dll` beserta DLL CUDA pendukungnya. Jika tidak lengkap, plugin memakai mode CPU.

## Struktur Project

```text
SubtitlePilot/
├─ plugin/                    # Root extension CEP; folder ini yang disalin ke Adobe
│  ├─ CSXS/manifest.xml       # Manifest CEP extension
│  ├─ client/                 # HTML, CSS, browser/CEP JavaScript, dan asset UI
│  │  ├─ index.html
│  │  ├─ css/style.css
│  │  ├─ js/main.js
│  │  ├─ js/CSInterface.js
│  │  └─ assets/AudioWav.epr  # Preset export audio WAV
│  ├─ host/jsx/premiere.jsx   # ExtendScript bridge untuk Premiere Pro
│  ├─ lib/                    # Direct API dan runner Whisper.cpp
│  └─ bin/                    # Runtime Whisper/CUDA
├─ setup.bat                  # Setup runtime development ke plugin/bin/
├─ test/self-check.js         # Self-check ringan untuk helper inti
└─ docs/audit-fix-plan.md     # Catatan audit dan rencana perbaikan
```

## Troubleshooting

### Panel tidak muncul di Premiere Pro

- Pastikan folder extension ada di folder CEP extensions.
- Pastikan `plugin/CSXS/manifest.xml` ada.
- Aktifkan `PlayerDebugMode` Registry.
- Restart Premiere Pro.

### Status panel `Error`

- Buka Settings > Diagnostics.
- Pastikan `plugin/lib/api.js` bisa dimuat.
- Pastikan path extension tidak rusak.

### `Whisper binary not found`

- Jalankan `setup.bat` dari root project.
- Pastikan folder `plugin/bin/` berisi `whisper-cli.exe`, `main.exe`, atau `whisper.exe`.
- Pastikan DLL runtime wajib ada di `plugin/bin/`.

### GPU tidak terdeteksi

- Pastikan NVIDIA driver terpasang.
- Pastikan `nvidia-smi` bisa jalan dari Command Prompt.
- Pastikan `plugin/bin/ggml-cuda.dll` ada.
- Jika masih gagal, pakai CPU mode.

### Model download gagal

- Cek koneksi internet.
- Hapus file `.part` di `%APPDATA%\SubtitlePilot\models`.
- Coba ulang transkripsi.

### Caption tidak otomatis masuk timeline

SubtitlePilot tetap membuat file SRT. Import manual lewat Premiere Pro bila auto-import gagal.

## Development

Jalankan self-check tanpa dependency tambahan:

```bat
node test\self-check.js
```

Self-check saat ini memvalidasi helper settings, atomic write, dan ekspor fungsi deteksi GPU.

## Catatan Teknis

- Panel memakai Direct API lewat Node.js di CEP, bukan server lokal.
- Audio diekspor sebagai WAV memakai preset `plugin/client/assets/AudioWav.epr`.
- Whisper berjalan lewat `child_process.spawn` dari `plugin/lib/transcribe.js`.
- SRT diproses ulang untuk formatting, trimming durasi timeline, dan pembersihan echo caption di akhir.
- Cancel menghentikan proses transkripsi dan download aktif.

## Lisensi

Belum ada lisensi di repository ini.
