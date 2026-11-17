'use client';

import Image from 'next/image';
import { useState } from 'react';
import { ActionLink } from '../components/customer/action-link';
import { AvailabilitySelection } from '../components/customer/availability-selection';
import { Gallery } from '../components/customer/gallery';
import {
  LoadState,
  useProduct,
} from '../components/customer/published-product';
import { CustomerShell } from '../components/customer/site-shell';
import { Button } from '../components/ui/controls';
import {
  PRODUCT_URL,
  rupiah,
  type PublicPhoto,
  type PublicProduct,
} from '../lib/api/public-catalog';

const principles = [
  [
    'Tanggal yang jelas',
    'Pilih satu hari atau beberapa hari dan lihat ketersediaan untuk seluruh periode.',
  ],
  [
    'Biaya mudah dibaca',
    'Tarif sewa, biaya pengiriman, dan deposit ditampilkan secara terpisah jika tersedia.',
  ],
  [
    'Alur sewa sederhana',
    'Kenali langkah dari memilih tanggal hingga pengembalian.',
  ],
] as const;

const steps = [
  ['Cek tanggal', 'Pilih hari pemakaian dan jumlah unit yang Anda perlukan.'],
  [
    'Isi detail acara',
    'Lengkapi data acara, cara penerimaan, dan alamat jika memilih pengiriman.',
  ],
  [
    'Tinjau dan bayar',
    'Periksa rincian sewa, pengiriman, serta deposit sebelum membayar.',
  ],
  [
    'Pantau pesanan',
    'Gunakan kode booking untuk memeriksa status pesanan dan mengikuti jadwal sewa.',
  ],
] as const;

function BrandArtwork() {
  return (
    <div className="editorial-artwork" aria-hidden="true">
      <div className="editorial-artwork-paper">
        <span className="editorial-artwork-orbit" />
        <span className="editorial-artwork-wordmark">Lumora</span>
        <span className="editorial-label">Standing rotary hantaran</span>
      </div>
    </div>
  );
}

function ProductMedia({
  photo,
  hero = false,
}: {
  photo: PublicPhoto | undefined;
  hero?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="editorial-media">
      {photo && !failed ? (
        <Image
          unoptimized
          loading={hero ? 'eager' : 'lazy'}
          fetchPriority={hero ? 'high' : undefined}
          src={photo.url}
          alt={photo.alt}
          width={photo.width}
          height={photo.height}
          onError={() => setFailed(true)}
        />
      ) : (
        <BrandArtwork />
      )}
      {failed && hero && (
        <div className="editorial-media-retry">
          <p role="status">Foto belum dapat dimuat.</p>
          <Button variant="secondary" onClick={() => setFailed(false)}>
            Coba muat foto utama
          </Button>
        </div>
      )}
    </div>
  );
}

function ProductShowcase({ product }: { product: PublicProduct | null }) {
  const photo = product?.photos[1] ?? product?.photos[0];
  const rate = product?.rental?.rates[0];
  const deposit = product?.deposit;
  return (
    <section
      id="produk"
      tabIndex={-1}
      className="editorial-section editorial-product"
    >
      <div className="editorial-container editorial-split">
        {photo ? (
          <ProductMedia key={photo.url} photo={photo} />
        ) : (
          <div className="editorial-product-art" aria-hidden="true">
            <span />
            <span />
          </div>
        )}
        <div className="min-w-0">
          <p className="editorial-label">Koleksi Lumora</p>
          <h2 className="editorial-heading">
            {product?.name ?? 'Standing Rotary Hantaran'}
          </h2>
          <p className="editorial-copy whitespace-pre-wrap">
            {product?.description ??
              'Untuk menata hantaran pada lamaran, seserahan, dan hari pernikahan Anda.'}
          </p>
          {!!product?.specifications.length && (
            <dl className="editorial-facts">
              {product.specifications.slice(0, 3).map(({ label, value }, i) => (
                <div key={i}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {(rate || deposit) && (
            <dl className="editorial-facts">
              {rate && (
                <div>
                  <dt>Tarif sewa</dt>
                  <dd>
                    {rupiah(rate.amount)} / unit · {rate.days} hari
                  </dd>
                </div>
              )}
              {deposit && (
                <div>
                  <dt>Deposit terpisah</dt>
                  <dd>{rupiah(deposit.per_unit)} / unit</dd>
                </div>
              )}
            </dl>
          )}
          <ActionLink href={PRODUCT_URL} variant="secondary">
            Lihat detail produk
          </ActionLink>
        </div>
      </div>
    </section>
  );
}

function RentalFaq({ product }: { product: PublicProduct | null }) {
  const questions = [
    [
      'Bagaimana ketentuan penyewaan?',
      product?.terms?.rental ?? 'Ketentuan sewa belum tersedia.',
    ],
    [
      'Bagaimana ketentuan pembatalan?',
      product?.terms?.cancellation ?? 'Kebijakan pembatalan belum tersedia.',
    ],
    [
      'Bagaimana ketentuan deposit?',
      product?.terms?.deposit ?? 'Ketentuan deposit belum tersedia.',
    ],
  ];
  return (
    <section
      id="faq"
      tabIndex={-1}
      className="editorial-container editorial-section editorial-faq"
    >
      <div>
        <p className="editorial-label">Sebelum menyewa</p>
        <h2 className="editorial-heading">Pertanyaan umum</h2>
      </div>
      <div>
        {questions.map(([question, answer]) => (
          <details key={question}>
            <summary>
              {question}
              <span aria-hidden="true" />
            </summary>
            <p className="editorial-copy whitespace-pre-wrap">{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function EditorialHome() {
  const { kind, product, retry } = useProduct();
  const hero = product?.photos[0];
  return (
    <CustomerShell editorial>
      <section className="editorial-container editorial-hero">
        <div className="editorial-hero-copy">
          <p className="editorial-label">Lumora — Standing Rotary Hantaran</p>
          <h1>
            Setiap detail,
            <br />
            <em>sebuah cerita.</em>
          </h1>
          <p className="editorial-copy">
            Hadirkan sentuhan elegan pada lamaran dan hari pernikahan dengan
            standing rotary untuk menata hantaran Anda.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <ActionLink href="#pemesanan">
              Rencanakan Sewa <span aria-hidden="true">↓</span>
            </ActionLink>
            <a className="editorial-text-link" href="#produk">
              Jelajahi Produk <span aria-hidden="true">↓</span>
            </a>
          </div>
        </div>
        <figure className="m-0 min-w-0">
          <ProductMedia key={hero?.url} photo={hero} hero />
          <figcaption className="editorial-figure-caption">
            Lamaran <span aria-hidden="true">·</span> Seserahan{' '}
            <span aria-hidden="true">·</span> Pernikahan
          </figcaption>
        </figure>
      </section>

      <AvailabilitySelection placement="home" />

      <section className="editorial-container editorial-section editorial-trust">
        <div>
          <p className="editorial-label">Pengalaman sewa</p>
          <h2 className="editorial-heading">Rencanakan dengan tenang.</h2>
        </div>
        <ul className="m-0 p-0 list-none">
          {principles.map(([title, copy], index) => (
            <li key={title}>
              <span aria-hidden="true">0{index + 1}</span>
              <div>
                <h3>{title}</h3>
                <p className="editorial-copy">{copy}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <ProductShowcase product={product} />

      <section
        id="cara-sewa"
        tabIndex={-1}
        className="editorial-container editorial-section"
      >
        <p className="editorial-label">Dari tanggal hingga pengembalian</p>
        <h2 className="editorial-heading">Cara sewa</h2>
        <ol className="editorial-steps">
          {steps.map(([title, copy], index) => (
            <li key={title}>
              <span aria-hidden="true">0{index + 1}</span>
              <h3>{title}</h3>
              <p className="editorial-copy">{copy}</p>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="galeri"
        tabIndex={-1}
        className="editorial-gallery editorial-section"
      >
        <div className="editorial-container">
          <p className="editorial-label">Lihat lebih dekat</p>
          <h2 className="editorial-heading">Galeri produk</h2>
          {product?.photos.length ? (
            <div className="editorial-gallery-view">
              <Gallery
                key={product.photos.map(({ url }) => url).join(',')}
                photos={product.photos}
              />
            </div>
          ) : kind === 'ready' ? (
            <p className="editorial-gallery-empty">
              Foto produk akan tampil di sini setelah dipublikasikan.
            </p>
          ) : (
            <LoadState kind={kind} retry={retry} />
          )}
        </div>
      </section>

      <RentalFaq product={product} />

      <section
        aria-labelledby="editorial-closing-title"
        className="editorial-closing"
      >
        <div className="editorial-container">
          <h2 id="editorial-closing-title" className="editorial-heading">
            Mari wujudkan momen
            <br className="hidden sm:inline" /> yang berkesan.
          </h2>
          <p>Pilih tanggal acara Anda untuk mulai merencanakan sewa.</p>
          <ActionLink href="#pemesanan">
            Rencanakan Sewa <span aria-hidden="true">↑</span>
          </ActionLink>
        </div>
      </section>
    </CustomerShell>
  );
}
