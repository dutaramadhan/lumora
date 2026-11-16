import {
  AdminApiError,
  ADMIN_AUTH_EVENT,
  createAdminTransport,
  record,
} from './admin';
import {
  reservationId,
  reservationStates,
  type ReservationState,
} from './reservation-admin';

export interface InventoryUnit {
  id: string;
  code: string;
  condition: 'GOOD' | 'MINOR_DAMAGE' | 'DAMAGED' | null;
  is_active: boolean;
  version: number;
  updated_at: string;
}
export interface InventoryPage<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}
export interface Maintenance {
  id: string;
  start_date: string;
  end_date: string;
  status: 'ACTIVE' | 'CANCELLED';
  version: number;
  reason: string;
  created_by: string | null;
  created_at: string;
  cancelled_at: string | null;
}
export interface Allocation {
  id: string;
  reservation_id: string;
  rental_start: string;
  rental_end: string;
  status: ReservationState;
  allocation_state: string;
  handed_over_at: string | null;
  returned_at: string | null;
  inspection_cleared_at: string | null;
}
export interface UnitPhoto {
  id: string;
  unit_id: string;
  evidence_id: string;
  caption: string;
  reason: string;
  actor_id: string;
  created_at: string;
}
export interface InventoryChange {
  id: string;
  actor_id: string;
  action:
    | 'UNIT_CREATED'
    | 'CONDITION_CHANGED'
    | 'MAINTENANCE_CREATED'
    | 'MAINTENANCE_CANCELLED';
  reason: string;
  created_at: string;
  before: InventoryUnit | Maintenance | null;
  after: InventoryUnit | Maintenance;
}
export interface UnitSummary {
  unit: InventoryUnit;
  next_maintenance: Maintenance | null;
  current: (Allocation & { booking_code: string })[];
  next: (Allocation & { booking_code: string }) | null;
}
export type InventoryAction =
  'condition' | 'maintenance' | 'cancel-maintenance' | 'photo';
export type HistoryKind = 'changes' | 'allocations' | 'maintenance';
function text(v: unknown, max = 500): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new TypeError('Invalid inventory response');
  return v;
}
function integer(v: unknown, min = 1, max = 2147483647): number {
  if (!Number.isSafeInteger(v) || Number(v) < min || Number(v) > max)
    throw new TypeError('Invalid inventory number');
  return v as number;
}
function flag(v: unknown): boolean {
  if (typeof v !== 'boolean') throw new TypeError('Invalid inventory flag');
  return v;
}
function choice<T extends string>(v: unknown, values: readonly T[]): T {
  if (!values.includes(v as T)) throw new TypeError('Invalid inventory state');
  return v as T;
}
function instant(v: unknown): string {
  const s = text(v, 40);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(s) ||
    !Number.isFinite(Date.parse(s))
  )
    throw new TypeError('Invalid inventory instant');
  return s;
}
function nullableTime(v: unknown) {
  return v === null ? null : instant(v);
}
function date(v: unknown) {
  const s = text(v, 10);
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s + 'T00:00:00Z')) ||
    new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s
  )
    throw new TypeError('Invalid inventory date');
  return s;
}
function period(
  o: Record<string, unknown>,
  start = 'start_date',
  end = 'end_date',
) {
  const a = date(o[start]),
    b = date(o[end]);
  if (a >= b) throw new TypeError('Invalid inventory period');
  return [a, b] as const;
}
export function decodeInventoryUnit(v: unknown): InventoryUnit {
  const o = record(v);
  return {
    id: reservationId(o.id),
    code: text(o.code, 64),
    condition:
      o.condition === null
        ? null
        : choice(o.condition, ['GOOD', 'MINOR_DAMAGE', 'DAMAGED'] as const),
    is_active: flag(o.is_active),
    version: integer(o.version),
    updated_at: instant(o.updated_at),
  };
}
function maintenance(v: unknown): Maintenance {
  const o = record(v),
    [start_date, end_date] = period(o),
    status = choice(o.status, ['ACTIVE', 'CANCELLED'] as const),
    cancelled_at = nullableTime(o.cancelled_at);
  if ((status === 'CANCELLED') !== (cancelled_at !== null))
    throw new TypeError('Invalid cancellation');
  return {
    id: reservationId(o.id),
    start_date,
    end_date,
    status,
    version: integer(o.version),
    reason: text(o.reason),
    created_by: o.created_by === null ? null : reservationId(o.created_by),
    created_at: instant(o.created_at),
    cancelled_at,
  };
}
function allocation(v: unknown): Allocation {
  const o = record(v),
    [rental_start, rental_end] = period(o, 'rental_start', 'rental_end');
  return {
    id: reservationId(o.id),
    reservation_id: reservationId(o.reservation_id),
    rental_start,
    rental_end,
    status: choice(o.status, reservationStates),
    allocation_state: choice(o.allocation_state, [
      'HELD',
      'RESERVED',
      'HANDED_OVER',
      'RETURNED_PENDING_INSPECTION',
      'CLEARED',
      'RELEASED',
    ]),
    handed_over_at: nullableTime(o.handed_over_at),
    returned_at: nullableTime(o.returned_at),
    inspection_cleared_at: nullableTime(o.inspection_cleared_at),
  };
}
function photo(v: unknown, unit: string): UnitPhoto {
  const o = record(v);
  if (o.unit_id !== unit) throw new TypeError('Invalid photo scope');
  return {
    id: reservationId(o.id),
    unit_id: unit,
    evidence_id: reservationId(o.evidence_id),
    caption: text(o.caption, 300),
    reason: text(o.reason),
    actor_id: reservationId(o.actor_id),
    created_at: instant(o.created_at),
  };
}
function change(v: unknown): InventoryChange {
  const o = record(v),
    action = choice(o.action, [
      'CONDITION_CHANGED',
      'UNIT_CREATED',
      'MAINTENANCE_CREATED',
      'MAINTENANCE_CANCELLED',
    ] as const);
  return {
    id: reservationId(o.id),
    actor_id: reservationId(o.actor_id),
    action,
    reason: text(o.reason),
    created_at: instant(o.created_at),
    before:
      action === 'MAINTENANCE_CREATED' || action === 'UNIT_CREATED'
        ? null
        : action === 'CONDITION_CHANGED'
          ? decodeInventoryUnit(o.before_state)
          : maintenance(o.before_state),
    after:
      action === 'CONDITION_CHANGED' || action === 'UNIT_CREATED'
        ? decodeInventoryUnit(o.after_state)
        : maintenance(o.after_state),
  };
}
export function decodeInventoryPage<T>(
  v: unknown,
  decode: (v: unknown) => T,
  expectedPage: number,
): InventoryPage<T> {
  const json = record(v),
    data = record(json.data),
    p = record(record(json.meta).pagination);
  if (
    !Array.isArray(data.items) ||
    data.items.length > 100 ||
    p.page !== expectedPage
  )
    throw new TypeError('Invalid inventory page');
  const page = integer(p.page, 1, 1000000),
    page_size = integer(p.page_size, 1, 100),
    total = integer(p.total, 0);
  if (data.items.length > page_size || data.items.length > total)
    throw new TypeError('Invalid page size');
  const items = data.items.map(decode);
  const ids = items.map((i) => record(i).id);
  if (new Set(ids).size !== ids.length)
    throw new TypeError('Duplicate inventory rows');
  return { items, page, page_size, total };
}
export function decodeUnitSummary(v: unknown, id: string): UnitSummary {
  const d = record(record(v).data),
    unit = decodeInventoryUnit(d.unit),
    s = record(d.schedule);
  if (
    unit.id !== id ||
    s.is_availability !== false ||
    s.physical_readiness !== 'NOT_ASSERTED' ||
    !Array.isArray(s.current) ||
    s.current.length > 100
  )
    throw new TypeError('Invalid unit scope');
  const item = (v: unknown) => ({
    ...allocation(v),
    booking_code: text(record(v).booking_code, 64),
  });
  return {
    unit,
    next_maintenance:
      s.next_maintenance === null ? null : maintenance(s.next_maintenance),
    current: s.current.map(item),
    next: s.next === null ? null : item(s.next),
  };
}
export function createInventoryAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async units(signal?: AbortSignal, page = 1) {
      return decodeInventoryPage(
        await request(
          `/api/admin/inventory?page_size=100${page === 1 ? '' : `&page=${page}`}`,
          signal ? { signal } : {},
        ),
        decodeInventoryUnit,
        page,
      );
    },
    async createUnit(key: string, csrf: string) {
      const result = await request('/api/admin/inventory', {
        method: 'POST',
        body: {},
        key,
        csrf,
      });
      const unit = decodeInventoryUnit(record(result.data).unit);
      if (unit.version !== 1 || unit.is_active || unit.condition !== null)
        throw new TypeError('Invalid new unit receipt');
      return unit;
    },
    async summary(id: string, signal?: AbortSignal) {
      return decodeUnitSummary(
        await request(
          `/api/admin/inventory/${reservationId(id)}/summary`,
          signal ? { signal } : {},
        ),
        id,
      );
    },
    async maintenance(id: string, page = 1, signal?: AbortSignal) {
      return decodeInventoryPage(
        await request(
          `/api/admin/inventory/${reservationId(id)}/history?kind=maintenance&page=${page}`,
          signal ? { signal } : {},
        ),
        maintenance,
        page,
      );
    },
    async allocations(id: string, page = 1, signal?: AbortSignal) {
      return decodeInventoryPage(
        await request(
          `/api/admin/inventory/${reservationId(id)}/history?kind=allocations&page=${page}`,
          signal ? { signal } : {},
        ),
        allocation,
        page,
      );
    },
    async changes(id: string, page = 1, signal?: AbortSignal) {
      const result = decodeInventoryPage(
        await request(
          `/api/admin/inventory/${reservationId(id)}/history?kind=changes&page=${page}`,
          signal ? { signal } : {},
        ),
        change,
        page,
      );
      for (const c of result.items)
        if (
          (c.action === 'CONDITION_CHANGED' || c.action === 'UNIT_CREATED') &&
          'code' in c.after &&
          c.after.id !== id
        )
          throw new TypeError('Invalid change scope');
      return result;
    },
    async photos(id: string, page = 1, signal?: AbortSignal) {
      return decodeInventoryPage(
        await request(
          `/api/admin/inventory/${reservationId(id)}/photos?page=${page}`,
          signal ? { signal } : {},
        ),
        (v) => photo(v, id),
        page,
      );
    },
    async command(
      action: InventoryAction,
      id: string,
      block: string | null,
      body: Record<string, unknown>,
      key: string,
      csrf: string,
    ) {
      const path =
        action === 'photo'
          ? 'photos'
          : action === 'cancel-maintenance'
            ? `maintenance/${reservationId(block)}/cancel`
            : action;
      const d = record(
          (
            await request(`/api/admin/inventory/${reservationId(id)}/${path}`, {
              method: 'POST',
              body,
              key,
              csrf,
            })
          ).data,
        ),
        unit = decodeInventoryUnit(d.unit);
      if (unit.id !== id) throw new TypeError('Invalid command scope');
      if (
        action !== 'cancel-maintenance' &&
        unit.version !== Number(body.version) + 1
      )
        throw new TypeError('Invalid version receipt');
      if (action === 'condition') {
        if (
          unit.condition !== body.condition ||
          unit.is_active !== body.is_active
        )
          throw new TypeError('Invalid condition receipt');
      } else if (action === 'photo') {
        const p = photo(d.photo, id);
        if (
          p.evidence_id !== body.evidence_id ||
          p.caption !== body.caption ||
          p.reason !== body.reason
        )
          throw new TypeError('Invalid photo receipt');
      } else {
        const raw = record(d.maintenance),
          m = maintenance(raw);
        if (
          raw.unit_id !== id ||
          (action === 'cancel-maintenance'
            ? m.id !== block ||
              m.status !== 'CANCELLED' ||
              m.version !== Number(body.version) + 1
            : m.status !== 'ACTIVE' ||
              m.start_date !== body.start_date ||
              m.end_date !== body.end_date ||
              m.reason !== body.reason)
        )
          throw new TypeError('Invalid maintenance receipt');
      }
      return unit;
    },
    async upload(file: File, csrf: string) {
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        !file.size ||
        file.size > 5242880
      )
        throw new TypeError('Gunakan JPEG/PNG/WebP maksimal 5 MiB.');
      const d = record(
        (
          await request('/api/admin/media/evidence', {
            method: 'POST',
            binary: file,
            csrf,
          })
        ).data,
      );
      if (
        d.kind !== 'EVIDENCE' ||
        d.archived !== false ||
        d.published !== false
      )
        throw new TypeError('Invalid private upload');
      return reservationId(d.id);
    },
    async image(id: string, signal: AbortSignal) {
      const r = await fetcher(`/api/admin/media/${reservationId(id)}/content`, {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!r.ok) {
        if (
          !signal.aborted &&
          typeof window !== 'undefined' &&
          (r.status === 401 || r.status === 403)
        )
          window.dispatchEvent(
            new CustomEvent(ADMIN_AUTH_EVENT, {
              detail: { status: r.status, code: 'ACCESS_DENIED' },
            }),
          );
        throw new AdminApiError(r.status, 'REQUEST_FAILED');
      }
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(
          r.headers.get('content-type') ?? '',
        )
      )
        throw new TypeError('Invalid photo content');
      const b = await r.blob();
      if (b.size > 5242880) throw new TypeError('Invalid photo size');
      return b;
    },
  };
}
const knownConflicts = [
  'INVENTORY_VERSION_CONFLICT',
  'INVENTORY_NOT_AVAILABLE',
  'INVALID_STATUS_TRANSITION',
  'REPAIR_WORKFLOW_REQUIRED',
];
export function definitiveInventoryFailure(e: unknown) {
  return (
    e instanceof AdminApiError &&
    ((e.status === 400 && e.code === 'INVALID_REQUEST') ||
      (e.status === 400 && e.code === 'INVALID_RENTAL_PERIOD') ||
      (e.status === 409 && knownConflicts.includes(e.code)) ||
      (e.status === 503 && e.code === 'BUSINESS_CONFIGURATION_REQUIRED'))
  );
}
export function inventoryFailure(e: unknown) {
  if (e instanceof AdminApiError) {
    const messages: Record<string, string> = {
      INVENTORY_VERSION_CONFLICT:
        'Versi unit atau jadwal berubah. Tutup formulir dan muat data terbaru sebelum memutuskan lagi.',
      INVENTORY_NOT_AVAILABLE:
        'Unit berbenturan dengan alokasi, maintenance atau riwayat fisik yang belum selesai. Periksa jadwal dan riwayat.',
      REPAIR_WORKFLOW_REQUIRED:
        'Perbaikan harus ditutup melalui alur inspeksi/perbaikan. Perubahan kondisi tidak dapat menggantikannya.',
      INVALID_STATUS_TRANSITION:
        'Perubahan tidak diizinkan pada kondisi sekarang, tidak mengubah data, atau bukti sudah ditautkan.',
      BUSINESS_CONFIGURATION_REQUIRED:
        'Kebijakan penjadwalan belum disetujui. Maintenance belum dapat dijadwalkan.',
      INVALID_REQUEST:
        'Periksa kelengkapan, versi, foto, alasan dan batas isian.',
      INVALID_RENTAL_PERIOD:
        'Periksa tanggal awal dan hari terakhir maintenance.',
    };
    if (messages[e.code]) return messages[e.code]!;
    if (e.status === 401 || e.status === 403)
      return 'Sesi atau izin berubah. Periksa sesi sebelum melanjutkan.';
  }
  return 'Hasil permintaan belum dapat dipastikan. Data mungkin sudah tersimpan; periksa data atau ulangi hanya permintaan yang sama.';
}
