'use client';
import { AvailabilitySelection } from '../components/customer/availability-selection';
import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import Link from 'next/link';
import { CustomerShell } from '../components/customer/site-shell';
import { ActionLink } from '../components/customer/action-link';
import { SelectField } from '../components/ui/controls';
import { Gallery } from '../components/customer/gallery';
import { Button, Feedback } from '../components/ui/controls';
import {
  LoadState,
  useProduct,
} from '../components/customer/published-product';
import {
  BOOKING_URL,
  PRODUCT_URL,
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

function usePublishedPackages() {
  const [packages, setPackages] = useState<
    PublicPackage[] | 'loading' | 'error'
  >('loading');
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
  return {
    packages,
    retry() {
      setPackages('loading');
      setRevision((value) => value + 1);
    },
  };
}

function PackageStatus({
  packages,
  retry,
}: ReturnType<typeof usePublishedPackages>) {
  if (packages === 'loading')
    return <Feedback kind="loading">Memuat paket sewa…</Feedback>;
  if (packages === 'error')
    return (
      <div className="space-y-3">
        <Feedback kind="error">Pilihan paket belum dapat dimuat.</Feedback>
        <Button variant="secondary" onClick={retry}>
          Muat ulang paket
        </Button>
      </div>
    );
  if (!packages.length)
    return (
      <Feedback kind="empty">
        Belum ada paket sewa yang dipublikasikan.
      </Feedback>
    );
  return null;
}

export function PublicCatalog() {
  const { kind, product, retry } = useProduct();
  const state = usePublishedPackages();
  return (
    <CustomerShell productPage>
      <header className="max-w-180 py-9 md:py-13">
        <h1 className="m-0 text-[clamp(2.3rem,_5vw,_4rem)] leading-[1.08]">
          {product?.name ?? 'Standing Rotary Hantaran'}
        </h1>
        {product?.description && (
          <p className="mb-0 whitespace-pre-wrap text-text-muted">
            {product.description}
          </p>
        )}
        <LoadState kind={kind} retry={retry} />
      </header>
      <section id="harga" className="border-t border-border pt-6">
        <h2 className="mt-0 text-2xl">Pilihan paket</h2>
        <PackageStatus {...state} />
        {Array.isArray(state.packages) && (
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {state.packages.map((offer) => (
              <article
                key={offer.id}
                className="grid min-w-0 gap-4 rounded-card border border-border bg-surface p-5 md:p-6"
              >
                <h3 className="m-0 text-2xl">{offer.name}</h3>
                {offer.cover && (
                  <Gallery
                    photos={offer.photos?.length ? offer.photos : [offer.cover]}
                    cover={offer.cover.url}
                  />
                )}
                <p className="m-0 whitespace-pre-wrap text-sm text-text-muted">
                  {offer.description ??
                    offer.items
                      .map(({ name, quantity }) => `${quantity} × ${name}`)
                      .join(' · ')}
                </p>
                <dl className="m-0 grid gap-2">
                  {offer.rates.map(({ days, amount }) => (
                    <div
                      key={days}
                      className="flex flex-wrap justify-between gap-x-2 border-t border-border pt-2"
                    >
                      <dt className="text-sm text-text-muted">
                        {offer.description
                          ? 'Per unit / hari'
                          : `${days} hari / unit`}
                      </dt>
                      <dd className="m-0 font-semibold">{rupiah(amount)}</dd>
                    </div>
                  ))}
                </dl>
                <div>
                  <ActionLink
                    href={`${BOOKING_URL}?${new URLSearchParams({ package: offer.id })}`}
                    aria-label={`Pesan paket ${offer.name}`}
                  >
                    Pilih paket
                  </ActionLink>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      {!!product?.photos.length && (
        <section className="my-10" aria-label="Foto produk">
          <Gallery
            key={product.photos.map((photo) => photo.url).join(',')}
            photos={product.photos}
          />
        </section>
      )}
      <Link
        href="/terms"
        className="mt-7 inline-flex min-h-11 items-center underline-offset-4"
      >
        Syarat dan ketentuan sewa
      </Link>
    </CustomerShell>
  );
}

export function PackageBooking({ initialPackage }: { initialPackage: string }) {
  const state = usePublishedPackages();
  const { packages } = state;
  const [selectedId, setSelectedId] = useState(initialPackage);
  const selected = Array.isArray(packages)
    ? packages.find(({ id }) => id === selectedId)
    : undefined;
  return (
    <CustomerShell>
      <section className="mx-auto max-w-180 py-8 md:py-12">
        <Link href={PRODUCT_URL} className="text-sm">
          ← Lihat katalog paket
        </Link>
        <h1 className="mb-2 mt-4 text-[clamp(2rem,_5vw,_3rem)]">Pemesanan</h1>
        <p className="mt-0 text-text-muted">
          Pilih paket dan tanggal pemakaian.
        </p>
        <PackageStatus {...state} />
        {Array.isArray(packages) && packages.length > 0 && (
          <>
            <div id="harga">
              <SelectField
                label="Paket sewa"
                value={selected?.id ?? ''}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                <option value="">Pilih paket sewa</option>
                {packages.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </SelectField>
            </div>
            <AvailabilitySelection
              placement="product"
              selectedPackage={selected ?? null}
            />
          </>
        )}
      </section>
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
