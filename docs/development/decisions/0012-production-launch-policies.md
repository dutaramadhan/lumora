# Keputusan Owner untuk peluncuran Lumora

Isi kolom **Keputusan Owner** dengan aturan yang siap dipakai pelanggan dan
Admin. Untuk layanan atau kondisi yang tidak berlaku, tuliskan keputusan itu
secara eksplisit. Tanda **Terbuka** berarti masih perlu keputusan.

Format yang sudah disetujui memakai hari pemakaian inklusif untuk pelanggan,
tanggal akhir eksklusif pada API, tarif harian per unit, dan pool unit standing
bersama untuk semua paket. PRD menetapkan DP standar 50% yang dibulatkan ke atas
ke rupiah penuh, dengan pilihan bayar penuh. Hold berlaku 30 menit.
[PRD §5 dan §12](../../PRD.md), [Issue #12](https://github.com/dutaramadhan/lumora/issues/12)

| Area                       | Yang perlu diputuskan                                                                                                                                             | Keputusan Owner |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Paket dan produk           | Nama dan isi setiap paket, jumlah kelengkapan, tarif per unit per hari dalam rupiah, tarif perpanjangan, spesifikasi fisik, serta tautan foto dan izin penggunaan | Terbuka         |
| Deposit                    | Nominal per unit, kapan dan bagaimana ditagih, batas waktu pengembalian, dan kondisi pemotongan                                                                   | Terbuka         |
| Pickup dan pengantaran     | Alamat pickup, area yang dilayani, ongkir tiap area, dan metode serah terima yang tersedia                                                                        | Terbuka         |
| Jam operasional            | Jam serah terima dan pengembalian dalam WIB, hari operasional, dan waktu minimum antara pesan dan serah terima                                                    | Terbuka         |
| Penggunaan unit berikutnya | Jeda untuk inspeksi, persiapan, dan pengantaran. Tetapkan apakah unit boleh dipakai lagi pada hari yang sama setelah lulus inspeksi dan memenuhi jeda             | Terbuka         |
| Durasi dan keterlambatan   | Batas durasi jika berlaku, batas jam pengembalian, biaya keterlambatan atau perpanjangan, dan penanganan booking berikutnya                                       | Terbuka         |
| Pembayaran                 | Pilihan DP dan bayar penuh, tenggat pelunasan, metode Midtrans yang diaktifkan, serta proses untuk pembayaran terlambat atau status provider belum pasti          | Terbuka         |
| Pembatalan dan refund      | Tenggat, biaya, jumlah yang dikembalikan, tenggat pengembalian dana, serta aturan penjadwalan ulang                                                               | Terbuka         |
| Inspeksi dan kerusakan     | Bukti yang wajib dicatat, cara menghitung biaya, otorisasi pemotongan deposit, dan penanganan selisih                                                             | Terbuka         |
| Identitas dan legal        | Domain, WhatsApp dan email resmi, pemilik akun merchant Midtrans dan rekening bisnis, serta naskah syarat sewa, kebijakan deposit, pembatalan, dan privasi        | Terbuka         |

## Persetujuan

- Nama Owner dan tanggal persetujuan
- Tautan bukti persetujuan atau keputusan di issue #12
- Tanggal berlaku dan versi syarat yang disetujui

Simpan server key Midtrans, kata sandi, dan kredensial database di secret manager.
