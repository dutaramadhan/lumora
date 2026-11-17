'use client';
import Link from 'next/link';
import { ActionLink } from './action-link';
import { useState, type ReactNode } from 'react';
import { Button } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import { PRODUCT_URL } from '../../lib/api/public-catalog';
const navigation = [
  ['Beranda', '/'],
  ['Produk', PRODUCT_URL],
  ['Cara Sewa', '/#cara-sewa'],
  ['Galeri', '/#galeri'],
  ['FAQ', '/#faq'],
  ['Kontak', '/#kontak'],
] as const;
export function CustomerShell({
  children,
  editorial = false,
  productPage = false,
}: {
  children: ReactNode;
  editorial?: boolean;
  productPage?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const bookingHref =
    editorial || productPage ? '#pemesanan' : `${PRODUCT_URL}#pemesanan`;
  function close(href: string) {
    setOpen(false);
    const hash = href.split('#')[1];
    if (hash && (href.startsWith('#') || window.location.pathname === '/'))
      requestAnimationFrame(() => document.getElementById(hash)?.focus());
  }
  return (
    <div
      className={`bg-background text-text min-h-screen wrap-anywhere ${editorial ? 'editorial' : ''}`}
    >
      {process.env.NEXT_PUBLIC_LUMORA_SANDBOX === 'true' && (
        <div
          role="note"
          className="bg-primary px-5 py-3 text-center text-sm text-white"
        >
          MODE SANDBOX · Data dan harga uji, bukan kebijakan bisnis. Gunakan
          data pemesan sintetis.
        </div>
      )}
      <a
        className="absolute z-50 top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
        href="#main-content"
      >
        Lewati ke konten
      </a>
      <header
        className={`border-b [border-bottom-style:solid] border-b-border bg-surface ${editorial ? 'editorial-header' : ''}`}
      >
        <div
          className={`${editorial ? 'editorial-container py-2' : 'max-w-300 mx-auto px-5 md:px-10 py-5'} flex justify-between items-center gap-4`}
        >
          <Link
            href="/"
            className="[font:2rem_var(--font-heading)] no-underline tracking-[0.02em]"
            aria-label="Lumora — Beranda"
          >
            Lumora
            <span className="hidden md:block mt-1 text-[10px] uppercase tracking-[0.2em] [font-family:var(--font-body)]">
              Standing rotary hantaran
            </span>
          </Link>
          <nav
            className="hidden items-center gap-[1.1rem] text-[0.9375rem] [&_a]:no-underline [&_a]:py-[0.7rem] [&_a:hover]:underline [&_a:hover]:underline-offset-[0.3rem] lg:flex"
            aria-label="Navigasi utama"
          >
            {navigation.map(([label, href]) => (
              <Link
                href={href}
                key={label}
                aria-current={
                  (editorial && href === '/') ||
                  (productPage && href === PRODUCT_URL)
                    ? 'page'
                    : undefined
                }
              >
                {label}
              </Link>
            ))}
            <ActionLink href={bookingHref}>Pesan Sekarang</ActionLink>
          </nav>
          <div className="lg:hidden flex items-center gap-2">
            {(editorial || productPage) && (
              <ActionLink href={bookingHref}>Pesan Sekarang</ActionLink>
            )}
            <Button
              variant="secondary"
              onClick={() => setOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={open}
            >
              Menu
            </Button>
          </div>
        </div>
      </header>
      <Dialog
        open={open}
        title="Jelajahi Lumora"
        description="Pilih halaman atau bagian yang ingin Anda lihat."
        onDismiss={() => setOpen(false)}
      >
        <nav
          className="[&_a]:no-underline [&_a]:py-[0.7rem] [&_a:hover]:underline [&_a:hover]:underline-offset-[0.3rem] grid gap-2"
          aria-label="Navigasi mobile"
        >
          {navigation.map(([label, href]) => (
            <Link key={label} href={href} onClick={() => close(href)}>
              {label}
            </Link>
          ))}
          <ActionLink href={bookingHref} onClick={() => close(bookingHref)}>
            Pesan Sekarang
          </ActionLink>
        </nav>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Tutup menu
        </Button>
      </Dialog>
      <main
        className={editorial ? undefined : 'max-w-300 mx-auto px-5 md:px-10'}
        id="main-content"
        tabIndex={-1}
      >
        {children}
      </main>
      <footer
        className={`bg-primary text-surface ${editorial ? 'editorial-footer' : 'mt-16'}`}
      >
        <div
          className={`${editorial ? 'editorial-container' : 'max-w-300 mx-auto px-5 md:px-10'} py-10 md:py-14 grid md:grid-cols-[1.4fr_0.8fr_1fr] gap-10`}
        >
          <div>
            <div className="font-heading text-3xl">Lumora</div>
            <p className="font-heading italic text-lg mt-1">
              Standing rotary hantaran
            </p>
            <p className="text-sm leading-relaxed max-w-80">
              Kenali produk dan ketentuan sewa sebelum merencanakan momen Anda.
            </p>
          </div>
          <nav
            aria-label="Informasi legal"
            className="grid content-start gap-2 text-sm"
          >
            <h2 className="[font-family:var(--font-body)] text-xs font-semibold uppercase tracking-widest m-0 mb-2">
              Informasi
            </h2>
            <Link
              href="/#cara-sewa"
              className="text-surface min-h-11 inline-flex items-center"
            >
              Cara Sewa
            </Link>
            <Link
              href="/#faq"
              className="text-surface min-h-11 inline-flex items-center"
            >
              Pertanyaan Umum
            </Link>
            <Link
              href="/terms"
              className="text-surface min-h-11 inline-flex items-center"
            >
              Syarat dan Ketentuan
            </Link>
            <Link
              href="/booking"
              className="text-surface min-h-11 inline-flex items-center"
            >
              Cek status booking
            </Link>
            <Link
              href="/privacy"
              className="text-surface min-h-11 inline-flex items-center"
            >
              Kebijakan Privasi
            </Link>
          </nav>
          <div
            id={editorial ? 'kontak' : undefined}
            tabIndex={editorial ? -1 : undefined}
          >
            <h2 className="[font-family:var(--font-body)] text-xs font-semibold uppercase tracking-widest m-0 mb-5">
              Hubungi kami
            </h2>
            <p className="text-sm leading-relaxed">
              Kontak resmi belum tersedia. Informasi akan ditampilkan setelah
              dikonfirmasi.
            </p>
          </div>
        </div>
        <p className="border-t border-t-control-border [border-top-style:solid] py-5 px-5 text-center text-xs m-0">
          {editorial ? '© Lumora' : 'Lumora · Standing rotary hantaran'}
        </p>
      </footer>
    </div>
  );
}
