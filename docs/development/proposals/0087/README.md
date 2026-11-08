# #87 — Audit UI dan proposal visual Lumora

Status: **arah dilanjutkan oleh Owner, implementasi menunggu review hasil akhir**. Disiapkan 5 November 2026 setelah
PR #88/#89 merged. Ini tahap audit/proposal issue [#87](https://github.com/dutaramadhan/lumora/issues/87),
Dokumen ini menyimpan audit/proposal awal; implementasi aplikasi dilanjutkan melalui PR terpisah setelah proposal #90 merged dan Owner meminta “buat sekalian lanjut”. Ini belum menyatakan seluruh AC selesai atau hasil akhir disetujui.

Owner menilai UI sekarang terlalu polos dan simpel. Arah di bawah merespons
masukan itu dengan komposisi, tipografi dan perbedaan permukaan yang lebih
berkarakter. Palet hangat dan font lokal tetap dipakai. Tidak ada keputusan
harga, spesifikasi fisik, kebijakan pembayaran, kontak, foto atau transaksi baru.

Referensi tambahan dari Owner (5 November 2026) mengarahkan area cek tanggal,
kartu informasi, alur sewa empat langkah dan footer tiga kolom. Identitas tetap
Lumora; nama merek lain, harga, kontak dan klaim pada referensi tidak disalin.
Preview kini memiliki pilihan **satu hari / beberapa hari** pada beranda dan
detail produk. Hasil stok tidak disimulasikan: tombol cek dinonaktifkan sampai
API/UI #30/#34 diimplementasikan. Radio hanya mendemonstrasikan perbedaan form;
tanggal contoh readonly dan ringkasan diberi label contoh.

Owner mengonfirmasi tanggal terakhir masih dipakai: 5–8 November berarti empat
hari. Konversi ke interval API tetap `[5,9)`, dan satu hari pada tanggal 5 menjadi
`[5,6)`. Paket pilihan juga direncanakan berbagi stok standing; aksesori belum
membatasi ketersediaan. Lihat [rencana backlog lanjutan](../../PACKAGE_AVAILABILITY_PLAN.md)
untuk keputusan yang sudah dikonfirmasi, issue paket #91/#92 yang telah dibuat, dan klarifikasi AC pada sembilan issue Open.

Owner juga menegaskan UI harus **tetap clean**. Ini batas proposal, bukan
persetujuan visual: gunakan satu fokus utama per bagian, spacing yang konsisten,
warna terbatas dan dekorasi secukupnya. Karakter datang dari komposisi, tipografi
dan kontras permukaan; hindari badge/kartu bertumpuk tanpa fungsi, bayangan kuat,
ornamen berulang dan animasi yang mengalihkan perhatian. Admin mengutamakan
keterbacaan serta kejelasan aksi dibanding dekorasi.

## Urutan pekerjaan dan dependensi

Milestone 1 menyisakan #12 dan #87. #12 tetap Open untuk keputusan bisnis;
data sintetis hanya mengizinkan engineering berlanjut. Dependensi #87
(#21/#22/#26/#27) sudah merged. Urutan tahap #87:

1. Audit kondisi nyata dan proposal desktop/mobile — dokumen dan preview ini.
2. Review arah visual oleh Owner; catat tautan/bukti persetujuan sebelum coding
   perubahan visual aplikasi.
3. Terapkan arah yang disetujui pada halaman yang sudah ada, dalam PR terfokus.
4. Jalankan pemeriksaan browser, review sebelum/sesudah, lalu review Owner.

Tidak memulai implementasi #34/#35/#36 atau pekerjaan backend independen dalam sesi ini.
Issue paket #91/#92 kini sudah dibuat atas permintaan Owner. Tidak ada perubahan status #12 atau penutupan #87 sebelum review/merge.

## Sumber dan cara audit

- PRD FR-02, FR-05/06 dan AC-10; DESIGN §§1–3, 4.1–4.5, 6.1/6.3/6.11 dan §7.
- ARCHITECTURE, OWNER_EDITOR, PUBLIC_CATALOG, ADMIN_SESSION, UI_PRIMITIVES dan
  STYLING tetap menjadi batas implementasi.
- Screenshot `before-*` diambil dari UI aplikasi build **production** pada
  loopback port sementara. API dicegat di konteks browser dengan fixture
  sintetis; tidak membaca akun/data lokal, tidak mengubah database dan tidak
  mengirim command mutasi. Bukan bukti integrasi backend.
- Public fixture sengaja tanpa foto/spesifikasi/tarif/kebijakan yang disetujui.
  Editor memakai draft sintetis, akses pengguna memakai alamat `example.test`
  yang panjang. Keadaan kosong dan error juga direkam.
- Tidak ada overflow horizontal pada 11 capture baseline di ukuran yang tercatat
  di bawah. Ini tidak menyatakan audit aksesibilitas/perangkat lengkap selesai.

## Temuan audit dan prioritas

| Area                | Temuan nyata                                                                                                                  | Usulan dan prioritas                                                                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beranda mobile      | Komposisi bertumpuk dengan banyak pemisah tipis terasa seragam; placeholder foto kosong mengambil ruang besar.                | **P1:** hero dengan ritme tipografi yang lebih ekspresif, frame foto dan caption yang disengaja, variasi permukaan, serta footer kontras. Foto asli tetap prasyarat kekayaan visual final.                                              |
| Cara sewa           | Nomor `01`–`06` terbelah menjadi dua baris pada capture 390 px.                                                               | **P1:** nomor dalam target berlebar tetap yang tidak menyusut; label dan teks langkah tetap terbaca.                                                                                                                                    |
| Detail produk       | Informasi belum tersedia tersusun panjang dengan bobot visual mirip; sewa/deposit perlu pemisahan yang lebih mudah dipindai.  | **P1:** galeri dan ringkasan berdampingan di desktop, lalu kartu informasi/ketentuan. Deposit tetap terpisah; CTA transaksi tetap unavailable.                                                                                          |
| Editor produk/foto  | Nama, spesifikasi, draft/publikasi dan upload muncul sebagai form utilitarian yang panjang.                                   | **P1:** panel bernomor untuk konten, spesifikasi, aset, dan review. Pertahankan satu preview privat aktif, alt, hak publikasi, withdrawal dan archive.                                                                                  |
| Pengaturan bisnis   | Form mobile baseline setinggi 2804 px, satu fieldset besar tanpa navigasi bagian.                                             | **P1:** kelompok dasar sewa, tarif, deposit, pengiriman, ketentuan dan publikasi; navigasi anchor desktop/mobile. Tujuannya mudah dipindai, bukan menyembunyikan field/error atau sekadar memperpendek halaman.                         |
| Shell admin         | Navigasi dan konten memakai permukaan dengan perbedaan yang lemah; fokus terprogram pada main terlihat sebagai outline besar. | **P2:** sidebar cokelat dengan selected state cream, header ringkas dan panel putih. Outline pada baseline adalah indikator fokus, bukan border permanen/error; pertahankan indikator keyboard yang jelas saat merapikan presentasinya. |
| Akses pengguna      | Baris data dan aksi masih minim pengelompokan; email panjang perlu tetap aman saat wrap.                                      | **P2:** kartu/baris terstruktur dengan peran, status dan aksi yang terpisah. Pertahankan wrap, pagination dan konfirmasi perubahan akses.                                                                                               |
| Login               | Form fungsional tetapi belum memiliki komposisi identitas yang kuat.                                                          | **P2:** bidang identitas cokelat dan panel form; mobile tetap ringkas. Login/session bukan area penambahan fitur.                                                                                                                       |
| Terms/privacy       | Empty state sudah jujur; tampilan legal mengikuti struktur umum tanpa area baca yang khas.                                    | **P2:** lebar baca terbatas, panel dokumen dan versi yang jelas ketika ada isi disetujui. Jangan mengarang teks legal.                                                                                                                  |
| Loading/empty/error | Makna dan recovery sudah tersedia, tetapi hierarchy perlu konsisten dengan panel baru.                                        | **P1 saat implementasi:** retain message/role dan recovery; tambahkan gaya yang sesuai. Jangan mengubah error menjadi empty/success.                                                                                                    |

## Bukti kondisi sekarang

Semua gambar berisi fixture audit, bukan nilai bisnis yang telah disetujui.

| Capture                  | Ukuran     | Gambar                                                                                        |
| ------------------------ | ---------- | --------------------------------------------------------------------------------------------- |
| Beranda                  | 1440 / 390 | [Desktop](assets/before-home-desktop.png), [mobile](assets/before-home-mobile.png)            |
| Detail produk            | 1440       | [Desktop](assets/before-product-desktop.png)                                                  |
| Legal kosong             | 390        | [Terms](assets/before-legal-mobile.png), [privacy](assets/before-privacy-mobile.png)          |
| Login                    | 390        | [Mobile](assets/before-login-mobile.png)                                                      |
| Editor produk/foto       | 1440       | [Desktop](assets/before-owner-product.png)                                                    |
| Pengaturan bisnis kosong | 390        | [Mobile](assets/before-settings-mobile.png)                                                   |
| Pengguna, data panjang   | 1440       | [Desktop](assets/before-users-desktop.png)                                                    |
| Pengguna kosong/error    | 390        | [Kosong](assets/before-users-empty-mobile.png), [error](assets/before-users-error-mobile.png) |

## Arah visual yang diusulkan

**Pelanggan: hangat, editorial dan lebih berkarakter.** Hero serif besar dengan
penekanan italic, komposisi dua kolom desktop, frame foto melengkung, caption
koleksi, serta panel cream/putih yang membedakan konteks. Footer cokelat gelap
memberi penutup visual yang kuat. Bentuk lengkung dan bayangan lembut adalah
proposal dekoratif; bukan representasi bentuk/dimensi produk.

**Admin: ruang kerja yang lebih terstruktur.** Sidebar cokelat sebagai orientasi,
selected state cream, judul halaman serif yang terkendali, dan kartu putih untuk
kelompok form. Badge membedakan tujuan sintetis, versi dan status draft. Semua
isi form tetap terlihat; navigasi bagian membantu mencapai field tanpa wizard
atau accordion yang menyembunyikan error.

- Palet tetap: ivory `#FCFAF6`, putih, cream `#F5EFE6`, cokelat `#4A3428`, aksen
  gold dekoratif. Warna teks, kontrol dan state mengikuti UI_PRIMITIVES.
- Font tetap Georgia dan system UI. Tidak ada file font eksternal atau lisensi
  aset baru. Hero sekitar 45–72 px, judul admin 30–36 px, body 14–16 px;
  ukuran final perlu diverifikasi pada konten nyata, bukan disahkan oleh mockup.
- Konten desktop dibatasi sekitar 1200 px. Spacing panel 20–28 px; gap utama
  20–64 px sesuai konteks. Radius kontrol/admin tetap 10 px, siluet lengkung
  hanya untuk area visual pelanggan. Tampilan mobile memakai satu kolom.
- CTA tetap jelas. Tidak ada tombol aktif yang menjanjikan pembayaran atau
  availability sebelum backend/issue terkait siap. Prototype tidak bertransaksi.
- Copy editorial merupakan usulan untuk review, bukan copy final yang otomatis
  masuk aplikasi. Foto asli, detail produk dan kebijakan tetap butuh persetujuan.

## Preview desktop dan mobile

Buka [preview.html](preview.html) dari checkout melalui browser; pilih halaman
di bar **PROPOSAL #87**. CSS sudah dibundel lokal, tanpa CDN, font eksternal atau
request backend. Hash navigation/menu/anchor bagian bersifat demonstrasi saja.
Input readonly dan aksi non-transaksional tidak mewakili validasi atau workflow
produksi. Mockup legal merangkum treatment terms/privacy, bukan route baru.

| Halaman           | Desktop 1440 px                                   | Mobile 390 px                                    |
| ----------------- | ------------------------------------------------- | ------------------------------------------------ |
| Beranda           | [Preview](assets/proposal-home-1440.png)          | [Preview](assets/proposal-home-390.png)          |
| Detail produk     | [Preview](assets/proposal-product-1440.png)       | [Preview](assets/proposal-product-390.png)       |
| Pengaturan bisnis | [Preview](assets/proposal-settings-1440.png)      | [Preview](assets/proposal-settings-390.png)      |
| Editor produk     | [Preview](assets/proposal-owner-product-1440.png) | [Preview](assets/proposal-owner-product-390.png) |
| Pengguna          | [Preview](assets/proposal-users-1440.png)         | [Preview](assets/proposal-users-390.png)         |
| Login             | [Preview](assets/proposal-login-1440.png)         | [Preview](assets/proposal-login-390.png)         |
| Treatment legal   | [Preview](assets/proposal-legal-1440.png)         | [Preview](assets/proposal-legal-390.png)         |

Untuk membangun ulang CSS preview dengan dependency workspace terpasang:

```sh
node docs/development/proposals/0087/build-preview.mjs
```

`preview.html` memakai utility langsung di markup. Builder hanya mengambil theme
dan base yang ada, membatasi source ke preview, lalu menghasilkan `preview.css`.
Tidak mengubah frontend build, route atau package dependencies. File generated
CSS disertakan agar preview bisa dibuka offline.

## Batas implementasi setelah persetujuan

- Terapkan utility di JSX/TSX; varian sederhana tetap dekat komponen. Abstraksi
  hanya bila berguna, sesuai STYLING. Tidak membuat framework desain baru.
- Pertahankan menu dan route yang sudah ada. Prototype sidebar hanya mewakili
  area yang telah diimplementasikan; jangan menyimpulkan dashboard/operasi baru
  telah selesai dari preview ini.
- Anchor bagian dalam halaman harus mempertahankan draft dan tidak memicu
  konfirmasi membuang perubahan. Guard navigasi keluar, beforeunload, role/session
  revalidation dan privacy shield harus tetap bekerja. Test kasus ini sebelum
  menambahkan anchor ke editor nyata.
- Aksi simpan draft dan setujui versi tersimpan tetap berbeda. Dirty, busy,
  validasi, version conflict, permission, state tidak lengkap dan ambiguity
  response tetap terlihat. Jangan menambahkan autosave/publikasi otomatis.
- Pertahankan rupiah sebagai string presisi, versi/snapshot, akses Owner/Admin,
  CSRF, preview Blob privat dan pembersihannya. Tidak memindahkan authority ke FE.
- Uji focus-visible, skip link/main focus, keyboard menu/dialog, label/error/alt,
  kontras, reduced motion dan teks panjang pada enam ukuran yang sama. Periksa
  target 44 px dan posisi aksi; hindari sticky/fixed toolbar yang menutupi field.
- #12, launch gates, noindex, inventory dan verifikasi pembayaran tidak berubah.

## Verifikasi tahap proposal dan keputusan Owner

Preview diperiksa dengan Edge pada 375/390/430/768/1024/1440 px untuk tujuh
halaman dan tambahan mode rentang pada beranda/detail: **54 pemeriksaan tanpa
overflow horizontal**. Mode satu hari/rentang dan navigasi radio lewat keyboard
diuji; contoh rentang menampilkan empat hari, bukan tiga. Tidak ada request
availability atau hasil stok rekaan. [Checker beranda](assets/proposal-home-availability-range.png)
dan [checker detail](assets/proposal-product-availability-range.png) memperlihatkan
mode rentang. Hash view, menu mobile,
anchor ketentuan, keunikan ID, console error dan request eksternal juga diperiksa;
tidak ada console error atau request HTTP eksternal. Screenshot aktual ditinjau
dan toolbar yang menutupi konten pada iterasi awal diperbaiki sebelum proposal
ini diajukan. Ini bukan bukti UI aplikasi sudah diimplementasikan, audit WCAG
lengkap, tes transaksi, atau persetujuan desain.

**Catatan kelanjutan Owner:** setelah referensi tambahan, keputusan tanggal dan
pool stok, serta permintaan UI tetap clean dicatat, Owner meminta “buat sekalian
lanjut”. Implementasi visual dilanjutkan mengikuti arah dan batas tersebut.
Review hasil aktual desktop/mobile tetap diperlukan sebelum merge/penutupan #87.
Ini bukan persetujuan foto, harga, paket final, kebijakan lain atau launch.
