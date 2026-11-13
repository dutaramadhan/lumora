'use client';
import { useState } from 'react';
import { OperationalCommand } from './operational-command';
import { EvidenceUpload } from './private-evidence';
import { CheckboxField, SelectField, TextField } from '../ui/controls';
import { moneyText, timeText } from './reservation-display';
import type { AdminIdentity } from '../../lib/api/admin';
import { wibInstant } from '../../lib/api/fulfillment-admin';
import {
  createReturnsClient,
  definitiveReturnsFailure,
  returnsFailure,
  type ReturnAction,
  type ReturnDetail,
  type ReturnUnit,
  type Settlement,
} from '../../lib/api/returns-admin';

const client = createReturnsClient();
export const returnLabels: Record<ReturnAction, string> = {
  complete: 'Tandai reservasi selesai',
  receive: 'Catat unit kembali',
  inspect: 'Catat inspeksi',
  'review-damage': 'Tetapkan biaya final',
  'close-repair': 'Tutup perbaikan',
  settle: 'Selesaikan deposit',
  'damage-receipts': 'Catat pembayaran kerusakan',
};
export const conditionLabels = {
  GOOD: 'Baik',
  MINOR_DAMAGE: 'Rusak ringan',
  DAMAGED: 'Rusak',
};

function money(value: string, positive = false) {
  if (
    !/^(0|[1-9]\d{0,18})$/.test(value) ||
    BigInt(value) > 9223372036854775807n ||
    (positive && value === '0')
  )
    throw new Error('Isi nominal rupiah bulat yang valid.');
  return value;
}
function required(data: FormData, name: string, label: string) {
  const value = String(data.get(name) ?? '').trim();
  if (!value) throw new Error(label + ' wajib diisi.');
  return value;
}

export function ReturnCommandForm({
  action,
  unit,
  detail,
  deposit,
  identity,
  disabled,
  onClose,
  onDone,
  onStale,
}: {
  action: ReturnAction;
  unit: ReturnUnit | null;
  detail: ReturnDetail;
  deposit: Settlement;
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: () => void;
  onStale: () => void;
}) {
  const [condition, setCondition] =
    useState<keyof typeof conditionLabels>('GOOD');
  const [useDeposit, setUse] = useState(false),
    [refund, setRefund] = useState(false);
  const [uploads, setUploads] = useState<string[]>([]);
  const id = detail.reservation.id;
  const damaged = detail.units.flatMap((u) => (u.damage ? [u.damage] : []));
  const reviewedTotal =
    damaged.length && damaged.every((d) => d.review)
      ? String(damaged.reduce((sum, d) => sum + BigInt(d.review!.final), 0n))
      : null;
  const proof = (name: string, label: string) => (
    <EvidenceUpload
      name={name}
      label={label}
      csrf={identity.csrf}
      disabled={disabled}
      onBusy={(busy) =>
        setUploads((current) =>
          busy ? [...current, name] : current.filter((n) => n !== name),
        )
      }
    />
  );
  function movementFields(prefix: string, label: string, method: boolean) {
    return (
      <fieldset className="my-5 min-w-0 rounded-card border border-solid border-border p-4">
        <legend>{label}</legend>
        <TextField
          label={'Nominal ' + label.toLowerCase() + ' (rupiah)'}
          name={prefix + '_amount'}
          inputMode="numeric"
          pattern="[1-9][0-9]*"
          maxLength={19}
          required
        />
        {method && (
          <TextField
            label={'Metode ' + label.toLowerCase()}
            name={prefix + '_method'}
            maxLength={40}
            required
          />
        )}
        <TextField
          label={'Referensi ' + label.toLowerCase()}
          name={prefix + '_reference'}
          maxLength={200}
          required
        />
        <TextField
          label={'Waktu ' + label.toLowerCase() + ' (WIB)'}
          type="datetime-local"
          step={1}
          name={prefix + '_time'}
          required
        />
        {proof(prefix + '_evidence', 'Bukti ' + label.toLowerCase())}
      </fieldset>
    );
  }
  function prepare(form: HTMLFormElement) {
    const data = new FormData(form);
    const get = (name: string, label: string) => required(data, name, label);
    const version = detail.reservation.version;
    const why = () => get('reason', 'Alasan');
    const at = () => wibInstant(get('time', 'Waktu aktual'));
    const evidence = (name = 'evidence') => get(name, 'Bukti privat');
    const confirmed = (name: string) => {
      if (data.get(name) !== 'on')
        throw new Error('Konfirmasi pencatatan diperlukan.');
      return true;
    };
    const movement = (prefix: string, method: boolean) => ({
      amount: money(get(prefix + '_amount', 'Nominal'), true),
      ...(method ? { method: get(prefix + '_method', 'Metode') } : {}),
      reference: get(prefix + '_reference', 'Referensi'),
      evidence_id: evidence(prefix + '_evidence'),
      occurred_at: wibInstant(get(prefix + '_time', 'Waktu aktual')),
    });
    switch (action) {
      case 'complete':
        return { version, confirmed_complete: confirmed('complete') };
      case 'receive':
        return {
          version,
          evidence_id: evidence(),
          receiver: get('receiver', 'Penerima'),
          reason: why(),
          occurred_at: at(),
        };
      case 'inspect':
        return {
          version,
          evidence_id: evidence(),
          notes: get('notes', 'Catatan inspeksi'),
          condition,
          occurred_at: at(),
          ...(condition !== 'GOOD'
            ? {
                damage: {
                  description: get('description', 'Uraian kerusakan'),
                  estimated_cost: money(get('estimate', 'Estimasi')),
                },
              }
            : {}),
        };
      case 'review-damage':
        return {
          version,
          evidence_id: evidence(),
          reason: why(),
          final_cost: money(get('final', 'Biaya final')),
          confirmed_assessment: confirmed('assessment'),
        };
      case 'close-repair':
        return {
          version,
          evidence_id: evidence(),
          reason: why(),
          occurred_at: at(),
          confirmed_serviceable: confirmed('serviceable'),
        };
      case 'damage-receipts': {
        const receipt = movement('damage', true);
        if (
          deposit.outstanding === null ||
          BigInt(receipt.amount) > BigInt(deposit.outstanding)
        )
          throw new Error('Nominal melebihi sisa biaya kerusakan.');
        return {
          ledger_version: deposit.ledger.version,
          ...receipt,
          reason: why(),
          confirmed_received: confirmed('received'),
        };
      }
      case 'settle': {
        const used = useDeposit ? movement('used', false) : null,
          refunded = refund ? movement('refund', true) : null;
        const assessment = deposit.assessment;
        const amount =
          assessment?.amount ??
          reviewedTotal ??
          money(get('amount', 'Biaya kerusakan'));
        if (assessment && !used && !refunded)
          throw new Error('Pilih penggunaan atau pengembalian deposit.');
        if (
          BigInt(used?.amount ?? 0) + BigInt(refunded?.amount ?? 0) >
          BigInt(deposit.ledger.held)
        )
          throw new Error(
            'Jumlah penggunaan dan pengembalian melebihi deposit dipegang.',
          );
        if (BigInt(used?.amount ?? 0) > BigInt(deposit.outstanding ?? amount))
          throw new Error('Penggunaan deposit melebihi sisa biaya kerusakan.');
        return {
          ledger_version: deposit.ledger.version,
          damage_amount: amount,
          assessment_reference:
            assessment?.reference ??
            get('assessment_reference', 'Referensi penilaian'),
          policy_reference:
            assessment?.policy ?? get('policy_reference', 'Rujukan kebijakan'),
          assessment_evidence_id: assessment?.evidence ?? evidence(),
          confirmed_assessment: confirmed('assessment'),
          reason: why(),
          ...(used ? { used } : {}),
          ...(refunded
            ? { refunded, confirmed_refunded: confirmed('refunded') }
            : {}),
        };
      }
    }
  }
  const title = returnLabels[action] + (unit ? ' · ' + unit.code : '');
  return (
    <OperationalCommand
      title={title}
      disabled={disabled || uploads.length > 0}
      prepare={prepare}
      sendCommand={(body, key) =>
        client.command(id, action, unit?.id ?? null, body, key, identity.csrf)
      }
      errorMessage={returnsFailure}
      isDefinitive={definitiveReturnsFailure}
      onClose={onClose}
      onDone={onDone}
      onStale={onStale}
      summary={(body) => (
        <div className="wrap-anywhere">
          <p>
            {detail.reservation.code}
            {unit ? ' · ' + unit.code : ''}
          </p>
          {typeof body.occurred_at === 'string' && (
            <p>Waktu aktual {timeText(body.occurred_at, 'medium')}</p>
          )}
          {typeof body.receiver === 'string' && <p>Penerima {body.receiver}</p>}
          {typeof body.condition === 'string' && (
            <p>
              Kondisi{' '}
              {conditionLabels[body.condition as keyof typeof conditionLabels]}
            </p>
          )}
          {(['damage_amount', 'final_cost', 'amount'] as const).map((k) =>
            typeof body[k] === 'string' ? (
              <p key={k}>Nominal {moneyText(body[k])}</p>
            ) : null,
          )}
          {body.used != null && (
            <p>
              Deposit digunakan{' '}
              {moneyText((body.used as { amount: string }).amount)}
            </p>
          )}
          {body.refunded != null && (
            <p>
              Deposit sudah dikembalikan{' '}
              {moneyText((body.refunded as { amount: string }).amount)}
            </p>
          )}
          {action === 'complete' ? (
            <p>
              Reservasi akan ditandai selesai. Perbaikan, tagihan, dan deposit
              tetap ditangani melalui alurnya masing-masing.
            </p>
          ) : (
            <p>{String(body.reason ?? body.notes)}</p>
          )}
        </div>
      )}
    >
      {action === 'receive' && (
        <TextField
          label="Penerima unit"
          name="receiver"
          maxLength={150}
          required
        />
      )}
      {action === 'inspect' && (
        <>
          <SelectField
            label="Kondisi hasil inspeksi"
            name="condition"
            value={condition}
            onChange={(e) =>
              setCondition(e.target.value as keyof typeof conditionLabels)
            }
          >
            {Object.entries(conditionLabels).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Catatan inspeksi"
            name="notes"
            maxLength={2500}
            required
          />
          {condition !== 'GOOD' && (
            <>
              <TextField
                label="Uraian kerusakan"
                name="description"
                maxLength={2500}
                required
              />
              <TextField
                label="Estimasi biaya (rupiah)"
                name="estimate"
                inputMode="numeric"
                maxLength={19}
                required
              />
            </>
          )}
        </>
      )}
      {action === 'review-damage' && (
        <>
          <TextField
            label="Biaya final (rupiah)"
            name="final"
            inputMode="numeric"
            maxLength={19}
            required
          />
          <CheckboxField
            name="assessment"
            label="Saya mengonfirmasi biaya final yang disepakati"
            required
          />
        </>
      )}
      {action === 'close-repair' && (
        <CheckboxField
          name="serviceable"
          label="Perbaikan selesai dan unit telah diperiksa layak pakai"
          required
        />
      )}
      {unit && action !== 'review-damage' && (
        <TextField
          label="Waktu aktual (WIB)"
          name="time"
          type="datetime-local"
          step={1}
          required
        />
      )}
      {unit && proof('evidence', 'Bukti privat')}
      {action === 'settle' && (
        <>
          <p className="font-semibold">
            Deposit dipegang {moneyText(deposit.ledger.held)}
          </p>
          {deposit.assessment ? (
            <p>
              Penilaian tercatat {moneyText(deposit.assessment.amount)} ·{' '}
              {deposit.assessment.reference}
            </p>
          ) : (
            <>
              {reviewedTotal !== null ? (
                <p>Total biaya final unit {moneyText(reviewedTotal)}</p>
              ) : (
                <TextField
                  label="Biaya kerusakan disepakati (rupiah)"
                  name="amount"
                  inputMode="numeric"
                  maxLength={19}
                  required
                />
              )}
              <TextField
                label="Referensi penilaian"
                name="assessment_reference"
                maxLength={200}
                required
              />
              <TextField
                label="Rujukan kebijakan"
                name="policy_reference"
                maxLength={500}
                required
              />
              {proof('evidence', 'Bukti penilaian')}
            </>
          )}
          <CheckboxField
            label="Saya mengonfirmasi penilaian biaya kerusakan"
            name="assessment"
            required
          />
          <CheckboxField
            label="Gunakan sebagian deposit untuk biaya kerusakan"
            checked={useDeposit}
            onChange={(e) => setUse(e.target.checked)}
          />
          {useDeposit && movementFields('used', 'Penggunaan deposit', false)}
          <CheckboxField
            label="Catat uang deposit yang sudah dikembalikan"
            checked={refund}
            onChange={(e) => setRefund(e.target.checked)}
          />
          {refund && (
            <>
              {movementFields('refund', 'Pengembalian deposit', true)}
              <CheckboxField
                label="Saya sudah mengembalikan uang sesuai nominal tersebut"
                name="refunded"
                required
              />
            </>
          )}
        </>
      )}
      {action === 'damage-receipts' && (
        <>
          {movementFields('damage', 'Pembayaran kerusakan', true)}
          <CheckboxField
            label="Saya sudah menerima pembayaran kerusakan tersebut"
            name="received"
            required
          />
        </>
      )}
      {action === 'complete' && (
        <CheckboxField
          label="Saya mengonfirmasi reservasi selesai setelah semua unit kembali dan diinspeksi"
          name="complete"
          required
        />
      )}
      {action !== 'inspect' && action !== 'complete' && (
        <TextField
          label="Alasan pencatatan"
          name="reason"
          maxLength={500}
          required
        />
      )}
    </OperationalCommand>
  );
}
