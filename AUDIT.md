# Audit SubtitlePilot di commit ed042af

Total 11 temuan, terdiri dari 4 prioritas tinggi, 5 sedang, dan 2 rendah. Semuanya sudah ditangani di source code. Temuan 11 sudah dimitigasi dengan VAD dan tetap dapat terjadi jika noise atau musik dikenali sebagai ucapan.

## Perbaikan

- **#1** Tujuan model dengan nama sama hanya menggantikan sumber setelah kedua file lolos checksum. Konflik mempertahankan keduanya dan dilaporkan.
- **#2** Cue dengan waktu mulai sama digabung sebelum layout, teks dipertahankan dan layout manual memakai Auto bila cue waktunya bentrok.
- **#3** Pembatalan dicek setelah post-processing dan sebelum impor. Tombol Cancel dinonaktifkan selama impor host yang tidak bisa dibatalkan.
- **#4–5** Error migrasi setelah perubahan lokasi dikembalikan sebagai keberhasilan parsial dengan peringatan yang tampil di Settings.
- **#6** SRT sementara tetap bisa dibuka dari pemberitahuan setelah pemulihan gagal, dengan masa simpan sampai tujuh hari.
- **#7** Enter dan tombol panah menerapkan filter terbaru sebelum memilih opsi.
- **#8** Hasil nol caption dilewati sebelum impor Premiere.
- **#9** File ekspor harus mempunyai chunk `fmt ` dan `data` yang valid sebelum dianggap siap.
- **#10** Ringkasan rentang hanya menyebut seluruh sequence saat ujung In/Out berada dalam 1 ms dari durasi sequence.
- **#11** Silero VAD berjalan sebelum transkripsi. Ukuran audio dicek hanya di dalam rentang caption dengan ambang −60 dBFS.
- **Tes akhir** 113 tes dan self-check lulus. Uji Whisper Large, Auto Detect, RTX 3050 mendapatkan nol caption pada nada tanpa ucapan dan menjaga dialog sintetis, termasuk versi beramplitudo 8% dan kata yang diulang. Pemeriksaan API membuang cue fiktif di bagian hening.

## Kondisi awal

Audit ini mencakup panel CEP, jembatan ExtendScript, penyimpanan model, transkripsi, dan pemrosesan SRT. Semua 102 tes bawaan lulus dengan `node --test test/*.test.js`. Pemeriksaan `node test/self-check.js` juga lulus.

Kasus tambahan di bawah dijalankan terpisah memakai fixture dari `test/model-storage.test.js` dan `test/panel.test.js`, file sementara, serta fungsi SRT asli. Respons Premiere dan proses Whisper disimulasikan. Kasus tambahan belum masuk suite regresi. Gunakan direktori sementara untuk mengulang kasus pemindahan model.

## Prioritas tinggi

### 11. Kredit terjemahan fiktif lolos meski tidak ada ucapan

[srt.js](plugin/lib/srt.js#L55) · [transcribe.js](plugin/lib/transcribe.js#L55) · [audio-levels.js](plugin/lib/audio-levels.js#L88)

Filter kredit hanya mengenali pola Amara. Pemeriksaan audio mengambil tingkat suara tertinggi dari blok 50 ms dengan tambahan 0,5 detik di kedua sisi caption. Jika satu blok mencapai −45 dBFS, caption dianggap tidak hening. Musik atau bunyi di luar waktu caption bisa membuat kredit palsu lolos. Jika pengukuran gagal, hanya filter teks yang tersisa.

Uji melalui API transkripsi memakai [WAV sintetis](test/audio-levels.test.js#L12) dengan satu detik hening lalu satu detik nada 440 Hz tanpa ucapan. Proses Whisper disimulasikan dengan menyuntikkan satu cue per pengujian. Hasil ini menguji penyaringan setelah transkripsi, tanpa mengukur seberapa sering model menghasilkan teks palsu.

| Rentang (detik) | Teks yang disuntikkan | Hasil |
|---|---|---|
| 0,0–0,3 | Translated by Alex | Dihapus |
| 0,6–0,9 | Translated by Alex | Lolos meski seluruh cue hening karena jendela mencakup nada berikutnya |
| 1,1–1,9 | Translated by Alex | Lolos |
| 1,1–1,9 | Diterjemahkan oleh Alex | Lolos |
| 1,1–1,9 | Subtitles by Alex | Lolos |
| 1,1–1,9 | Terima kasih telah menonton | Dihapus oleh aturan penutup |
| 1,1–1,9 | Buka amara.org untuk belajar | Dihapus karena mengandung domain di tengah kalimat |

**Saran perbaikan.** Kenali pola kredit yang memenuhi seluruh cue, termasuk variasi bahasa Indonesia dan Inggris. Ukur audio di dalam cue secara terpisah dari area tambahan. Untuk membedakan musik dari dialog, uji deteksi aktivitas suara manusia pada sampel asli. Hindari penghapusan otomatis berdasarkan potongan frasa saja. Tambahkan kontrol berupa dialog sungguhan seperti “This book was translated by Alex” agar filter tidak menghapus ucapan yang sah.

### 1. Salinan model yang valid terhapus jika nama file tujuan sama

[api.js](plugin/lib/api.js#L197) · Backend

Siapkan model Tiny valid di folder asal dan file kosong bernama `ggml-tiny.bin` di tujuan. Panggil `changeModelsDir`. Hasilnya sukses, file asal hilang dan file tujuan tetap 0 byte. Pengguna offline kehilangan akses ke model. Pemeriksaan hanya menguji keberadaan tujuan.

Verifikasi isi tujuan sebelum menghapus sumber. Jika berbeda atau gagal dibaca, pertahankan keduanya dan laporkan konflik. Uji juga tujuan valid yang identik.

### 2. Dua caption dengan waktu mulai sama kehilangan teks

[srt.js](plugin/lib/srt.js#L192) · Backend

Berikan dua cue ke `layoutCaptions`, masing-masing berisi “First” pada detik 0–3 dan “Second” pada 0–5. Hasil Auto hanya memuat “Second”. Pemangkasan overlap membuat durasi cue pertama nol, lalu filter membuangnya. Teks yang berbeda lolos dari deduplikasi sebelumnya.

Gabungkan teks berbeda pada waktu mulai yang sama sebelum mengatur layout atau bagi waktunya secara eksplisit. Uji Auto dan batas kata manual dengan memastikan semua teks tetap ada dan durasi setiap cue positif.

### 3. Cancel setelah Whisper selesai masih bisa memicu impor

[transcribe.js](plugin/lib/transcribe.js#L183) · [main.js](plugin/client/js/main.js#L2121)

Panggil `api.cancelTranscription()` dari callback progres 100%. Backend tetap mengembalikan sukses. Pada uji panel terpisah, panggil Cancel tepat sebelum promise transkripsi berhasil. Panel tetap mengirim satu perintah impor ke host. Bila Premiere menerima perintah itu, track bisa bertambah setelah pembatalan.

Periksa pembatalan setelah pemrosesan asinkron dan sebelum mengirim impor. Pindahkan progres selesai ke akhir pemrosesan. Setelah perintah impor dikirim, nonaktifkan Cancel jika operasi host tidak bisa dibatalkan. Uji bahwa pembatalan sebelum impor menghasilkan nol panggilan host.

## Prioritas sedang

### 4. Perubahan folder dilaporkan gagal setelah lokasi baru tersimpan

[api.js](plugin/lib/api.js#L253) · Backend

Buat subdirektori bernama `ggml-tiny.bin.old` di folder asal untuk menyimulasikan kegagalan pembersihan. Pindahkan model. API mengembalikan `success: false`, padahal file Tiny, pengaturan di disk, dan lokasi aktif sudah pindah. Kegagalan terjadi saat membersihkan sisa file setelah perubahan disimpan.

Pisahkan kegagalan pembersihan dari hasil migrasi dan laporkan lokasi aktual. Uji konsistensi lokasi aktif, pengaturan, file, dan respons saat pembersihan gagal.

### 5. Panel menyembunyikan peringatan model yang tertinggal

[api.js](plugin/lib/api.js#L253) · [main.js](plugin/client/js/main.js#L3113)

Simulasikan respons sukses dengan `modelsDir` baru dan `message` yang menyebut file tertinggal. Panel hanya menampilkan lokasi baru dengan status sukses. Pengguna kehilangan petunjuk lokasi model yang gagal dipindahkan.

Tampilkan pesan backend sebagai peringatan bersama lokasi aktif. Uji respons sukses penuh dan sukses sebagian.

### 6. SRT pemulihan tersembunyi saat penyalinan gagal

[main.js](plugin/client/js/main.js#L2152) · [rescueSrt](plugin/client/js/main.js#L2244) · [pembersihan](plugin/client/js/main.js#L3536)

Matikan Keep SRT, buat file bernama `SubtitlePilot` di sebelah proyek agar folder keluaran tidak dapat dibuat, lalu simulasikan kegagalan impor. SRT masih ada di temp. Panel meminta impor manual tetapi menyembunyikan Show SRT dan tidak menampilkan lokasi di pemberitahuan. Pembersihan saat startup dapat menghapusnya setelah tujuh hari.

Jika pemulihan gagal, tampilkan Show SRT untuk salinan sementara dan jelaskan masa simpannya. Uji bahwa tombol membuka file yang masih ada.

### 7. Enter cepat memilih bahasa yang salah

[main.js](plugin/client/js/main.js#L1081) · [penanganan keyboard](plugin/client/js/main.js#L1157)

Dengan Auto Detect di urutan pertama, masukkan “indonesian” dan tekan Enter sebelum 150 ms. Fixture memilih Auto Detect. Setelah 151 ms, Enter memilih Indonesian. Navigasi membaca opsi yang masih terlihat sebelum filter terbaru berjalan.

Terapkan filter langsung atau jalankan filter tertunda sebelum Enter dan tombol panah. Uji juga kueri tanpa hasil agar pilihan lama tidak diterapkan.

### 8. Panel mencoba mengimpor SRT kosong

[transcribe.js](plugin/lib/transcribe.js#L584) · [main.js](plugin/client/js/main.js#L2152)

Kembalikan file kosong dengan `subtitleCount: 0`. Panel mengirim satu perintah impor. Jika ditolak, panel menyarankan impor manual untuk nol caption. Ini bisa terjadi saat semua cue tersaring.

Hentikan alur sebelum impor dan beri tahu pengguna bahwa tidak ada caption yang dihasilkan. Uji kedua posisi Keep SRT dan pastikan tidak ada permintaan impor.

## Prioritas rendah

### 9. Header WAV yang belum lengkap dianggap siap

[main.js](plugin/client/js/main.js#L1880) · [jalur ekspor sukses](plugin/client/js/main.js#L1984)

Berikan respons ekspor sukses dengan file 2.000 byte berisi nol kecuali penanda RIFF dan WAVE di posisi 0 dan 8. Panel menerima file tanpa chunk format maupun data audio. Ukuran RIFF nol melewati pemeriksaan panjang. Uji ini membuktikan kelemahan validasi, frekuensinya pada Premiere asli belum diketahui.

Periksa keberadaan format dan data audio yang dapat dibaca sebelum menyerahkan file ke Whisper. Untuk ukuran sementara, tunggu sampai data tersedia dan batasi waktu tunggu.

### 10. Rentang parsial dilabeli Full sequence

[main.js](plugin/client/js/main.js#L1704) · [premiere.jsx](plugin/host/jsx/premiere.jsx#L153)

Aktifkan Use In/Out untuk sequence satu detik, In 0 dan Out 0,6 detik. Panel menampilkan “Full sequence 0:01” karena toleransi 0,5 detik. Host memilih ekspor In/Out berdasarkan penanda yang tersedia. Pada contoh ini 40% durasi berada di luar rentang.

Gunakan metadata ekspor aktual untuk ringkasan hasil dan tampilkan rentang parsial dengan presisi yang cukup. Uji rentang pendek dan rentang yang benar-benar penuh.
