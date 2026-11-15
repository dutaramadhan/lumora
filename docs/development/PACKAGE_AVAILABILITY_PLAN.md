# Pilihan hari dan paket — keputusan Owner dan rencana backlog

Tanggal: 5 November 2026. Owner meminta “buat sekalian lanjut”. Issue
[#91](https://github.com/dutaramadhan/lumora/issues/91) (backend/quote paket) dan
[#92](https://github.com/dutaramadhan/lumora/issues/92) (editor Owner) sudah dibuat.
Issue #12/#28/#29/#30/#32/#34/#35/#36/#87 telah diberi klarifikasi Owner dan AC
terkait. Tidak ada status issue yang ditutup atau hard dependency baru yang
memblokir booking dasar. #25/#26/#27 tetap Closed. Paket belum diimplementasikan;
milestone/target rilisnya belum ditetapkan. Paragraf ini mencatat status saat
rencana dibuat. Lihat [kontrak paket dan quote](RENTAL_PACKAGES.md) untuk
implementasi API #91 dan batas integrasi yang berlaku sekarang.

## Keputusan yang sudah dikonfirmasi

1. Pelanggan boleh menyewa satu hari atau beberapa hari. Tanggal terakhir pada
   rentang adalah hari yang masih dipakai, bukan tanggal pengembalian eksklusif.
2. 5 November saja = satu hari; 5–8 November = empat hari (5, 6, 7, 8).
3. Semua paket memakai pool stok standing rotary yang sama. Paket bukan produk
   atau stok standing tambahan.
4. Hiasan/box belum memiliki stok yang membatasi ketersediaan pada cakupan ini.
   Jangan menambah mesin inventory aksesori tanpa kebutuhan baru.
5. A/B/C dan contoh isinya adalah ilustrasi arah paket, belum daftar paket,
   isi, kuantitas aksesori atau harga produksi yang disetujui.

Representasi tanggal pada PRD/API tetap setengah terbuka di Asia/Jakarta:

| Pilihan pelanggan                          | Durasi | `start` API  | `end` API, eksklusif |
| ------------------------------------------ | ------ | ------------ | -------------------- |
| 5 November 2026 saja                       | 1 hari | `2026-11-05` | `2026-11-06`         |
| 5–8 November 2026, tanggal 8 masih dipakai | 4 hari | `2026-11-05` | `2026-11-09`         |

UI memakai **Tanggal acara** untuk satu hari dan **Tanggal mulai / Tanggal
terakhir dipakai** untuk rentang. Normalisasi last-used + satu hari memakai
aritmetika tanggal kalender, tidak bergantung timezone mesin atau penambahan
timestamp 24 jam. Backend tetap menolak `start=end`, memvalidasi durasi dan
menghitung harga. Hasil search bersifat provisional, tidak menahan unit.

Tanggal eksklusif tidak menentukan kapan barang fisik dikembalikan. Jam serah
terima/pengembalian, buffer transport/persiapan, inspeksi dan reuse tetap #12.
Harga harus ada untuk durasi yang disetujui; empat hari tidak otomatis berarti
empat kali tarif satu hari. Tidak ada tarif fallback atau checkout produksi
yang diaktifkan oleh keputusan UX tanggal ini.

Untuk memenuhi kebutuhan sewa satu hari, konfigurasi/rate produksi yang nantinya
disetujui harus mencakup durasi satu hari. UI tidak boleh melewati validasi
server jika konfigurasi saat ini belum mendukungnya. Maksimum durasi dan tarif
belum ditetapkan oleh contoh rentang empat hari.

## Pemetaan issue yang sudah ada

| Issue                         | Rekomendasi perubahan                                                                                                                                                                                             | Perlakuan                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| #87 UI polish                 | Tambahkan checker ke proposal sesuai referensi; pilihan satu/rentang hari, kartu informasi, cara sewa dan footer tetap clean. Prototype tidak mengklaim hasil stok nyata.                                         | Tetap issue visual; tidak mengambil implementasi #30/#34.                             |
| #12 keputusan bisnis          | Catat keputusan rentang inklusif dan pool stok paket bersama. Lengkapi daftar/isi paket, tarif setiap durasi, deposit/DP dan kebijakan lain sebelum produksi.                                                     | Tetap Open; keputusan ini tidak menyelesaikan seluruh AC.                             |
| #30 availability API          | Perjelas tes satu hari `[5,6)` dan empat hari `[5,9)`, validasi bounds/durasi, serta hasil advisory. Paket yang sah tidak menggandakan pool standing.                                                             | Tidak membuat issue availability baru. Integrasi paket mengikuti kontrak paket nanti. |
| #34 availability UI           | Tambahkan mode satu hari/rentang inklusif, label tanggal yang jelas, normalisasi eksklusif dan input/result tetap aman saat mode/tanggal berubah. Pilihan paket dapat ditambahkan setelah kontrak paket tersedia. | Update AC existing; dependency API #30 tetap berlaku.                                 |
| #28 persistence               | Saat paket masuk cakupan booking, simpan identitas/versi paket dan isi/harga terpilih sebagai snapshot immutable.                                                                                                 | Tentukan bentuk kolom/FK di issue kontrak paket, bukan menebak schema dalam proposal. |
| #29 allocation                | Uji konkurensi lintas paket: satu standing tidak boleh dialokasikan dua kali; quantity 2 tetap atomik.                                                                                                            | Pool/lock/service yang sama. Jangan membuat allocator per paket.                      |
| #32 checkout                  | Validasi paket published/aktif dan quote server; idempotency membedakan perubahan paket; simpan snapshot sebelum hold.                                                                                            | Update AC setelah kontrak paket ditetapkan.                                           |
| #35 checkout UI               | Pilihan/ringkasan paket dan isinya, tarif berdasarkan durasi serta nominal server; perubahan tanggal/paket membuat quote lama stale.                                                                              | Tidak menghitung harga paket di browser.                                              |
| #36 booking timeline          | Tampilkan periode pemakaian inklusif dan paket dari snapshot booking, bukan katalog/harga terkini.                                                                                                                | Update scope presentasi ketika kontrak snapshot tersedia.                             |
| #25/#26/#27 yang sudah Closed | Pertahankan riwayat implementasi saat ini. Perluasan paket dikerjakan sebagai follow-up.                                                                                                                          | Tidak reopen atau menyatakan fitur paket sudah tercakup/selesai.                      |

## Issue #91 — Backend/Database paket dan quote berversi

Judul: **[Backend/Database] Tambahkan paket pilihan untuk satu produk dan quote berversi**.

Rujukan: PRD FR-02/FR-03, BR-04, BR-09/10, AC-04/07/10; kebutuhan lanjutan Owner
di dokumen ini. Paket adalah bundle komersial satu standing dengan kelengkapan
yang disetujui, bukan ekspansi generic multi-product. Daftar final/isi/harga
menunggu Owner.

Scope:

- Tentukan kontrak katalog paket, isi yang dijanjikan, draft/approval, arsip atau
  penghentian penjualan, harga per durasi yang eksplisit dan visibility publik.
- Perluas konfigurasi/quote server dengan versi dan validasi paket. Putuskan
  kompatibilitas kontrak single-product yang sudah berjalan secara eksplisit;
  jangan mengubah quote/snapshot versi lama secara diam-diam.
- Rancang migration, snapshot booking dan integrasi checkout/availability;
  semua paket tetap mengambil standing dari pool dan allocation service bersama.
- Dokumentasikan API, schema dan batas otoritas Express. Tidak membuat stok
  standing baru, inventory aksesori, payment provider, atau allocator kedua.

AC yang dilacak:

- [ ] Hanya paket yang lengkap dan disetujui dapat dipilih publik; draft tidak
      bocor, command Owner memakai RBAC/CSRF/versioning dan audit yang berlaku.
- [ ] Harga integer rupiah dihitung server berdasarkan paket, durasi dan jumlah unit
      sesuai tarif yang disetujui; tanpa perkalian tarif harian yang diasumsikan.
- [ ] Quote/booking menyimpan identitas, versi, isi dan komponen uang yang tepat;
      perubahan katalog tidak mengubah pesanan historis.
- [ ] Pemilihan paket tidak menggandakan stok standing. Konkurensi lintas paket,
      quantity 2 atomik dan inspection/maintenance/damage gates tetap terjaga.
- [ ] Migration kompatibel/aman, kontrak API/schema diperbarui dan test nyata
      PostgreSQL, auth/version/conflict serta presisi uang dijalankan.

Dependensi: fondasi #23/#25/#18 sudah merged. Sinkronkan kontrak dengan
#28/#29/#30/#32 sebelum menambah hard dependency, agar tidak membuat siklus atau
memblokir booking dasar tanpa keputusan prioritas.

Priority/size: P1 / M. Test plan: paket
unpublished/invalid, durasi 1/4 hari, tarif tidak ada, nilai rupiah besar, versi
konflik, kompatibilitas snapshot dan contention lintas paket. DoD: AC terpenuhi,
migration/API/docs konsisten, tes nyata, satu PR terfokus direview/CI hijau.

## Issue #92 — Editor paket Owner

Judul: **[Admin] Kelola paket, isi dan harga melalui draft serta persetujuan Owner**.

Rujukan: PRD FR-02, FR-06, AC-10; DESIGN editor katalog/pengaturan; kontrak #91. Perluasan halaman Owner yang sudah ada, bukan dashboard baru.

Scope: pengelolaan daftar paket satu produk, nama/isi yang disetujui, harga
durasi, kelengkapan, preview dan persetujuan versi tersimpan. Pertahankan pola
unsaved, validasi, versi, role dan recovery editor yang ada.

AC yang dilacak:

- [ ] Owner dapat menyimpan draft tanpa publikasi; hanya draft lengkap tersimpan
      yang dapat ditinjau dan disetujui secara eksplisit.
- [ ] Paket A/B/C tidak disediakan sebagai default produksi. Nilai contoh selalu
      bertanda sintetis dan tidak disahkan oleh UI.
- [ ] Edit/arsip tidak mengubah snapshot pesanan; konflik versi mempertahankan
      input dan menawarkan reload yang eksplisit.
- [ ] Admin biasa tidak dapat membaca/mengubah konfigurasi privat; sesi/CSRF dan
      pembersihan data privat tetap mengikuti shell yang ada.
- [ ] UI responsive/keyboard/label/error/pending/empty diuji; utility utama dekat
      JSX dan abstraksi mengikuti kompleksitas yang nyata.

Dependensi: issue #91 dan #26/#22/#21 yang sudah merged.
Priority/size: P1 / M; test plan mencakup draft/approve/conflict/permission,
data panjang, precise money dan enam ukuran layar. DoD: AC terpenuhi, docs aktual,
tes dijalankan dan PR terfokus direview/CI hijau.

## Urutan dan keputusan yang masih terbuka

1. Issue #30/#34 sudah diperjelas untuk satu/rentang hari; tidak membuat duplikat.
2. Putuskan target paket: masuk peluncuran pertama atau setelah booking dasar.
   Status prioritas ini belum ditetapkan oleh kata “nanti”.
3. Follow-up #91/#92 sudah dibuat. Implementasi mengikuti scope dan dependensi masing-masing; tidak dimulai otomatis bersama UI polish.
4. Tetapkan kontrak, isi/harga final dan kebijakan yang terkait; baru hubungkan
   dependensi nyata ke persistence/checkout/UI. Jangan mengaktifkan fitur dari
   contoh nama paket atau memaksakan semua issue menunggu fitur masa depan.

Hal yang masih perlu keputusan: daftar dan isi paket yang benar, jumlah
kelengkapan per unit, harga setiap durasi, deposit berlaku global atau per paket,
serta kebijakan mengganti paket setelah booking. Jangan menebaknya di kode.

Perubahan PRD/API pada PR #90 hanya mencatat klarifikasi tanggal yang telah
dikonfirmasi. Kontrak paket dan perubahan persistence tetap **belum diputuskan
dan belum diimplementasikan**. Jika nantinya stok aksesori perlu dibatasi, buat
scope tambahan untuk alokasi aksesori atomik; hal itu bukan asumsi tiket ini.
