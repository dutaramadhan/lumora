'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  createUserClient,
  UserApiError,
  userErrorMessage,
  type ManagedUser,
  type UserInput,
} from '../lib/api/users';
import styles from './user-access.module.css';

const client = createUserClient();
type Ready = { id: string; csrf: string; items: ManagedUser[]; total: number };

function UserForm({
  user,
  busy,
  onSave,
  onCancel,
}: {
  user: ManagedUser | null;
  busy: boolean;
  onSave: (input: UserInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input: UserInput = {
      email: String(data.get('email')),
      role: data.get('role') === 'OWNER' ? 'OWNER' : 'ADMIN',
      ...(user
        ? { version: user.version, is_active: data.get('active') === 'on' }
        : {}),
      ...(password ? { password } : {}),
    };
    setPassword('');
    await onSave(input);
  }
  return (
    <form onSubmit={(event) => void submit(event)} className={styles.form}>
      <h2 ref={heading} tabIndex={-1}>
        {user ? 'Ubah akses pengguna' : 'Tambah pengguna'}
      </h2>
      <fieldset disabled={busy}>
        <legend>Identitas dan izin</legend>
        <label>
          Email
          <input
            name="email"
            type="email"
            required
            maxLength={254}
            defaultValue={user?.email ?? ''}
            autoComplete="off"
          />
        </label>
        <label htmlFor="user-role">Peran</label>
        <select id="user-role" name="role" defaultValue={user?.role ?? 'ADMIN'}>
          <option value="ADMIN">Admin</option>
          <option value="OWNER">
            Owner — termasuk pengelolaan pengguna dan pengaturan
          </option>
        </select>
        {user && (
          <label className={styles.check}>
            <input
              name="active"
              type="checkbox"
              defaultChecked={user.is_active}
            />{' '}
            Akses aktif
          </label>
        )}
        <label>
          {user ? 'Kata sandi baru (opsional)' : 'Kata sandi awal'}
          <input
            name="password"
            type="password"
            required={!user}
            minLength={15}
            maxLength={128}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby="password-help"
          />
        </label>
        <p id="password-help">
          15–128 karakter tanpa baris baru.{' '}
          {user
            ? 'Kosongkan untuk mempertahankan kata sandi.'
            : 'Sampaikan secara pribadi kepada pengguna.'}
        </p>
        <p>
          Owner memiliki seluruh akses Admin serta pengaturan dan laporan.
          Setiap perubahan mencabut seluruh sesi pengguna yang diubah, termasuk
          sesi Anda jika mengubah akun sendiri.
        </p>
        <div className={styles.actions}>
          <button type="submit">
            {busy
              ? 'Menyimpan…'
              : user
                ? 'Simpan perubahan akses'
                : 'Buat pengguna'}
          </button>
          <button type="button" onClick={onCancel}>
            Batal
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function UserAccess() {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState<Ready | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<ManagedUser | null | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setReady(null);
    setError('');
    setEditing(undefined);
    void (async () => {
      try {
        const me = await client.me(abort.signal);
        if (me.role !== 'OWNER') throw new UserApiError(403, 'ACCESS_DENIED');
        const list = await client.list(page, abort.signal);
        if (!abort.signal.aborted)
          setReady({ id: me.id, csrf: me.csrf, ...list });
      } catch (failure) {
        if (!abort.signal.aborted) setError(userErrorMessage(failure));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [page, revision]);
  async function save(input: UserInput) {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await client.save(input, ready.csrf, editing?.id);
      setEditing(undefined);
      if (saved.id === ready.id) {
        setReady(null);
        setNotice(
          'Akses tersimpan. Sesi Anda dicabut; silakan masuk kembali melalui halaman administrasi.',
        );
      } else {
        setNotice('Akses tersimpan. Sesi lama pengguna telah dicabut.');
        setRevision((value) => value + 1);
      }
    } catch (failure) {
      setError(userErrorMessage(failure));
      if (
        failure instanceof UserApiError &&
        (failure.status === 401 || failure.status === 403)
      ) {
        setReady(null);
        setEditing(undefined);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Pengelolaan akses pengguna" className={styles.panel}>
      <p>Kelola akses Admin dan Owner. Tidak ada akun pelanggan.</p>
      {loading && <p role="status">Memeriksa akses dan memuat pengguna…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!loading && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setRevision((value) => value + 1)}
        >
          Muat ulang daftar
        </button>
      )}
      {ready && (
        <>
          <div className={styles.heading}>
            <h2>Pengguna ({ready.total})</h2>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setError('');
                setNotice('');
              }}
            >
              Tambah pengguna
            </button>
          </div>
          {ready.items.length === 0 ? (
            <p>Belum ada pengguna di halaman ini.</p>
          ) : (
            <ul className={styles.list}>
              {ready.items.map((user) => (
                <li key={user.id}>
                  <div>
                    <strong>{user.email}</strong>
                    <p>
                      {user.role === 'OWNER' ? 'Owner' : 'Admin'} ·{' '}
                      {user.is_active ? 'Aktif' : 'Nonaktif'}
                      {user.id === ready.id ? ' · Akun Anda' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditing(user);
                      setError('');
                      setNotice('');
                    }}
                    aria-label={`Ubah akses ${user.email}`}
                  >
                    Ubah akses
                  </button>
                </li>
              ))}
            </ul>
          )}
          <nav aria-label="Halaman pengguna" className={styles.actions}>
            <button
              type="button"
              disabled={busy || page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Sebelumnya
            </button>
            <span>Halaman {page}</span>
            <button
              type="button"
              disabled={busy || page * 20 >= ready.total}
              onClick={() => setPage((value) => value + 1)}
            >
              Berikutnya
            </button>
          </nav>
          {editing !== undefined && (
            <UserForm
              key={editing ? `${editing.id}-${editing.version}` : 'new'}
              user={editing}
              busy={busy}
              onSave={save}
              onCancel={() => setEditing(undefined)}
            />
          )}
        </>
      )}
    </section>
  );
}
