'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  TextField,
  SelectField,
  CheckboxField,
  Feedback,
} from '../ui/controls';
import { Dialog } from '../ui/dialog';
import { AdminApiError, type AdminIdentity } from '../../lib/api/admin';
import {
  createPaymentAdminClient,
  paymentAdminFailure,
} from '../../lib/api/payment-admin';

const client = createPaymentAdminClient();
export type PaymentCommandContext =
  | { kind: 'RECEIPT'; reservationId: string; code: string }
  | { kind: 'REFUND_REQUEST'; paymentId: string; code: string }
  | {
      kind: 'REFUND_VERIFY';
      paymentId: string;
      refundId: string;
      source: 'MANUAL' | 'MIDTRANS';
      code: string;
    }
  | { kind: 'REFUND_CANCEL'; paymentId: string; refundId: string; code: string }
  | { kind: 'REVIEW'; reservationId: string; token: string; code: string };
const titles = {
  RECEIPT: 'Catat penerimaan manual',
  REFUND_REQUEST: 'Catat rencana refund',
  REFUND_VERIFY: 'Verifikasi refund selesai',
  REFUND_CANCEL: 'Batalkan rencana refund manual',
  REVIEW: 'Selesaikan kasus review',
};
const notices = {
  RECEIPT:
    'Catat uang yang benar-benar diterima. Pencatatan tidak boleh menjadi pengganti bukti atau pemeriksaan stok.',
  REFUND_REQUEST:
    'Ini hanya mencatat persetujuan dan rencana refund, tidak mengirim uang. Saldo baru berkurang setelah penyelesaian refund diverifikasi.',
  REFUND_VERIFY:
    'Refund manual memerlukan bukti transfer selesai. Untuk provider, server memeriksa konfirmasi bank; respons permintaan saja belum cukup.',
  REFUND_CANCEL:
    'Hanya untuk rencana refund manual yang belum dicairkan. Ini tidak membalik transfer yang telah selesai.',
  REVIEW:
    'Refund harus terverifikasi penuh. Rebooking selalu memeriksa ulang stok dan perjanjian asli; tidak ada konfirmasi atau alokasi otomatis.',
};
function utc(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new TypeError('Invalid WIB time');
  const d = new Date(value + ':00+07:00');
  if (!Number.isFinite(d.getTime())) throw new TypeError('Invalid WIB time');
  return d.toISOString();
}

export function PaymentCommand({
  context,
  identity,
  disabled,
  onClose,
  onDone,
  onRefresh,
}: {
  context: PaymentCommandContext;
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: (id: string) => void;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [draft, setDraft] = useState<Record<string, unknown> | null>(null),
    [locked, setLocked] = useState(false),
    [proof, setProof] = useState<string | null>(null),
    [file, setFile] = useState<File | null>(null),
    [uploading, setUploading] = useState(false),
    [source, setSource] = useState('MANUAL');
  const attempt = useRef<{ key: string; body: Record<string, unknown> } | null>(
      null,
    ),
    sending = useRef(false),
    unknown = useRef(false),
    alive = useRef(true),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!locked && !draft) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [locked, draft]);
  const provider =
    context.kind === 'REFUND_VERIFY' && context.source === 'MIDTRANS';
  const wantsProof = context.kind !== 'REFUND_CANCEL' && !provider;
  const reason =
    context.kind === 'RECEIPT' ||
    context.kind === 'REFUND_REQUEST' ||
    context.kind === 'REFUND_CANCEL' ||
    context.kind === 'REVIEW';
  const amount =
    context.kind === 'RECEIPT' || context.kind === 'REFUND_REQUEST';
  const actualTime =
    context.kind === 'RECEIPT' ||
    (context.kind === 'REFUND_VERIFY' && !provider);
  function body(form: HTMLFormElement) {
    const f = new FormData(form),
      v = (name: string) => String(f.get(name) ?? '').trim();
    const evidence = {
      ...(v('reference') ? { reference: v('reference') } : {}),
      ...(proof ? { evidence_id: proof } : {}),
    };
    if (context.kind === 'RECEIPT')
      return {
        kind: v('kind'),
        amount: v('amount'),
        method: v('method'),
        received_at: utc(v('time')),
        reason: v('reason'),
        confirmed_received: true,
        ...evidence,
      };
    if (context.kind === 'REFUND_REQUEST')
      return {
        source,
        amount: v('amount'),
        reason: v('reason'),
        approved: true,
        ...evidence,
        ...(source === 'MANUAL'
          ? { method: v('method') }
          : { provider_refund_id: v('provider_refund_id') }),
      };
    if (context.kind === 'REFUND_VERIFY')
      return provider
        ? {}
        : {
            confirmed_refunded: true,
            refunded_at: utc(v('time')),
            ...evidence,
          };
    if (context.kind === 'REFUND_CANCEL')
      return { confirmed_not_disbursed: true, reason: v('reason') };
    return {
      action: v('action'),
      expected_token: context.token,
      reason: v('reason'),
      approved: true,
      policy_reference: v('policy_reference'),
      ...evidence,
    };
  }
  function path(): `/api/admin/${string}` {
    if (context.kind === 'RECEIPT')
      return `/api/admin/reservations/${context.reservationId}/manual-payments`;
    if (context.kind === 'REVIEW')
      return `/api/admin/payment-review-cases/${context.reservationId}/resolve`;
    if (context.kind === 'REFUND_REQUEST')
      return `/api/admin/payments/${context.paymentId}/refunds`;
    return `/api/admin/payments/${context.paymentId}/refunds/${context.refundId}/${context.kind === 'REFUND_VERIFY' ? 'verify' : 'cancel'}`;
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled || sending.current || locked || uploading) return;
    if (file && !proof) {
      setMessage(
        'Unggah bukti yang dipilih terlebih dahulu, atau hapus pilihan file.',
      );
      return;
    }
    try {
      setDraft(body(e.currentTarget));
    } catch {
      setMessage('Periksa waktu WIB dan isian formulir.');
    }
  }
  async function send() {
    if (sending.current || disabled) return;
    if (!attempt.current) {
      if (!draft) return;
      attempt.current = { key: crypto.randomUUID(), body: draft };
    }
    const command = attempt.current;
    setDraft(null);
    setLocked(true);
    sending.current = true;
    setBusy(true);
    setMessage('Mengirim perintah yang diaudit…');
    try {
      const result = await client.command(
        path(),
        command.body,
        identity.csrf,
        command.key,
      );
      if (alive.current) onDone(result.id);
    } catch (error) {
      if (!alive.current) return;
      setMessage(paymentAdminFailure(error));
      const safe =
        error instanceof AdminApiError &&
        (error.status === 400 ||
          [
            'REVIEW_CASE_CHANGED',
            'REFUND_LIMIT_EXCEEDED',
            'VERIFIED_FULL_REFUND_REQUIRED',
            'INITIAL_PAYMENT_REQUIRED',
            'INVENTORY_NOT_AVAILABLE',
            'REFUND_PENDING',
            'REBOOK_NOT_ELIGIBLE',
            'VERIFIED_RECEIPT_REQUIRED',
            'PROVIDER_REFUND_UNSUPPORTED',
            'PROVIDER_REFUND_MISMATCH',
            'MANUAL_RECEIPT_ALREADY_RECORDED',
            'REFUND_ALREADY_RECORDED',
            'REFUND_PROOF_ALREADY_RECORDED',
            'REFUND_ATTEMPT_CLOSED',
            'VERIFIED_REFUND_IMMUTABLE',
          ].includes(error.code));
      if (safe && !unknown.current) {
        attempt.current = null;
        setLocked(false);
      } else unknown.current = true;
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function upload() {
    if (!file || disabled || uploading) return;
    setUploading(true);
    setMessage('Mengunggah bukti privat…');
    try {
      const id = await client.upload(file, identity.csrf);
      if (alive.current) {
        setProof(id);
        setMessage('Bukti tersimpan dan siap dilampirkan.');
      }
    } catch (error) {
      if (alive.current) setMessage(paymentAdminFailure(error));
    } finally {
      if (alive.current) setUploading(false);
    }
  }
  return (
    <section
      className="mt-6 rounded-card border border-solid border-border bg-surface p-5 md:p-7"
      aria-labelledby="payment-command-title"
    >
      <h2
        id="payment-command-title"
        ref={heading}
        tabIndex={-1}
        className="mt-0"
      >
        {titles[context.kind]}
      </h2>
      <p className="text-sm">
        Booking <strong className="break-all">{context.code}</strong>
      </p>
      <Feedback kind="notice">{notices[context.kind]}</Feedback>
      <form
        onSubmit={submit}
        aria-label={titles[context.kind]}
        className="mt-5"
      >
        <fieldset
          disabled={disabled || busy || locked || uploading}
          className="min-w-0 space-y-4 border-0 p-0"
        >
          {context.kind === 'RECEIPT' && (
            <SelectField label="Jenis penerimaan" name="kind">
              <option value="DP">DP</option>
              <option value="FULL">Pembayaran penuh</option>
              <option value="FINAL">Pelunasan</option>
            </SelectField>
          )}
          {context.kind === 'REFUND_REQUEST' && (
            <SelectField
              label="Sumber refund"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="MANUAL">Manual</option>
              <option value="MIDTRANS">Midtrans</option>
            </SelectField>
          )}
          {context.kind === 'REVIEW' && (
            <>
              <SelectField label="Keputusan kasus" name="action">
                <option value="REFUND">
                  Selesai melalui refund terverifikasi penuh
                </option>
                <option value="REBOOK">Rebooking perjanjian asli</option>
              </SelectField>
              <TextField
                label="Rujukan kebijakan atau persetujuan"
                name="policy_reference"
                required
                maxLength={200}
              />
            </>
          )}
          {amount && (
            <TextField
              label="Nominal rupiah"
              name="amount"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              required
              maxLength={19}
              hint="Bilangan rupiah utuh tanpa titik, koma atau tanda minus."
            />
          )}
          {(context.kind === 'RECEIPT' ||
            (context.kind === 'REFUND_REQUEST' && source === 'MANUAL')) && (
            <TextField
              label="Metode manual"
              name="method"
              required
              maxLength={40}
              placeholder="Contoh: transfer bank"
            />
          )}
          {context.kind === 'REFUND_REQUEST' && source === 'MIDTRANS' && (
            <TextField
              label="ID refund dari Midtrans"
              name="provider_refund_id"
              required
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              maxLength={19}
              hint="Gunakan identitas refund yang sudah dibuat di provider; formulir ini tidak mengirim transfer."
            />
          )}
          {actualTime && (
            <TextField
              label={
                context.kind === 'RECEIPT'
                  ? 'Waktu diterima (WIB)'
                  : 'Waktu refund selesai (WIB)'
              }
              name="time"
              type="datetime-local"
              required
              defaultValue={new Date(Date.now() + 7 * 3600000)
                .toISOString()
                .slice(0, 16)}
            />
          )}
          {reason && (
            <TextField
              label="Alasan pencatatan"
              name="reason"
              required
              maxLength={500}
            />
          )}
          {wantsProof && (
            <>
              <TextField
                label={
                  context.kind === 'REFUND_REQUEST' && source === 'MIDTRANS'
                    ? 'Refund key merchant'
                    : 'Referensi bukti'
                }
                name="reference"
                required={
                  !proof ||
                  (context.kind === 'REFUND_REQUEST' && source === 'MIDTRANS')
                }
                maxLength={200}
                hint="Referensi wajib jika tidak melampirkan bukti. Referensi permintaan refund berbeda dari bukti transfer selesai."
              />
              <label className="block text-sm">
                Lampiran bukti privat (opsional)
                <input
                  aria-label="Lampiran bukti privat"
                  className="mt-2 block w-full min-w-0"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setProof(null);
                  }}
                />
              </label>
              <p className="text-xs text-text-muted">
                JPEG, PNG atau WebP, maksimal 5 MiB. Bukti disimpan privat.
              </p>
              {file && (
                <Button
                  variant="secondary"
                  onClick={() => void upload()}
                  disabled={!!proof}
                  pending={uploading}
                >
                  Unggah bukti
                </Button>
              )}
              {proof && (
                <p className="text-sm text-success">Bukti siap dilampirkan.</p>
              )}
            </>
          )}
          <CheckboxField
            name="attested"
            required
            label={
              context.kind === 'RECEIPT'
                ? 'Saya memastikan uang ini benar-benar sudah diterima'
                : context.kind === 'REFUND_CANCEL'
                  ? 'Saya memastikan refund belum dicairkan'
                  : context.kind === 'REFUND_VERIFY' && !provider
                    ? 'Saya memastikan transfer refund benar-benar selesai'
                    : 'Saya menyetujui pemeriksaan atau keputusan ini secara eksplisit'
            }
          />
          <Button type="submit">Tinjau perintah</Button>
        </fieldset>
      </form>
      {message && (
        <div className="my-4" role="status">
          <Feedback kind="notice">{message}</Feedback>
        </div>
      )}
      {locked && (
        <div className="flex flex-wrap gap-3">
          <Button
            pending={busy}
            disabled={disabled}
            onClick={() => void send()}
          >
            Coba ulang perintah yang sama
          </Button>
          <Button
            variant="secondary"
            disabled={busy || disabled}
            onClick={onRefresh}
          >
            Periksa catatan tanpa mengulang
          </Button>
          <p className="text-sm text-warning">
            Identitas perintah tetap dipertahankan. Jangan membuat catatan
            pengganti saat hasilnya belum pasti.
          </p>
        </div>
      )}
      <div className="mt-4">
        <Button
          variant="secondary"
          disabled={locked || busy || uploading}
          onClick={onClose}
        >
          Tutup formulir
        </Button>
      </div>
      <Dialog
        open={!!draft}
        title="Konfirmasi pencatatan"
        description="Periksa booking dan nilai sebelum mengirim. Hanya server yang menetapkan hasil; tidak ada transfer otomatis dari formulir ini."
        onDismiss={() => setDraft(null)}
      >
        <p className="break-all">Booking: {context.code}</p>
        {draft?.amount !== undefined && (
          <p>Nominal: Rp {String(draft.amount)}</p>
        )}
        <p>{titles[context.kind]}</p>
        <div className="flex flex-wrap gap-3">
          <Button disabled={disabled} onClick={() => void send()}>
            Konfirmasi dan kirim
          </Button>
          <Button variant="secondary" onClick={() => setDraft(null)}>
            Kembali periksa
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
