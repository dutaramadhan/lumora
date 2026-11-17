'use client';
import { AdminPager, AdminRecordTable } from '../components/admin/record-table';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { InventoryCommand } from '../components/admin/inventory-command';
import {
  Button,
  CheckboxField,
  Feedback,
  SelectField,
  StatusBadge,
  TextField,
} from '../components/ui/controls';
import {
  periodText,
  timeText,
  ReservationStatus,
} from '../components/admin/reservation-display';
import { usagePeriod } from '../lib/availability-period';
import {
  createInventoryAdminClient,
  inventoryFailure,
  definitiveInventoryFailure,
  type Allocation,
  type InventoryChange,
  type InventoryPage,
  type InventoryUnit,
  type Maintenance,
  type UnitPhoto,
  type UnitSummary,
} from '../lib/api/inventory-admin';
import type { AdminIdentity } from '../lib/api/admin';
const client = createInventoryAdminClient();
const conditions = {
  GOOD: 'Baik',
  MINOR_DAMAGE: 'Kerusakan ringan',
  DAMAGED: 'Rusak',
} as const;
const allocationLabels: Record<string, string> = {
  HELD: 'Ditahan sementara',
  RESERVED: 'Dialokasikan',
  HANDED_OVER: 'Sudah diserahkan',
  RETURNED_PENDING_INSPECTION: 'Kembali, menunggu inspeksi',
  CLEARED: 'Lolos inspeksi',
  RELEASED: 'Dilepas',
};
function UnitBadges({ unit }: { unit: InventoryUnit }) {
  return (
    <div className="flex flex-wrap gap-2">
      <StatusBadge
        tone={
          unit.condition === 'GOOD'
            ? 'success'
            : unit.condition === null
              ? 'neutral'
              : 'danger'
        }
      >
        {unit.condition ? conditions[unit.condition] : 'Belum dinilai'}
      </StatusBadge>
      <StatusBadge tone={unit.is_active ? 'info' : 'neutral'}>
        {unit.is_active ? 'Aktif' : 'Nonaktif'}
      </StatusBadge>
    </div>
  );
}
function Pager({
  data,
  onPage,
  disabled,
}: {
  data: { page: number; page_size: number; total: number };
  onPage: (page: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="my-4 flex flex-wrap items-center gap-3">
      <span>
        Halaman {data.page} · {data.total} catatan
      </span>
      <Button
        variant="secondary"
        disabled={disabled || data.page === 1}
        onClick={() => onPage(data.page - 1)}
      >
        Sebelumnya
      </Button>
      <Button
        variant="secondary"
        disabled={disabled || data.page * data.page_size >= data.total}
        onClick={() => onPage(data.page + 1)}
      >
        Berikutnya
      </Button>
    </div>
  );
}
function Booking({ item }: { item: Allocation & { booking_code?: string } }) {
  return (
    <div className="my-3 rounded-control bg-surface-soft p-4 wrap-anywhere">
      <Link
        prefetch={false}
        href={`/admin/reservations/${item.reservation_id}`}
      >
        {item.booking_code ?? 'Lihat reservasi terkait'}
      </Link>
      <p className="mb-1">{periodText(item.rental_start, item.rental_end)}</p>
      <ReservationStatus status={item.status} />
      <p className="mb-0 text-sm text-text-muted">
        Alokasi: {allocationLabels[item.allocation_state]} · Diserahkan:{' '}
        {timeText(item.handed_over_at)} · Kembali: {timeText(item.returned_at)}{' '}
        · Lolos inspeksi: {timeText(item.inspection_cleared_at)}
      </p>
    </div>
  );
}
function PhotoImage({
  photo,
  disabled,
}: {
  photo: UnitPhoto;
  disabled: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const request = useRef<AbortController | null>(null),
    blob = useRef<string | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      if (blob.current) URL.revokeObjectURL(blob.current);
    },
    [],
  );
  async function open() {
    const a = new AbortController();
    request.current?.abort();
    request.current = a;
    setBusy(true);
    setError('');
    try {
      const b = await client.image(photo.evidence_id, a.signal);
      if (a.signal.aborted) return;
      if (blob.current) URL.revokeObjectURL(blob.current);
      blob.current = URL.createObjectURL(b);
      setUrl(blob.current);
    } catch (e) {
      if (!a.signal.aborted) setError(inventoryFailure(e));
    } finally {
      if (!a.signal.aborted) setBusy(false);
    }
  }
  return (
    <article className="my-4 rounded-control border border-solid border-border p-4 wrap-anywhere">
      <h3 className="mt-0">{photo.caption}</h3>
      <p className="text-sm">
        {timeText(photo.created_at)} · Oleh {photo.actor_id}
      </p>
      <p className="whitespace-pre-wrap">Alasan: {photo.reason}</p>
      {error && <Feedback kind="error">{error}</Feedback>}
      {url ? (
        <>
          {/* Authenticated original is kept only in a revocable local Blob URL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={photo.caption}
            className="block max-h-96 max-w-full rounded-control object-contain"
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (blob.current) URL.revokeObjectURL(blob.current);
              blob.current = null;
              setUrl(null);
            }}
          >
            Sembunyikan foto
          </Button>
        </>
      ) : (
        <Button
          variant="secondary"
          disabled={disabled}
          pending={busy}
          onClick={() => void open()}
        >
          Lihat foto privat
        </Button>
      )}
    </article>
  );
}
function PhotoForm({
  unit,
  identity,
  disabled,
  onClose,
  onDone,
  onStale,
}: {
  unit: InventoryUnit;
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: () => void;
  onStale: () => void;
}) {
  const [evidence, setEvidence] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, setUncertain] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    alive = useRef(true),
    sending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function upload() {
    if (disabled || sending.current || uncertain) return;
    const value = file.current?.files?.[0];
    if (!value) {
      setError('Pilih foto terlebih dahulu.');
      return;
    }
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(value.type) ||
      !value.size ||
      value.size > 5242880
    ) {
      setError('Gunakan JPEG/PNG/WebP maksimal 5 MiB.');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const id = await client.upload(value, identity.csrf);
      if (alive.current) setEvidence(id);
    } catch (e) {
      if (alive.current) {
        setError(inventoryFailure(e));
        setUncertain(!definitiveInventoryFailure(e));
      }
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <>
      <section className="my-5 rounded-card border border-solid border-border bg-surface p-5">
        <h2>Foto unit {unit.code}</h2>
        <p>
          Unggah bukti asli unit ini, kemudian tautkan dengan keterangan dan
          alasan. Foto tetap privat; tidak mengubah kondisi atau menyatakan
          inspeksi selesai.
        </p>
        {!evidence && (
          <>
            <label className="block font-semibold" htmlFor="unit-photo-file">
              Foto unit (JPEG/PNG/WebP, maksimal 5 MiB)
            </label>
            <input
              id="unit-photo-file"
              ref={file}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={disabled || busy || uncertain}
              className="my-4 block w-full min-w-0 max-w-full"
            />
            <Button
              disabled={disabled || uncertain}
              pending={busy}
              onClick={() => void upload()}
            >
              Unggah foto privat
            </Button>
          </>
        )}
        {evidence && (
          <Feedback kind="notice">
            Foto terunggah secara privat, belum ditautkan ke unit. Lengkapi dan
            tinjau formulir di bawah.
          </Feedback>
        )}
        {error && (
          <Feedback kind="error">
            {error}
            {uncertain &&
              ' Unggahan tidak diulang otomatis. Periksa dengan pengelola sebelum mengunggah lagi; bukti yang belum ditautkan tetap privat.'}
          </Feedback>
        )}
        {!evidence && (
          <Button
            variant="secondary"
            disabled={disabled || busy}
            onClick={onClose}
          >
            Tutup unggahan
          </Button>
        )}
      </section>
      {evidence && (
        <InventoryCommand
          action="photo"
          id={unit.id}
          identity={identity}
          disabled={disabled}
          title="Tautkan foto ke unit"
          prepare={(form) => {
            const f = new FormData(form);
            return {
              version: unit.version,
              evidence_id: evidence,
              caption: String(f.get('caption') ?? '').trim(),
              reason: String(f.get('reason') ?? '').trim(),
            };
          }}
          onClose={onClose}
          onDone={onDone}
          onStale={onStale}
        >
          <TextField
            label="Keterangan foto"
            name="caption"
            required
            maxLength={300}
          />
          <TextField
            label="Alasan pencatatan foto"
            name="reason"
            required
            maxLength={500}
          />
        </InventoryCommand>
      )}
    </>
  );
}
function Change({ item }: { item: InventoryChange }) {
  return (
    <article className="my-4 rounded-control bg-surface-soft p-4 wrap-anywhere">
      <h3 className="mt-0">
        {
          {
            CONDITION_CHANGED: 'Kondisi / aktivasi diubah',
            UNIT_CREATED: 'Unit ditambahkan',
            MAINTENANCE_CREATED: 'Maintenance dijadwalkan',
            MAINTENANCE_CANCELLED: 'Maintenance dibatalkan',
          }[item.action]
        }
      </h3>
      <p className="text-sm">
        {timeText(item.created_at)} · Oleh {item.actor_id}
      </p>
      <p className="whitespace-pre-wrap">Alasan: {item.reason}</p>
      {'code' in item.after ? (
        <>
          <p>
            Sebelumnya:{' '}
            {item.before && 'code' in item.before
              ? (item.before.condition
                  ? conditions[item.before.condition]
                  : 'Belum dinilai') +
                ' · ' +
                (item.before.is_active ? 'Aktif' : 'Nonaktif')
              : '—'}
          </p>
          <p>
            Sesudah:{' '}
            {item.after.condition
              ? conditions[item.after.condition]
              : 'Belum dinilai'}{' '}
            · {item.after.is_active ? 'Aktif' : 'Nonaktif'}
          </p>
        </>
      ) : (
        <p>
          {periodText(item.after.start_date, item.after.end_date)} ·{' '}
          {item.after.status}
        </p>
      )}
    </article>
  );
}
type Tab = 'changes' | 'allocations' | 'maintenance' | 'photos';
function UnitView({
  id,
  identity,
  disabled,
  onBack,
}: {
  id: string;
  identity: AdminIdentity;
  disabled: boolean;
  onBack: () => void;
}) {
  const [summary, setSummary] = useState<UnitSummary | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0),
    [notice, setNotice] = useState(''),
    [tab, setTab] = useState<Tab>('changes'),
    [page, setPage] = useState(1),
    [historyResult, setHistory] = useState<
      | (InventoryPage<
          InventoryChange | Allocation | Maintenance | UnitPhoto
        > & { kind: Tab })
      | null
    >(null),
    [historyError, setHistoryError] = useState(''),
    [historyLoading, setHistoryLoading] = useState(true),
    [action, setAction] = useState<
      'condition' | 'maintenance' | 'photo' | Maintenance | null
    >(null);
  const heading = useRef<HTMLHeadingElement>(null),
    historyHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const a = new AbortController();
    if (disabled || action) return () => a.abort();
    setSummary(null);
    setLoading(true);
    setError('');
    void client
      .summary(id, a.signal)
      .then((d) => {
        if (!a.signal.aborted) setSummary(d);
      })
      .catch((e) => {
        if (!a.signal.aborted) setError(inventoryFailure(e));
      })
      .finally(() => {
        if (!a.signal.aborted) setLoading(false);
      });
    return () => a.abort();
  }, [id, revision, disabled, action]);
  useEffect(() => {
    const a = new AbortController();
    if (disabled || action) return () => a.abort();
    setHistory(null);
    setHistoryLoading(true);
    setHistoryError('');
    void client[tab](id, page, a.signal)
      .then((d) => {
        if (!a.signal.aborted) setHistory({ ...d, kind: tab });
      })
      .catch((e) => {
        if (!a.signal.aborted) setHistoryError(inventoryFailure(e));
      })
      .finally(() => {
        if (!a.signal.aborted) setHistoryLoading(false);
      });
    return () => a.abort();
  }, [id, tab, page, revision, disabled, action]);
  const refresh = () => {
    setRevision((v) => v + 1);
    setPage(1);
  };
  const close = () => {
    setAction(null);
    heading.current?.focus();
  };
  const done = () => {
    setAction(null);
    setNotice(
      'Perintah tercatat. Data terbaru dimuat ulang; hasil perintah bukan jaminan ketersediaan.',
    );
    refresh();
    heading.current?.focus();
  };
  const stale = () => {
    setAction(null);
    setNotice(
      'Versi berubah. Formulir lama ditutup; tinjau data terbaru sebelum membuat perintah baru.',
    );
    refresh();
    heading.current?.focus();
  };
  const unit = summary?.unit;
  const history =
    historyResult?.kind === tab && historyResult.page === page
      ? historyResult
      : null;
  return (
    <>
      <Button
        variant="secondary"
        disabled={Boolean(action) || disabled}
        onClick={onBack}
      >
        Kembali ke daftar unit
      </Button>
      <h1 ref={heading} tabIndex={-1}>
        {unit?.code ?? 'Detail unit fisik'}
      </h1>
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {loading && (
        <Feedback kind="loading">Memuat kondisi dan jadwal unit…</Feedback>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!action && (
        <Button
          variant="secondary"
          disabled={disabled || loading}
          onClick={refresh}
        >
          Muat ulang unit dan riwayat
        </Button>
      )}
      {unit && (
        <>
          <section className="my-6 rounded-card border border-solid border-border bg-surface p-5 md:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="mt-0 text-sm uppercase tracking-wide text-text-muted">
                  Standing rotary · Unit fisik
                </p>
                <UnitBadges unit={unit} />
              </div>
              <Link href="/admin/calendar" prefetch={false}>
                Lihat kalender unit
              </Link>
            </div>
            <p className="text-sm text-text-muted">
              Diperbarui {timeText(unit.updated_at)} · Versi {unit.version}
            </p>
            <Feedback kind="notice">
              Aktif / kondisi baik tidak menjamin tersedia untuk tanggal
              tertentu. Pengembalian tetap memerlukan inspeksi dan kelayakan
              serah terima.
            </Feedback>
            {summary.next_maintenance && (
              <Feedback kind="notice">
                Maintenance aktif / mendatang:{' '}
                {periodText(
                  summary.next_maintenance.start_date,
                  summary.next_maintenance.end_date,
                )}
                . Alasan: {summary.next_maintenance.reason}. Lihat riwayat
                maintenance untuk rincian dan pembatalan.
              </Feedback>
            )}
            <div className="grid gap-5 lg:grid-cols-2">
              <div>
                <h2>Pemakaian / riwayat fisik saat ini</h2>
                {summary.current.length ? (
                  summary.current.map((a) => <Booking key={a.id} item={a} />)
                ) : (
                  <p>
                    Tidak ada alokasi saat ini atau riwayat serah terima belum
                    selesai yang tercatat.
                  </p>
                )}
              </div>
              <div>
                <h2>Booking berikutnya</h2>
                {summary.next ? (
                  <Booking item={summary.next} />
                ) : (
                  <p>
                    Belum ada booking berikutnya yang tercatat. Ini bukan
                    jaminan tanggal tersedia.
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                disabled={disabled || Boolean(action)}
                onClick={() => setAction('condition')}
              >
                Ubah kondisi / aktivasi
              </Button>
              <Button
                variant="secondary"
                disabled={disabled || Boolean(action)}
                onClick={() => setAction('maintenance')}
              >
                Jadwalkan maintenance
              </Button>
              <Button
                variant="secondary"
                disabled={disabled || Boolean(action)}
                onClick={() => setAction('photo')}
              >
                Tambah foto unit
              </Button>
            </div>
          </section>
          {action === 'condition' && (
            <InventoryCommand
              action="condition"
              id={id}
              identity={identity}
              disabled={disabled}
              title={`Kondisi / aktivasi ${unit.code}`}
              prepare={(form) => {
                const f = new FormData(form);
                return {
                  version: unit.version,
                  condition: String(f.get('condition')),
                  is_active: f.get('active') === 'on',
                  reason: String(f.get('reason') ?? '').trim(),
                };
              }}
              onClose={close}
              onDone={done}
              onStale={stale}
            >
              <p>
                Kerusakan tidak dapat diperbaiki lewat perubahan status. Alokasi
                aktif atau inspeksi yang belum selesai dapat memblokir perintah.
              </p>
              <SelectField
                label="Kondisi aktual"
                name="condition"
                required
                defaultValue={unit.condition ?? ''}
              >
                <option value="" disabled>
                  Pilih hasil penilaian
                </option>
                {Object.entries(conditions).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SelectField>
              <CheckboxField
                label="Unit diaktifkan"
                name="active"
                defaultChecked={unit.is_active}
              />
              <TextField
                label="Alasan perubahan kondisi / aktivasi"
                name="reason"
                required
                maxLength={500}
              />
            </InventoryCommand>
          )}
          {action === 'maintenance' && (
            <InventoryCommand
              action="maintenance"
              id={id}
              identity={identity}
              disabled={disabled}
              title={`Maintenance ${unit.code}`}
              prepare={(form) => {
                const f = new FormData(form),
                  p = usagePeriod({
                    mode: 'range',
                    start: String(f.get('start')),
                    last: String(f.get('last')),
                    quantity: '1',
                  });
                return {
                  version: unit.version,
                  start_date: p.start,
                  end_date: p.end,
                  reason: String(f.get('reason') ?? '').trim(),
                };
              }}
              onClose={close}
              onDone={done}
              onStale={stale}
            >
              <p>
                Pilih hari pertama dan terakhir unit menjalani maintenance.
                Tanggal yang sama berarti satu hari. Tidak menambah buffer atau
                mengubah jadwal booking.
              </p>
              <TextField
                label="Mulai maintenance"
                type="date"
                name="start"
                required
                min="1000-01-01"
                max="9999-12-30"
              />
              <TextField
                label="Hari terakhir maintenance"
                type="date"
                name="last"
                required
                min="1000-01-01"
                max="9999-12-30"
              />
              <TextField
                label="Alasan maintenance"
                name="reason"
                required
                maxLength={500}
              />
            </InventoryCommand>
          )}
          {action && typeof action === 'object' && (
            <InventoryCommand
              action="cancel-maintenance"
              id={id}
              block={action.id}
              identity={identity}
              disabled={disabled}
              title={`Batalkan maintenance ${unit.code}`}
              prepare={(form) => ({
                version: action.version,
                reason: String(new FormData(form).get('reason') ?? '').trim(),
              })}
              onClose={close}
              onDone={done}
              onStale={stale}
            >
              <p>
                {periodText(action.start_date, action.end_date)}. Pembatalan
                hanya menarik blok jadwal; tidak menutup perbaikan atau membuat
                unit rusak layak disewakan.
              </p>
              <TextField
                label="Alasan pembatalan maintenance"
                name="reason"
                required
                maxLength={500}
              />
            </InventoryCommand>
          )}
          {action === 'photo' && (
            <PhotoForm
              unit={unit}
              identity={identity}
              disabled={disabled}
              onClose={close}
              onDone={done}
              onStale={stale}
            />
          )}
        </>
      )}
      <section
        className="my-6 rounded-card border border-solid border-border bg-surface p-5 md:p-7"
        aria-label="Riwayat unit"
      >
        <h2 ref={historyHeading} tabIndex={-1}>
          Riwayat unit
        </h2>
        <p className="text-sm text-text-muted">
          Perubahan kondisi mencatat kerusakan yang dinilai operator. Detail
          laporan, biaya dan penyelesaian perbaikan mengikuti alur inspeksi;
          tidak dianggap kosong atau selesai dari layar ini.
        </p>
        <div className="flex flex-wrap gap-2" aria-label="Jenis riwayat">
          {(
            [
              ['changes', 'Kondisi & perubahan'],
              ['allocations', 'Riwayat sewa'],
              ['maintenance', 'Riwayat maintenance'],
              ['photos', 'Foto unit'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              variant={tab === value ? 'primary' : 'secondary'}
              aria-pressed={tab === value}
              disabled={disabled || Boolean(action)}
              onClick={() => {
                setTab(value);
                setPage(1);
                historyHeading.current?.focus();
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        {historyLoading && (
          <Feedback kind="loading">Memuat riwayat unit…</Feedback>
        )}
        {historyError && (
          <Feedback kind="error">
            {historyError}
            <Button
              variant="secondary"
              disabled={disabled || Boolean(action)}
              onClick={refresh}
            >
              Coba muat riwayat
            </Button>
          </Feedback>
        )}
        {history && (
          <>
            {history.items.length === 0 && (
              <Feedback kind="empty">
                Belum ada catatan pada kategori ini.
              </Feedback>
            )}
            {history.items.map((item) =>
              tab === 'changes' ? (
                <Change key={item.id} item={item as InventoryChange} />
              ) : tab === 'allocations' ? (
                <Booking key={item.id} item={item as Allocation} />
              ) : tab === 'photos' ? (
                <PhotoImage
                  key={item.id}
                  photo={item as UnitPhoto}
                  disabled={disabled}
                />
              ) : (
                <article
                  key={item.id}
                  className="my-4 rounded-control bg-surface-soft p-4 wrap-anywhere"
                >
                  <h3 className="mt-0">
                    {periodText(
                      (item as Maintenance).start_date,
                      (item as Maintenance).end_date,
                    )}
                  </h3>
                  <StatusBadge>
                    {(item as Maintenance).status === 'ACTIVE'
                      ? 'Maintenance aktif'
                      : 'Dibatalkan'}
                  </StatusBadge>
                  <p className="whitespace-pre-wrap">
                    Alasan: {(item as Maintenance).reason}
                  </p>
                  <p className="text-sm">
                    Dibuat {timeText((item as Maintenance).created_at)} · Oleh{' '}
                    {(item as Maintenance).created_by ?? 'Tidak tercatat'}
                  </p>
                  {(item as Maintenance).cancelled_at && (
                    <p>
                      Dibatalkan {timeText((item as Maintenance).cancelled_at)}
                    </p>
                  )}
                  {(item as Maintenance).status === 'ACTIVE' && (
                    <Button
                      variant="secondary"
                      disabled={disabled || Boolean(action) || !unit}
                      onClick={() => setAction(item as Maintenance)}
                    >
                      Batalkan blok maintenance
                    </Button>
                  )}
                </article>
              ),
            )}
            <Pager
              data={history}
              disabled={disabled || Boolean(action)}
              onPage={(p) => {
                setPage(p);
                historyHeading.current?.focus();
              }}
            />
          </>
        )}
      </section>
    </>
  );
}
function InventoryView({
  identity,
  disabled,
}: {
  identity: AdminIdentity;
  disabled: boolean;
}) {
  const [units, setUnits] = useState<InventoryPage<InventoryUnit> | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0),
    [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [addingUnit, setAddingUnit] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const a = new AbortController();
    setUnits(null);
    setLoading(true);
    setError('');
    if (disabled) return () => a.abort();
    void client
      .units(a.signal, page)
      .then((d) => {
        if (!a.signal.aborted) setUnits(d);
      })
      .catch((e) => {
        if (!a.signal.aborted) setError(inventoryFailure(e));
      })
      .finally(() => {
        if (!a.signal.aborted) setLoading(false);
      });
    return () => a.abort();
  }, [revision, disabled, page]);
  if (selected)
    return (
      <UnitView
        key={selected}
        id={selected}
        identity={identity}
        disabled={disabled}
        onBack={() => {
          setSelected(null);
          setRevision((v) => v + 1);
          requestAnimationFrame(() => heading.current?.focus());
        }}
      />
    );
  const visible = (units?.items ?? []).filter(
    (unit) => !statusFilter || unit.is_active === (statusFilter === 'active'),
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 ref={heading} tabIndex={-1} className="m-0">
          Inventaris fisik
        </h1>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={disabled || loading || addingUnit}
            onClick={() => setRevision((v) => v + 1)}
          >
            Muat ulang daftar unit
          </Button>
          {!addingUnit && (
            <Button
              disabled={disabled || loading || !units}
              onClick={() => setAddingUnit(true)}
            >
              Tambah unit
            </Button>
          )}
        </div>
      </div>
      {addingUnit && (
        <InventoryCommand
          action="create"
          id={null}
          identity={identity}
          disabled={disabled}
          title="Unit baru"
          prepare={() => ({})}
          onClose={() => {
            setAddingUnit(false);
            requestAnimationFrame(() => heading.current?.focus());
          }}
          onDone={(unit) => {
            setAddingUnit(false);
            setSelected(unit.id);
          }}
          onStale={() => setRevision((v) => v + 1)}
        >
          <p>Unit baru akan dicatat sebagai nonaktif.</p>
        </InventoryCommand>
      )}
      <p className="text-sm text-text-muted">
        Gunakan kalender untuk mengecek ketersediaan pada tanggal tertentu.
      </p>
      {units && units.items.length > 0 && (
        <div className="max-w-60">
          <SelectField
            label="Status di halaman ini"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="">Semua status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </SelectField>
        </div>
      )}
      {loading && <Feedback kind="loading">Memuat unit fisik…</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {units?.items.length === 0 && (
        <Feedback kind="empty">Belum ada unit yang tercatat.</Feedback>
      )}
      {statusFilter &&
        units &&
        units.items.length > 0 &&
        visible.length === 0 && (
          <Feedback kind="empty">
            Tidak ada unit dengan status ini pada halaman aktif.
          </Feedback>
        )}
      <AdminRecordTable
        label="Daftar unit"
        columns={['Unit', 'Kondisi dan status', 'Terakhir diperbarui', 'Aksi']}
        rows={visible.map((unit) => ({
          key: unit.id,
          cells: [
            <h2>{unit.code}</h2>,
            <UnitBadges unit={unit} />,
            timeText(unit.updated_at),
            <Button
              variant="secondary"
              disabled={disabled || addingUnit}
              onClick={() => setSelected(unit.id)}
            >
              Lihat unit {unit.code}
            </Button>,
          ],
        }))}
      />
      {units && (
        <AdminPager
          label="Halaman unit"
          page={units.page}
          more={units.page * units.page_size < units.total}
          disabled={disabled || addingUnit}
          onBack={() => setPage(page - 1)}
          onNext={() => setPage(page + 1)}
        />
      )}
    </>
  );
}
export function InventoryWorkspace() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return (
    <InventoryView
      key={`${state.identity.id}:${state.identity.role}:${state.generation}`}
      identity={state.identity}
      disabled={state.validating}
    />
  );
}
