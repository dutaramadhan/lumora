'use client';

import { AdminIcon } from '../components/admin/admin-icon';

import { AdminPager, AdminRecordTable } from '../components/admin/record-table';
import { useEffect, useRef, useState } from 'react';
import { useAdminSession } from '../components/admin/session';
import { OperationalCommand } from '../components/admin/operational-command';
import {
  EvidenceUpload,
  PrivateEvidence,
} from '../components/admin/private-evidence';
import { moneyText, timeText } from '../components/admin/reservation-display';
import {
  Button,
  Feedback,
  SelectField,
  TextField,
} from '../components/ui/controls';
import type { AdminIdentity } from '../lib/api/admin';
import { usagePeriod } from '../lib/availability-period';
import { wibInstant } from '../lib/api/fulfillment-admin';
import {
  createExpensesAdminClient,
  definitiveExpenseFailure,
  expenseAmount,
  expenseCategory,
  expenseCategories,
  expenseFailure,
  type Expense,
} from '../lib/api/expenses-admin';

const client = createExpensesAdminClient();
const categoryOptions = Object.entries(expenseCategories).map(
  ([value, label]) => (
    <option value={value} key={value}>
      {label}
    </option>
  ),
);
type Page = Awaited<ReturnType<typeof client.list>>;
function ExpenseCard({
  expense: e,
  disabled,
}: {
  expense: Expense;
  disabled: boolean;
}) {
  return (
    <article className="min-w-0 rounded-card border border-solid border-border bg-surface p-5 wrap-anywhere">
      <h3 className="mt-0">
        {expenseCategories[e.category]} · {moneyText(e.amount)}
      </h3>
      <dl className="grid gap-3">
        <div>
          <dt>Waktu pengeluaran</dt>
          <dd className="m-0">{timeText(e.spentAt, 'medium')}</dd>
        </div>
        <div>
          <dt>Dicatat</dt>
          <dd className="m-0">{timeText(e.recordedAt, 'medium')}</dd>
        </div>
        <div>
          <dt>Operator</dt>
          <dd className="m-0">{e.actor}</dd>
        </div>
      </dl>
      {e.description && <p>{e.description}</p>}
      {e.evidence ? (
        <PrivateEvidence key={e.evidence} id={e.evidence} disabled={disabled} />
      ) : (
        <p>Bukti tidak dilampirkan.</p>
      )}
    </article>
  );
}
function ExpenseForm({
  identity,
  disabled,
  onClose,
  onDone,
}: {
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: (record: Expense) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const receipt = useRef<Expense | null>(null);
  return (
    <OperationalCommand
      title="Catat pengeluaran aktual"
      disabled={disabled || uploading}
      prepare={(form) => {
        const data = new FormData(form);
        const spent_at = wibInstant(String(data.get('spent_at') ?? ''));
        const description = String(data.get('description') ?? '').trim();
        if (
          [...description].some(
            (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
          )
        )
          throw new Error('Gunakan deskripsi satu baris.');
        const evidence_id = String(data.get('evidence_id') ?? '');
        return {
          category: expenseCategory(data.get('category')),
          amount: expenseAmount(data.get('amount')),
          spent_at,
          ...(description ? { description } : {}),
          ...(evidence_id ? { evidence_id } : {}),
        };
      }}
      summary={(body) => (
        <dl className="grid gap-2 wrap-anywhere">
          <div>
            <dt>Kategori dan nominal</dt>
            <dd className="m-0">
              {expenseCategories[expenseCategory(body.category)]} ·{' '}
              {moneyText(String(body.amount))}
            </dd>
          </div>
          <div>
            <dt>Waktu aktual</dt>
            <dd className="m-0">{timeText(String(body.spent_at), 'medium')}</dd>
          </div>
          {typeof body.description === 'string' && (
            <div>
              <dt>Deskripsi</dt>
              <dd className="m-0">{body.description}</dd>
            </div>
          )}
          <div>
            <dt>Bukti privat</dt>
            <dd className="m-0">
              {body.evidence_id ? 'Terlampir' : 'Tidak dilampirkan'}
            </dd>
          </div>
        </dl>
      )}
      sendCommand={async (body, key) => {
        receipt.current = await client.create(
          body,
          key,
          identity.csrf,
          identity.id,
        );
      }}
      errorMessage={expenseFailure}
      isDefinitive={definitiveExpenseFailure}
      onClose={onClose}
      onStale={onClose}
      onDone={() => {
        if (receipt.current) onDone(receipt.current);
      }}
    >
      <SelectField label="Kategori" name="category" defaultValue="" required>
        <option value="">Pilih kategori</option>
        {categoryOptions}
      </SelectField>
      <TextField
        label="Nominal (rupiah)"
        name="amount"
        inputMode="numeric"
        pattern="[1-9][0-9]*"
        maxLength={19}
        required
      />
      <TextField
        label="Waktu pengeluaran (WIB)"
        name="spent_at"
        type="datetime-local"
        step={1}
        required
      />
      <TextField label="Deskripsi" name="description" maxLength={2500} />
      <EvidenceUpload
        optional
        name="evidence_id"
        label="Bukti pengeluaran"
        csrf={identity.csrf}
        disabled={disabled}
        onBusy={setUploading}
      />
    </OperationalCommand>
  );
}
function Expenses({
  identity,
  disabled,
}: {
  identity: AdminIdentity;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false),
    [receipt, setReceipt] = useState<Expense | null>(null),
    [filterError, setFilterError] = useState('');
  const [filters, setFilters] = useState(''),
    [cursors, setCursors] = useState<(string | null)[]>([null]),
    [revision, refresh] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data: Page | null;
  } | null>(null);
  const after = cursors.at(-1) ?? null;
  const key = JSON.stringify([filters, after, revision]);
  useEffect(() => {
    const a = new AbortController(),
      q = new URLSearchParams(filters);
    if (after) q.set('after', after);
    client
      .list(q, a.signal)
      .then((data) => {
        if (!a.signal.aborted) setResult({ key, data });
      })
      .catch(() => {
        if (!a.signal.aborted) setResult({ key, data: null });
      });
    return () => a.abort();
  }, [filters, after, key]);
  const current = result?.key === key ? result : null;
  const reload = () => {
    setCursors([null]);
    refresh((n) => n + 1);
  };
  return (
    <>
      {receipt && (
        <section aria-label="Pengeluaran tersimpan" className="my-5">
          <Feedback kind="notice">Pengeluaran berhasil dicatat.</Feedback>
          <ExpenseCard expense={receipt} disabled={disabled} />
        </section>
      )}
      {!open ? (
        <Button
          disabled={disabled}
          onClick={() => {
            setReceipt(null);
            setOpen(true);
          }}
        >
          Tambah pengeluaran
        </Button>
      ) : (
        <ExpenseForm
          identity={identity}
          disabled={disabled}
          onClose={() => {
            setOpen(false);
            reload();
          }}
          onDone={(entry) => {
            setReceipt(entry);
            setOpen(false);
            reload();
          }}
        />
      )}
      <section aria-label="Riwayat pengeluaran" className="my-6">
        <h2>Riwayat pengeluaran</h2>
        <details className="admin-filter-disclosure admin-filter-controls">
          <summary className="admin-filter-toggle">
            <AdminIcon name="filter" />
            Filter
          </summary>
          <form
            className="admin-filter-panel"
            aria-label="Filter pengeluaran"
            onSubmit={(e) => {
              e.preventDefault();
              try {
                const data = new FormData(e.currentTarget),
                  q = new URLSearchParams();
                const category = String(data.get('category') ?? ''),
                  start = String(data.get('start') ?? ''),
                  last = String(data.get('last') ?? '');
                if (category) q.set('category', expenseCategory(category));
                if (start || last) {
                  const p = usagePeriod({
                    mode: 'range',
                    start,
                    last,
                    quantity: '1',
                  });
                  q.set('start', p.start);
                  q.set('end', p.end);
                }
                setFilterError('');
                setFilters(q.toString());
                reload();
              } catch {
                setFilterError(
                  'Isi tanggal awal dan akhir yang valid, dengan tanggal akhir pada atau setelah tanggal awal.',
                );
              }
            }}
            onReset={() => {
              setFilterError('');
              setFilters('');
              reload();
            }}
          >
            <fieldset
              disabled={disabled || open}
              className="m-0 min-w-0 border-0 p-0"
            >
              <div className="grid gap-x-4 md:grid-cols-3">
                <SelectField label="Kategori" name="category">
                  <option value="">Semua kategori</option>
                  {categoryOptions}
                </SelectField>
                <TextField
                  label="Dari tanggal (WIB)"
                  name="start"
                  type="date"
                />
                <TextField
                  label="Sampai tanggal (WIB)"
                  name="last"
                  type="date"
                />
              </div>
              <div className="flex flex-wrap gap-3">
                <Button type="submit" className="admin-compact-action">
                  Terapkan filter
                </Button>
                <Button
                  type="reset"
                  variant="secondary"
                  className="admin-compact-action"
                >
                  Reset filter
                </Button>
              </div>
            </fieldset>
          </form>
        </details>
        {filterError && <Feedback kind="error">{filterError}</Feedback>}
        {!current ? (
          <Feedback kind="loading">Memuat pengeluaran…</Feedback>
        ) : !current.data ? (
          <Feedback kind="error">
            Riwayat belum dapat dimuat.{' '}
            <Button
              variant="secondary"
              disabled={disabled || open}
              onClick={reload}
            >
              Coba lagi
            </Button>
          </Feedback>
        ) : (
          <>
            {!current.data.items.length && (
              <Feedback kind="empty">
                Belum ada pengeluaran pada hasil ini.
              </Feedback>
            )}
            <AdminRecordTable
              label="Riwayat pengeluaran"
              columns={['Pengeluaran', 'Waktu', 'Jumlah', 'Rincian']}
              rows={current.data.items.map((e) => ({
                key: e.id,
                cells: [
                  <>
                    <h3>{expenseCategories[e.category]}</h3>
                    {e.description && <p>{e.description}</p>}
                  </>,
                  timeText(e.spentAt, 'medium'),
                  <strong className="tabular-nums">
                    {moneyText(e.amount)}
                  </strong>,
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold">
                      Audit dan bukti
                    </summary>
                    <p>Dicatat {timeText(e.recordedAt, 'medium')}</p>
                    <p>Operator {e.actor}</p>
                    {e.evidence ? (
                      <PrivateEvidence
                        key={e.evidence}
                        id={e.evidence}
                        disabled={disabled || open}
                      />
                    ) : (
                      <p>Bukti tidak dilampirkan.</p>
                    )}
                  </details>,
                ],
              }))}
            />
            <AdminPager
              label="Halaman pengeluaran"
              page={cursors.length}
              more={Boolean(current.data.next)}
              disabled={disabled || open}
              onBack={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, current.data!.next])}
            />
          </>
        )}
      </section>
    </>
  );
}
export function ExpensesWorkspace() {
  const { state } = useAdminSession();
  if (state.kind !== 'ready') return null;
  return (
    <Expenses
      key={state.generation}
      identity={state.identity}
      disabled={state.validating}
    />
  );
}
