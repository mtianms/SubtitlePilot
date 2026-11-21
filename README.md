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
  - hapus kapitalisasi huruf pertama tiap kalimat tanpa mengubah kapitalisasi kata lain.
- Simpan file SRT opsional.
- Auto-import SRT ke timeline Premiere Pro bila API caption tersedia.
- Manajemen model: lihat ukuran model, hapus model tertentu, hapus semua model.
- Penghapusan model diblokir selama persiapan, export, transkripsi, dan import caption.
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

Nama output dipesan dengan file pendamping `<SequenceName>_<N>.srt.lock` sampai transkripsi, import, dan cleanup selesai. Context panel lain melewati nama yang sudah dipakai atau dipesan, sehingga hasil tidak saling menimpa. Setelah crash, reservasi lama tetap dilewati; hapus hanya file `.srt.lock` yang tertinggal setelah semua panel ditutup dan proses Whisper berhenti, bukan file `.srt` hasil transkripsi.

Jika `Save SRT` dimatikan, SRT diimpor ke bin sementara khusus. Setelah Premiere mengonfirmasi caption berhasil masuk timeline, plugin menghapus bin sementara beserta item SRT, lalu menghapus file SRT di disk. Jika impor gagal, timeout, atau hanya masuk bin, file tetap disimpan. Kegagalan penghapusan bin ditampilkan sebagai peringatan.

Nilai `Save SRT` diambil sekali saat import dimulai. Mengubah toggle selama import tidak mengubah keputusan penyimpanan untuk import yang sedang berjalan.

Hanya satu operasi Transcribe berjalan dalam satu panel. Setelah menekan Cancel saat persiapan, tunggu operasi lama selesai sebelum memulai ulang. Saat export, Cancel tetap tersedia tetapi menunggu respons Premiere agar WAV tidak dihapus ketika masih ditulis. Setelah Premiere mengonfirmasi export selesai, WAV yang lolos validasi langsung dipakai tanpa penantian stabilitas tambahan. Jika file belum valid atau respons bridge tidak jelas, polling tetap dibatasi 5 detik dan dapat dibatalkan.

Jika bridge export timeout sebelum Premiere mengonfirmasi penyelesaian, WAV sementara dipertahankan di folder `temp` agar tidak mengganggu export yang mungkin masih berjalan.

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

Settings dibaca ulang dari disk sebelum disimpan. Penulisan memakai `settings.json.lock` agar dua context tidak saling menimpa perubahan. Jika lock sedang dipakai, penyimpanan ditolak dan panel menampilkan error; ubah kembali pengaturan setelah penulisan lain selesai.

Jika aplikasi crash dan lock tertinggal, tutup semua panel SubtitlePilot/Premiere terlebih dahulu, lalu hapus `%APPDATA%\SubtitlePilot\settings.json.lock` sebelum membuka ulang panel. Jangan menghapus lock ketika ada panel yang masih menyimpan settings.

Operasi model memakai `%APPDATA%\SubtitlePilot\models.lock` yang berada di luar folder `models`. Verifikasi model, download, transkripsi, dan penghapusan model memegang lock yang sama antar-context. Operasi lain ditolak dengan pesan `Model storage is busy`; coba lagi setelah pemilik lock selesai. Saat cancel, lock dipertahankan sampai file download ditutup atau proses Whisper benar-benar selesai.

Lock model tidak dihapus otomatis setelah crash. Tutup semua panel SubtitlePilot/Premiere dan pastikan proses Whisper berhenti sebelum menghapus `models.lock` yang tertinggal. Jangan menghapus lock milik operasi yang masih berjalan.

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

### `Premiere bridge failed while reading the active sequence`

- Pastikan sequence aktif di panel Timeline.
- Salin versi terbaru isi folder `plugin/` ke folder CEP extension, lalu restart Premiere Pro.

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

Jika seluruh impor Premiere ikut berhenti setelah transkripsi, jangan jalankan Transcribe lagi. Simpan project jika memungkinkan, tutup dan buka ulang Premiere, lalu uji impor biasa tanpa menjalankan panel. Timeout bridge tidak membatalkan skrip Premiere yang masih berjalan. Penghapusan bin dibatasi pada bin sementara yang dibuat untuk impor tersebut; penyebab gangguan host tetap perlu dikonfirmasi di Premiere.

## Development

Jalankan regresi dan self-check tanpa dependency tambahan:

```bat
node --test test/srt.test.js test/panel.test.js test/settings.test.js test/caption-import.test.js test/model-storage.test.js
node test\self-check.js
```

Regresi mencakup preservasi dialog dan format SRT, hitungan caption numerik dan file besar, lifecycle Cancel/export, reservasi output, perubahan Save SRT saat import, pemulihan model rusak, keyboard download, lock model antar-proses, serta penyimpanan settings antar-context. Self-check memvalidasi settings, atomic write, pembacaan context JSX, dan kelengkapan runtime. Pengujian panel memakai batas host terisolasi; export/import nyata tetap perlu dicek di Premiere.

## Catatan Teknis

- Panel memakai Direct API lewat Node.js di CEP, bukan server lokal.
- Audio diekspor sebagai WAV mono 48 kHz memakai preset `plugin/client/assets/AudioWav.epr`. Ini menghindari downsampling ke 16 kHz di Premiere untuk sequence 48 kHz; runtime Whisper bawaan membaca dan meresample WAV tersebut. File sementara sekitar tiga kali ukuran preset 16 kHz sebelumnya.
- Export memakai `exportAsMediaDirect`: panel baru menerima hasil saat panggilan host kembali. Jeda pada dialog Encoding Premiere di 0% belum dapat diatribusikan dari log awal/akhir saja. Optimasi penyerahan WAV menghilangkan penantian panel 750 ms setelah export selesai, bukan waktu encoding Premiere.
- Pengukuran export nyata pada sequence 48 kHz berdurasi 1137,3 detik: preset 16 kHz membutuhkan 34,899 detik, preset 48 kHz membutuhkan 31,251 detik (sekitar 10,5% lebih cepat). Ini pengukuran satu project, bukan jaminan percepatan atau perbaikan semua kasus Encoding 0%. In/Out, isi timeline, dan opsi Save SRT tidak diubah.
- Whisper berjalan lewat `child_process.spawn` dari `plugin/lib/transcribe.js`.
- Helper SRT aktif dan pengujiannya memakai `plugin/lib/srt.js`. Pemrosesan mempertahankan kalimat mirip dan pengulangan pada waktu berbeda; hanya caption dengan teks dan rentang waktu identik yang dihapus. Heuristik penghapusan echo berbasis kemiripan teks tidak dipakai.
- Cancel menghentikan proses transkripsi dan download aktif. Pembatalan export menunggu respons Premiere sebelum menghentikan polling file dan membersihkan WAV.

## Lisensi

Belum ada lisensi di repository ini.
