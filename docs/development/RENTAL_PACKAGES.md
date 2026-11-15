# Paket sewa dan quote berversi (#91)

Paket adalah penawaran komersial untuk produk standing rotary yang sama. Isi
paket dihitung per unit sewaan dan dapat menyebut hiasan atau box. Daftar isi
bersifat deskriptif. Ketersediaan tetap memakai unit fisik pada produk yang sama.
Migration tidak membuat paket, tarif, produk atau unit. Nama, isi dan tarif
produksi perlu persetujuan Owner. Fixture pengujian terisolasi dari data aplikasi.

## API Owner

Semua rute di bawah `/api/admin/packages` memerlukan sesi Owner yang masih
berlaku. Mutasi memerlukan Origin dan CSRF yang valid serta JSON dengan batas
request admin yang berlaku. Angka `version` adalah token untuk perubahan keadaan
paket. ID revisi adalah UUID snapshot yang terpisah.

| Method dan path relatif | Body                                  | Data respons                                                       |
| ----------------------- | ------------------------------------- | ------------------------------------------------------------------ |
| GET `/`                 | —                                     | `{packages:[{id,version,archived,draft,published,draft_missing}]}` |
| POST `/`                | `{package}`                           | 201 `{id,version,draft,draft_missing}`                             |
| PATCH `/:id`            | `{version,package}`                   | `{id,version,draft,draft_missing}`                                 |
| POST `/:id/approve`     | `{version,revision_id,approved:true}` | `{id,version,published}`                                           |
| POST `/:id/archive`     | `{version}`                           | `{id,version,archived:true}`                                       |
| POST `/:id/preview`     | Field quote bisnis v1                 | `{snapshot,synthetic}`                                             |

`package` memuat `purpose` (`SYNTHETIC` atau `PRODUCTION`), `name` (maksimum
120 karakter atau null untuk draft), `items` (hingga 30 entri
`{name,quantity}`), dan `rates` (hingga 366 entri `{days,amount}`). Jumlah isi
paket merupakan integer 1–100. Durasi adalah integer unik 1–366 dan
`amount` adalah string rupiah positif dalam rentang BIGINT. Batas ini
memvalidasi format, sementara Owner menetapkan tarif dan durasi yang ditawarkan.
Revisi menambahkan `id` ke data paket. Draft lengkap mempunyai nama, setidaknya
satu item, dan setidaknya satu tarif. `draft_missing` dapat berisi
`NAME_REQUIRED`, `ITEMS_REQUIRED`, atau `RATES_REQUIRED`.

Persetujuan hanya berlaku untuk revisi draft yang tersimpan dan lengkap.
Simpan draft baru untuk mengubah nama, isi atau tarif. Publikasi sebelumnya
tetap berlaku sampai revisi baru disetujui atau paket diarsipkan. Arsip bersifat
final dan menyimpan riwayat revisi serta persetujuan. Preview hanya memakai
revisi dan konfigurasi yang disetujui dengan tujuan yang sama. Konflik
token/revisi memberi 409 `PACKAGE_VERSION_CONFLICT`, draft belum lengkap
409 `PACKAGE_INCOMPLETE`, dan perubahan yang tidak sah secara status memberi
409 `INVALID_STATUS_TRANSITION`. Setiap perubahan sukses menulis satu audit
redacted dalam transaksi yang sama.

## API publik dan kompatibilitas

- GET `/api/products/:slug/packages` mengembalikan
  `{packages:[{id,revision_id,name,items,rates}]}` dengan `no-store`. Paket
  harus aktif dan disetujui untuk produksi, produknya dipublikasikan, serta
  setidaknya satu tarif paket berada dalam rentang konfigurasi produksi.
- POST `/api/products/:slug/packages/:id/quote` menerima
  `{revision_id,quote}` dan mengembalikan `{snapshot}` dengan `no-store`.
  `quote` memakai field [quote produk v1](BUSINESS_CONFIG.md#quotes-and-snapshots).
  Paket yang tidak terlihat publik menghasilkan 404. Revisi yang sudah
  digantikan menghasilkan 409 `PACKAGE_VERSION_CONFLICT`. End harus setelah
  start. Durasi di luar konfigurasi menghasilkan 400 `INVALID_RENTAL_PERIOD`.
  Durasi dalam konfigurasi dengan tarif paket yang belum disediakan
  menghasilkan 503 `BUSINESS_CONFIGURATION_REQUIRED`.

Quote paket menetapkan `schema_version:2` dan menambahkan immutable projection
`package:{id,revision_id,name,items}` ke field snapshot yang sudah ada. Tarif
eksplisit per unit dikalikan jumlah unit untuk mendapat subtotal. DP, ongkir,
deposit, dan terms memakai konfigurasi yang disetujui. Contoh pemakaian
5 November menggunakan interval `[2026-11-05,2026-11-06)` (1 hari), sedangkan
5–8 November memakai `[2026-11-05,2026-11-09)` (4 hari). Tarif 4 hari berasal
dari entri 4 hari. Checkout produk dan penyimpanan reservasi saat ini tetap
versi 1. Quote v2 adalah hasil kalkulasi sementara dan tidak menahan unit.

Ketika integrasi pemesanan paket ditambahkan, checkout perlu membawa ID paket
dan revisi yang dipilih dalam identitas request idempotensi, mengambil lock
Product yang sama, memeriksa publikasi dan konfigurasi terkini, menghitung ulang
quote, lalu menyimpan nilai snapshot v2 dan referensi revisi paket bersama
reservasi dan alokasi. Pembacaan historis perlu mendukung v1 dan v2. Paket
yang ditarik dari katalog tetap terbaca dari snapshot tersimpan. Semua paket
tetap memakai pool Product, validasi availability, dan alokasi transaksional
yang sama, termasuk hold kuantitas dua.

## Rollout dan tes

### Editor Owner (#92)

Di `/admin/products#product-packages`, Owner dapat menambah paket, menyimpan
draft, melihat kelengkapan dari API, meninjau isi dan tarif revisi tersimpan,
menyetujui revisi itu, atau mengarsipkan paket lewat konfirmasi. Draft baru
dimulai kosong dalam mode **Sintetis**. Owner memilih **Produksi** secara
eksplisit. Tarif tetap string rupiah hingga ke API. Ringkasan memformat string
itu tanpa menghitung tarif atau mengubah presisi. Preview persetujuan
menampilkan nama, kelengkapan dan tarif dari revisi tersimpan.

Perubahan belum tersimpan dijaga ketika navigasi, mengganti paket atau memuat
ulang. Konflik versi dan hasil mutasi yang tidak pasti menjaga isian tetap
bisa disalin dan meminta muat ulang sebelum percobaan berikutnya. Editor
mengikuti sesi dan CSRF workspace serta tidak menyimpan data paket di browser
storage. Admin biasa tidak dapat membuka editor.

Smoke frontend menjalankan skenario browser dengan respons API terkontrol,
termasuk dialog keyboard, harga presisi, draft belum lengkap, konflik,
arsip, sesi berakhir, akses Admin, dan lebar 375/390/430/768/1024/1440 px.
Jalankan `npm run smoke --workspace fe`.

### Migration dan backend

Terapkan migration `202611150001_rental_packages.sql` sebelum memulai backend
baru. Migration bersifat aditif. Down mengikuti guard migration sebelumnya
dan hanya tersedia pada skema yang belum dipakai. Untuk instalasi yang sudah
berisi data, pertahankan tabel dan gunakan perbaikan ke depan.

Tes HTTP dengan PostgreSQL di `be/test/business-config.integration.test.ts`
mencakup Owner/CSRF, persetujuan sintetis dan preview, redaksi publik, versi
bersaing, arsip dan keutuhan revisi, quote satu dan empat hari, rupiah presisi,
serta respons quote v1. Jalankan `npm run test:db --workspace be`. Tes frontend
`fe/test/availability.test.ts` memverifikasi normalisasi tanggal inklusif yang
sudah dipakai oleh checker.
