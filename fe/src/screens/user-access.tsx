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
const userColumns = 'lg:grid-cols-[minmax(0,1fr)_5rem_6.5rem_8rem]';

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
      className="my-6 min-w-0 rounded-card border border-solid border-border bg-surface p-4 sm:p-6"
      aria-busy={busy}
    >
      <h2 ref={heading} tabIndex={-1} className="m-0 text-xl">
        {user ? 'Ubah akses pengguna' : 'Tambah pengguna'}
      </h2>
      <fieldset className="min-w-0 border-0 p-0" disabled={busy}>
        <legend className="sr-only">Identitas dan izin</legend>
        <div className="grid min-w-0 gap-x-6 sm:grid-cols-2">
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
          <TextField
            label={user ? 'Kata sandi baru (opsional)' : 'Kata sandi awal'}
            name="password"
            type="password"
            required={!user}
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            value={password}
            hint={`8–128 karakter tanpa baris baru. ${user ? 'Kosongkan untuk mempertahankan kata sandi.' : 'Sampaikan secara pribadi kepada pengguna.'}`}
            error={passwordError}
            onInvalid={() =>
              setPasswordError('Gunakan kata sandi 8–128 karakter.')
            }
            onChange={(event) => {
              setPassword(event.target.value);
              setPasswordError('');
            }}
          />
          {user && (
            <CheckboxField
              label="Akses aktif"
              name="active"
              defaultChecked={user.is_active}
            />
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-3 border-t border-solid border-border border-x-0 border-b-0 pt-4">
          <Button variant="secondary" onClick={onCancel}>
            Batal
          </Button>
          <Button type="submit" pending={busy} pendingLabel="Menyimpan…">
            {user ? 'Simpan perubahan akses' : 'Buat pengguna'}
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
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  function openForm(user: ManagedUser | null, trigger: HTMLButtonElement) {
    editTrigger.current = trigger;
    setEditing(user);
    setError('');
    setNotice('');
  }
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
    <section
      aria-label="Pengelolaan akses pengguna"
      className="min-w-0 wrap-anywhere"
    >
      {loading && <p role="status">Memeriksa akses dan memuat pengguna…</p>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {!loading && (
        <div className="my-5 flex flex-wrap items-center justify-between gap-3">
          {ready && (
            <p className="m-0 text-sm text-text-muted">
              {ready.total} pengguna
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setRevision((value) => value + 1)}
            >
              Muat ulang daftar
            </Button>
            {ready && (
              <Button
                disabled={busy}
                onClick={(event) => openForm(null, event.currentTarget)}
              >
                Tambah pengguna
              </Button>
            )}
          </div>
        </div>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
      {ready && (
        <>
          {editing !== undefined && (
            <UserForm
              key={editing ? editing.id + '-' + editing.version : 'new'}
              user={editing}
              busy={busy}
              onSave={save}
              onCancel={() => {
                setEditing(undefined);
                editTrigger.current?.focus();
              }}
            />
          )}
          {ready.items.length === 0 ? (
            <Feedback kind="empty">Belum ada pengguna di halaman ini.</Feedback>
          ) : (
            <div className="overflow-hidden rounded-card border border-solid border-border bg-surface">
              <div
                aria-hidden="true"
                className={
                  'hidden gap-4 bg-surface-soft px-5 py-3 text-sm font-semibold text-text-muted lg:grid ' +
                  userColumns
                }
              >
                <span>Email</span>
                <span>Peran</span>
                <span>Status</span>
                <span className="text-right">Aksi</span>
              </div>
              <ul
                aria-label="Daftar pengguna"
                className="m-0 list-none divide-y divide-border p-0"
              >
                {ready.items.map((user) => (
                  <li
                    key={user.id}
                    className={
                      'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-5 lg:gap-x-4 ' +
                      userColumns
                    }
                  >
                    <div className="col-span-full min-w-0 lg:col-span-1">
                      <strong className="block wrap-anywhere">
                        {user.email}
                      </strong>
                      {user.id === identity?.id && (
                        <span className="text-xs text-text-muted">
                          Akun Anda
                        </span>
                      )}
                    </div>
                    <span className="text-sm text-text-muted">
                      {user.role === 'OWNER' ? 'Owner' : 'Admin'}
                    </span>
                    <div>
                      <StatusBadge
                        tone={user.is_active ? 'success' : 'neutral'}
                      >
                        {user.is_active ? 'Aktif' : 'Nonaktif'}
                      </StatusBadge>
                    </div>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={(event) => openForm(user, event.currentTarget)}
                      className="justify-self-end"
                      aria-label={'Ubah akses ' + user.email}
                    >
                      Ubah akses
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(ready.total > 20 || page > 1) && (
            <nav
              aria-label="Halaman pengguna"
              className="my-4 flex flex-wrap items-center gap-3"
            >
              <Button
                variant="secondary"
                disabled={busy || page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Sebelumnya
              </Button>
              <span>Halaman {page}</span>
              <Button
                variant="secondary"
                disabled={busy || page * 20 >= ready.total}
                onClick={() => setPage((value) => value + 1)}
              >
                Berikutnya
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
