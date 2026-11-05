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
export function CustomerShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  function close(href: string) {
    setOpen(false);
    const hash = href.split('#')[1];
    if (hash && window.location.pathname === '/')
      requestAnimationFrame(() => document.getElementById(hash)?.focus());
  }
  return (
    <div className="bg-background text-text min-h-screen wrap-anywhere">
      <a
        className="absolute top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
        href="#main-content"
      >
        Lewati ke konten
      </a>
      <header className="border-b [border-bottom-style:solid] border-b-border bg-surface">
        <div className="max-w-336 m-auto p-[1.1rem_clamp(1.25rem,_4vw,_3rem)] flex justify-between items-center gap-4">
          <Link
            href="/"
            className="[font:2rem_var(--font-heading)] no-underline tracking-[0.02em]"
            aria-label="Lumora — Beranda"
          >
            Lumora
          </Link>
          <nav
            className="hidden items-center gap-[1.1rem] text-[0.9375rem] [&_a]:no-underline [&_a]:py-[0.7rem] [&_a:hover]:underline [&_a:hover]:underline-offset-[0.3rem] lg:flex"
            aria-label="Navigasi utama"
          >
            {navigation.map(([label, href]) => (
              <Link href={href} key={label}>
                {label}
              </Link>
            ))}
            <ActionLink href={`${PRODUCT_URL}#pemesanan`}>
              Pesan Sekarang
            </ActionLink>
          </nav>
          <div className="lg:hidden">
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
          <ActionLink
            href={`${PRODUCT_URL}#pemesanan`}
            onClick={() => setOpen(false)}
          >
            Pesan Sekarang
          </ActionLink>
        </nav>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Tutup menu
        </Button>
      </Dialog>
      <main
        className="max-w-336 m-auto px-[clamp(1.25rem,_5vw,_4rem)]"
        id="main-content"
        tabIndex={-1}
      >
        {children}
      </main>
      <footer className="bg-surface-soft border-t [border-top-style:solid] border-t-border mt-12">
        <div className="max-w-336 m-auto px-[clamp(1.25rem,_4vw,_3rem)] py-8 flex justify-between items-start flex-wrap gap-4">
          <div>
            <div className="[font:2rem_var(--font-heading)] no-underline tracking-[0.02em]">
              Lumora
            </div>
            <p>Standing rotary hantaran</p>
          </div>
          <nav aria-label="Informasi legal" className="flex flex-wrap gap-5">
            <Link href="/terms" className="py-3 min-h-[44px]">
              Syarat dan Ketentuan
            </Link>
            <Link href="/privacy" className="py-3 min-h-[44px]">
              Kebijakan Privasi
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
