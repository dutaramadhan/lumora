export function isRentalQuantity(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 2147483647
  );
}
export interface UsageSelection {
  mode: 'single' | 'range';
  start: string;
  last: string;
  quantity: string;
}
export class UsageError extends Error {
  constructor(
    readonly field: 'start' | 'last' | 'quantity',
    message: string,
  ) {
    super(message);
  }
}
function calendar(value: string, field: 'start' | 'last') {
  const stamp = Date.parse(`${value}T00:00:00Z`);
  if (
    !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0, 10) !== value
  )
    throw new UsageError(field, 'Isi tanggal pemakaian yang valid.');
  return stamp;
}
// Display/input normalization only. Express still owns duration policy/eligibility.
export function usagePeriod(value: UsageSelection) {
  const start = calendar(value.start, 'start');
  const last = value.mode === 'single' ? start : calendar(value.last, 'last');
  if (last < start)
    throw new UsageError(
      'last',
      'Tanggal terakhir tidak boleh sebelum tanggal mulai.',
    );
  const end = new Date(last + 86400000).toISOString().slice(0, 10);
  if (!/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(end))
    throw new UsageError(
      value.mode === 'single' ? 'start' : 'last',
      'Tanggal terakhir melewati batas kalender yang didukung.',
    );
  const quantity = Number(value.quantity);
  if (!/^[1-9][0-9]{0,9}$/.test(value.quantity) || !isRentalQuantity(quantity))
    throw new UsageError('quantity', 'Masukkan jumlah unit yang valid.');
  return {
    start: value.start,
    end,
    quantity,
    days: (last - start) / 86400000 + 1,
  };
}
