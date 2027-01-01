# SubtitlePilot — notifikasi mengambang di bawah

Tujuan: pesan mudah dibaca tanpa menggeser tombol Transcribe atau menambah tinggi footer. Perubahan kecil ini hanya menyentuh tampilan dan masa tampil notifikasi, bukan proses transkripsi, progres, atau System Logs.

## Approaches

Banner di bawah judul menggeser pengaturan. Pesan di akhir pengaturan bisa keluar dari area terlihat. Pengguna memilih toast mengambang karena tata letak tetap stabil, lalu memilih posisi bawah setelah membandingkannya dengan posisi atas yang menutupi pilihan model.

## Perilaku

- Satu toast di atas footer, bukan di dalam alur layout. Sisakan 12 px dari tepi kiri, kanan, dan footer. Jangan menutupi Keep SRT file, progres, Transcribe atau Cancel. Toast dapat menutupi pengaturan paling bawah sementara.
- Gunakan tema gelap panel, ikon sesuai jenis pesan, teks yang membungkus, tombol ×, dan aksi yang sudah ada seperti Show SRT atau Retry. Pesan panjang bisa digulir. Pertahankan pengumuman pembaca layar dan akses keyboard.
- Sukses, info, dan peringatan tampil 8 detik dengan garis sisa waktu. Jeda selama kursor atau fokus keyboard berada di dalam toast, lalu lanjutkan dari sisa waktu. Error tidak memiliki timer dan tetap terlihat sampai ditutup atau ditangani.
- Usulan teknis: gunakan kembali panel-notice dan aksi yang ada. Pesan baru menggantikan pesan sebelumnya, bukan ditumpuk. Saat diganti atau ditutup, batalkan timer lama agar tidak menutup pesan baru. Masuk dari bawah dan memudar saat hilang; hormati preferensi pengurangan gerakan.

## Pemeriksaan

Uji panel sempit dan perubahan tinggi footer, pesan panjang, aksi dan tutup manual, jeda dan lanjut, waktu 8 detik, serta error yang menggantikan pesan bertimer dan tetap terlihat setelah timer lama berakhir.
