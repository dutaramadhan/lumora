'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { PageShell } from '../page-shell';
import { Button, Feedback, TextField } from '../ui/controls';
import { AdminApiError } from '../../lib/api/admin';
import { useAdminSession } from './session';

export function SignIn() {
  const { state, login, refresh } = useAdminSession();
  const router = useRouter();
  const path = usePathname();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (state.kind === 'ready' && !state.validating && path === '/admin/login')
      router.replace('/admin');
  }, [state, path, router]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '');
    const secret = String(data.get('password') ?? '');
    const input = form.elements.namedItem('password');
    if (input instanceof HTMLInputElement) input.value = '';
    setError('');
    setPending(true);
    try {
      await login(email, secret);
    } catch (failure) {
      setError(
        failure instanceof AdminApiError && failure.status === 401
          ? 'Email atau kata sandi tidak sesuai, atau akses tidak aktif.'
          : failure instanceof AdminApiError && failure.status === 429
            ? 'Terlalu banyak percobaan. Tunggu beberapa saat sebelum mencoba lagi.'
            : 'Belum dapat masuk. Periksa koneksi dan coba lagi.',
      );
    } finally {
      setPending(false);
    }
  }
  if (state.kind === 'ready')
    return (
      <PageShell title="Administrasi Lumora">
        <Feedback kind="loading">
          {state.validating
            ? 'Memeriksa sesi administrasi…'
            : 'Membuka administrasi…'}
        </Feedback>
      </PageShell>
    );
  return (
    <PageShell title="Masuk administrasi">
      <div className="grid md:grid-cols-[0.85fr_1.15fr] rounded-card overflow-hidden border border-solid border-border bg-surface">
        <aside className="bg-primary text-surface p-6 md:p-8">
          <p className="text-xs uppercase tracking-[0.16em]">
            Ruang administrasi
          </p>
          <h2 className="text-3xl font-medium leading-tight">
            Kelola detail.
            <br />
            <em>Jaga setiap momen.</em>
          </h2>
          <p className="text-sm">Akses khusus Admin dan Owner Lumora.</p>
        </aside>
        <div className="p-5 md:p-8 min-w-0">
          <p>
            Gunakan akun Admin atau Owner untuk mengakses administrasi Lumora.
          </p>
          {state.kind === 'anonymous' && state.message && (
            <Feedback kind="notice">{state.message}</Feedback>
          )}
          {error && <Feedback kind="error">{error}</Feedback>}
          <form onSubmit={(event) => void submit(event)} aria-busy={pending}>
            <fieldset className="min-w-0 p-0 border-0 my-6" disabled={pending}>
              <legend className="font-semibold">Identitas akun</legend>
              <TextField
                label="Email"
                name="email"
                type="email"
                autoComplete="username"
                required
                maxLength={254}
              />
              <TextField
                label="Kata sandi"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                minLength={1}
                maxLength={128}
              />
              <Button
                type="submit"
                pending={pending}
                pendingLabel="Memeriksa akun…"
              >
                Masuk
              </Button>
            </fieldset>
          </form>
          <p>Jika akses bermasalah, hubungi Owner atau pengelola sistem.</p>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => void refresh()}
          >
            Periksa sesi
          </Button>
        </div>
      </div>
    </PageShell>
  );
}
