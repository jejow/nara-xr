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
- Browser mentranskrip rekaman mikrofon di perangkat. Tinjau atau edit hasilnya sebelum dikirim. **Sumber suara NPC → Otomatis** mengutamakan VoxCPM2 jika server aktif. Dialog bawaan bahasa Indonesia sudah menyertakan 12 klip VoxCPM2 dengan dua suara sintetis untuk kedua gaya. Pilih **Suara lokal** untuk memakai rekaman lama, Piper, atau suara perangkat. Pengunduhan awal model Piper memerlukan internet. [Model Piper Indonesia Q8](https://huggingface.co/okasi/piper-indonesian-news-tts-onnx-q8)
- Arah suara NPC menyesuaikan posisi dan pandangan pemain saat memakai rekaman, Piper, atau streaming suara. Jika NPC berada di luar pandangan, nama dan teksnya muncul di area pandang.
- Materi, ruang, bahasa, durasi, topik, pilihan kamera, sumber suara, dan gaya bicara tersimpan di browser yang sama.

## Aset

Kelas universitas memakai meja dan kursi Blender tim, podium, proyektor, dan monitor presenter. IF 110 memakai kursi kayu dan layar. Di setiap ruang, 24 anggota audiens diambil acak dari 30 profil Rocketbox. Gerakan memakai data duduk, bicara, dan angkat tangan dari NARA dengan penyesuaian kerangka di browser. [Daftar aset dan lisensi](public/media/credits/ASSETS.md)

Aset WebXR untuk build publik tersedia di `public/media/`. Untuk mengganti aset tersebut, ekspor ulang dari repo NARA dengan Blender 5.2, Pillow, dan soundfile.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' -b --python-exit-code 20 -P scripts/export-blender.py -- rooms avatars
python scripts/export-static.py
```

Saat deploy Worker, binding `ASSETS` menunjuk ke `dist/client`. Handler dan aset perlu berada pada origin HTTPS yang sama untuk dipakai dari headset.

## Hosting di Netlify

Jalankan dari folder `webxr`. Netlify menyajikan `dist/client` dan menjalankan tanya jawab AISUBS di `/api/turn`.

Netlify Functions membaca kunci GPT dan ElevenLabs dari store privat Netlify Blobs bernama **nara-runtime** dengan nama **aisubs-key** dan **elevenlabs-key**. Keduanya juga menerima konfigurasi server melalui environment variable **NARA_AISUBS_API_KEY** dan **ELEVENLABS_API_KEY**.

Untuk menyintesis pertanyaan baru dengan VoxCPM2, jalankan server inferensi terpisah dengan vLLM-Omni dan HTTPS. Atur variabel ini untuk Netlify Functions di Production lalu deploy ulang. [Panduan menjalankan VoxCPM2 di vLLM-Omni](https://github.com/vllm-project/vllm-omni/blob/main/recipes/OpenBMB/VoxCPM2.md)

- **NARA_VOXCPM_URL** berisi alamat HTTPS server sampai endpoint `/v1/audio/speech` atau URL dasarnya.
- **NARA_VOXCPM_API_KEY** berisi token Bearer yang diterima server inferensi.
- **NARA_VOXCPM_MODEL** opsional jika server memakai alias untuk `openbmb/VoxCPM2`.
- **NARA_VOXCPM_VOICES** opsional untuk menetapkan nama suara yang terdaftar di server per ID avatar, misalnya `{"Female_Adult_01":"nadia","Male_Adult_01":"raka"}`. Profil lain memakai voice design dari karakter dan gaya bicara. Untuk timbre yang konsisten pada semua dialog, gunakan suara terdaftar.

Untuk cadangan ElevenLabs, masukkan Voice ID yang telah diuji dengan API akun di konfigurasi Netlify Production dan deploy ulang.

- **ELEVENLABS_VOICE_IDS** berisi Voice ID bahasa Inggris yang dipisahkan koma. Untuk sepasang suara, tempatkan suara perempuan lalu laki-laki mengikuti urutan profil NPC.
- **ELEVENLABS_INDONESIAN_VOICES** menerima JSON seperti {"female":["voiceNadia","voiceMaya"],"male":["voiceRaka"]} untuk Voice Design dalam bahasa Indonesia. Jika diperlukan, properti "avatars" dapat memetakan ID karakter langsung ke Voice ID, misalnya "avatars":{"Female_Adult_01":"voiceNadia"}. Penetapan suara mengikuti profil NPC meski tempat duduknya diacak. Saat profil belum punya suara Indonesia terkonfigurasi, dialog Indonesia dibacakan dengan suara lokal.

Server mengirim teks dialog NPC ke VoxCPM2 jika terkonfigurasi, atau ke ElevenLabs untuk bahasa yang terkonfigurasi jika server VoxCPM2 belum tersedia. Browser memainkan streaming PCM 48 kHz dari VoxCPM2 atau 24 kHz dari ElevenLabs dari posisi penanya. Suara lokal disiapkan di latar belakang dan digunakan jika streaming gagal sebelum NPC mulai bicara. Putar ulang untuk memakai suara lokal jika streaming terputus di tengah dialog. Pemutaran ulang dialog cloud yang selesai memakai salinan audio dalam memori sesi. Fungsi suara memakai batas bersama 120 permintaan per hari WIB. Saat dialog ElevenLabs diputar, judul halaman mencantumkan elevenlabs.io untuk atribusi.

Klip bawaan `public/media/voxcpm2/` dibuat dengan Voice Design OpenBMB dan memakai keluaran sintetis sebagai referensi suara. [Model VoxCPM2](https://huggingface.co/openbmb/VoxCPM2)

```powershell
npm run build:netlify
npx netlify-cli@27.20.1 dev --offline
```

Untuk deploy dari Git, pilih `webxr` sebagai direktori dasar. Netlify CLI juga dapat mengunggah hasil build dan fungsi dari folder ini.

Situs produksi dapat dibuka tanpa login. Kunci bawaan dibaca oleh fungsi Netlify dari penyimpanan privat proyek. Kuota bersama mencakup maksimal 120 permintaan AI per hari WIB. Saat kuota habis, latihan bisa dilanjutkan dengan naskah bawaan atau memakai kunci pribadi. Saat menunggu AI, pilih **Pakai naskah bawaan** untuk langsung melanjutkan sesi. [NARA WebXR di Netlify](https://nara-studio-webxr.netlify.app)
