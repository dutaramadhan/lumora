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
      <a
        className="absolute top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
        href="#main-content"
      >
        Lewati ke konten
      </a>
      <header className="px-[clamp(1rem,5vw,4rem)] py-6 [border-bottom:1px_solid_var(--color-border)]">
        <Link
          className="font-heading [font-size:2rem] no-underline"
          href="/"
          aria-label="Lumora — Beranda"
        >
          Lumora
        </Link>
      </header>
      <main
        id="main-content"
        className="px-[clamp(1rem,5vw,4rem)] py-16 min-h-[60vh]"
        tabIndex={-1}
      >
        <div className="max-w-200 mx-auto [overflow-wrap:anywhere]">
          <h1>{title}</h1>
          {children}
        </div>
      </main>
      <footer className="px-[clamp(1rem,5vw,4rem)] py-6 [border-top:1px_solid_var(--color-border)]">
        Lumora
      </footer>
    </>
  );
}
