'use client';
import { AvailabilitySelection } from '../components/customer/availability-selection';
import type { ComponentPropsWithoutRef } from 'react';
import { ActionLink } from '../components/customer/action-link';
import { CustomerShell } from '../components/customer/site-shell';
import { Gallery } from '../components/customer/gallery';
import { Feedback } from '../components/ui/controls';
import {
  LoadState,
  useProduct,
} from '../components/customer/published-product';
import { rupiah, type PublicProduct } from '../lib/api/public-catalog';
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
export function PublicCatalog() {
  const { kind, product, retry } = useProduct();
  return (
    <CustomerShell>
      <section className="grid gap-10 md:gap-16 items-center py-10 md:py-16 md:grid-cols-[minmax(0,_1.05fr)_minmax(0,_0.95fr)]">
        <div>
          <Gallery
            key={product?.photos.map((p) => p.url).join(',') ?? kind}
            photos={product?.photos ?? []}
          />
        </div>
        <div>
          <p className="uppercase tracking-[0.16em] text-[0.75rem] font-semibold text-primary">
            Lumora · Standing rotary hantaran
          </p>
          <h1 className="text-[clamp(2.5rem,_5vw,_4.5rem)] leading-[1.08] font-medium max-w-[16ch] mt-5 mb-6">
            {product?.name ?? 'Produk Lumora'}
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
          <div className="flex flex-wrap gap-[0.85rem] my-6">
            <ActionLink href="#pemesanan">Pesan Sekarang</ActionLink>
          </div>
          <LoadState kind={kind} retry={retry} />
        </div>
      </section>
      <AvailabilitySelection />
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
            Spesifikasi fisik belum tersedia. Informasi akan ditampilkan setelah
            dikonfirmasi.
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
