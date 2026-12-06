# NARA WebXR

NARA berjalan di browser sebagai ruang latihan presentasi 3D dengan model Blender dan aset audiens dari proyek NARA.

## Laptop

Gunakan **WASD** untuk berjalan mengikuti arah pandang, seret pratinjau untuk menoleh, dan pakai **← / →** untuk mengganti slide.

Buka `Start-WebXR.cmd` atau jalankan dari folder ini dengan Node.js 22.12 atau lebih baru.

```powershell
npm ci
npm run dev
```

`npm run build` membuat halaman dan aset di `dist/client` serta handler di `dist/server/index.js`. `npm run preview` menjalankan Live AI dan ElevenLabs di localhost jika variabel server di bagian Netlify tersedia di lingkungan proses.

## Headset

Buka URL HTTPS di browser headset, pilih kelas dan materi, lalu tekan **Masuk VR**. Gunakan thumbstick kiri untuk berjalan mengikuti arah pandang. Arahkan controller ke panel dan tekan trigger untuk memilih. A memilih aksi utama, B atau Y maju slide, X mundur. Grip menyalakan atau menghentikan mikrofon. Tekan thumbstick untuk memusatkan panel.

Pilih berkas materi di headset atau kirim dari Panel Pendamping. Panel di headset menyediakan mikrofon, papan ketik, kontrol suara, dan tombol untuk memusatkan panel.

## Panel Pendamping

1. Di laptop, HP, atau tablet, buka **Perangkat → Panel Pendamping** dan pilih **Buat sesi**.
2. Buka alamat NARA yang sama di browser headset. Pilih **Perangkat**, masukkan kode sesi, dan sambungkan sebelum menekan **Masuk VR**. Beri tiap headset nama yang mudah dibedakan.
3. Klik perangkat tujuan di panel untuk melihat status VR, ruang, fase latihan, waktu tersisa, slide aktif, dan dialog NPC. Pendamping lain dapat bergabung lewat kode atau tautan sesi.
4. Pilih PPTX, PPT, PDF, atau gambar hingga 35 MB, lalu pilih **Kirim ke perangkat**. Headset bisa memuatnya sambil berada di VR. Jika latihan sedang berlangsung, berkas dimuat setelah headset kembali ke Persiapan.

Kode berlaku tiga jam. Kiriman yang selesai diproses dihapus dari penyimpanan transfer, dan materi yang berhasil dibuka tersimpan di browser headset. Selama pengembangan, Vite menyimpan sesi pendamping di memori proses. Deploy Netlify memakai store privat **nara-companion** untuk sinkronisasi antarperangkat dan pembersihan sesi kedaluwarsa.

## Materi dan suara

- Unggah PPTX, PPT, PDF, atau gambar maksimal 35 MB, sampai 60 slide. PDF mempertahankan desain. Pratinjau PPTX mendukung teks, gambar, bentuk dasar, dan tabel. PPT lama mengambil isi teks per slide. Aktifkan OCR di pengaturan sebelum mengimpor gambar jika diperlukan.
- **Pengaturan → Model pertanyaan NPC** menyediakan GPT-6.1 Sol, GPT-6.2 Sol, GPT-6.2 Astra, GPT-6 Sol, GPT-6 Astra, GPT-5.6 Sol, dan GPT-5.6 Terra. Pilihan awalnya GPT-6.1 Sol. Jika permintaan pertanyaan gagal sementara atau melewati batas tunggu, NARA bisa mencoba satu model cadangan, biasanya GPT-5.6 Terra, dalam sisa waktu yang tersedia. GPT-6.1 Sol menyusun saran akhir dengan GPT-6 Astra sebagai cadangan. NARA menampilkan model cadangan yang membuat dialog.
- Durasi latihan mencakup presentasi dan tanya jawab. Setelah memilih **Mulai tanya jawab**, waktu yang tersisa tetap dihitung dan penanya berganti selama masih cukup waktu untuk satu giliran. Kamu bisa memilih **Akhiri tanya jawab** untuk langsung melihat saran. Jika waktu habis ketika kamu sedang menjawab, selesaikan jawaban untuk melanjutkan ke saran.
- NPC memakai slide yang sudah ditampilkan, penjelasanmu, dan jawaban sebelumnya. Mereka bisa meminta klarifikasi pada poin yang belum jelas, atau membahas contoh, bukti, dan dampak jika poinnya sudah jelas. Saat waktunya mepet, NPC meminta jawaban singkat. Catatan presentasi tersimpan pada slide asal saat kamu beralih slide.
- Setelah seluruh tanya jawab selesai, panel **Saran akhir** menampilkan kekuatan, prioritas perbaikan beserta konteks dan langkah konkret, serta latihan berikutnya. Di headset, buka halaman laporan dengan tombol **Sebelumnya** dan **Berikutnya**. ElevenLabs membacakan ringkasan jika layanan suara tersedia.
- Pilih **Formal** atau **Santai di kelas** lewat **Pengaturan → Gaya bicara NPC**. Mode Santai memakai bahasa sehari-hari mahasiswa yang sopan. Di VR, tombol gaya tersedia di panel saat bersiap dan saat presentasi.
- NARA memakai ElevenLabs Turbo untuk semua dialog. Tiap NPC dipasangkan dengan dua suara dewasa muda dari Voice Library, satu untuk bahasa Indonesia dan satu untuk bahasa Inggris. **Formal** dan **Santai di kelas** mengatur pembawaan suara. [Pemetaan suara 30 mahasiswa](netlify/elevenlabs-cast.json) · [Katalog suara Indonesia](https://json2video.com/ai-voices/elevenlabs/languages/indonesian/) · [Katalog suara Inggris](https://json2video.com/ai-voices/elevenlabs/languages/english/)
- **Tampilkan dialog saat suara siap** menyelaraskan teks dengan awal streaming audio. Pilih **Tampilkan teks dulu** jika ingin membaca selama audio disiapkan. Estimasi diperbarui dari waktu pemuatan yang teramati.
- Browser mentranskrip rekaman mikrofon di perangkat. Tinjau atau edit hasilnya sebelum dikirim. Arah suara NPC menyesuaikan posisi dan pandangan pemain. Jika NPC berada di luar pandangan, nama dan teksnya muncul di area pandang.
- Materi, ruang, bahasa, durasi, topik, kamera, sinkronisasi suara, gaya bicara, dan pilihan model pertanyaan tersimpan di browser yang sama.

## Aset

- **Kelas universitas** memakai meja dan kursi Blender tim, podium, proyektor, dan monitor presenter.
- **IF 110** memakai empat baris kursi kayu, keramik, pintu oranye, gorden bermotif, dan layar PPT. Versi WebXR ini mengikuti foto IF 101 milik tim sebagai dasar adaptasi. [Model Blender](../assets/blender/NARA-IF-110.blend)
- **Ruang Seminar** memakai dua busur kursi berlapis kain, lantai kayu, jendela tinggi, rak buku, dan area presentasi di sisi yang terbuka. NPC menghadap ke tengah, dengan lorong di antara kedua sisi baris. [Model Blender](../assets/blender/NARA-Oxford-Seminar.blend)

Di setiap ruang, 24 mahasiswa dipilih secara acak dari 30 profil. Busananya mencakup kemeja kasual, jaket ringan, kardigan, jeans, celana panjang, rok, dan beberapa gaya berhijab. Avatar diadaptasi dari Rocketbox dan memakai animasi duduk, bicara, dan angkat tangan NARA. [Rancangan busana dan sumber rig](scripts/campus-cast.json) · [Daftar aset dan lisensi](../docs/ASSETS.md)

Aset WebXR untuk build publik tersedia di `public/media/`. Untuk mengekspor ulang dari repositori, gunakan Blender 5.2 dan Python dengan Pillow serta NumPy. Siapkan tekstur mahasiswa sebelum menjalankan ekspor Blender.

```powershell
python scripts/campus_avatars.py
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- rooms avatars
python scripts/export-static.py
```

Untuk membangun ulang model IF 110 dan Ruang Seminar dari skrip, jalankan Blender dari folder `webxr`.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P ../tools/nara_prepare_web_rooms.py -- all
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- if110 oxford
```

Host `dist/client` dan rute Live AI, ElevenLabs, serta Panel Pendamping di origin HTTPS yang sama untuk browser headset. Handler Worker di `dist/server/index.js` menyediakan rute Live AI dengan binding `ASSETS` dan `NARA_AISUBS_API_KEY`. Rute suara dan sinkronisasi perangkat tersedia melalui Netlify Functions.

## Hosting di Netlify

Jalankan dari folder `webxr`. Netlify menyajikan `dist/client` dan menjalankan tanya jawab AISUBS di `/api/turn`.

Netlify Functions membaca kunci AISUBS dari **NARA_AISUBS_API_KEY** atau dari entri **aisubs-key** di store privat Netlify Blobs **nara-runtime**.

Netlify Functions membaca kunci ElevenLabs dari **ELEVENLABS_API_KEY** atau entri **elevenlabs-key** di store privat **nara-runtime**. Fungsi `/api/speech` meminta audio PCM 24 kHz langsung dari Eleven v4 Turbo. Browser memutar audio dari posisi NPC saat data pertama siap dan memakai audio yang tersimpan dalam memori sesi untuk pemutaran ulang. Batas bersama fungsi suara adalah 120 permintaan per hari WIB. [API streaming ElevenLabs](https://elevenlabs.io/docs/api-reference/text-to-speech/stream)

Pemetaan 60 suara memerlukan akses Voice Library lewat API. Jika paket Free menolak akses itu, NARA memakai 10 suara bawaan ElevenLabs yang sudah diuji dan menampilkan label **Suara bersama**. Default voices dijadwalkan berakhir pada 31 Desember 2026. [Akses API Voice Library](https://elevenlabs.io/docs/eleven-creative/voices/voice-library) · [Jadwal Default voices](https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices)

```powershell
npm run build:netlify
npx netlify-cli@27.20.1 dev --offline
```

Untuk deploy dari Git, pilih `webxr` sebagai direktori dasar. Netlify CLI juga dapat mengunggah hasil build dan fungsi dari folder ini.

Situs produksi dapat dibuka tanpa login. Fungsi Netlify membaca kredensial dari penyimpanan privat proyek. Kuota bersama mencakup maksimal 120 permintaan AI per hari WIB. Jika dialog gagal dimuat, pilih **Coba lagi** atau **Akhiri latihan**. [NARA WebXR di Netlify](https://nara-studio-webxr.netlify.app)
