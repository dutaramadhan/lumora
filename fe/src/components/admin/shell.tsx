'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageShell } from '../page-shell';
import { Button, Feedback } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import {
  adminGroups,
  adminSection,
  canVisitAdmin,
} from '../../lib/admin-navigation';
import type { AdminRole } from '../../lib/api/admin';
import { useAdminSession } from './session';
import { SignIn } from './sign-in';

function AdminNavigation({
  role,
  path,
  onNavigate,
}: {
  role: AdminRole;
  path: string;
  onNavigate?: () => void;
}) {
  const active = adminSection(path)?.href;
  return (
    <nav aria-label="Navigasi administrasi" className="admin-nav">
      {adminGroups.map(({ label, sections }) => {
        const visible = sections.filter(
          (entry) => !entry.owner || role === 'OWNER',
        );
        if (!visible.length) return null;
        return (
          <section key={label} aria-label={label}>
            <p>{label}</p>
            <ul>
              {visible.map((entry) => (
                <li key={entry.href}>
                  <Link
                    href={entry.href}
                    prefetch={false}
                    title={entry.label}
                    aria-current={entry.href === active ? 'page' : undefined}
                    onClick={() => onNavigate?.()}
                  >
                    <span aria-hidden="true">{entry.icon}</span>
                    <span className="admin-nav-label">{entry.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { state, refresh, logout } = useAdminSession();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const main = useRef<HTMLElement>(null);
  const focused = useRef('');
  useEffect(() => {
    setOpen(false);
  }, [path]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 55rem)');
    const close = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);
  useEffect(() => {
    if (!open && state.kind === 'ready' && !state.validating) {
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
  }, [path, state, open]);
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
  const section = adminSection(path);
  return (
    <>
      {state.validating && (
        <PageShell title="Administrasi Lumora">
          <Feedback kind="loading">Memeriksa sesi administrasi…</Feedback>
        </PageShell>
      )}
      <div
        key={state.generation}
        className="admin-workspace"
        data-compact-nav={compact || undefined}
        data-admin-private="true"
        hidden={state.validating}
      >
        <a
          className="absolute z-50 top-4 left-4 -translate-y-[200%] px-4 py-3 bg-white focus:translate-y-0"
          href="#admin-content"
        >
          Lewati ke konten administrasi
        </a>
        <aside className="admin-sidebar">
          <Link
            className="admin-wordmark"
            href="/admin"
            aria-label="Lumora — Dashboard"
          >
            <span className="admin-wordmark-full">Lumora</span>
            <span className="admin-wordmark-short" aria-hidden="true">
              L
            </span>
          </Link>
          <AdminNavigation path={path} role={state.identity.role} />
        </aside>
        <div className="min-w-0">
          <header className="admin-toolbar">
            <div className="flex items-center gap-3 min-w-0">
              <button
                className="admin-menu-toggle"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(true)}
              >
                <span aria-hidden="true">☰</span> Menu administrasi
              </button>
              <button
                className="admin-collapse-toggle"
                type="button"
                aria-pressed={compact}
                aria-label="Ringkas navigasi"
                onClick={() => setCompact((value) => !value)}
              >
                <span aria-hidden="true">{compact ? '→' : '←'}</span>
              </button>
              <Link href="/" className="admin-site-link">
                Lihat situs
              </Link>
            </div>
            <div className="flex items-center gap-2 sm:gap-4">
              <span className="text-xs font-semibold text-text-muted">
                {state.identity.role === 'OWNER' ? 'Owner' : 'Admin'}
              </span>
              <Button variant="secondary" onClick={() => void logout()}>
                Keluar
              </Button>
            </div>
          </header>
          <Dialog
            open={open}
            title="Menu administrasi"
            description="Pilih bagian administrasi."
            onDismiss={() => setOpen(false)}
            drawer
          >
            <AdminNavigation
              role={state.identity.role}
              path={path}
              onNavigate={() => setOpen(false)}
            />
            <Link href="/" className="admin-drawer-site">
              Lihat situs
            </Link>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Tutup menu
            </Button>
          </Dialog>
          <main
            ref={main}
            id="admin-content"
            className="admin-content min-w-0 wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            tabIndex={-1}
            key={path}
          >
            {section?.href !== path && (
              <p
                data-breadcrumb
                className="text-text-muted text-[0.9375rem] my-[0_1.5rem]"
              >
                Administrasi / {section?.label ?? 'Halaman'}
              </p>
            )}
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
      </div>
    </>
  );
}
