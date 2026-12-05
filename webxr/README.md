# NARA WebXR

NARA berjalan di browser sebagai ruang latihan presentasi 3D dengan model Blender dan aset audiens dari proyek NARA.

## Laptop

Gunakan **WASD** untuk berjalan mengikuti arah pandang, seret pratinjau untuk menoleh, dan pakai **← / →** untuk mengganti slide.

Buka `Start-WebXR.cmd` atau jalankan dari folder ini dengan Node.js 22.12 atau lebih baru.

```powershell
npm ci
npm run dev
```

`npm run build` membuat halaman dan aset di `dist/client` serta handler di `dist/server/index.js`. `npm run preview` menjalankan Live AI dan VoxCPM2 di localhost jika variabel server di bagian Netlify tersedia di lingkungan proses.

## Headset

Buka URL HTTPS di browser headset, pilih kelas dan materi, lalu tekan **Masuk VR**. Gunakan thumbstick kiri untuk berjalan mengikuti arah pandang. Arahkan controller ke panel dan tekan trigger untuk memilih. A memilih aksi utama, B atau Y maju slide, X mundur. Grip menyalakan atau menghentikan mikrofon. Tekan thumbstick untuk memusatkan panel.

Pilih berkas materi sebelum masuk VR. Panel di headset menyediakan mikrofon, papan ketik, kontrol suara, dan tombol untuk memusatkan panel.

## Materi dan suara

- Unggah PPTX, PPT, PDF, atau gambar maksimal 35 MB, sampai 60 slide. PDF mempertahankan desain. Pratinjau PPTX mendukung teks, gambar, bentuk dasar, dan tabel. PPT lama mengambil isi teks per slide. Aktifkan OCR di pengaturan sebelum mengimpor gambar jika diperlukan.
- Live AI memakai `gpt-6.1-sol` lewat AISUBS. Server aplikasi meneruskan konteks teks untuk menyusun pertanyaan, pertanyaan lanjutan, dan umpan balik.
- Audiens memakai penjelasan yang disimpan pemain, cuplikan slide, dan jawaban sebelumnya untuk memilih hal yang perlu diperjelas. Slide yang sempat dibuka dibedakan dari materi tambahan. Tinjau hasil transkripsi mikrofon sebelum menyimpan catatan atau mengirim jawaban.
- Setelah seluruh tanya jawab selesai, panel **Saran akhir** menampilkan kekuatan, prioritas perbaikan beserta konteks dan langkah konkret, serta latihan berikutnya. Di headset, buka halaman laporan dengan tombol **Sebelumnya** dan **Berikutnya**. VoxCPM2 membacakan ringkasan jika server suara tersedia.
- Pilih **Formal** atau **Santai di kelas** lewat **Pengaturan → Gaya bicara NPC**. Di VR, tombol gaya tersedia di panel saat bersiap dan saat presentasi. Pilihan ini memengaruhi dialog berikutnya yang disusun NPC, termasuk pertanyaan lanjutan dan masukan.
- VoxCPM2 memakai satu referensi Indonesia dan satu referensi Inggris untuk setiap NPC. Referensi mengikuti ID avatar saat kursinya diacak. **Formal** dan **Santai di kelas** memakai identitas suara yang sama dengan cara bicara berbeda. [Kontrol suara VoxCPM2](https://voxcpm.readthedocs.io/en/latest/models/voxcpm2.html#controllable-generation)
- Saat diberi giliran bertanya, NPC mengucapkan pembuka dari klip VoxCPM2 yang dirender di GPU Colab. Aset MP3 memakai referensi suara avatar dan bahasa yang sama dengan pertanyaan Live AI, yang dibacakan setelah pembuka selesai.
- **Tampilkan dialog saat suara siap** menyelaraskan teks dengan saat audio mulai diputar. Pada server CPU Modal, pemutar menunggu seluruh kalimat agar suara mengalir tanpa jeda akibat inferensi. Pilih **Tampilkan teks dulu** jika ingin membaca selama audio disiapkan. Estimasi diperbarui dari waktu pemuatan yang teramati.
- Browser mentranskrip rekaman mikrofon di perangkat. Tinjau atau edit hasilnya sebelum dikirim. Arah suara NPC menyesuaikan posisi dan pandangan pemain. Jika NPC berada di luar pandangan, nama dan teksnya muncul di area pandang.
- Materi, ruang, bahasa, durasi, topik, kamera, sinkronisasi suara, dan gaya bicara tersimpan di browser yang sama.

## Aset

- **Kelas universitas** memakai meja dan kursi Blender tim, podium, proyektor, dan monitor presenter.
- **IF 110** memakai empat baris kursi kayu, keramik, pintu oranye, gorden bermotif, dan layar PPT. Versi WebXR ini mengikuti foto IF 101 milik tim sebagai dasar adaptasi. [Model Blender](../assets/blender/NARA-IF-110.blend)
- **Ruang Seminar** memakai dua busur kursi berlapis kain, lantai kayu, jendela tinggi, rak buku, dan area presentasi di sisi yang terbuka. NPC menghadap ke tengah, dengan lorong di antara kedua sisi baris. [Model Blender](../assets/blender/NARA-Oxford-Seminar.blend)

Di setiap ruang, 24 anggota audiens diambil acak dari 30 profil Rocketbox. Gerakan memakai data duduk, bicara, dan angkat tangan dari NARA dengan penyesuaian kerangka di browser. [Daftar aset dan lisensi](../docs/ASSETS.md)

Aset WebXR untuk build publik tersedia di `public/media/`. Untuk mengganti aset tersebut, ekspor ulang dari repo NARA dengan Blender 5.2, Pillow, dan soundfile.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- rooms avatars
python scripts/export-static.py
```

Untuk membangun ulang model IF 110 dan Ruang Seminar dari skrip, jalankan Blender dari folder `webxr`.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P ../tools/nara_prepare_web_rooms.py -- all
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- if110 oxford
```

Host `dist/client` dan rute Live AI serta VoxCPM2 di origin HTTPS yang sama untuk browser headset. Handler Worker di `dist/server/index.js` menyediakan rute Live AI dengan binding `ASSETS` dan `NARA_AISUBS_API_KEY`. Rute suara tersedia melalui Netlify Functions.

## Hosting di Netlify

Jalankan dari folder `webxr`. Netlify menyajikan `dist/client` dan menjalankan tanya jawab AISUBS di `/api/turn`.

Netlify Functions membaca kunci AISUBS dari **NARA_AISUBS_API_KEY** atau dari entri **aisubs-key** di store privat Netlify Blobs **nara-runtime**.

Produksi menyintesis dialog dengan VoxCPM2 di CPU Modal. Dari akar repo, jalankan `modal deploy tools/nara_voxcpm_modal.py` untuk menyiapkan server dengan model GGUF dan bank referensi NPC yang disertakan. Aktifkan proxy token pada environment Modal yang menjalankan server. Container berhenti saat tidak aktif dan dimuat kembali pada permintaan berikutnya. [Proxy token Modal](https://modal.com/docs/guide/webhook-proxy-auth)

Simpan konfigurasi produksi sebagai objek JSON dengan properti `url` dan `token` pada entri **voxcpm-config** di store privat Netlify Blobs **nara-runtime**. Untuk lingkungan lain, Netlify Functions juga menerima variabel server berikut.

- **NARA_VOXCPM_URL** berisi alamat HTTPS server sampai endpoint `/v1/audio/speech` atau URL dasarnya.
- **NARA_VOXCPM_API_KEY** berisi token Bearer yang diterima server inferensi.
- **NARA_VOXCPM_MODEL** opsional jika server memakai alias untuk `openbmb/VoxCPM2`.
- **NARA_VOXCPM_VOICES** opsional untuk menetapkan nama suara terdaftar per avatar dan bahasa, misalnya `{"Female_Adult_01":{"id":"nadia-id","en":"nadia-en"}}`. Konfigurasi lama berupa satu nama masih berlaku untuk kedua bahasa. Secara default server memakai rekaman `feedback_id.ogg` atau `feedback_en.ogg` avatar dari situs NARA sebagai referensi suara.

Server mengirim arahan ekspresi bersama teks dialog ke VoxCPM2. Browser memainkan streaming PCM 48 kHz dari posisi NPC. Jika streaming gagal, dialog tetap dapat dibaca dan pemutaran ulang mencoba suara avatar yang sama. Pemutaran ulang dialog yang selesai memakai salinan audio dalam memori sesi. Fungsi suara memakai batas bersama 120 permintaan per hari WIB.

Enam puluh klip sintetis Supertonic 3 menjadi masukan referensi bagi VoxCPM2. Bank referensi menyimpan satu klip per avatar dan bahasa. [Model Supertonic 3](https://huggingface.co/supertone-oss-archive/supertonic-3)

Untuk uji suara Vibi, set variabel server `NARA_VIBI_API_KEY` pada deploy yang ingin diuji. Netlify meminta MP3 Eleven v4 Turbo dengan satu ID suara tetap per NPC dan bahasa dari `netlify/vibi-voices.json`. Browser memainkan ulang klip dari memori sesi. Deploy Vibi memakai batas bersama enam sintesis per hari WIB untuk menjaga kredit uji. [Dokumentasi Vibi](https://vibi.pro/docs/tts/text-to-speech)

```powershell
npm run build:netlify
npx netlify-cli@27.20.1 dev --offline
```

Untuk deploy dari Git, pilih `webxr` sebagai direktori dasar. Netlify CLI juga dapat mengunggah hasil build dan fungsi dari folder ini.

Situs produksi dapat dibuka tanpa login. Fungsi Netlify membaca kredensial dari penyimpanan privat proyek. Kuota bersama mencakup maksimal 120 permintaan AI per hari WIB. Jika dialog gagal dimuat, pilih **Coba lagi** atau **Akhiri latihan**. [NARA WebXR di Netlify](https://nara-studio-webxr.netlify.app)
