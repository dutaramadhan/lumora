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
import styles from './shell.styles';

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
        <header className={styles.header}>
          <Link
            className="font-heading [font-size:2rem] no-underline"
            href="/"
            aria-label="Lumora — Beranda"
          >
            Lumora
          </Link>
          <div className={styles.identity}>
            <span>{state.identity.role === 'OWNER' ? 'Owner' : 'Admin'}</span>
            <Button variant="secondary" onClick={() => void logout()}>
              Keluar
            </Button>
          </div>
        </header>
        <div className={styles.frame}>
          <aside
            className={styles.sidebar}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                setOpen(false);
                toggle.current?.focus();
              }
            }}
          >
            <button
              ref={toggle}
              className={styles.toggle}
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
              className={styles.navigation}
              data-open={open}
            >
              <ul>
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
                        aria-current={
                          path === section.href ? 'page' : undefined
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
            className={styles.content}
            tabIndex={-1}
            key={path}
          >
            <p data-breadcrumb className={styles.breadcrumb}>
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
        <footer className={styles.footer}>Lumora · Administrasi</footer>
      </div>
    </>
  );
}
