'use client';
import Image from 'next/image';
import {
  useEffect,
  useId,
  useState,
  type ComponentPropsWithoutRef,
} from 'react';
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
      className="py-10 md:py-14 border-t [border-top-style:solid] border-t-border scroll-mt-6 [&_h2]:text-[clamp(1.75rem,_3.5vw,_2.7rem)] [&_h2]:font-medium [&_h2]:my-[0_1.3rem] [&_h3]:text-[1.25rem]"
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
  const id = useId();
  return (
    <ContentSection id="pemesanan" tabIndex={-1}>
      <div className="rounded-card border border-solid border-border bg-surface p-5 md:p-7">
        <p className="text-xs uppercase tracking-[0.16em] font-semibold text-primary">
          Rencanakan sewa
        </p>
        <h2>Cek tanggal acara Anda</h2>
        <Feedback kind="notice">
          Pemesanan online belum dibuka. Ketersediaan tanggal dan rincian
          pembayaran belum dapat dikonfirmasi melalui halaman ini.
        </Feedback>
        <fieldset
          disabled
          aria-describedby={`${id}-help`}
          className="m-0 p-0 border-0 min-w-0"
        >
          <legend className="text-sm font-semibold mb-3">Lama pemakaian</legend>
          <div className="flex flex-wrap gap-5 mb-5 text-sm">
            <label className="flex gap-2 items-center min-h-11">
              <input type="radio" name={`${id}-mode`} defaultChecked />
              Satu hari
            </label>
            <label className="flex gap-2 items-center min-h-11">
              <input type="radio" name={`${id}-mode`} />
              Beberapa hari
            </label>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="grid gap-2 text-sm font-semibold">
              <label htmlFor={`${id}-date`}> Tanggal acara</label>
              <input
                id={`${id}-date`}
                type="date"
                className="min-w-0 w-full min-h-11 p-3 border border-solid border-control-border rounded-control bg-surface-soft text-text-muted [font-family:inherit] text-sm"
              />
            </div>
            <div className="grid gap-2 text-sm font-semibold">
              <label htmlFor={`${id}-quantity`}> Jumlah unit</label>
              <select
                id={`${id}-quantity`}
                className="min-w-0 w-full min-h-11 p-3 border border-solid border-control-border rounded-control bg-surface-soft text-text-muted [font-family:inherit] text-sm"
              >
                <option>1 unit</option>
                <option>2 unit</option>
              </select>
            </div>
          </div>
        </fieldset>
        <p id={`${id}-help`} className="text-sm text-text-muted">
          Pilih satu hari atau beberapa hari saat pengecekan tanggal tersedia.
          Tanggal terakhir termasuk hari pemakaian. Pengecekan tidak menahan
          unit.
        </p>
        <Button disabled>Periksa ketersediaan — belum tersedia</Button>
        <p className="text-xs text-text-muted">
          Informasi harga bukan jaminan ketersediaan. Kontak resmi akan
          ditampilkan setelah tersedia.
        </p>
      </div>
    </ContentSection>
  );
}
function RentalGuidance() {
  return (
    <section
      aria-label="Informasi perencanaan sewa"
      className="rounded-card bg-surface-soft p-5 md:p-8 my-8"
    >
      <p className="text-xs uppercase tracking-[0.16em] font-semibold text-primary">
        Sewa tanpa ragu
      </p>
      <h2 className="text-3xl md:text-4xl font-medium max-w-120">
        Setiap langkah dibuat jelas.
      </h2>
      <div className="grid md:grid-cols-3 gap-5 mt-7">
        {[
          [
            '01',
            'Tanggal transparan',
            'Satu hari atau beberapa hari. Pengecekan tanggal tidak menahan unit.',
          ],
          [
            '02',
            'Harga terpisah',
            'Informasi sewa, pengiriman dan deposit ditampilkan sesuai ketentuan yang disetujui.',
          ],
          [
            '03',
            'Persiapan yang jelas',
            'Kenali produk dan ketentuan sebelum merencanakan serah terima serta pengembalian.',
          ],
        ].map(([number, title, text]) => (
          <article
            key={number}
            className="rounded-card border border-solid border-border bg-surface p-6 min-w-0"
          >
            <span
              aria-hidden="true"
              className="text-primary text-xs font-semibold"
            >
              {number}
            </span>
            <h3 className="text-xl font-medium mt-5 mb-3">{title}</h3>
            <p className="text-sm text-text-muted m-0">{text}</p>
          </article>
        ))}
      </div>
    </section>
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
      <section className="grid gap-10 md:gap-16 items-center py-10 md:py-16 md:grid-cols-[minmax(0,_1.05fr)_minmax(0,_0.95fr)]">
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
          <h1 className="text-[clamp(2.5rem,_5vw,_4.5rem)] leading-[1.08] font-medium max-w-[16ch] mt-5 mb-6">
            {product?.name ??
              (detail ? 'Produk Lumora' : 'Sewa Standing Rotary Hantaran')}
          </h1>
          {!detail && (
            <p className="font-heading italic text-2xl md:text-3xl text-primary mt-0 mb-6">
              Untuk momen yang berkesan.
            </p>
          )}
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
              <div className="rounded-t-[999px] rounded-b-card bg-surface-soft w-full min-h-[360px] md:min-h-[480px] border border-solid border-border grid content-center justify-items-center p-8 text-center text-text-muted">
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
      <Booking />
      {!detail && <RentalGuidance />}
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
            <div className="grid lg:grid-cols-[0.7fr_1.3fr] gap-8">
              <div>
                <p className="uppercase tracking-[0.16em] text-xs font-semibold text-primary">
                  Satu produk, detail yang jelas
                </p>
                <h2>
                  Kenali standing rotary <em>Lumora.</em>
                </h2>
              </div>
              <article className="bg-surface rounded-card border border-solid border-border p-6 md:p-8 min-w-0">
                <p className="mt-0 text-text-muted">
                  {product?.description ??
                    'Deskripsi dan spesifikasi produk akan ditampilkan setelah tersedia.'}
                </p>
                <dl className="grid md:grid-cols-2 gap-4 my-6">
                  <div className="rounded-card bg-surface-soft p-5">
                    <dt className="text-xs uppercase tracking-wide font-semibold">
                      Biaya sewa
                    </dt>
                    <dd className="m-0 mt-3 font-heading text-xl">
                      {product?.rental?.rates[0] ? (
                        <>
                          {rupiah(product.rental.rates[0].amount)} / unit untuk{' '}
                          {product.rental.rates[0].days} hari
                        </>
                      ) : (
                        'Belum dipublikasikan'
                      )}
                    </dd>
                  </div>
                  <div className="rounded-card bg-surface-soft p-5">
                    <dt className="text-xs uppercase tracking-wide font-semibold">
                      Deposit terpisah
                    </dt>
                    <dd className="m-0 mt-3 font-heading text-xl">
                      {product?.deposit ? (
                        <>{rupiah(product.deposit.per_unit)} / unit</>
                      ) : (
                        'Belum ditetapkan'
                      )}
                    </dd>
                  </div>
                </dl>
                <ActionLink href={PRODUCT_URL} variant="secondary">
                  Lihat detail produk
                </ActionLink>
              </article>
            </div>
          </ContentSection>
          <ContentSection id="cara-sewa" tabIndex={-1}>
            <div className="grid lg:grid-cols-[0.8fr_1.2fr] gap-8 lg:gap-12">
              <div>
                <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
                  Dari rencana hingga pengembalian
                </p>
                <h2>Cara sewa</h2>
                <p>
                  Alur berikut menjelaskan tahapan penyewaan. Pemesanan online
                  belum dibuka; tanggal dan rincian mengikuti ketentuan yang
                  disetujui.
                </p>
              </div>
              <ol className="list-none p-0 m-0 grid md:grid-cols-2 gap-x-10 gap-y-6">
                {[
                  [
                    'Pilih periode',
                    'Tentukan tanggal pemakaian dan jumlah unit saat pengecekan tersedia.',
                  ],
                  [
                    'Lengkapi pesanan',
                    'Isi data acara, cara penerimaan, dan alamat bila diantar saat checkout tersedia.',
                  ],
                  [
                    'Tinjau dan bayar',
                    'Tinjau rincian sewa dan deposit terpisah. Pembayaran mengikuti opsi yang disetujui.',
                  ],
                  [
                    'Pantau perjalanan sewa',
                    'Ikuti status, serah terima, pengembalian, dan penyelesaian deposit saat fitur tersedia.',
                  ],
                ].map(([title, text], index) => (
                  <li
                    key={title}
                    className="flex gap-4 border-t border-t-border [border-top-style:solid] pt-5"
                  >
                    <span
                      aria-hidden="true"
                      className="shrink-0 w-11 h-11 inline-flex items-center justify-center rounded-full bg-surface-soft font-heading text-xl whitespace-nowrap"
                    >
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <h3 className="mt-2 mb-2 font-medium">{title}</h3>
                      <p className="text-sm text-text-muted mt-0">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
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
      <div className="max-w-190 mx-auto bg-surface rounded-card px-5 md:px-9 my-10 border border-solid border-border">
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
      </div>
    </CustomerShell>
  );
}
