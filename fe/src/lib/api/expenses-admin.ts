import { AdminApiError, createAdminTransport, record } from './admin';
import { reservationId } from './reservation-admin';

export const expenseCategories = {
  MAINTENANCE: 'Pemeliharaan',
  REPAIR: 'Perbaikan',
  CLEANING: 'Pembersihan',
  TRANSPORT: 'Transportasi',
  DECORATION: 'Dekorasi',
  MARKETING: 'Pemasaran',
  OTHER: 'Lainnya',
} as const;

export function expenseAmount(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    throw new Error(
      'Isi nominal rupiah bulat positif dalam batas yang didukung.',
    );
  return value;
}
export function expenseCategory(value: unknown) {
  if (typeof value !== 'string' || !Object.hasOwn(expenseCategories, value))
    throw new Error('Pilih kategori pengeluaran.');
  return value as keyof typeof expenseCategories;
}
function stamp(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)
  )
    throw new TypeError('Invalid expense time');
  return value;
}
function expense(value: unknown) {
  const e = record(value),
    description = e.description;
  if (
    description !== null &&
    (typeof description !== 'string' ||
      !description.trim() ||
      description.length > 2500)
  )
    throw new TypeError('Invalid expense description');
  return {
    id: reservationId(e.id),
    category: expenseCategory(e.category),
    amount: expenseAmount(e.amount),
    spentAt: stamp(e.spent_at),
    recordedAt: stamp(e.created_at),
    description,
    evidence: e.evidence_id === null ? null : reservationId(e.evidence_id),
    actor: reservationId(e.created_by),
  };
}
export type Expense = ReturnType<typeof expense>;
export function createExpensesAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async list(filters: URLSearchParams, signal: AbortSignal) {
      const d = record(
        (await request(`/api/admin/expenses?${filters}`, { signal })).data,
      );
      if (!Array.isArray(d.items) || d.items.length > 25)
        throw new TypeError('Invalid expense page');
      const items = d.items.map(expense),
        next = d.next_cursor;
      if (
        new Set(items.map((e) => e.id)).size !== items.length ||
        (next !== null &&
          (typeof next !== 'string' ||
            !/^[A-Za-z0-9_-]{1,1000}$/.test(next) ||
            items.length !== 25))
      )
        throw new TypeError('Invalid expense page');
      return { items, next };
    },
    async create(
      body: Record<string, unknown>,
      key: string,
      csrf: string,
      actor: string,
    ) {
      const e = expense(
        (
          await request('/api/admin/expenses', {
            method: 'POST',
            body,
            key,
            csrf,
          })
        ).data,
      );
      const actual = Math.trunc(Date.parse(e.spentAt));
      if (
        e.actor !== actor ||
        e.category !== body.category ||
        e.amount !== body.amount ||
        actual !== Date.parse(String(body.spent_at)) ||
        e.evidence !== (body.evidence_id ?? null) ||
        e.description !== (body.description ?? null)
      )
        throw new TypeError('Unexpected expense receipt');
      return e;
    },
  };
}
export function definitiveExpenseFailure(error: unknown) {
  return (
    error instanceof AdminApiError &&
    error.status === 400 &&
    ['INVALID_REQUEST', 'INVALID_IDEMPOTENCY_KEY', 'INVALID_EVIDENCE'].includes(
      error.code,
    )
  );
}
export function expenseFailure(error: unknown) {
  if (error instanceof AdminApiError) {
    if (error.code === 'INVALID_EVIDENCE')
      return 'Bukti privat tidak tersedia atau sudah diarsipkan. Periksa bukti sebelum mencatat kembali.';
    if (error.code === 'INVALID_REQUEST')
      return 'Periksa kategori, nominal, dan waktu pengeluaran aktual.';
    if (error.code === 'IDEMPOTENCY_KEY_REUSED')
      return 'Kunci pencatatan sudah digunakan. Periksa riwayat sebelum membuat entri baru.';
    if (error.status === 401 || error.status === 403)
      return 'Sesi atau izin berubah. Periksa riwayat setelah masuk kembali.';
  }
  return 'Hasil pencatatan belum terkonfirmasi. Ulangi permintaan yang sama atau periksa riwayat.';
}
