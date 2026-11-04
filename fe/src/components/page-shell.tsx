import Link from 'next/link';
import type { ReactNode } from 'react';

export function PageShell({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Lewati ke konten
      </a>
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="Lumora — Beranda">
          Lumora
        </Link>
      </header>
      <main id="main-content" className="page" tabIndex={-1}>
        <div className="page-content">
          <h1>{title}</h1>
          {children}
        </div>
      </main>
      <footer className="site-footer">Lumora</footer>
    </>
  );
}
