'use client';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import { PRODUCT_URL } from '../../lib/api/public-catalog';
import styles from './site.styles';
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
    <div className={styles.site}>
      <a
        className="absolute top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
        href="#main-content"
      >
        Lewati ke konten
      </a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link
            href="/"
            className={styles.wordmark}
            aria-label="Lumora — Beranda"
          >
            Lumora
          </Link>
          <nav className={styles.desktop} aria-label="Navigasi utama">
            {navigation.map(([label, href]) => (
              <Link href={href} key={label}>
                {label}
              </Link>
            ))}
            <Link href={`${PRODUCT_URL}#pemesanan`} className={styles.cta}>
              Pesan Sekarang
            </Link>
          </nav>
          <div className={styles.menu}>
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
        <nav className={styles.mobile} aria-label="Navigasi mobile">
          {navigation.map(([label, href]) => (
            <Link key={label} href={href} onClick={() => close(href)}>
              {label}
            </Link>
          ))}
          <Link
            className={styles.cta}
            href={`${PRODUCT_URL}#pemesanan`}
            onClick={() => setOpen(false)}
          >
            Pesan Sekarang
          </Link>
        </nav>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Tutup menu
        </Button>
      </Dialog>
      <main className={styles.content} id="main-content" tabIndex={-1}>
        {children}
      </main>
      <footer className={styles.footer}>
        <div className={styles.bar}>
          <div>
            <div className={styles.wordmark}>Lumora</div>
            <p>Standing rotary hantaran</p>
          </div>
          <nav aria-label="Informasi legal">
            <Link href="/terms">Syarat dan Ketentuan</Link>
            <Link href="/privacy">Kebijakan Privasi</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
