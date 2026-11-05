'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CustomerShell } from '../components/customer/site-shell';
import { Gallery } from '../components/customer/gallery';
import { Button, Feedback } from '../components/ui/controls';
import { ApiError } from '../lib/api/client';
import {
  createPublicCatalogClient,
  PRODUCT_URL,
  rupiah,
  type PublicProduct,
} from '../lib/api/public-catalog';
import styles from '../components/customer/site.module.css';
const client = createPublicCatalogClient();
function useProduct() {
  const [state, setState] = useState<{
      kind: 'loading' | 'ready' | 'empty' | 'error';
      product: PublicProduct | null;
    }>({ kind: 'loading', product: null }),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setState({ kind: 'loading', product: null });
    void client
      .product(abort.signal)
      .then((product) => {
        if (!abort.signal.aborted) setState({ kind: 'ready', product });
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setState({
            kind:
              error instanceof ApiError && error.status === 404
                ? 'empty'
                : 'error',
            product: null,
          });
      });
    return () => abort.abort();
  }, [revision]);
  return { ...state, retry: () => setRevision((value) => value + 1) };
}
function LoadState({ kind, retry }: { kind: string; retry: () => void }) {
  return kind === 'ready' ? null : (
    <div>
      {kind === 'loading' ? (
        <Feedback kind="loading">Memuat informasi produk…</Feedback>
      ) : kind === 'empty' ? (
        <Feedback kind="empty">
          Informasi produk belum tersedia untuk publik.
        </Feedback>
      ) : (
        <Feedback kind="error">
          Informasi produk belum dapat dimuat. Periksa koneksi dan coba lagi.
        </Feedback>
      )}
      {kind !== 'loading' && (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={retry}>
            Muat ulang informasi
          </Button>
        </div>
      )}
    </div>
  );
}
function Booking() {
  return (
    <section id="pemesanan" tabIndex={-1} className={styles.section}>
      <p className={styles.eyebrow}>Pesan Sekarang</p>
      <h2>Rencanakan penyewaan Anda</h2>
      <Feedback kind="notice">
        Pemesanan online belum dibuka. Ketersediaan tanggal dan rincian
        pembayaran belum dapat dikonfirmasi melalui halaman ini.
      </Feedback>
      <p>
        Informasi harga bukan jaminan ketersediaan. Kontak resmi akan
        ditampilkan setelah tersedia.
      </p>
      <Button disabled>Periksa ketersediaan — belum tersedia</Button>
    </section>
  );
}
function Prices({ product }: { product: PublicProduct | null }) {
  return (
    <div className={styles.grid}>
      <article className={styles.card}>
        <p className={styles.eyebrow}>Biaya sewa</p>
        <h3>Tarif menurut durasi</h3>
        {product?.rental ? (
          <>
            <ul>
              {product.rental.rates.map((rate) => (
                <li key={rate.days}>
                  <span className={styles.price}>{rupiah(rate.amount)}</span> /
                  unit untuk {rate.days} hari
                </li>
              ))}
            </ul>
            <p className={styles.policy}>{product.rental.terms}</p>
          </>
        ) : (
          <p>Harga sewa belum tersedia.</p>
        )}
      </article>
      <article className={styles.card}>
        <p className={styles.eyebrow}>Terpisah dari sewa</p>
        <h3>Deposit jaminan</h3>
        {product?.deposit ? (
          <>
            <p className={styles.price}>
              {rupiah(product.deposit.per_unit)} / unit
            </p>
            <p className={styles.policy}>{product.deposit.terms}</p>
          </>
        ) : (
          <p>Besaran dan ketentuan deposit belum tersedia.</p>
        )}
      </article>
    </div>
  );
}
function Faq({ product }: { product: PublicProduct | null }) {
  return (
    <section className={styles.section} id="faq" tabIndex={-1}>
      <p className={styles.eyebrow}>Informasi sebelum menyewa</p>
      <h2>Pertanyaan yang sering diajukan</h2>
      {[
        [
          'Bagaimana ketentuan penyewaan?',
          product?.terms?.rental ?? 'Ketentuan sewa belum tersedia.',
        ],
        [
          'Bagaimana ketentuan pembatalan?',
          product?.terms?.cancellation ??
            'Kebijakan pembatalan belum tersedia.',
        ],
        [
          'Bagaimana ketentuan deposit?',
          product?.terms?.deposit ?? 'Ketentuan deposit belum tersedia.',
        ],
      ].map(([question, answer]) => (
        <details key={question} className={styles.faq}>
          <summary>{question}</summary>
          <p className={styles.policy}>{answer}</p>
        </details>
      ))}
    </section>
  );
}
export function PublicCatalog({ detail = false }: { detail?: boolean }) {
  const { kind, product, retry } = useProduct();
  const [failedHero, setFailedHero] = useState<string | null>(null);
  const hero = product?.photos[0];
  return (
    <CustomerShell>
      <section className={styles.hero}>
        {detail && (
          <div>
            <Gallery
              key={product?.photos.map((p) => p.url).join(',') ?? kind}
              photos={product?.photos ?? []}
            />
          </div>
        )}
        <div>
          <p className={styles.eyebrow}>Lumora · Standing rotary hantaran</p>
          <h1>
            {product?.name ??
              (detail ? 'Produk Lumora' : 'Sewa Standing Rotary Hantaran')}
          </h1>
          {product?.description ? (
            <p className={styles.lede}>{product.description}</p>
          ) : (
            <p className={styles.lede}>
              Kenali produk dan ketentuan penyewaan sebelum merencanakan momen
              Anda. Rincian yang belum tersedia akan ditampilkan setelah
              dikonfirmasi.
            </p>
          )}
          {detail && (
            <div>
              <h2>Informasi sewa</h2>
              {product?.rental?.rates[0] ? (
                <p>
                  <span className={styles.price}>
                    {rupiah(product.rental.rates[0].amount)}
                  </span>{' '}
                  / unit untuk {product.rental.rates[0].days} hari.{' '}
                  <a href="#harga">Lihat seluruh tarif</a>
                </p>
              ) : (
                <p>Harga sewa belum tersedia.</p>
              )}
              {product?.deposit ? (
                <p>
                  Deposit terpisah: {rupiah(product.deposit.per_unit)} / unit.
                </p>
              ) : (
                <p>Besaran deposit belum tersedia.</p>
              )}
            </div>
          )}
          <div className={styles.actions}>
            <Link
              className={styles.cta}
              href={detail ? '#pemesanan' : `${PRODUCT_URL}#pemesanan`}
            >
              Pesan Sekarang
            </Link>
            {!detail && (
              <Link className={styles.secondary} href={PRODUCT_URL}>
                Lihat Produk
              </Link>
            )}
          </div>
          <LoadState kind={kind} retry={retry} />
        </div>
        {!detail && (
          <div>
            {hero && failedHero !== hero.url ? (
              <Image
                unoptimized
                src={hero.url}
                alt={hero.alt}
                width={hero.width}
                height={hero.height}
                className={styles.photo}
                onError={() => setFailedHero(hero.url)}
              />
            ) : (
              <div className={styles.emptyPhoto}>
                <span aria-hidden="true">L</span>
                <p>
                  {hero
                    ? 'Foto belum dapat dimuat.'
                    : 'Foto asli produk belum tersedia.'}
                </p>
                {hero && (
                  <Button
                    variant="secondary"
                    onClick={() => setFailedHero(null)}
                  >
                    Coba muat foto utama
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
      {detail ? (
        <>
          <section className={styles.section} id="spesifikasi" tabIndex={-1}>
            <p className={styles.eyebrow}>Kenali detailnya</p>
            <h2>Spesifikasi produk</h2>
            {product?.specifications.length ? (
              <dl className={styles.specs}>
                {product.specifications.map((spec, i) => (
                  <div key={i}>
                    <dt>{spec.label}</dt>
                    <dd>{spec.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>
                Spesifikasi fisik belum tersedia. Informasi akan ditampilkan
                setelah dikonfirmasi.
              </p>
            )}
          </section>
          <section className={styles.section} id="harga" tabIndex={-1}>
            <h2>Harga dan deposit</h2>
            <Prices product={product} />
          </section>
          <section className={styles.section}>
            <h2>Wilayah pengiriman</h2>
            {product?.regions.length ? (
              <ul>
                {product.regions.map((region) => (
                  <li key={region.code}>
                    {region.label} — {rupiah(region.fee)} per pesanan
                  </li>
                ))}
              </ul>
            ) : (
              <p>Informasi wilayah dan biaya pengiriman belum tersedia.</p>
            )}
          </section>
        </>
      ) : (
        <>
          <section className={styles.section} id="produk" tabIndex={-1}>
            <p className={styles.eyebrow}>Satu produk, detail yang jelas</p>
            <h2>Kenali standing rotary Lumora</h2>
            <p>
              {product?.description ??
                'Deskripsi dan spesifikasi produk akan ditampilkan setelah tersedia.'}
            </p>
            <Link href={PRODUCT_URL} className={styles.secondary}>
              Lihat detail produk
            </Link>
          </section>
          <section className={styles.section} id="cara-sewa" tabIndex={-1}>
            <p className={styles.eyebrow}>Dari rencana hingga pengembalian</p>
            <h2>Cara sewa</h2>
            <p>
              Alur berikut menjelaskan tahapan penyewaan. Pemesanan online belum
              dibuka; tanggal dan rincian mengikuti ketentuan yang disetujui.
            </p>
            <ol className={styles.steps}>
              <li>Tentukan periode sewa dan jumlah yang dibutuhkan.</li>
              <li>
                Lengkapi detail pemesan dan acara saat pemesanan tersedia.
              </li>
              <li>Tinjau rincian sewa dan deposit sebelum pembayaran.</li>
              <li>Pembayaran diverifikasi sebelum konfirmasi booking.</li>
              <li>Jalani serah terima, pengembalian, dan pemeriksaan unit.</li>
              <li>
                Penyelesaian deposit mengikuti hasil pemeriksaan dan ketentuan
                sewa.
              </li>
            </ol>
          </section>
        </>
      )}
      {!detail && (
        <section className={styles.section} id="galeri" tabIndex={-1}>
          <p className={styles.eyebrow}>Lihat lebih dekat</p>
          <h2>Galeri produk</h2>
          <Gallery
            key={product?.photos.map((p) => p.url).join(',') ?? kind}
            photos={product?.photos ?? []}
          />
        </section>
      )}
      <Faq product={product} />
      <Booking />
      <section className={styles.section} id="kontak" tabIndex={-1}>
        <p className={styles.eyebrow}>Hubungi Lumora</p>
        <h2>Kontak resmi</h2>
        <p>
          Kontak resmi belum tersedia. Nomor WhatsApp dan informasi layanan akan
          ditampilkan setelah dikonfirmasi.
        </p>
      </section>
    </CustomerShell>
  );
}
export function LegalContent({ kind }: { kind: 'terms' | 'privacy' }) {
  const state = useProduct();
  const terms = state.product?.terms;
  return (
    <CustomerShell>
      <section className={styles.section}>
        <p className={styles.eyebrow}>Informasi Lumora</p>
        <h1>
          {kind === 'terms' ? 'Syarat dan Ketentuan' : 'Kebijakan Privasi'}
        </h1>
        <LoadState kind={state.kind} retry={state.retry} />
        {terms ? (
          <>
            <p className={styles.label}>Versi ketentuan: {terms.version}</p>
            {kind === 'privacy' ? (
              <p className={styles.policy}>{terms.privacy}</p>
            ) : (
              <>
                {[
                  ['Sewa', terms.rental],
                  ['Deposit', terms.deposit],
                  ['Pembatalan', terms.cancellation],
                ].map(([title, content]) => (
                  <section key={title}>
                    <h2>{title}</h2>
                    <p className={styles.policy}>{content}</p>
                  </section>
                ))}
              </>
            )}
          </>
        ) : state.kind === 'ready' ? (
          <Feedback kind="notice">
            Dokumen yang disetujui belum tersedia. Pemesanan online belum
            dibuka.
          </Feedback>
        ) : null}
      </section>
    </CustomerShell>
  );
}
