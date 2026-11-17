'use client';
import { AvailabilitySelection } from '../components/customer/availability-selection';
import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import Link from 'next/link';
import { CustomerShell } from '../components/customer/site-shell';
import { Gallery } from '../components/customer/gallery';
import { Button, Feedback } from '../components/ui/controls';
import {
  LoadState,
  useProduct,
} from '../components/customer/published-product';
import {
  createPublicPackageClient,
  rupiah,
  type PublicPackage,
} from '../lib/api/public-catalog';

const loadPackages = createPublicPackageClient();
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

export function PublicCatalog() {
  const { kind, product, retry } = useProduct();
  const [packages, setPackages] = useState<
    PublicPackage[] | 'loading' | 'error'
  >('loading');
  const [selectedId, setSelectedId] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void loadPackages(abort.signal)
      .then((offers) => {
        if (!abort.signal.aborted) setPackages(offers);
      })
      .catch(() => {
        if (!abort.signal.aborted) setPackages('error');
      });
    return () => abort.abort();
  }, [revision]);
  const selectedPackage = Array.isArray(packages)
    ? packages.find((offer) => offer.id === selectedId)
    : undefined;
  const deposit = product?.deposit;
  return (
    <CustomerShell productPage>
      <div className="grid gap-x-10 gap-y-6 pt-8 pb-14 md:pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] lg:items-start">
        <div>
          <h1 className="m-0 text-[clamp(2.3rem,_5vw,_4rem)] leading-[1.08]">
            {product?.name ?? 'Standing Rotary Hantaran'}
          </h1>
          {product?.description && (
            <p className="max-w-152 whitespace-pre-wrap text-text-muted mb-0">
              {product.description}
            </p>
          )}
          <LoadState kind={kind} retry={retry} />
          <section
            id="harga"
            tabIndex={-1}
            className="mt-7 scroll-mt-4 border-t border-solid border-border pt-6"
          >
            <h2 className="m-0 text-2xl">Pilihan paket</h2>
            {packages === 'loading' && (
              <Feedback kind="loading">Memuat paket sewa…</Feedback>
            )}
            {packages === 'error' && (
              <div className="mt-4">
                <Feedback kind="error">
                  Pilihan paket belum dapat dimuat.
                </Feedback>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPackages('loading');
                    setRevision((value) => value + 1);
                  }}
                >
                  Muat ulang paket
                </Button>
              </div>
            )}
            {Array.isArray(packages) &&
              (packages.length ? (
                <fieldset className="m-0 mt-4 min-w-0 border-0 p-0">
                  <legend className="sr-only">Pilih paket sewa</legend>
                  <div className="grid gap-3">
                    {packages.map((offer) => (
                      <label
                        key={offer.id}
                        className="block cursor-pointer rounded-control border border-solid border-border bg-surface p-4 has-checked:border-primary has-checked:bg-surface-soft"
                      >
                        <span className="flex min-h-11 items-center gap-3 font-semibold">
                          <input
                            type="radio"
                            name="product-package"
                            value={offer.id}
                            checked={selectedId === offer.id}
                            onChange={() => setSelectedId(offer.id)}
                            className="accent-primary"
                            aria-label={offer.name}
                          />
                          {offer.name}
                        </span>
                        <span className="block text-sm text-text-muted">
                          {offer.items
                            .map(
                              ({ name, quantity }) => `${quantity} × ${name}`,
                            )
                            .join(' · ')}
                        </span>
                        <span className="mt-3 grid gap-1 text-sm">
                          {[...offer.rates]
                            .sort((a, b) => a.days - b.days)
                            .map(({ days, amount }) => (
                              <span
                                key={days}
                                className="flex flex-wrap justify-between gap-x-3"
                              >
                                <span>{days} hari</span>
                                <span>
                                  <strong>{rupiah(amount)}</strong> / unit
                                </span>
                              </span>
                            ))}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <Feedback kind="empty">
                  Belum ada paket sewa yang dipublikasikan.
                </Feedback>
              ))}
          </section>
        </div>

        <AvailabilitySelection
          placement="product"
          selectedPackage={selectedPackage ?? null}
        />

        <div className="grid gap-8 min-w-0 lg:col-start-1">
          {!!product?.photos.length && (
            <section aria-label="Foto produk">
              <Gallery
                key={product.photos.map((photo) => photo.url).join(',')}
                photos={product.photos}
              />
            </section>
          )}
          {product && (deposit || product.regions.length > 0) && (
            <section className="border-t border-solid border-border pt-6">
              <h2 className="mt-0 mb-4 text-2xl">Deposit dan pengiriman</h2>
              {deposit && (
                <p>
                  Deposit jaminan <strong>{rupiah(deposit.per_unit)}</strong> /
                  unit
                </p>
              )}
              {!!product.regions.length && (
                <div className="mt-5">
                  <h3 className="m-0 text-xl">Biaya pengiriman</h3>
                  <dl className="m-0">
                    {product.regions.map((region) => (
                      <div
                        key={region.code}
                        className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-solid border-border py-3"
                      >
                        <dt>{region.label}</dt>
                        <dd className="m-0">{rupiah(region.fee)} / pesanan</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </section>
          )}
          {!!product?.specifications.length && (
            <section
              id="spesifikasi"
              className="border-t border-solid border-border pt-6"
            >
              <h2 className="mt-0 mb-4 text-2xl">Spesifikasi produk</h2>
              <dl className="m-0">
                {product.specifications.map(({ label, value }, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4 border-b border-solid border-border py-3"
                  >
                    <dt className="font-semibold">{label}</dt>
                    <dd className="m-0 whitespace-pre-wrap">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <Link
            href="/terms"
            className="inline-flex min-h-11 w-fit items-center underline-offset-4"
          >
            Lihat syarat dan ketentuan sewa
          </Link>
        </div>
      </div>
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
