'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageShell } from '../page-shell';
import { Button, Feedback } from '../ui/controls';
import {
  adminSections,
  adminSection,
  canVisitAdmin,
} from '../../lib/admin-navigation';
import { useAdminSession } from './session';
import { SignIn } from './sign-in';

export function AdminShell({ children }: { children: ReactNode }) {
  const { state, refresh, logout } = useAdminSession();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const focused = useRef('');
  useEffect(() => {
    setOpen(false);
  }, [path]);
  useEffect(() => {
    if (state.kind === 'ready' && !state.validating) {
      const key = `${state.generation}:${path}`;
      if (focused.current !== key) {
        const target = main.current;
        target?.focus();
        // A route render may flush while the privacy shield is still active.
        // Record success only, so verification can retry the focus transfer.
        if (target && target.ownerDocument.activeElement === target)
          focused.current = key;
      }
    }
  }, [path, state]);
  if (state.kind === 'checking')
    return (
      <PageShell title="Administrasi Lumora">
        <Feedback kind="loading">Memeriksa sesi administrasi…</Feedback>
      </PageShell>
    );
  if (state.kind === 'anonymous') return <SignIn />;
  if (state.kind === 'failure')
    return (
      <PageShell title="Administrasi Lumora">
        <Feedback kind="error">{state.message}</Feedback>
        <Button
          onClick={() => void (state.logoutPending ? logout() : refresh())}
        >
          {state.logoutPending ? 'Coba keluar lagi' : 'Periksa sesi'}
        </Button>
      </PageShell>
    );
  if (path === '/admin/login') return <SignIn />;
  const allowed = canVisitAdmin(path, state.identity.role);
  return (
    <>
      {state.validating && (
        <PageShell title="Administrasi Lumora">
          <Feedback kind="loading">Memeriksa sesi administrasi…</Feedback>
        </PageShell>
      )}
      <div
        key={state.generation}
        data-admin-private="true"
        hidden={state.validating}
      >
        <a
          className="absolute top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
          href="#admin-content"
        >
          Lewati ke konten administrasi
        </a>
        <header className="flex items-center justify-between gap-4 flex-wrap p-[1.25rem_clamp(1rem,_4vw,_2rem)] border-b [border-bottom-style:solid] border-b-border bg-surface">
          <Link
            className="font-heading text-[2rem] no-underline"
            href="/"
            aria-label="Lumora — Beranda"
          >
            Lumora
          </Link>
          <div className="flex items-center gap-4">
            <span>{state.identity.role === 'OWNER' ? 'Owner' : 'Admin'}</span>
            <Button variant="secondary" onClick={() => void logout()}>
              Keluar
            </Button>
          </div>
        </header>
        <div className="grid grid-cols-[14rem_minmax(0,_1fr)] min-h-[80vh] [@media(width<=55rem)]:block">
          <aside
            className="p-4 border-r [border-right-style:solid] border-r-primary bg-primary text-surface [@media(width<=55rem)]:[border-right:0] [@media(width<=55rem)]:border-b [@media(width<=55rem)]:[border-bottom-style:solid] [@media(width<=55rem)]:border-b-border"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                setOpen(false);
                toggle.current?.focus();
              }
            }}
          >
            <button
              ref={toggle}
              className="hidden min-h-[44px] w-full [font-family:inherit] text-[length:inherit] font-semibold text-start p-3 bg-surface text-primary border border-solid border-control-border rounded-control [@media(width<=55rem)]:block"
              type="button"
              aria-expanded={open}
              aria-controls="admin-navigation"
              onClick={() => setOpen((value) => !value)}
            >
              Menu administrasi
            </button>
            <nav
              id="admin-navigation"
              aria-label="Navigasi administrasi"
              className="sticky top-4 [@media(width<=55rem)]:hidden [@media(width<=55rem)]:static [@media(width<=55rem)]:mt-3 [@media(width<=55rem)]:data-[open=true]:block"
              data-open={open}
            >
              <ul className="list-none m-0 p-0">
                {adminSections
                  .filter(
                    (section) =>
                      !section.owner || state.identity.role === 'OWNER',
                  )
                  .map((section) => (
                    <li key={section.href}>
                      <Link
                        href={section.href}
                        prefetch={false}
                        className="flex items-center min-h-[44px] px-[0.8rem] py-[0.65rem] rounded-control no-underline text-surface aria-[current=page]:text-primary aria-[current=page]:bg-surface-soft aria-[current=page]:font-semibold hover:not-aria-[current=page]:bg-primary-hover hover:not-aria-[current=page]:underline focus-visible:[outline-color:var(--color-surface)]"
                        aria-current={
                          adminSection(path)?.href === section.href
                            ? 'page'
                            : undefined
                        }
                        onClick={() => setOpen(false)}
                      >
                        {section.label}
                      </Link>
                    </li>
                  ))}
              </ul>
            </nav>
          </aside>
          <main
            ref={main}
            id="admin-content"
            className="min-w-0 p-5 md:p-8 wrap-anywhere [&>:not([data-breadcrumb])]:max-w-256 [&_h1]:text-[clamp(2rem,3vw,2.5rem)] [&_h1]:font-medium focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            tabIndex={-1}
            key={path}
          >
            <p
              data-breadcrumb
              className="text-text-muted text-[0.9375rem] my-[0_1.5rem]"
            >
              Administrasi / {adminSection(path)?.label ?? 'Halaman'}
            </p>
            {allowed ? (
              children
            ) : (
              <>
                <h1>Akses terbatas</h1>
                <Feedback kind="error">
                  Bagian ini hanya dapat diakses oleh Owner. Pilih bagian lain
                  melalui navigasi administrasi.
                </Feedback>
              </>
            )}
          </main>
        </div>
        <footer className="p-[1.5rem_2rem] border-t [border-top-style:solid] border-t-border">
          Lumora · Administrasi
        </footer>
      </div>
    </>
  );
}
