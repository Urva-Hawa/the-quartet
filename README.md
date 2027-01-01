# Smart Tremor Monitor — pembaruan dashboard firmware MQTT

Paket pembaruan ini khusus untuk firmware baru yang mengirim `gyro_peak_x_dps`, `mode`, `frequency_hz` dan flag validitas per window 10 detik. Ini bukan firmware Arduino, bukan pengganti kalibrasi, dan bukan alat diagnosis medis tervalidasi.

## 1. Update repository GitHub yang sudah ada

1. Ekstrak ZIP. Masuk ke https://github.com/Urva-Hawa/smart-tremor-monitor.
2. Klik **Add file → Upload files**. Pilih empat file di dalam ZIP: `index.html`, `app.js`, `proxy.py`, `README.md`. Unggah di root, bukan di subfolder. File lama dengan nama sama akan diganti.
3. Pertahankan `config.js` dan `.gitignore` yang sudah ada. Jika `config.js` belum ada, buat dengan isi `window.ONLINE_BACKEND = "";`.
4. Klik **Commit changes** ke branch `main`. Karena GitHub Pages sudah diaktifkan dari main /root, tunggu deployment selesai di tab **Actions**.
5. Buka https://urva-hawa.github.io/smart-tremor-monitor/ . Refresh dengan Ctrl+F5.
6. Untuk memeriksa tampilan sebelum backend siap, klik **Ganti ke Simulasi**, pilih Normal/Ringan/Sedang/Berat atau data tidak valid. Angka simulasi adalah buatan, bukan pembacaan alat. Setiap kondisi menghasilkan contoh langsung dan setiap 10 detik.

**Keamanan:** repository bersifat publik. Jangan unggah sketch Arduino yang berisi access key, password WiFi, data identitas relawan, atau kode akses demo. Access key yang pernah dibagikan perlu diganti/regenerasi, lalu key baru digunakan di firmware dan backend. Jika key sebelumnya sudah diunggah di GitHub, hapus dari riwayat Git juga. Jangan memasukkan key atau kode demo di config.js.

## 2. Hubungkan data sensor asli dengan backend Render

GitHub Pages hanya menjalankan HTML/JS, tidak menjalankan proxy.py. Backend Python mengambil data Antares lewat HTTPS, sedangkan ESP32 memublikasikan ringkasan lewat MQTT.

1. Masuk ke https://render.com/ memakai GitHub. Pilih New → Web Service, hubungkan repository smart-tremor-monitor (branch main) dan runtime Python. Pilih paket gratis jika tersedia dan memadai untuk demo.
2. Isi Build Command: `python -m py_compile proxy.py`
3. Isi Start Command: `python proxy.py`
4. Isi Environment Variables langsung di Render:
   - ANTARES_ACCESS_KEY = access key baru (rahasia, sama dengan firmware).
   - ANTARES_APP_NAME = SmartTremorMonitor (sesuaikan nama aplikasi Antares).
   - ANTARES_DEVICE_NAME = smart-tremor-monitor (sesuaikan nama perangkat).
   - DEMO_ACCESS_TOKEN = buat kode acak panjang yang berbeda dari key Antares; jangan dimasukkan ke GitHub.
   - FRONTEND_ORIGIN = https://urva-hawa.github.io (tanpa nama repo atau slash akhir).
5. Deploy. Buka URL HTTPS layanan Render. Buka /health untuk mengecek server berjalan (bukan bukti koneksi Antares). Jika sebelumnya layanan sudah terhubung dengan repo, deploy/redeploy commit terbaru.
6. Edit `config.js` di GitHub dengan URL HTTPS Render yang sebenarnya, misalnya:

   ```js
   window.ONLINE_BACKEND = "https://NAMA-LAYANAN.onrender.com";
   ```

   Ganti URL contoh dengan URL milikmu. Commit, tunggu Pages deploy.
7. Pada dashboard GitHub Pages, masukkan DEMO_ACCESS_TOKEN di kolom Kode akses demo dan klik Hubungkan. Nyalakan ESP32 dengan firmware MQTT terbaru. Dashboard menunggu ID window baru dari Antares sebelum menampilkan kategori live. URL utama Render juga dapat dipakai langsung.
8. Jika belum berhasil, periksa log deploy, nama app/device, key, origin dan koneksi ESP32. Endpoint /health dan tampilan website bukan bukti MQTT. Hosting gratis dapat mengalami cold start. Proteksi kode demo hanya untuk demonstrasi kecil; bukan autentikasi klinis.

## 3. Klasifikasi dan sumber ilmiah

De Fazio et al. (2025), bagian 3.3: https://doi.org/10.1016/j.sintl.2024.100324. Acuan komponen klasifikasi adalah puncak absolut kecepatan sudut giroskop sumbu X, bukan rata-rata gyro_dps atau percepatan mentah.

| Indikator prototipe | Gyro X peak (°/s) |
| --- | --- |
| Normal (skor 0) | < 10 |
| Ringan (gabungan skor 1 dan 2) | 10 hingga < 100 |
| Sedang (skor 3) | 100 hingga < 200 |
| Berat (skor 4) | ≥ 200 |

Ini adaptasi empat kategori (termasuk pemilihan batas inklusif 200), bukan reproduksi keseluruhan neural network/persistensi jurnal atau batas klinis universal. Sumbu sensor dan protokol gerak harus konsisten; gerak di sumbu lain mungkin tidak terdeteksi. Normal berarti intensitas rendah pada sumbu yang diukur, tidak berarti bebas penyakit. Piezo, sudut dan getaran merupakan parameter pendukung.

Van der Linden et al. (2023), https://doi.org/10.3390/s23208621: acuan rentang analisis 3–12 Hz. Firmware mengusulkan sampling 100 Hz, window 10 detik (1000 sampel), toleransi delay sampling 4000 µs dan gate periodisitas (spectral share ≥ 0.50); pengaturan tersebut merupakan keputusan desain prototipe, bukan klaim angka baku klinis dari jurnal. Pada peak ≥10, frekuensi valid diwajibkan. Untuk peak <10, hasil Normal dapat muncul tanpa frekuensi terdeteksi jika kualitas sampling valid.

ELENA Project (2025), https://doi.org/10.3390/s25092763: pendukung desain wearable IoT. Tidak menetapkan empat ambang ini.

Klasifikasi dilakukan di firmware; dashboard membaca lalu memeriksa konsistensi kategori dan flag kualitas. Format firmware lama, sampel tidak utuh, gyro saturasi, gerakan nonperiodik, atau kategori yang tidak konsisten tidak diberi label Normal. Dashboard tidak mengganti klasifikasi dengan model lama (rata-rata 25 sampel atau ambang akselerasi).

## 4. Pengujian fisik dan pembuktian MQTT

1. Di Arduino IDE, gunakan firmware MQTT terbaru. Install PubSubClient (Nick O'Leary) dan ArduinoJson jika belum ada. Pastikan board dan pin sesuai rangkaian. Isi key dan WiFi secara lokal. Kalibrasi dengan posisi sensor sesuai firmware, jangan digerakkan saat kalibrasi.
2. Buka Serial Monitor, baud 230400. Gunakan newline. Untuk uji komunikasi, cari log MQTT CONNECT OK, SUBSCRIBE, PUBLISH local-ok dengan rqi, dan respons ACK oneM2M rsc=2001 untuk rqi yang cocok. Cocokkan window dan payload dengan data Antares. PUBLISH local-ok saja belum membuktikan data tersimpan. Jangan tampilkan key, WiFi password atau topic berisi key dalam dokumentasi.
3. Untuk uji prototipe, gunakan relawan dewasa yang memberi persetujuan sesuai aturan kampus dan gerakan sukarela terkendali. Kode subjek S01–S04 merupakan pseudonim. Contoh perintah `START S01 normal`, `START S01 ringan`, `START S01 sedang`, `START S01 berat`. Setiap sesi firmware mengumpulkan enam window 10 detik (60 detik). Ulangi sesuai rancangan dosen, jeda sesuai kebutuhan. `STOP` membatalkan sesi. `RAW ON` opsional untuk log mentah saat sesi; periksa raw_log_lost.
4. Kondisi uji adalah label gerak yang ditargetkan, bukan bukti tingkat klinis atau klasifikasi benar. Gunakan rujukan independen (misalnya analisis video atau alat pembanding yang sesuai) untuk menilai kesesuaian; pisahkan data kalibrasi dari validasi. Laporkan window invalid, data hilang dan ketidaksesuaian, bukan hanya keberhasilan. Jangan klaim akurasi klinis atau pasien Parkinson tanpa validasi/izin yang sesuai.
5. Buka dashboard dari HP di jaringan berbeda (misalnya data seluler), gunakan kode demo. Setelah dashboard mendapat ID data baru, lihat subjek, sesi, window, kategori, kualitas. Screenshot Serial Monitor, data Antares, dan dashboard yang cocok.

## 5. Cara membaca dashboard dan CSV

- Ringkasan data datang per window 10 detik; website polling setiap 2 detik melalui endpoint latest Antares, bukan sinyal mentah 100 Hz. Grafik maksimum 25 window per sesi.
- ID data pertama saat tersambung dianggap historis. Tunggu window baru. Jika tidak ada window baru >35 detik atau koneksi gagal, kategori tidak dipertahankan sebagai hasil live; angka terakhir mungkin masih terlihat. Waktu di dashboard adalah waktu penyimpanan Antares, bukan waktu pengukuran presisi. Antrian MQTT bisa menunda data.
- Tombol Unduh CSV mencatat semua window baru yang teramati selama sesi browser, termasuk flag kualitas, mode, kode subjek, kondisi uji, sumber SIMULASI/ANTARES dan alasan klasifikasi. Karena polling latest dapat melewatkan window saat jaringan sibuk, simpan CSV serial firmware sebagai catatan utama. Unduh sebelum mengganti sumber/kondisi simulasi atau menyegarkan halaman.
- MODE Tidak dinilai artinya klasifikasi tidak layak; bukan Normal dan bukan hilangnya tremor.
- Untuk menjalankan lokal, gabungkan empat file ini dengan config.js lama. Jalankan proxy.py di folder yang sama. Gunakan environment variables dengan key baru dan token demo; buka http://127.0.0.1:8000. Tanpa konfigurasi backend, simulasi tetap dapat dicoba melalui website.

## 6. Status verifikasi

Paket dirancang untuk format payload firmware terakhir. Tes lokal memeriksa sintaks, logika ambang dan penolakan data tidak valid, serta respons proxy dengan data tiruan. Belum diuji dengan ESP32 fisik, Antares asli, deployment Render/GitHub milik pengguna atau relawan. Tidak mengubah rangkaian dan firmware, tidak merupakan validasi klinis.
