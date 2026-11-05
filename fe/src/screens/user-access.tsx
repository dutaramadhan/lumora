'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  createUserClient,
  UserApiError,
  userErrorMessage,
  type ManagedUser,
  type UserInput,
} from '../lib/api/users';
import {
  Button,
  TextField,
  SelectField,
  CheckboxField,
  StatusBadge,
  Feedback,
} from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import { useAdminSession } from '../components/admin/session';

const client = createUserClient();
type Ready = { items: ManagedUser[]; total: number };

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
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [draft, setDraft] = useState<UserInput | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setDraft({
      email: String(data.get('email')),
      role: data.get('role') === 'OWNER' ? 'OWNER' : 'ADMIN',
      ...(user
        ? { version: user.version, is_active: data.get('active') === 'on' }
        : {}),
    });
  }
  function confirm() {
    if (!draft || busy) return;
    const input = { ...draft, ...(password ? { password } : {}) };
    setDraft(null);
    setPassword('');
    void onSave(input);
  }
  return (
    <form
      onSubmit={submit}
      className="mt-8 p-5 md:p-7 rounded-card border border-solid border-border bg-surface"
      aria-busy={busy}
    >
      <h2 ref={heading} tabIndex={-1}>
        {user ? 'Ubah akses pengguna' : 'Tambah pengguna'}
      </h2>
      <fieldset className="min-w-0 border-0 p-0" disabled={busy}>
        <legend className="py-3">Identitas dan izin</legend>
        <TextField
          label="Email"
          name="email"
          type="email"
          required
          maxLength={254}
          defaultValue={user?.email ?? ''}
          autoComplete="off"
          error={emailError}
          onInvalid={() => setEmailError('Masukkan email yang valid.')}
          onChange={() => setEmailError('')}
        />
        <SelectField
          label="Peran"
          name="role"
          defaultValue={user?.role ?? 'ADMIN'}
          hint="Owner dapat mengelola pengguna, pengaturan, dan laporan."
        >
          <option value="ADMIN">Admin</option>
          <option value="OWNER">Owner</option>
        </SelectField>
        {user && (
          <CheckboxField
            label="Akses aktif"
            name="active"
            defaultChecked={user.is_active}
          />
        )}
        <TextField
          label={user ? 'Kata sandi baru (opsional)' : 'Kata sandi awal'}
          name="password"
          type="password"
          required={!user}
          minLength={15}
          maxLength={128}
          autoComplete="new-password"
          value={password}
          hint={`15–128 karakter tanpa baris baru. ${user ? 'Kosongkan untuk mempertahankan kata sandi.' : 'Sampaikan secara pribadi kepada pengguna.'}`}
          error={passwordError}
          onInvalid={() =>
            setPasswordError('Gunakan kata sandi 15–128 karakter.')
          }
          onChange={(event) => {
            setPassword(event.target.value);
            setPasswordError('');
          }}
        />
        <p>
          Setiap perubahan mencabut seluruh sesi pengguna yang diubah, termasuk
          sesi Anda jika mengubah akun sendiri.
        </p>
        <div className="flex gap-3 items-center flex-wrap my-4">
          <Button type="submit" pending={busy} pendingLabel="Menyimpan…">
            {user ? 'Simpan perubahan akses' : 'Buat pengguna'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Batal
          </Button>
        </div>
      </fieldset>
      <Dialog
        open={draft !== null}
        title="Konfirmasi akses pengguna"
        description={
          user
            ? 'Periksa perubahan sebelum menyimpan. Seluruh sesi lama pengguna ini akan dicabut.'
            : 'Periksa akses pengguna baru sebelum membuat akun.'
        }
        onDismiss={() => setDraft(null)}
        fallbackFocus={heading}
      >
        {draft && (
          <>
            <dl className="grid gap-2 my-6">
              <dt className="font-semibold">Email</dt>
              <dd className="m-[0_0_0.5rem] wrap-anywhere">{draft.email}</dd>
              <dt className="font-semibold">Peran</dt>
              <dd className="m-[0_0_0.5rem] wrap-anywhere">
                {draft.role === 'OWNER'
                  ? 'Owner — akses penuh termasuk pengguna dan pengaturan'
                  : 'Admin'}
              </dd>
              <dt className="font-semibold">Status</dt>
              <dd className="m-[0_0_0.5rem] wrap-anywhere">
                {draft.is_active === false ? 'Nonaktif' : 'Aktif'}
              </dd>
            </dl>
            <div className="flex gap-3 items-center flex-wrap my-4">
              <Button variant="secondary" onClick={() => setDraft(null)}>
                Kembali ke formulir
              </Button>
              <Button
                variant={
                  draft.is_active === false || draft.role === 'OWNER'
                    ? 'danger'
                    : 'primary'
                }
                onClick={confirm}
              >
                Konfirmasi dan simpan
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </form>
  );
}

export function UserAccess() {
  const { state, invalidate } = useAdminSession();
  const identity = state.kind === 'ready' ? state.identity : null;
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
        if (!identity || identity.role !== 'OWNER')
          throw new UserApiError(403, 'ACCESS_DENIED');
        const list = await client.list(page, abort.signal);
        if (!abort.signal.aborted) setReady(list);
      } catch (failure) {
        if (!abort.signal.aborted) setError(userErrorMessage(failure));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [page, revision, identity?.id, identity?.role]);
  async function save(input: UserInput) {
    if (!ready || !identity || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await client.save(input, identity.csrf, editing?.id);
      setEditing(undefined);
      if (saved.id === identity.id) {
        setReady(null);
        invalidate(
          'Akses tersimpan. Sesi Anda dicabut; silakan masuk kembali.',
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
    <section aria-label="Pengelolaan akses pengguna" className="wrap-anywhere">
      <p>Kelola akses Admin dan Owner. Tidak ada akun pelanggan.</p>
      {loading && <p role="status">Memeriksa akses dan memuat pengguna…</p>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!loading && (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => setRevision((value) => value + 1)}
        >
          Muat ulang daftar
        </Button>
      )}
      {ready && (
        <>
          <div className="flex gap-3 items-center flex-wrap my-4 justify-between">
            <h2>Pengguna ({ready.total})</h2>
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setError('');
                setNotice('');
              }}
            >
              Tambah pengguna
            </Button>
          </div>
          {ready.items.length === 0 ? (
            <Feedback kind="empty">Belum ada pengguna di halaman ini.</Feedback>
          ) : (
            <ul className="p-0 list-none">
              {ready.items.map((user) => (
                <li
                  key={user.id}
                  className="flex justify-between items-center flex-wrap gap-4 border border-solid border-border bg-surface rounded-card p-5 mb-4"
                >
                  <div className="min-w-0 flex-[1_1_14rem]">
                    <strong>{user.email}</strong>
                    <p className="my-[0.4rem] mx-0">
                      {user.role === 'OWNER' ? 'Owner' : 'Admin'} ·{' '}
                      <StatusBadge
                        tone={user.is_active ? 'success' : 'neutral'}
                      >
                        {user.is_active ? 'Aktif' : 'Nonaktif'}
                      </StatusBadge>
                      {user.id === identity?.id ? ' · Akun Anda' : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setEditing(user);
                      setError('');
                      setNotice('');
                    }}
                    aria-label={`Ubah akses ${user.email}`}
                  >
                    Ubah akses
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <nav
            aria-label="Halaman pengguna"
            className="flex gap-3 items-center flex-wrap my-4"
          >
            <Button
              type="button"
              variant="secondary"
              disabled={busy || page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Sebelumnya
            </Button>
            <span>Halaman {page}</span>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || page * 20 >= ready.total}
              onClick={() => setPage((value) => value + 1)}
            >
              Berikutnya
            </Button>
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
