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
  - caption dipotong ulang dari segmen Whisper: maksimal `Chars/line` karakter per baris (default 42, 20–60) dan 2 baris per caption, waktu dibagi sesuai panjang teks, minimal 5/6 detik per caption, tanpa overlap, dan jeda di bawah 0,25 detik ditutup agar tidak berkedip,
  - hapus tanda baca hanya di tepi kata; tanda di dalam angka dan kata tetap (`2,5%`, `10:30`, `anak-anak`, `don't`), tanda pisah (– —) diganti spasi,
  - trim spasi,
  - kapitalisasi awal kalimat (hanya caption yang memang memulai kalimat),
  - hapus kapitalisasi huruf pertama tiap kalimat tanpa mengubah kapitalisasi kata lain; `I` bahasa Inggris tidak diubah.
- `Vocabulary`: nama, brand, atau istilah yang ejaannya diutamakan Whisper (dikirim sebagai `--prompt`, maksimal 400 karakter).
- Caption halusinasi Whisper dibuang: kredit subtitle (misalnya "Subtitles by the Amara.org community") di mana pun; caption apa pun yang audionya hening (level 50 ms tertinggi di bawah −45 dBFS, jendela diperlebar 0,5 detik di kedua sisi); dan penutup yang tidak diucapkan (misalnya "Terima kasih telah menonton", "Thanks for watching") bila muncul sebagai caption terakhir. Penutup yang benar-benar diucapkan di akhir video ikut terhapus; tambahkan manual bila perlu. Dengan `Auto Detect`, bahasa yang terdeteksi ditampilkan di notifikasi hasil.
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
9. Jika model belum tersedia, tombol utama berubah menjadi `Download <Model> (<ukuran>)` (ikon unduh di dropdown model juga bisa dipakai). Tombol `Cancel` membatalkan unduhan. Hasil akhir transkripsi (range, GPU/CPU, durasi, tombol `Show SRT`), kegagalan beserta langkah perbaikannya, dan pembatalan tampil di notifikasi di atas tombol; notifikasi bisa ditutup dengan `×`.
10. Pilih `Use In/Out` bila hanya ingin memproses range In/Out. Baris di atas tombol menampilkan sequence aktif dan range yang akan diproses (misalnya `Main · In/Out 1:00–1:30 (0:30)` atau `Full sequence 12:34, no In/Out set`); baris ini diperbarui saat panel kembali difokuskan.
11. Klik `Transcribe Sequence`, lalu tunggu export audio, transkripsi, dan import caption.

Output SRT disimpan di folder project Premiere:

```text
<Project Folder>\SubtitlePilot\<SequenceName>_1.srt
<Project Folder>\SubtitlePilot\<SequenceName>_2.srt
...
```

Nama output dipesan dengan file pendamping `<SequenceName>_<N>.srt.lock` sampai transkripsi, import, dan cleanup selesai. Context panel lain melewati nama yang sudah dipakai atau dipesan, sehingga hasil tidak saling menimpa. Setelah crash, reservasi lama tetap dilewati; hapus hanya file `.srt.lock` yang tertinggal setelah semua panel ditutup dan proses Whisper berhenti, bukan file `.srt` hasil transkripsi.

Jika sequence yang sama sudah pernah ditranskripsi (ada `<SequenceName>_<N>.srt` atau sudah diproses di sesi panel ini), panel meminta konfirmasi sebelum menambah caption track baru.

Jika `Keep SRT file` dimatikan, SRT ditulis ke folder `temp` plugin (`%APPDATA%\SubtitlePilot\temp`), bukan ke folder project, lalu diimpor ke bin sementara khusus. Setelah caption masuk timeline, bin sementara dihapus; keberhasilannya dicek langsung di project (tidak bergantung pada nilai balik `deleteBin`). File di `temp` dihapus otomatis setelah 7 hari, sehingga masih bisa di-relink bila Premiere memintanya. Jika caption tidak masuk timeline (impor gagal atau hanya masuk bin), SRT disalin ke `<Project Folder>\SubtitlePilot\` agar bisa diimpor manual. Impor SRT memakai timeout panjang yang sama dengan export.

Opsi job (format, `Use In/Out`, `Keep SRT file`, device) dikunci selama export, transkripsi, dan download agar job yang berjalan memakai nilai yang sama dari awal sampai akhir.

Hanya satu operasi Transcribe berjalan dalam satu panel. Setelah menekan Cancel saat persiapan, tunggu operasi lama selesai sebelum memulai ulang. Saat export, Cancel tetap tersedia tetapi menunggu respons Premiere agar WAV tidak dihapus ketika masih ditulis. Setelah Premiere mengonfirmasi export selesai, WAV yang lolos validasi langsung dipakai tanpa penantian stabilitas tambahan. Jika file belum valid atau respons bridge tidak jelas, polling tetap dibatasi 5 detik dan dapat dibatalkan.

Jika bridge export timeout sebelum Premiere mengonfirmasi penyelesaian, WAV sementara dipertahankan di folder `temp` agar tidak mengganggu export yang mungkin masih berjalan. Saat startup, file `*_audio.wav` di folder `temp` yang berumur lebih dari 24 jam dihapus otomatis.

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
└─ settings.json  # pengaturan panel
```

Settings dibaca ulang dari disk sebelum disimpan. Penulisan memakai `settings.json.lock` agar dua context tidak saling menimpa perubahan. Jika lock sedang dipakai, penyimpanan ditolak dan panel menampilkan error; ubah kembali pengaturan setelah penulisan lain selesai.

Jika aplikasi crash dan lock tertinggal, tutup semua panel SubtitlePilot/Premiere terlebih dahulu, lalu hapus `%APPDATA%\SubtitlePilot\settings.json.lock` sebelum membuka ulang panel. Jangan menghapus lock ketika ada panel yang masih menyimpan settings.

Operasi model memakai file lock `.subtitlepilot.lock` di dalam folder models. Verifikasi checksum, download, transkripsi, dan penghapusan model memegang lock yang sama antar-context; cek ukuran saat startup tidak memakai lock sehingga panel lain tetap bisa dibuka selama transkripsi panjang. Operasi lain ditolak dengan pesan `Model storage is busy`; coba lagi setelah pemilik lock selesai. Saat cancel, lock dipertahankan sampai file download ditutup atau proses Whisper benar-benar selesai.

Lock berisi PID pemiliknya. Lock dari proses yang sudah mati (misalnya setelah crash) dibersihkan otomatis pada operasi berikutnya. Jangan menghapus lock milik operasi yang masih berjalan.

### Model Whisper

| Model | Ukuran | Catatan |
| --- | ---: | --- |
| Tiny | 75 MB | Paling cepat, akurasi terbatas |
| Base | 142 MB | Seimbang untuk kecepatan dan akurasi |
| Small | 466 MB | Lebih akurat, masih cukup cepat |
| Medium | 1.5 GB | Akurat, lebih lambat |
| Large | 3 GB | Paling akurat, paling berat |

Model di-download dari Hugging Face. Startup tidak mengunduh model otomatis: jika model terpilih (default `Base`) belum ada, tombol utama menjadi `Download <Model>`, dan unduhan bisa dibatalkan dengan `Cancel`. Startup hanya mengecek ukuran file; checksum penuh diverifikasi saat transkripsi dimulai. Download yang terputus dilanjutkan dari `ggml-<model>.bin.part` dengan HTTP Range; checksum tetap diverifikasi atas seluruh file. File model disimpan di `%APPDATA%\SubtitlePilot\models` secara default.

Lokasi model bisa diganti di **Settings → Models Location** (**Change Location…**), dan dikembalikan dengan **Reset to Default**. Lokasi disimpan sebagai `modelsDir` di `settings.json`, dan panel lain yang terbuka mengikuti lokasi baru pada operasi model berikutnya. Saat lokasi diganti, model SubtitlePilot yang sudah selesai diunduh **dipindahkan** ke folder baru (antar-drive: disalin lalu dihapus dari folder lama); file `.part`/`.old` dibuang. Model yang gagal dipindah tetap di folder lama dan disebutkan di pesan hasil. Setting disimpan lebih dulu; jika gagal, tidak ada yang dipindah. Perubahan ditolak selama download atau transkripsi berjalan. Delete All Models dan pergantian lokasi hanya menyentuh file model milik SubtitlePilot (`ggml-<model>.bin` beserta `.part`/`.old`-nya), sehingga model atau DLL tool lain di folder yang sama tetap aman.

Jika folder model yang tersimpan tidak bisa diakses saat panel dibuka (misalnya drive eksternal dicabut), panel memakai folder default dan menampilkan peringatan. **Reset to Default** tetap aktif untuk menyimpan folder default secara permanen, atau colokkan drive lalu buka ulang panel.

## Runtime Whisper

Runtime dipin ke **whisper.cpp v1.9.5**, build resmi [b5454](https://github.com/ggml-org/whisper.cpp/releases/tag/b5454) untuk Windows x64 CUDA 12.4. Build b5454 berasal dari commit yang sama dengan tag stabil v1.9.5 (`d1be6fde11ac6e0407606b4e42fe72d34add8037`); checksum arsip dipin di `setup.bat`. Model GGML yang sudah diunduh tetap digunakan.

`setup.bat` membuat atau memperbarui runtime di `plugin/bin/`, memakai `plugin/bin.tmp` untuk ekstraksi sementara, lalu swap ke `plugin/bin/`. Checksum runtime yang terpasang dicatat di `plugin/bin/runtime.sha256`; setup di-skip hanya jika file runtime lengkap dan checksum itu cocok dengan `RUNTIME_SHA256`, selain itu runtime di-download ulang (seluruh isi `plugin/bin/` diganti).

Setup hanya mengekstrak `whisper-cli.exe`, DLL Whisper/ggml, semua varian backend CPU, dan dependensi CUDA yang diperlukan. Tool test, benchmark, server, stream, Parakeet, Llama, SDL2, dan nvBLAS tidak dipasang.

Runtime dianggap siap bila `plugin/bin/` berisi salah satu binary ini:

- `whisper-cli.exe`
- `main.exe`
- `whisper.exe`

Runtime juga wajib memiliki:

- `whisper.dll`
- `ggml.dll`
- `ggml-base.dll`
- `ggml-cpu-x64.dll` (backend CPU dasar; DLL CPU khusus arsitektur juga disertakan)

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
- Download yang terputus karena jaringan dilanjutkan otomatis dari file `.part` (sampai 4 percobaan). Jika tetap gagal, `.part` disimpan dan download berikutnya melanjutkannya; Cancel membuang `.part`.
- Coba download lagi dari tombol utama.

### GPU kehabisan memori

Jika Whisper gagal karena VRAM tidak cukup, transkripsi otomatis diulang sekali dengan CPU memakai audio yang sama. Pilih model lebih kecil bila ingin tetap di GPU.

### Caption tidak otomatis masuk timeline

SubtitlePilot tetap membuat file SRT. Import manual lewat Premiere Pro bila auto-import gagal.

Jika seluruh impor Premiere ikut berhenti setelah transkripsi, jangan jalankan Transcribe lagi. Simpan project jika memungkinkan, tutup dan buka ulang Premiere, lalu uji impor biasa tanpa menjalankan panel. Timeout bridge tidak membatalkan skrip Premiere yang masih berjalan. Penghapusan bin dibatasi pada bin sementara yang dibuat untuk impor tersebut; penyebab gangguan host tetap perlu dikonfirmasi di Premiere.

## Development

Jalankan regresi dan self-check tanpa dependency tambahan:

```bat
node --test test/srt.test.js test/panel.test.js test/settings.test.js test/caption-import.test.js test/model-storage.test.js test/premiere-range.test.js
node test\self-check.js
```

Regresi mencakup preservasi dialog dan format SRT, hitungan caption numerik dan file besar, lifecycle Cancel/export, reservasi output, perubahan Save SRT saat import, pembersihan bin sementara saat impor gagal, path dengan `%`, range In/Out dari string detik/ticks Premiere, pemulihan model rusak, keyboard download, lock model antar-proses (termasuk lock basi), lokasi model custom, serta penyimpanan settings antar-context. Self-check memvalidasi settings, atomic write, dan kelengkapan runtime. Pengujian panel memakai batas host terisolasi; export/import nyata tetap perlu dicek di Premiere.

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
