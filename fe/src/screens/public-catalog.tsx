'use client';
import Image from 'next/image';
import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import { ActionLink } from '../components/customer/action-link';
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
// Repeated customer sections share their responsive rhythm and heading hierarchy.
function ContentSection(
  props: Omit<ComponentPropsWithoutRef<'section'>, 'className'>,
) {
  return (
    <section
      {...props}
      className="py-[clamp(2.5rem,_6vw,_4.5rem)] border-t [border-top-style:solid] border-t-border scroll-mt-4 [&_h2]:text-[clamp(1.75rem,_3.5vw,_2.7rem)] [&_h2]:font-medium [&_h2]:my-[0_1.3rem] [&_h3]:text-[1.25rem]"
    />
  );
}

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
        <div className="flex flex-wrap gap-[0.85rem] my-6">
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
    <ContentSection id="pemesanan" tabIndex={-1}>
      <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
        Pesan Sekarang
      </p>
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
    </ContentSection>
  );
}
function Prices({ product }: { product: PublicProduct | null }) {
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <article className="bg-surface border border-solid border-border rounded-card p-[clamp(1.25rem,_3vw,_2rem)] min-w-0 [&_p]:mb-0">
        <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
          Biaya sewa
        </p>
        <h3>Tarif menurut durasi</h3>
        {product?.rental ? (
          <>
            <ul>
              {product.rental.rates.map((rate) => (
                <li key={rate.days}>
                  <span className="font-heading text-[1.6rem]">
                    {rupiah(rate.amount)}
                  </span>{' '}
                  / unit untuk {rate.days} hari
                </li>
              ))}
            </ul>
            <p className="whitespace-pre-wrap leading-[1.8]">
              {product.rental.terms}
            </p>
          </>
        ) : (
          <p>Harga sewa belum tersedia.</p>
        )}
      </article>
      <article className="bg-surface border border-solid border-border rounded-card p-[clamp(1.25rem,_3vw,_2rem)] min-w-0 [&_p]:mb-0">
        <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
          Terpisah dari sewa
        </p>
        <h3>Deposit jaminan</h3>
        {product?.deposit ? (
          <>
            <p className="font-heading text-[1.6rem]">
              {rupiah(product.deposit.per_unit)} / unit
            </p>
            <p className="whitespace-pre-wrap leading-[1.8]">
              {product.deposit.terms}
            </p>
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
    <ContentSection id="faq" tabIndex={-1}>
      <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
        Informasi sebelum menyewa
      </p>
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
        <details
          key={question}
          className="border-b [border-bottom-style:solid] border-b-border py-4"
        >
          <summary className="font-semibold cursor-pointer min-h-[44px] leading-[1.6]">
            {question}
          </summary>
          <p className="whitespace-pre-wrap leading-[1.8]">{answer}</p>
        </details>
      ))}
    </ContentSection>
  );
}
export function PublicCatalog({ detail = false }: { detail?: boolean }) {
  const { kind, product, retry } = useProduct();
  const [failedHero, setFailedHero] = useState<string | null>(null);
  const hero = product?.photos[0];
  return (
    <CustomerShell>
      <section className="grid gap-10 items-center py-[clamp(3rem,_8vw,_7rem)] md:grid-cols-[minmax(0,_1.05fr)_minmax(0,_0.95fr)]">
        {detail && (
          <div>
            <Gallery
              key={product?.photos.map((p) => p.url).join(',') ?? kind}
              photos={product?.photos ?? []}
            />
          </div>
        )}
        <div>
          <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
            Lumora · Standing rotary hantaran
          </p>
          <h1 className="text-[clamp(2.5rem,_5.5vw,_5rem)] max-w-[16ch] mt-4 mb-6">
            {product?.name ??
              (detail ? 'Produk Lumora' : 'Sewa Standing Rotary Hantaran')}
          </h1>
          {product?.description ? (
            <p className="text-[1.1rem] leading-[1.8] max-w-152 whitespace-pre-wrap">
              {product.description}
            </p>
          ) : (
            <p className="text-[1.1rem] leading-[1.8] max-w-152 whitespace-pre-wrap">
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
                  <span className="font-heading text-[1.6rem]">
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
          <div className="flex flex-wrap gap-[0.85rem] my-6">
            <ActionLink
              href={detail ? '#pemesanan' : `${PRODUCT_URL}#pemesanan`}
            >
              Pesan Sekarang
            </ActionLink>
            {!detail && (
              <ActionLink variant="secondary" href={PRODUCT_URL}>
                Lihat Produk
              </ActionLink>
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
                className="rounded-card bg-surface-soft w-full aspect-[4/5] object-contain block h-auto"
                onError={() => setFailedHero(hero.url)}
              />
            ) : (
              <div className="rounded-card bg-surface-soft w-full aspect-[4/5] object-contain border border-solid border-border grid content-center justify-items-center p-8 text-center text-text-muted">
                <span
                  aria-hidden="true"
                  className="[font:clamp(2.5rem,_8vw,_5rem)_var(--font-heading)] tracking-[0.1em] text-primary"
                >
                  L
                </span>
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
          <ContentSection id="spesifikasi" tabIndex={-1}>
            <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
              Kenali detailnya
            </p>
            <h2>Spesifikasi produk</h2>
            {product?.specifications.length ? (
              <dl className="m-0 grid gap-4">
                {product.specifications.map((spec, i) => (
                  <div key={i}>
                    <dt className="font-semibold">{spec.label}</dt>
                    <dd className="mt-[0.35rem] mx-0 mb-0 whitespace-pre-wrap">
                      {spec.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>
                Spesifikasi fisik belum tersedia. Informasi akan ditampilkan
                setelah dikonfirmasi.
              </p>
            )}
          </ContentSection>
          <ContentSection id="harga" tabIndex={-1}>
            <h2>Harga dan deposit</h2>
            <Prices product={product} />
          </ContentSection>
          <ContentSection>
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
          </ContentSection>
        </>
      ) : (
        <>
          <ContentSection id="produk" tabIndex={-1}>
            <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
              Satu produk, detail yang jelas
            </p>
            <h2>Kenali standing rotary Lumora</h2>
            <p>
              {product?.description ??
                'Deskripsi dan spesifikasi produk akan ditampilkan setelah tersedia.'}
            </p>
            <ActionLink href={PRODUCT_URL} variant="secondary">
              Lihat detail produk
            </ActionLink>
          </ContentSection>
          <ContentSection id="cara-sewa" tabIndex={-1}>
            <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
              Dari rencana hingga pengembalian
            </p>
            <h2>Cara sewa</h2>
            <p>
              Alur berikut menjelaskan tahapan penyewaan. Pemesanan online belum
              dibuka; tanggal dan rincian mengikuti ketentuan yang disetujui.
            </p>
            <ol className="[counter-reset:step] list-none p-0 grid gap-4 [&_li]:[counter-increment:step] [&_li]:flex [&_li]:items-baseline [&_li]:gap-4 [&_li]:py-4 [&_li]:border-b [&_li]:[border-bottom-style:solid] [&_li]:border-b-border [&_li]:leading-[1.7] [&_li::before]:[content:'0'_counter(step)] [&_li::before]:[font:1.5rem_var(--font-heading)] [&_li::before]:text-primary md:grid-cols-2">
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
          </ContentSection>
        </>
      )}
      {!detail && (
        <ContentSection id="galeri" tabIndex={-1}>
          <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
            Lihat lebih dekat
          </p>
          <h2>Galeri produk</h2>
          <Gallery
            key={product?.photos.map((p) => p.url).join(',') ?? kind}
            photos={product?.photos ?? []}
          />
        </ContentSection>
      )}
      <Faq product={product} />
      <Booking />
      <ContentSection id="kontak" tabIndex={-1}>
        <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
          Hubungi Lumora
        </p>
        <h2>Kontak resmi</h2>
        <p>
          Kontak resmi belum tersedia. Nomor WhatsApp dan informasi layanan akan
          ditampilkan setelah dikonfirmasi.
        </p>
      </ContentSection>
    </CustomerShell>
  );
}
export function LegalContent({ kind }: { kind: 'terms' | 'privacy' }) {
  const state = useProduct();
  const terms = state.product?.terms;
  return (
    <CustomerShell>
      <ContentSection>
        <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
          Informasi Lumora
        </p>
        <h1>
          {kind === 'terms' ? 'Syarat dan Ketentuan' : 'Kebijakan Privasi'}
        </h1>
        <LoadState kind={state.kind} retry={state.retry} />
        {terms ? (
          <>
            <p className="text-text-muted text-[0.9375rem]">
              Versi ketentuan: {terms.version}
            </p>
            {kind === 'privacy' ? (
              <p className="whitespace-pre-wrap leading-[1.8]">
                {terms.privacy}
              </p>
            ) : (
              <>
                {[
                  ['Sewa', terms.rental],
                  ['Deposit', terms.deposit],
                  ['Pembatalan', terms.cancellation],
                ].map(([title, content]) => (
                  <section key={title}>
                    <h2>{title}</h2>
                    <p className="whitespace-pre-wrap leading-[1.8]">
                      {content}
                    </p>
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
      </ContentSection>
    </CustomerShell>
  );
}
