# NARA WebXR

NARA berjalan di browser sebagai ruang latihan presentasi 3D dengan model Blender dan aset audiens dari proyek NARA.

## Laptop

Gunakan **WASD** untuk berjalan mengikuti arah pandang, seret pratinjau untuk menoleh, dan pakai **← / →** untuk mengganti slide.

Buka `Start-WebXR.cmd` atau jalankan dari folder ini dengan Node.js 22.12 atau lebih baru.

```powershell
npm ci
npm run dev
```

`npm run build` membuat halaman dan aset di `dist/client` serta handler di `dist/server/index.js`. `npm run preview` menjalankan build di localhost, termasuk rute tanya jawab AISUBS.

## Headset

Buka URL HTTPS di browser headset, pilih kelas dan materi, lalu tekan **Masuk VR**. Gunakan thumbstick kiri untuk berjalan mengikuti arah pandang. Arahkan controller ke panel dan tekan trigger untuk memilih. A memilih aksi utama, B atau Y maju slide, X mundur. Grip menyalakan atau menghentikan mikrofon. Tekan thumbstick untuk memusatkan panel.

Pilih berkas materi sebelum masuk VR. Panel di headset menyediakan mikrofon, papan ketik, kontrol suara, dan tombol untuk memusatkan panel.

## Materi dan suara

- Unggah PPTX, PPT, PDF, atau gambar maksimal 35 MB, sampai 60 slide. PDF mempertahankan desain. Pratinjau PPTX mendukung teks, gambar, bentuk dasar, dan tabel. PPT lama mengambil isi teks per slide. Aktifkan OCR di pengaturan sebelum mengimpor gambar jika diperlukan.
- Mode otomatis memakai `gpt-6.1-sol` lewat AISUBS ketika server siap. Mode offline memakai rekaman dan naskah dari build. Opsi kunci pribadi menyimpannya hanya di browser pemilik. Mode AI mengirim konteks teks ke AISUBS melalui server aplikasi.
- Pilih **Formal** atau **Santai di kelas** lewat **Pengaturan → Gaya bicara NPC**. Di VR, tombol gaya tersedia di panel saat bersiap dan saat presentasi. Pilihan ini memengaruhi dialog berikutnya yang disusun NPC, termasuk pertanyaan lanjutan dan masukan.
- Setiap NPC punya satu suara Indonesia dan satu suara Inggris. Suara mengikuti ID avatar saat posisi duduk diacak. **Formal** dan **Santai di kelas** memakai identitas suara yang sama dengan cara bicara berbeda. **Rekaman NPC** dan **Otomatis** memakai rekaman VoxCPM2 yang sama untuk pertanyaan dan masukan bawaan.
- **Otomatis** memakai VoxCPM2 untuk dialog baru jika server inferensi tersedia. VoxCPM2 menerima referensi suara karakter pada bahasa yang dipilih serta arahan intonasi berdasarkan gaya dan jenis dialog. Dialog AI tetap tampil sebagai teks jika suara yang cocok belum tersedia. [Kontrol suara VoxCPM2](https://voxcpm.readthedocs.io/en/latest/models/voxcpm2.html#controllable-generation)
- Browser mentranskrip rekaman mikrofon di perangkat. Tinjau atau edit hasilnya sebelum dikirim. Arah suara NPC menyesuaikan posisi dan pandangan pemain. Jika NPC berada di luar pandangan, nama dan teksnya muncul di area pandang.
- Materi, ruang, bahasa, durasi, topik, pilihan kamera, sumber suara, dan gaya bicara tersimpan di browser yang sama.

## Aset

- **Kelas universitas** memakai meja dan kursi Blender tim, podium, proyektor, dan monitor presenter.
- **IF 110** memakai empat baris kursi kayu, keramik, pintu oranye, gorden bermotif, dan layar PPT. Versi WebXR ini mengikuti foto IF 101 milik tim sebagai dasar adaptasi. [Model Blender](../assets/blender/NARA-IF-110.blend)
- **Seminar Oxford** memakai dua busur kursi berlapis kain, lantai kayu, jendela tinggi, rak buku, dan area presentasi di sisi yang terbuka. NPC menghadap ke tengah, dengan lorong di antara kedua sisi baris. [Model Blender](../assets/blender/NARA-Oxford-Seminar.blend)

Di setiap ruang, 24 anggota audiens diambil acak dari 30 profil Rocketbox. Gerakan memakai data duduk, bicara, dan angkat tangan dari NARA dengan penyesuaian kerangka di browser. [Daftar aset dan lisensi](../docs/ASSETS.md)

Aset WebXR untuk build publik tersedia di `public/media/`. Untuk mengganti aset tersebut, ekspor ulang dari repo NARA dengan Blender 5.2, Pillow, dan soundfile.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- rooms avatars
python scripts/export-static.py
```

Untuk membangun ulang model IF 110 dan Seminar Oxford dari skrip, jalankan Blender dari folder `webxr`.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P ../tools/nara_prepare_web_rooms.py -- all
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- if110 oxford
```

Saat deploy Worker, binding `ASSETS` menunjuk ke `dist/client`. Handler dan aset perlu berada pada origin HTTPS yang sama untuk dipakai dari headset.

## Hosting di Netlify

Jalankan dari folder `webxr`. Netlify menyajikan `dist/client` dan menjalankan tanya jawab AISUBS di `/api/turn`.

Netlify Functions membaca kunci AISUBS dari **NARA_AISUBS_API_KEY** atau dari entri **aisubs-key** di store privat Netlify Blobs **nara-runtime**.

Untuk menyintesis pertanyaan baru dengan VoxCPM2, jalankan server inferensi terpisah dengan vLLM-Omni dan HTTPS. Atur variabel ini untuk Netlify Functions di Production lalu deploy ulang. [Panduan menjalankan VoxCPM2 di vLLM-Omni](https://github.com/vllm-project/vllm-omni/blob/main/recipes/OpenBMB/VoxCPM2.md)

- **NARA_VOXCPM_URL** berisi alamat HTTPS server sampai endpoint `/v1/audio/speech` atau URL dasarnya.
- **NARA_VOXCPM_API_KEY** berisi token Bearer yang diterima server inferensi.
- **NARA_VOXCPM_MODEL** opsional jika server memakai alias untuk `openbmb/VoxCPM2`.
- **NARA_VOXCPM_VOICES** opsional untuk menetapkan nama suara terdaftar per avatar dan bahasa, misalnya `{"Female_Adult_01":{"id":"nadia-id","en":"nadia-en"}}`. Konfigurasi lama berupa satu nama masih berlaku untuk kedua bahasa. Secara default server memakai rekaman `feedback_id.ogg` atau `feedback_en.ogg` avatar dari situs NARA sebagai referensi suara.

Server mengirim arahan ekspresi bersama teks dialog ke VoxCPM2. Browser memainkan streaming PCM 48 kHz dari posisi NPC. Jika streaming gagal, dialog tetap dapat dibaca dan pemutaran ulang mencoba suara avatar yang sama. Pemutaran ulang dialog yang selesai memakai salinan audio dalam memori sesi. Fungsi suara memakai batas bersama 120 permintaan per hari WIB.

Bank latihan memuat 360 klip VoxCPM2 untuk 30 avatar, dua bahasa, dua gaya bicara, dan tiga dialog per gaya. Rekaman latihan dan dialog live memakai referensi sintetis Supertonic 3 yang sama untuk setiap pasangan avatar dan bahasa. [Model Supertonic 3](https://huggingface.co/supertone-oss-archive/supertonic-3)

```powershell
npm run build:netlify
npx netlify-cli@27.20.1 dev --offline
```

Untuk deploy dari Git, pilih `webxr` sebagai direktori dasar. Netlify CLI juga dapat mengunggah hasil build dan fungsi dari folder ini.

Situs produksi dapat dibuka tanpa login. Kunci bawaan dibaca oleh fungsi Netlify dari penyimpanan privat proyek. Kuota bersama mencakup maksimal 120 permintaan AI per hari WIB. Saat kuota habis, latihan bisa dilanjutkan dengan naskah bawaan atau memakai kunci pribadi. Saat menunggu AI, pilih **Pakai naskah bawaan** untuk langsung melanjutkan sesi. [NARA WebXR di Netlify](https://nara-studio-webxr.netlify.app)
