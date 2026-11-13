import { AdminApiError, createAdminTransport, record } from './admin';
import {
  reservationId,
  reservationStates,
  type ReservationState,
} from './reservation-admin';
import {
  decodeDepositRead,
  decodeDepositLedger,
  fulfillmentMoney,
  definitiveFulfillmentFailure,
} from './fulfillment-admin';

export type ReturnAction =
  | 'complete'
  | 'receive'
  | 'inspect'
  | 'review-damage'
  | 'close-repair'
  | 'settle'
  | 'damage-receipts';
export function field(value: unknown, max = 2500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new TypeError('Invalid return text');
  return value;
}
function integer(value: unknown, min = 0, max = 2147483647) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    throw new TypeError('Invalid return integer');
  return value;
}
function instant(value: unknown) {
  const text = field(value, 40);
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00(?::00)?)$/.test(
      text.replace(' ', 'T'),
    ) ||
    !Number.isFinite(Date.parse(text))
  )
    throw new TypeError('Invalid return timestamp');
  return text.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
}
const nullableInstant = (v: unknown) => (v === null ? null : instant(v));
function oneOf<T extends string>(v: unknown, values: readonly T[]): T {
  if (!values.includes(v as T)) throw new TypeError('Invalid return status');
  return v as T;
}
function flag(v: unknown) {
  if (typeof v !== 'boolean') throw new TypeError('Invalid return flag');
  return v;
}
const conditions = ['GOOD', 'MINOR_DAMAGE', 'DAMAGED'] as const;
const states = [
  'HELD',
  'RESERVED',
  'HANDED_OVER',
  'RETURNED_PENDING_INSPECTION',
  'CLEARED',
  'RELEASED',
] as const;
function reservation(value: unknown) {
  const r = record(value),
    end = field(r.rental_end, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
    !Number.isFinite(Date.parse(end + 'T00:00:00Z'))
  )
    throw new TypeError('Invalid rental date');
  return {
    id: reservationId(r.id),
    code: field(r.code, 64),
    status: oneOf(r.status, reservationStates),
    version: integer(r.version, 1),
    quantity: integer(r.quantity, 1, 2),
    rental_end: end,
  };
}
function proof(o: Record<string, unknown>, actor = 'actor_id') {
  return {
    evidence: reservationId(o.evidence_id),
    actor: reservationId(o[actor]),
  };
}
export function decodeReturns(value: unknown, id: string) {
  const d = record(record(value).data),
    r = reservation(d.reservation);
  if (
    r.id !== id ||
    d.physical_readiness !== 'NOT_ASSERTED' ||
    !Array.isArray(d.units) ||
    d.units.length !== r.quantity
  )
    throw new TypeError('Invalid returns scope');
  const units = d.units.map((value) => {
    const u = record(value),
      assignment = reservationId(u.id),
      receipt = u.receipt === null ? null : record(u.receipt),
      inspection = u.inspection === null ? null : record(u.inspection),
      damage = u.damage === null ? null : record(u.damage),
      review = damage?.review == null ? null : record(damage.review),
      repair = damage?.repair == null ? null : record(damage.repair);
    const handed = nullableInstant(u.handed_over_at),
      returned = nullableInstant(u.returned_at),
      cleared = nullableInstant(u.inspection_cleared_at);
    if (
      (receipt && receipt.reservation_unit_id !== assignment) ||
      (inspection && inspection.reservation_unit_id !== assignment) ||
      (damage && !inspection) ||
      (returned && !handed) ||
      (cleared && !returned)
    )
      throw new TypeError('Invalid unit history');
    if (
      (review && review.return_item_id !== inspection?.id) ||
      (repair && repair.return_item_id !== inspection?.id)
    )
      throw new TypeError('Invalid damage scope');
    return {
      id: assignment,
      unitId: reservationId(u.unit_id),
      code: field(u.code, 64),
      state: oneOf(u.allocation_state, states),
      active: flag(u.is_active),
      condition: u.condition === null ? null : oneOf(u.condition, conditions),
      handed,
      returned,
      cleared,
      receipt: receipt && {
        ...proof(receipt),
        receiver: field(receipt.receiver, 150),
        reason: field(receipt.reason, 500),
        recorded: instant(receipt.recorded_at),
      },
      inspection: inspection && {
        ...proof(inspection, 'inspector_id'),
        id: reservationId(inspection.id),
        notes: field(inspection.notes),
        condition: oneOf(inspection.condition, conditions),
        at: instant(inspection.inspected_at),
      },
      damage: damage && {
        description: field(damage.description),
        estimate: fulfillmentMoney(damage.estimated_cost),
        review: review && {
          ...proof(review),
          final: fulfillmentMoney(review.final_cost),
          reason: field(review.reason, 500),
          at: instant(review.recorded_at),
        },
        repair: repair && {
          ...proof(repair),
          reason: field(repair.reason, 500),
          at: instant(repair.cleared_at),
        },
      },
    };
  });
  if (
    new Set(units.map((u) => u.id)).size !== r.quantity ||
    new Set(units.map((u) => u.unitId)).size !== r.quantity
  )
    throw new TypeError('Duplicate unit');
  return { reservation: r, units };
}
export function decodeSettlement(value: unknown, id: string, page: number) {
  const result = decodeDepositRead(value, id, page),
    d = record(record(value).data),
    l = record(d.ledger),
    a = d.assessment === null ? null : record(d.assessment);
  const moneyOrNull = (v: unknown) => (v === null ? null : fulfillmentMoney(v));
  const assessed = moneyOrNull(l.damage_assessed),
    outstanding = moneyOrNull(l.damage_outstanding),
    excess = moneyOrNull(l.excess_damage),
    received = fulfillmentMoney(l.damage_received);
  const assessment = a && {
    ...proof(a),
    amount: fulfillmentMoney(a.amount),
    reference: field(a.assessment_reference, 200),
    policy: field(a.policy_reference, 500),
  };
  if (
    (a &&
      (a.id !== result.ledger.claim_id ||
        a.deposit_id !== result.ledger.id ||
        assessment?.amount !== assessed)) ||
    (!a && result.ledger.claim_id !== null)
  )
    throw new TypeError('Invalid assessment scope');
  return {
    ...result,
    inspectionComplete: flag(l.inspection_complete),
    assessed,
    outstanding,
    excess,
    received,
    assessment,
  };
}
export type ReturnDetail = ReturnType<typeof decodeReturns>;
export type ReturnUnit = ReturnDetail['units'][number];
export type Settlement = ReturnType<typeof decodeSettlement>;
export function createReturnsClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  const base = (id: string) =>
    `/api/admin/reservations/${reservationId(id)}` as const;
  return {
    async list(page: number, signal: AbortSignal) {
      const d = record(
          (await request(`/api/admin/returns?page=${page}`, { signal })).data,
        ),
        p = record(d.pagination);
      if (
        p.page !== page ||
        !Array.isArray(d.items) ||
        d.items.length > integer(p.page_size, 1, 100)
      )
        throw new TypeError('Invalid returns page');
      return {
        items: d.items.map((v) => {
          const o = record(v),
            r = reservation(o),
            returned = integer(o.returned, 0, r.quantity);
          return { ...r, returned, cleared: integer(o.cleared, 0, returned) };
        }),
        more: flag(p.has_more),
      };
    },
    async detail(id: string, signal: AbortSignal) {
      return decodeReturns(
        await request(`${base(id)}/returns`, { signal }),
        id,
      );
    },
    async settlement(id: string, page: number, signal: AbortSignal) {
      return decodeSettlement(
        await request(`${base(id)}/deposits?page=${page}`, { signal }),
        id,
        page,
      );
    },
    async command(
      id: string,
      action: ReturnAction,
      unit: string | null,
      body: Record<string, unknown>,
      key: string,
      csrf: string,
    ) {
      const finance = action === 'settle' || action === 'damage-receipts';
      const path = finance
        ? '/deposits/' + action
        : action === 'complete'
          ? '/returns/complete'
          : '/returns/' + reservationId(unit) + '/' + action;
      const d = record(
        (
          await request(`${base(id)}${path}`, {
            method: 'POST',
            body,
            key,
            csrf,
          })
        ).data,
      );
      if (finance) {
        const l = decodeDepositLedger(d.ledger, id);
        const expected =
          action === 'settle'
            ? Number(Boolean(body.used)) + Number(Boolean(body.refunded))
            : 1;
        if (
          l.version !== Number(body.ledger_version) + 1 ||
          !Array.isArray(d.recorded_ids) ||
          d.recorded_ids.length !== expected ||
          new Set(d.recorded_ids.map(reservationId)).size !== expected
        )
          throw new TypeError('Invalid ledger receipt');
      } else {
        const r = record(d.reservation);
        if (
          r.id !== id ||
          r.version !== Number(body.version) + 1 ||
          d.reservation_unit_id !== unit ||
          d.action !== action
        )
          throw new TypeError('Invalid return receipt');
        oneOf<ReservationState>(r.status, ['ON_RENT', 'RETURNED', 'COMPLETED']);
        if (action === 'complete' && r.status !== 'COMPLETED')
          throw new TypeError('Invalid completion receipt');
      }
    },
  };
}
const settlementErrors: Record<string, string> = {
  INSPECTION_REQUIRED:
    'Backend belum menyatakan inspeksi seluruh unit lengkap. Periksa hasil inspeksi lalu muat ulang.',
  DAMAGE_ASSESSMENT_CONFLICT:
    'Biaya berbeda dari penilaian final atau masih ada unit yang belum ditinjau. Muat ulang dan periksa penilaian.',
  DEPOSIT_BUDGET_EXCEEDED:
    'Jumlah melebihi saldo deposit atau sisa biaya kerusakan. Periksa ledger terbaru.',
};
export function definitiveReturnsFailure(error: unknown) {
  return (
    definitiveFulfillmentFailure(error) ||
    (error instanceof AdminApiError &&
      error.status === 409 &&
      Object.hasOwn(settlementErrors, error.code))
  );
}
export function returnsFailure(error: unknown) {
  if (error instanceof AdminApiError) {
    if (Object.hasOwn(settlementErrors, error.code))
      return settlementErrors[error.code]!;
    if (error.code === 'INVALID_REQUEST')
      return 'Periksa nominal, isian wajib, dan urutan waktu aktual.';
    if (error.code === 'INVALID_STATUS_TRANSITION')
      return 'Tahap ini belum dapat dicatat untuk kondisi terkini. Periksa detail unit atau ledger.';
    if (error.code === 'INVALID_EVIDENCE')
      return 'Unggah bukti privat yang valid dan belum diarsipkan.';
    if (error.code === 'DEPOSIT_MOVEMENT_ALREADY_RECORDED')
      return 'Referensi atau bukti ini sudah digunakan. Periksa riwayat sebelum mencatat ulang.';
    if (error.status === 401 || error.status === 403)
      return 'Sesi atau izin berubah. Masuk kembali untuk memeriksa hasil.';
  }
  return 'Perintah belum terkonfirmasi. Periksa data atau ulangi permintaan yang sama.';
}
