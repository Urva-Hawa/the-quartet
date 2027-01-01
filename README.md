# Smart Tremor Monitor — versi siap upload

Paket ini mempertahankan layout pastel, sensor, roll/pitch, grafik 25 sampel, indikator dan CSV. Kodenya untuk demo akademik, bukan alat medis tervalidasi. Baca langkah berikut sebelum upload.

## 1. Persiapan
- JANGAN upload kode lama yang mengandung access key Antares. Ganti/regenerasi access key yang sudah sempat dibagikan dan perbarui firmware ESP32 serta backend dengan key yang baru. Jangan bagikan key baru melalui chat, repository, atau frontend.
- Jika pernah terunggah ke GitHub, hapus rahasia dari riwayat Git juga; rotasi key tetap diperlukan.
- Buka ZIP. Unggah file index.html, app.js, config.js, proxy.py, README.md, dan .gitignore ke root repository yang sudah kamu buat. Jangan upload ZIP sebagai satu file pengganti isinya.
- Tidak butuh library Python eksternal. Tailwind dan Chart.js dimuat dari CDN melalui internet.

## 2. Hosting backend + website di Render (paling sederhana)
1. Buka https://render.com/ dan masuk dengan akun GitHub.
2. New → Web Service. Hubungkan repository smart-tremor-monitor, branch main. Pilih runtime Python. Paket gratis bila tersedia dan sesuai kebutuhan demo.
3. Build Command: `python -m py_compile proxy.py`
4. Start Command: `python proxy.py`
5. Isi Environment Variables, bukan kode:
   - ANTARES_ACCESS_KEY = access key yang baru (rahasia).
   - ANTARES_APP_NAME = SmartTremorMonitor (sesuaikan dengan aplikasi sebenarnya).
   - ANTARES_DEVICE_NAME = smart-tremor-monitor (sesuaikan dengan perangkat sebenarnya).
   - DEMO_ACCESS_TOKEN = buat kode akses demo acak panjang, berbeda dari key Antares (mis. gunakan generator password; jangan commit atau bagikan publik).
   - FRONTEND_ORIGIN = https://USERNAME.github.io (isi ketika akan memakai GitHub Pages; tanpa akhir slash dan nama repository).
6. Deploy. Render memberikan URL HTTPS layanan. Buka URL utama layanan: website sudah tersedia sekaligus dengan proxy. Buka /health untuk mengecek proses server, bukan untuk membuktikan koneksi Antares.
7. Ketik kode demo pada kolom dashboard, klik Hubungkan. Nyalakan ESP32 dan lihat apakah ID data berubah. Tulisan Antares API aktif tetapi menunggu data baru berarti endpoint merespons, belum membuktikan sensor mengirim data terbaru.
8. Jika belum berhasil, periksa nama app/device, key baru, log deploy, akses jaringan ESP32, dan endpoint Antares. Hosting gratis dapat mengalami cold start. Kode ini ditujukan untuk demo kecil; bukan sistem produksi.

## 3. GitHub Pages (domain tambahan, sesuai arahan dosen)
- Setelah Render berhasil, edit config.js di GitHub. Isi ONLINE_BACKEND dengan URL HTTPS layanan Render yang benar, mis. "https://nama-layanan.onrender.com" (bukan URL contoh).
- Pastikan FRONTEND_ORIGIN di Render sesuai domain GitHub Pages kamu. Jangan masukkan access key atau DEMO_ACCESS_TOKEN di config.js.
- Settings → Pages → Deploy from a branch → main → /(root) → Save.
- Buka alamat Pages yang muncul. Masukkan kode demo secara langsung (tidak masuk kode website). Tidak perlu memasang Python di HP.
- Website publik hanya memuat tampilan dan mode simulasi; data live perlu kode demo. Ini hanya proteksi sederhana untuk demonstrasi, bukan autentikasi klinis. Jangan unggah data pribadi/pasien.

## 4. Dasar klasifikasi
Referensi: *Accelerometric Classification of Resting and Postural Tremor Amplitude*, Sensors (2023), 23(20), 8621, https://doi.org/10.3390/s23208621 ; Section 2.3–2.9, Table 2.

Jurnal: skor asli 0,1,2,3,4 menggunakan rating amplitudo klinis. Prototipe menggabungkan 1–2 sehingga ada empat kategori. Model khusus resting tremor, sensor pergelangan (Wrist Mean Acceleration):
    TR = 9.522 * T^0.089 - 5.949
T adalah mean absolute acceleration dalam g setelah pemrosesan sesuai jurnal, BUKAN dyn_accel biasa. Jurnal memakai sensor wrist 100 Hz, trial 20 detik, membuang 2 detik pertama dan bandpass Butterworth orde 6 pada 3–12 Hz untuk metrik percepatan. Konformitas model 77.4% pada dataset validasi JURNAL, bukan akurasi alat ini. Dataset berasal dari pasien; belum tentu berlaku untuk mahasiswa sehat maupun gerakan sukarela.

Dengan pembulatan ke skor terdekat (0–4), titik potong 0.5, 2.5 dan 3.5 menghasilkan:
| Kategori | T (g), pembulatan tampilan | T (m/s²), pembulatan |
|---|---:|---:|
| Normal / skor 0 model | < 0.012545 | < 0.1230 |
| Ringan / skor 1–2 model | 0.012545 hingga < 0.260974 | 0.1230 hingga < 2.5593 |
| Sedang / skor 3 model | 0.260974 hingga < 0.917161 | 2.5593 hingga < 8.9943 |
| Berat / skor 4 model | >= 0.917161 | >= 8.9943 |

Perhitungan internal menggunakan nilai tak dibulatkan. Batas ini adalah hasil turunan matematis dari model jurnal dan adaptasi empat kategori, bukan batas klinis universal.
Model memerlukan pemeriksaan metode pemilihan sumbu dan filter sesuai skrip penulis (https://doi.org/10.17605/OSF.IO/MP5HA). Firmware asli BELUM tersedia untuk diperiksa. Jangan menamai data dyn_accel sebagai T.

### Mode 1: Uji prototipe (default, kompatibel data lama)
Ambang mean 25 sampel unik gyro_dps diambil dari titik tengah mean hasil PPT:
- Normal < 10.94 °/s
- Ringan 10.94 sampai < 29.71 °/s
- Sedang 29.71 sampai < 54.29 °/s
- Berat >= 54.29 °/s
Sampel 25 mengikuti ringkasan PPT sebagai usulan. Pengumpulan melalui API setiap 2 detik hanya untuk dashboard, bukan sampling sensor; karena data latest saja, beberapa sampel dapat terlewat. Threshold belum divalidasi dan harus diuji ulang terhadap pengukuran referensi independen. Bukan batas dari jurnal. Piezo hanya pendukung karena respons pilot tidak konsisten.

### Mode 2: Model jurnal (opsional, belum aktif pada payload lama)
Frontend hanya menghitung jika firmware benar-benar menyediakan dua bidang baru:
    "tremor_mean_accel_g": <mean absolute acceleration hasil pengolahan sesuai jurnal>,
    "tremor_protocol": "rest_wrist_3_12hz_v1"
Kedua field harus berasal dari firmware/pipeline yang sudah diperiksa. Jangan menambahkan nilai perkiraan hanya supaya indikator muncul.
Jika belum ada field, dashboard menampilkan "—" dan penjelasan data yang dibutuhkan. Tidak fallback diam-diam ke nilai gyro. Untuk postural tremor model koefisien berbeda. Firmware perlu diperiksa dan disesuaikan terlebih dahulu. Polling 2 detik (0,5 Hz) tidak dapat menggantikan sinyal sampling 100 Hz dan tidak mampu melakukan filter 3–12 Hz.
Simulasi menyediakan contoh angka buatan untuk mengetes UI/model; bukan data jurnal atau subjek. Untuk mode gyro, tunggu 25 sampel (sekitar 48–50 detik); mode jurnal bisa langsung diperlihatkan pada simulasi.

Referensi hardware dan IoT: Saez et al. (2025), ELENA Project, https://doi.org/10.3390/s25092763. ELENA tidak menetapkan threshold 4 kategori.

## 5. Pengujian dan MQTT
- Tentukan relawan dewasa, persetujuan, prosedur sesuai aturan kampus, posisi resting dan durasi tetap. Gunakan gerakan sukarela terkontrol sebagai simulasi, jangan klaim pasien Parkinson.
- Kalibrasi sensor, ambil label referensi independen (mis. rekaman video/alat pembanding); jangan menggunakan output indikator untuk menjadi label benar.
- Gunakan data terpisah untuk kalibrasi dan validasi; laporkan jumlah sampel, kesalahan dan overlap.
- Bukti MQTT harus berasal dari sketch ESP32 (library MQTT/connect/publish), serial log publish, dan broker/subscriber atau konfirmasi penerimaan yang cocok. Website hanya mengambil data via API HTTPS dan tidak membuktikan protokol ESP32.
- Saat demo, tunjukkan data sensor asli dari jaringan lain, perubahan ID/waktu, dan status. CSV menyimpan sampel dalam sesi, termasuk kolom source (ANTARES/SIMULASI) dan metode. Unduh sebelum mengganti sumber/metode/kondisi.

## 6. Menjalankan lokal (opsional)
PowerShell (Windows), dari folder file:
    $env:ANTARES_ACCESS_KEY = "<key-baru>"
    $env:DEMO_ACCESS_TOKEN = "<kode-demo-acak>"
    python proxy.py
Buka http://127.0.0.1:8000, bukan membuka file HTML langsung. Tanpa konfigurasi, hanya simulasi yang berfungsi. Tidak perlu mengisi config.js untuk mode satu-server/lokal.

## 7. Hal yang belum diuji
Kode diuji sintaks dan logika klasifikasi serta respons proxy dengan data tiruan. Belum diuji koneksi Antares asli, firmware ESP32, MQTT broker, atau deployment akun Render/GitHub. Kode tidak mengubah firmware dan belum merupakan validasi klinis.
