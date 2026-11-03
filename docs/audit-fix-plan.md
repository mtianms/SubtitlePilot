# Audit Fix Plan

## Tujuan

Memperbaiki temuan audit project SubtitlePilot dengan prioritas bug yang berdampak ke hasil transkripsi, setup runtime, dan stabilitas proses.

## Perbaikan tujuh temuan audit (2026-11-03)

1. **Output antar-context:** nama SRT diklaim dengan sidecar `.srt.lock` eksklusif sampai import dan cleanup selesai. File hasil dan reservasi lama dilewati; pelepasan hanya menghapus reservasi dengan token pemilik yang sama.
2. **Save SRT:** import dan penghapusan file memakai satu snapshot setting, sehingga perubahan toggle selama respons host tertunda tidak menghapus sumber item yang dipertahankan.
3. **Model rusak:** error transkripsi diteruskan ke handler pemulihan yang menonaktifkan Transcribe dan mengembalikan tombol download model.
4. **Model antar-context:** `model-storage.js` memakai `models.lock` di luar folder model. Verifikasi, download, transkripsi, dan penghapusan memakai lock eksklusif yang sama; cancel menunggu penutupan file atau child process sebelum lock dilepas.
5. **Path setup:** checksum dan ekstraksi PowerShell menerima path melalui environment variable, termasuk path berapostrof dan `&`.
6. **Keyboard download:** Enter/Space pada tombol download tidak ditelan handler option induk; navigasi panah tetap bekerja.
7. **Jumlah caption:** hitung record SRT dengan timestamp dan teks, bukan semua baris angka. File di atas batas pemrosesan 10 MB dihitung lewat stream; kegagalan baca ditolak sebagai error biasa.

Verifikasi: 62/62 test lulus pada suite SRT, panel, settings, caption-import, dan model-storage; `node test/self-check.js` lulus. Smoke panel terisolasi membuktikan reservasi output berbeda, pelepasan reservasi saat gagal, snapshot Save SRT kedua arah, dan pemulihan model rusak. Smoke dua proses membuktikan penghapusan model ditolak saat download aktif, file `.part` tetap ada, dan cancel melepas lock setelah cleanup. Smoke batch/PowerShell membuktikan checksum dan ekstraksi pada path berapostrof dan `&`. Smoke Edge dengan HTML/CSS/JS asli dan batas CEP/DirectAPI terisolasi membuktikan Enter/Space menjalankan download tanpa mengubah model terpilih, navigasi panah tetap bekerja, dan tidak ada page exception.

Recovery: tutup semua panel/Premiere dan hentikan Whisper sebelum menghapus `models.lock` atau sidecar `.srt.lock` yang tertinggal setelah crash. Tidak ada penghapusan lock berdasarkan umur/PID. Export/import Premiere nyata, transkripsi audio penuh, dan ketahanan caption setelah sumber dihapus lalu project dibuka ulang belum diuji.


## Perbaikan audit lanjutan (2026-10-27)

- **Preservasi dialog:** hapus heuristik kemiripan/echo yang bisa membuang negasi atau pengulangan ucapan asli. Deduplikasi hanya untuk teks dan rentang waktu yang sama, sebelum formatting.
- **Satu implementasi SRT:** `transcribe.js` memakai helper di `srt.js`; salinan lama dan re-export helper di engine dihapus, seluruh pengujian dimigrasikan.
- **Kepemilikan operasi:** penanda sibuk berlaku sebelum await pertama sampai persiapan, export, transkripsi, import, dan cleanup selesai. Cancel tidak membuka operasi kedua saat operasi lama masih berjalan.
- **Pembatalan export:** tombol Cancel tetap tersedia. Pembatalan menunggu respons host; polling WAV setelah respons dibatasi 5 detik dan memeriksa pembatalan. Jika wrapper bridge timeout sebelum host selesai, WAV tidak dihapus.
- **Proteksi model:** tombol hapus individual dan semua model dinonaktifkan ketika sibuk, termasuk saat daftar dibangun ulang. Handler memeriksa ulang setelah konfirmasi dan mengunci operasi selama penghapusan asynchronous.
- **Settings antar-context:** baca disk terbaru, kunci eksklusif selama read/merge/atomic-write, dan laporkan kegagalan penyimpanan. Diagnostics tidak lagi menulis ulang settings. JSON lama yang tidak valid/tidak terbaca tidak ditimpa saat save.

Regresi: `test/srt.test.js`, `test/panel.test.js`, `test/settings.test.js`, dan `test/self-check.js`. Smoke browser memakai HTML/JS panel asli dengan batas CEP/Direct API terisolasi: Cancel saat persiapan, Cancel selama export dan polling, tombol hapus model saat export, serta error save settings. Export/import di Premiere nyata belum diverifikasi.

Hasil verifikasi: `node --test test/srt.test.js test/panel.test.js test/settings.test.js` lulus 32/32; `node test/self-check.js` lulus. Smoke browser mengonfirmasi tombol Transcribe tetap terkunci saat Cancel menunggu host, kedua aksi hapus model dinonaktifkan selama export, polling dapat dibatalkan, dan kegagalan save tampil di System Logs. Tidak ada page exception pada smoke akhir.

Lock settings yang tertinggal setelah crash harus dihapus manual hanya setelah semua panel/Premiere ditutup. Bagian di bawah mempertahankan rencana audit sebelumnya.


## Prioritas 1 — Bug correctness

### 1. Saved manual GPU mode berubah jadi CPU saat startup

**File:** `plugin/client/js/main.js`

**Masalah:**
`init()` memanggil `loadSettings()` sebelum `checkStatus()`. Saat `loadSettings()` menjalankan `updateDeviceSelectorState()`, `state.gpuAvailable` masih default `false`, sehingga pilihan `device: "gpu"` dipaksa menjadi CPU. Setelah GPU detection selesai, pilihan GPU tidak dikembalikan.

**Rencana fix:**
1. Pisahkan apply setting device dari validasi availability GPU.
2. Saat load settings, simpan pilihan device tanpa memaksa fallback CPU sebelum status GPU diketahui.
3. Setelah `checkStatus()` menerima `statusData.gpu.available`, panggil fungsi sinkronisasi device yang:
   - menjaga saved `gpu` jika GPU tersedia,
   - fallback ke CPU hanya jika manual GPU dipilih dan GPU memang tidak tersedia,
   - tidak menimpa settings tanpa aksi user.
4. Tambah guard agar UI device selector dan `state.selectedDevice` tetap konsisten.

**Verifikasi:**
- Settings manualDevice=true, device=gpu, GPU available → UI tetap GPU dan transcription pakai GPU.
- Settings manualDevice=true, device=gpu, GPU unavailable → UI fallback CPU.
- Settings manualDevice=false → device auto.

### 2. Export audio pakai in/out range, import caption selalu di timeline 0 — Selesai

**File:** `plugin/client/js/main.js`, `plugin/host/jsx/premiere.jsx`

**Masalah:**
Masalah awalnya adalah range export dan offset import belum memiliki satu sumber kebenaran.

**Rencana fix:**
1. Return `timelineInPointSeconds` dari export script bersama `timelineDurationSeconds`.
2. Di `exportSequenceAudio()`, teruskan `timelineInPointSeconds` ke `runTranscription()`/import metadata.
3. Di `importSrtToTimeline()`, gunakan start time tersebut saat memanggil `seq.createCaptionTrack(importedItem, startTime)`.
4. Pastikan fallback inline dan JSX bridge memakai logika sama, atau setelah refactor Prioritas 2 pakai satu sumber saja.

Implementasi sekarang memakai `getActiveSequenceContext()` dan checkbox `Use Sequence In/Out`. JSX membaca marker sequence, memilih full sequence atau work area In/Out, lalu mengembalikan durasi serta offset untuk import caption.

**Verifikasi:**
- Sequence tanpa in/out → caption mulai 0.
- Sequence dengan in=60, out=90 → caption mulai 60.
- Duration trimming tetap membatasi caption sampai panjang export audio.

### 3. setup.bat false success saat runtime partial

**File:** `setup.bat`

**Masalah:**
Script menganggap runtime terpasang jika `bin\whisper.dll` ada, padahal app butuh `whisper-cli.exe`. `Expand-Archive` juga tidak dicek sebelum zip dihapus dan pesan sukses dicetak.

**Rencana fix:**
1. Ganti check awal menjadi validasi file wajib:
   - `bin\whisper-cli.exe`
   - `bin\whisper.dll`
   - `bin\ggml.dll`
   - `bin\ggml-base.dll`
   - `bin\ggml-cpu.dll`
2. Setelah `curl`, validasi `runtime.zip` ada dan size > 0.
3. Setelah `Expand-Archive`, check `%ERRORLEVEL%`.
4. Setelah extraction, validasi ulang file wajib sebelum print success.
5. Jika gagal, jangan hapus zip bila berguna untuk debug, atau hapus hanya setelah success.

**Verifikasi:**
- Full runtime exists → script exit sukses.
- Only `whisper.dll` exists → script download/extract ulang.
- Corrupt zip/extract fail → script exit 1, tidak print success.

### 4. Progress callback throw bisa bikin proses orphan / promise macet — Selesai

**File:** `plugin/lib/transcribe.js`

**Masalah:**
Callback progress interval sekarang ditangani di dalam lifecycle child process; error mematikan process dan me-reject promise sekali.

**Rencana fix:**
1. Tambah helper `safeProgress(progress, ...args)`.
2. Jika progress callback throw:
   - log error,
   - set `jobState.cancelled = true` atau `jobState.failed = true`,
   - kill child process,
   - clear interval,
   - delete `activeProcesses`,
   - reject promise sekali saja.
3. Pastikan `reject` tidak dipanggil dua kali dari `close`/`error` handler.
4. Pakai flag `settled` untuk kontrol resolve/reject.

**Verifikasi:**
- Progress callback normal → transkripsi jalan.
- Progress callback throw → process dikill, promise reject, `activeProcesses` kosong.
- Cancel tetap jalan.

## Prioritas 2 — Refactor agar bug tidak muncul ulang

### 5. Hapus duplikasi export ExtendScript — Selesai

**File:** `plugin/client/js/main.js`, `plugin/host/jsx/premiere.jsx`

**Masalah:**
`plugin/client/js/main.js` punya inline export script besar yang overlap dengan `$._PPP_.exportSequenceAudio`. Keduanya sudah berbeda: retry, wait-loop, preset fallback.

**Rencana fix:**
1. Jadikan `plugin/host/jsx/premiere.jsx` sebagai sumber tunggal untuk export audio.
2. `main.js` hanya memanggil `$._PPP_.exportSequenceAudio(...)` setelah `ensureJSXLoaded()`.
3. Jika JSX load gagal, tampilkan error jelas dan jangan jalankan copy inline stale.
4. Jika fallback tetap diperlukan, generate dari file JSX bukan copy manual string panjang.
5. Tambah metadata return untuk start in-point sesuai Prioritas 1.

**Verifikasi:**
- JSX load sukses → export jalan.
- JSX load gagal → error jelas, tidak fallback ke logic berbeda.
- Export behavior konsisten di semua install.

### 6. Pindahkan import SRT inline ExtendScript ke JSX bridge — Selesai

**File:** `plugin/client/js/main.js`, `plugin/host/jsx/premiere.jsx`

**Masalah:**
Import SRT, create caption track, cleanup project item ditulis sebagai inline string panjang di UI layer.

**Rencana fix:**
1. Tambah `$._PPP_.importSrtToTimeline(srtPath, keepInBin, startTimeSeconds)` di `plugin/host/jsx/premiere.jsx`.
2. Pindahkan logic dari inline script ke fungsi JSX.
3. `main.js` hanya serialize args dan parse result.
4. Return JSON, bukan string prefix `SUCCESS_TRACK`/`ERROR`.
5. Masukkan start time dari Prioritas 1.

**Verifikasi:**
- Save SRT on → item tetap di SubtitlePilot bin.
- Save SRT off → project item cleanup tetap jalan setelah caption track sukses.
- Failed createCaptionTrack → SRT tetap tersedia sesuai mode.

### 7. Satukan formatter option normalization — Selesai

**File:** `plugin/client/js/main.js`, `plugin/lib/transcribe.js`, `plugin/lib/utils.js`

**Masalah:**
`sanitizeFormatterOptions()` dan `normalizeFormatterOptions()` punya default sama di dua file.

**Rencana fix:**
1. Pindahkan normalization ke `plugin/lib/utils.js`, export sebagai `normalizeFormatterOptions`.
2. Pakai helper sama di `main.js` dan `transcribe.js`.
3. Update `validateSettings()` jika formatter option punya schema lebih jelas.

**Verifikasi:**
- UI toggle tersimpan dengan shape sama.
- Transcription memakai default sama.
- Tambah field formatter baru cukup satu tempat.

## Prioritas 3 — UX/cleanup

### 8. Hidupkan ETA display atau hapus dead code — Selesai

**File:** `plugin/client/js/main.js`

**Masalah:**
`getProgressDisplayMessage()` langsung `return message`, sehingga ETA metadata dari backend tidak pernah ditampilkan. Branch `etaText` unreachable dan variabel tidak ada.

**Rencana fix:**
1. Pilih satu:
   - aktifkan ETA: pakai `meta.remainingMs` dan `formatEta()`, atau
   - hapus `formatEta()` dan dead branch.
2. Rekomendasi: aktifkan ETA karena backend sudah kirim `remainingMs`.
3. Implementasi:
   - `const etaLabel = meta && meta.remainingMs ? formatEta(meta.remainingMs) : "";`
   - return `${message} · ${etaLabel}` jika ada.

**Verifikasi:**
- Saat transcribing, button tampil `Transcribing: 42% · ~1m 20s left`.
- Saat ETA tidak valid, pesan tetap raw.

## Urutan eksekusi rekomendasi

1. Fix setup.bat runtime validation.
2. Fix GPU startup state.
3. Fix progress callback safety.
4. Refactor JSX export ke single source.
5. Tambah in-point metadata dan import caption offset.
6. Pindahkan import SRT ke JSX bridge.
7. Satukan formatter normalization.
8. Aktifkan ETA display.

## Risiko dan mitigasi

- **CEP/ExtendScript sulit dites otomatis.** Mitigasi: buat perubahan kecil, test manual di Premiere setelah setiap bridge refactor.
- **Menghapus inline fallback bisa membuka kasus JSX load gagal.** Mitigasi: error message jelas, diagnostics cek `plugin/host/jsx/premiere.jsx`, dan `ensureJSXLoaded()` dibuat robust.
- **Perubahan time offset bisa memengaruhi sequence tanpa in/out.** Mitigasi: default start time harus 0 dan test kedua mode.

## Checklist final

- [x] `setup.bat` fail jika runtime incomplete.
- [x] Manual GPU setting tidak berubah ke CPU saat GPU tersedia.
- [x] In/out sequence captions masuk di posisi timeline benar dan bisa dimatikan dari UI.
- [x] Progress callback error tidak menyisakan process aktif.
- [x] Export audio logic hanya satu sumber.
- [x] Import SRT logic ada di JSX bridge, bukan inline UI string.
- [x] Formatter normalization satu helper.
- [x] ETA tampil atau dead code dihapus.
- [x] Startup model check tidak mengulang checksum besar; checksum diverifikasi saat transkripsi.
- [x] Penghapusan model memakai operasi async.
