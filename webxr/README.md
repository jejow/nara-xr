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
- **Sumber suara NPC → Otomatis** memakai VoxCPM2 untuk naskah bawaan bahasa Indonesia dan Inggris. Pertanyaan pertama disampaikan dengan rasa ingin tahu, pertanyaan berikutnya lebih reflektif, dan masukan bernada suportif. Gaya Formal menekankan artikulasi dan tempo terukur. Gaya Santai di kelas memakai intonasi percakapan dan jeda pendek. [Kontrol suara VoxCPM2](https://voxcpm.readthedocs.io/en/latest/models/voxcpm2.html#controllable-generation)
- Browser mentranskrip rekaman mikrofon di perangkat. Tinjau atau edit hasilnya sebelum dikirim. **Suara lokal** memakai rekaman sebelumnya, Piper, atau suara perangkat. Pengunduhan awal model Piper memerlukan internet. [Model Piper Indonesia Q8](https://huggingface.co/okasi/piper-indonesian-news-tts-onnx-q8)
- Arah suara NPC menyesuaikan posisi dan pandangan pemain saat memakai rekaman, Piper, atau streaming suara. Jika NPC berada di luar pandangan, nama dan teksnya muncul di area pandang.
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
- **NARA_VOXCPM_VOICES** opsional untuk menetapkan nama suara yang terdaftar di server per ID avatar, misalnya `{"Female_Adult_01":"nadia","Male_Adult_01":"raka"}`. Referensi suara terdaftar menjaga timbre saat bahasa, tempo, dan ekspresi berubah. Profil tanpa referensi memakai Voice Design berdasarkan karakter NPC.

Server mengirim arahan ekspresi bersama teks dialog ke VoxCPM2. Browser memainkan streaming PCM 48 kHz dari tempat NPC duduk. Suara lokal digunakan untuk dialog baru jika layanan inferensi belum dikonfigurasi atau gagal sebelum NPC mulai bicara. Putar ulang untuk memakai suara lokal jika streaming terputus di tengah dialog. Pemutaran ulang dialog yang selesai memakai salinan audio dalam memori sesi. Fungsi suara memakai batas bersama 120 permintaan per hari WIB.

Klip bawaan `public/media/voxcpm2/` memakai dua referensi suara sintetis VoxCPM2 yang sama untuk kedua bahasa. Arah ekspresi mengikuti pengaturan pada server. [Model VoxCPM2](https://huggingface.co/openbmb/VoxCPM2)

```powershell
npm run build:netlify
npx netlify-cli@27.20.1 dev --offline
```

Untuk deploy dari Git, pilih `webxr` sebagai direktori dasar. Netlify CLI juga dapat mengunggah hasil build dan fungsi dari folder ini.

Situs produksi dapat dibuka tanpa login. Kunci bawaan dibaca oleh fungsi Netlify dari penyimpanan privat proyek. Kuota bersama mencakup maksimal 120 permintaan AI per hari WIB. Saat kuota habis, latihan bisa dilanjutkan dengan naskah bawaan atau memakai kunci pribadi. Saat menunggu AI, pilih **Pakai naskah bawaan** untuk langsung melanjutkan sesi. [NARA WebXR di Netlify](https://nara-studio-webxr.netlify.app)
