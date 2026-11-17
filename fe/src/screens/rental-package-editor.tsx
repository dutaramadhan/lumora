'use client';

import { AdminRefreshButton } from '../components/admin/admin-icon';

import { useEffect, useRef, useState } from 'react';
import { useDirty } from '../components/admin/use-dirty';
import {
  Button,
  Feedback,
  SelectField,
  StatusBadge,
} from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import { AdminApiError } from '../lib/api/admin';
import { editorError } from '../lib/api/catalog-admin';
import { rupiah } from '../lib/api/public-catalog';
import {
  createRentalPackageClient,
  type PackageContent,
  type RentalPackage,
} from '../lib/api/rental-packages';
import { VisualMediaEditor } from './visual-media-editor';
import { packageForm, RentalPackageFields } from './rental-package-fields';

const client = createRentalPackageClient();
const missingLabels: Readonly<Record<string, string>> = {
  NAME_REQUIRED: 'Nama paket',
  ITEMS_REQUIRED: 'Setidaknya satu kelengkapan',
  DESCRIPTION_REQUIRED: 'Deskripsi paket',
  RATES_REQUIRED: 'Tarif harian per unit',
};

type DialogAction =
  { kind: 'select'; id: string } | { kind: 'reload' | 'approve' | 'archive' };
type Operation = 'load' | 'save' | 'approve' | 'archive';

function packageError(error: unknown, operation: Operation) {
  if (error instanceof AdminApiError) {
    if (error.code === 'PACKAGE_VERSION_CONFLICT')
      return 'Paket sudah diperbarui. Salin isianmu jika perlu, lalu muat ulang paket.';
    if (error.code === 'PACKAGE_INCOMPLETE')
      return 'Lengkapi dan simpan draft paket sebelum menyetujui.';
    if (error.status === 413)
      return 'Draft melewati batas ukuran permintaan. Kurangi isi atau tarif, lalu simpan lagi.';
  }
  if (
    operation === 'load' &&
    !(error instanceof AdminApiError && error.status < 500)
  )
    return 'Daftar paket belum dapat dimuat. Coba muat ulang paket.';
  return editorError(error);
}

function PackageSummary({ content }: { content: PackageContent }) {
  return (
    <div className="mt-3 space-y-3 wrap-anywhere">
      <p className="m-0 font-semibold">{content.name ?? 'Paket tanpa nama'}</p>
      <StatusBadge tone={content.purpose === 'SYNTHETIC' ? 'info' : 'neutral'}>
        {content.purpose === 'SYNTHETIC'
          ? 'Sintetis · khusus pengujian'
          : 'Produksi'}
      </StatusBadge>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div>
          {content.description ? (
            <p className="m-0 whitespace-pre-wrap">{content.description}</p>
          ) : (
            <p className="m-0">
              {content.items
                .map(({ name, quantity }) => `${quantity} × ${name}`)
                .join(' · ')}
            </p>
          )}
        </div>
        <div>
          <p className="m-0 font-medium">Tarif per unit</p>
          <dl className="my-2 space-y-2">
            {content.rates.map(({ days, amount }) => (
              <div
                key={days}
                className="flex flex-wrap justify-between gap-x-3"
              >
                <dt>{content.description ? 'Per hari' : `${days} hari`}</dt>
                <dd className="m-0 font-medium tabular-nums">
                  {rupiah(amount)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}

export function RentalPackageEditor({
  csrf,
  validating,
}: {
  csrf: string;
  validating: boolean;
}) {
  const [packages, setPackages] = useState<RentalPackage[] | null>(null);
  const [selection, setSelection] = useState('');
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaDirty, setMediaDirty] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [form, setForm] = useState(() => packageForm());
  const [pending, setPending] = useState<Operation | null>('load');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadRequired, setReloadRequired] = useState(false);
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const active = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = packages?.find(({ id }) => id === selection) ?? null;
  const draft = selected?.draft;
  const busy = validating || pending !== null;
  const dirty =
    selection !== '' &&
    JSON.stringify(form) !== JSON.stringify(packageForm(draft));
  useDirty(dirty);

  useEffect(() => {
    const abort = new AbortController();
    void client
      .list(abort.signal)
      .then((values) => {
        if (!abort.signal.aborted) setPackages(values);
      })
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) setError(packageError(failure, 'load'));
      })
      .finally(() => {
        if (!abort.signal.aborted) setPending(null);
      });
    return () => {
      abort.abort();
      active.current?.abort();
    };
  }, []);

  const select = (id: string, list = packages) => {
    if (id !== selection || dialog?.kind === 'reload') {
      setMediaOpen(false);
      setMediaDirty(false);
    }
    setSelection(id);
    setForm(packageForm(list?.find((item) => item.id === id)?.draft));
  };
  const run = async <T,>(
    operation: Operation,
    request: (signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void,
  ) => {
    if (busy || active.current || (reloadRequired && operation !== 'load'))
      return;
    const abort = new AbortController();
    active.current = abort;
    setPending(operation);
    setError('');
    setNotice('');
    try {
      const result = await request(abort.signal);
      if (!abort.signal.aborted) {
        apply(result);
        heading.current?.focus();
      }
    } catch (failure) {
      if (!abort.signal.aborted) {
        setError(packageError(failure, operation));
        if (
          operation !== 'load' &&
          (!(failure instanceof AdminApiError) ||
            failure.status === 409 ||
            failure.status >= 500)
        )
          setReloadRequired(true);
      }
    } finally {
      if (active.current === abort) active.current = null;
      if (!abort.signal.aborted) setPending(null);
    }
  };
  const reload = () =>
    void run('load', client.list, (values) => {
      setPackages(values);
      select(
        values.some((value) => value.id === selection) ? selection : '',
        values,
      );
      setReloadRequired(false);
      setNotice('Daftar paket dimuat ulang.');
    });
  const accept = (value: RentalPackage, message: string) => {
    setPackages((values) => [
      ...(values ?? []).filter(({ id }) => id !== value.id),
      value,
    ]);
    if (value.id !== selection || value.archived) {
      setMediaOpen(false);
      setMediaDirty(false);
    }
    setSelection(value.id);
    setForm(packageForm(value.draft));
    setNotice(message);
  };
  const choose = (id: string) => {
    if (id === selection || mediaBusy) return;
    if (dirty || mediaDirty) setDialog({ kind: 'select', id });
    else select(id);
  };
  const canApprove =
    !!draft?.name &&
    !!draft.description &&
    draft.rates.length > 0 &&
    selected?.draftMissing.length === 0 &&
    selected.published?.id !== draft.id;
  const title =
    dialog?.kind === 'approve'
      ? 'Tinjau dan setujui draft paket'
      : dialog?.kind === 'archive'
        ? 'Arsipkan paket'
        : dialog?.kind === 'reload'
          ? 'Muat ulang paket'
          : 'Ganti paket';
  return (
    <section
      id="product-packages"
      aria-labelledby="product-packages-heading"
      className="mt-4 min-w-0 scroll-mt-6 rounded-card border border-border bg-surface p-4 sm:p-6"
    >
      <h2
        id="product-packages-heading"
        ref={heading}
        tabIndex={-1}
        className="mt-0 text-2xl"
      >
        Paket sewa
      </h2>
      {pending === 'load' && (
        <Feedback kind="loading">Memuat daftar paket…</Feedback>
      )}
      {(pending === 'approve' || pending === 'archive') && (
        <Feedback kind="loading">Memproses paket…</Feedback>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      <div className="flex flex-wrap gap-3">
        {packages && (
          <Button
            disabled={busy || mediaBusy || reloadRequired}
            className="admin-compact-action"
            onClick={() => choose('new')}
          >
            Tambah paket
          </Button>
        )}
        <AdminRefreshButton
          label="Muat ulang paket"
          disabled={busy || mediaBusy}
          onClick={() => {
            if (dirty || mediaDirty) setDialog({ kind: 'reload' });
            else reload();
          }}
        />
      </div>
      {packages?.length === 0 && selection === '' && (
        <Feedback kind="empty">Belum ada paket sewa.</Feedback>
      )}
      {!!packages?.length && (
        <SelectField
          label="Pilih paket"
          value={selection}
          disabled={busy || mediaBusy}
          onChange={(event) => choose(event.target.value)}
        >
          <option value="">Pilih paket yang akan ditinjau</option>
          {selection === 'new' && <option value="new">Paket baru</option>}
          {[...packages]
            .sort((a, b) =>
              (a.draft?.name ?? '').localeCompare(b.draft?.name ?? '', 'id'),
            )
            .map((value) => (
              <option key={value.id} value={value.id}>
                {value.draft?.name ??
                  value.published?.name ??
                  'Paket tanpa nama'}
                {value.archived ? ' · Diarsipkan' : ''}
              </option>
            ))}
        </SelectField>
      )}
      {selection !== '' && (
        <div className="mt-5 min-w-0 border-t border-border pt-5">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="m-0 text-xl">
              {selected ? 'Detail paket' : 'Paket baru'}
            </h3>
            {selected && (
              <StatusBadge
                tone={
                  selected.archived
                    ? 'neutral'
                    : selected.published
                      ? 'success'
                      : 'info'
                }
              >
                {selected.archived
                  ? 'Diarsipkan'
                  : selected.published
                    ? 'Ada revisi disetujui'
                    : 'Draft'}
              </StatusBadge>
            )}
          </div>
          {draft && draft.description == null && !selected?.archived && (
            <p className="text-sm text-text-muted">
              Simpan draft baru untuk beralih ke tarif harian. Tarif yang sudah
              dipublikasikan berlaku sampai revisi baru disetujui.
            </p>
          )}
          {selected?.published && (
            <details className="mt-4 rounded-control bg-surface-soft p-4">
              <summary className="cursor-pointer font-semibold">
                Lihat revisi yang disetujui
              </summary>
              <PackageSummary content={selected.published} />
            </details>
          )}
          {selected && !selected.archived && (
            <div className="mt-4">
              <Button
                variant="secondary"
                className="admin-compact-action"
                aria-expanded={mediaOpen}
                disabled={mediaBusy}
                onClick={() => setMediaOpen(!mediaOpen)}
              >
                {mediaOpen ? 'Sembunyikan foto paket' : 'Kelola foto paket'}
              </Button>
              <div hidden={!mediaOpen}>
                {(mediaOpen || mediaDirty) && (
                  <VisualMediaEditor
                    key={selected.id}
                    packageId={selected.id}
                    csrf={csrf}
                    disabled={busy}
                    onDirty={setMediaDirty}
                    onBusy={setMediaBusy}
                  />
                )}
              </div>
            </div>
          )}
          {selected?.archived ? (
            draft && <PackageSummary content={draft} />
          ) : (
            <>
              <RentalPackageFields
                key={`${selection}-${selected?.version ?? 0}`}
                form={form}
                onChange={setForm}
                onSave={(content) =>
                  void run(
                    'save',
                    (signal) => client.save(content, selected, csrf, signal),
                    (value) =>
                      accept(
                        value,
                        'Draft paket tersimpan. Persetujuan dilakukan terpisah.',
                      ),
                  )
                }
                disabled={busy && pending !== 'save'}
                pending={pending === 'save'}
                dirty={dirty || selection === 'new'}
                saveBlocked={reloadRequired}
              />
              {selected && (
                <div className="mt-6 border-t border-border pt-5">
                  {selected.draftMissing.length > 0 && (
                    <div className="mb-4">
                      <p className="my-0 font-medium">
                        Lengkapi draft sebelum menyetujui
                      </p>
                      <ul className="my-2 pl-5">
                        {selected.draftMissing.map((code) => (
                          <li key={code}>
                            {missingLabels[code] ??
                              'Kelengkapan lain perlu diperiksa'}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="secondary"
                      disabled={busy || dirty || reloadRequired || !canApprove}
                      onClick={() => setDialog({ kind: 'approve' })}
                    >
                      Tinjau draft paket
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={
                        busy ||
                        dirty ||
                        mediaDirty ||
                        mediaBusy ||
                        reloadRequired
                      }
                      onClick={() => setDialog({ kind: 'archive' })}
                    >
                      Arsipkan paket
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <Dialog
        open={dialog !== null}
        title={title}
        fallbackFocus={heading}
        onDismiss={() => setDialog(null)}
        description={
          dialog?.kind === 'approve'
            ? 'Periksa isi dan tarif pada revisi draft yang tersimpan.'
            : dialog?.kind === 'archive'
              ? 'Paket dihapus dari pilihan baru. Riwayat revisi dan pesanan sebelumnya tetap tersimpan.'
              : 'Perubahan lokal yang belum disimpan akan dibuang.'
        }
      >
        {dialog?.kind === 'approve' && draft && (
          <PackageSummary content={draft} />
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setDialog(null)}>
            Batal
          </Button>
          <Button
            variant={dialog?.kind === 'archive' ? 'danger' : 'primary'}
            disabled={busy}
            onClick={() => {
              setDialog(null);
              if (dialog?.kind === 'select') {
                select(dialog.id);
                heading.current?.focus();
              } else if (dialog?.kind === 'reload') reload();
              else if (
                dialog?.kind === 'approve' &&
                selected &&
                canApprove &&
                !dirty
              ) {
                void run(
                  'approve',
                  (signal) => client.approve(selected, csrf, signal),
                  (value) => accept(value, 'Paket disetujui.'),
                );
              } else if (
                dialog?.kind === 'archive' &&
                selected &&
                !dirty &&
                !mediaDirty
              ) {
                void run(
                  'archive',
                  (signal) => client.archive(selected, csrf, signal),
                  (value) => accept(value, 'Paket diarsipkan.'),
                );
              }
            }}
          >
            {dialog?.kind === 'approve'
              ? 'Setujui revisi paket'
              : dialog?.kind === 'archive'
                ? 'Konfirmasi arsip paket'
                : 'Buang perubahan dan lanjut'}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
