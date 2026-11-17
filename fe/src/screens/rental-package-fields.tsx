'use client';

import { useId, useState } from 'react';
import { Button, SelectField, TextField } from '../components/ui/controls';
import {
  positiveRupiah,
  type PackageContent,
} from '../lib/api/rental-packages';

export interface PackageForm {
  purpose: PackageContent['purpose'];
  name: string;
  description: string;
  dailyPrice: string;
}

export function packageForm(value?: PackageContent | null): PackageForm {
  return {
    purpose: value?.purpose ?? 'SYNTHETIC',
    name: value?.name ?? '',
    description:
      value?.description ??
      value?.items
        .map(({ name, quantity }) => `${quantity} × ${name}`)
        .join('\n')
        .slice(0, 2000) ??
      '',
    dailyPrice: value?.rates.find(({ days }) => days === 1)?.amount ?? '',
  };
}

export function RentalPackageFields({
  form,
  onChange,
  onSave,
  disabled,
  pending,
  dirty,
  saveBlocked,
}: {
  form: PackageForm;
  onChange: (next: PackageForm) => void;
  onSave: (content: PackageContent) => void;
  disabled: boolean;
  pending: boolean;
  dirty: boolean;
  saveBlocked: boolean;
}) {
  const descriptionId = useId();
  const [submitted, setSubmitted] = useState(false);
  const invalidPrice = !!form.dailyPrice && !positiveRupiah(form.dailyPrice);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || saveBlocked || !dirty) return;
        setSubmitted(true);
        if (invalidPrice) return;
        onSave({
          purpose: form.purpose,
          name: form.name.trim() || null,
          description: form.description.trim(),
          items: [],
          rates: form.dailyPrice ? [{ days: 1, amount: form.dailyPrice }] : [],
        });
      }}
    >
      <fieldset
        className="m-0 min-w-0 border-0 p-0"
        disabled={disabled || pending}
      >
        <div className="grid gap-x-4 sm:grid-cols-2 [&>div]:my-3">
          <TextField
            label="Nama paket"
            value={form.name}
            maxLength={120}
            onChange={(event) =>
              onChange({ ...form, name: event.target.value })
            }
          />
          <TextField
            label="Tarif harian per unit (Rp)"
            inputMode="numeric"
            maxLength={19}
            value={form.dailyPrice}
            error={
              submitted && invalidPrice ? 'Masukkan rupiah bulat positif.' : ''
            }
            onChange={(event) =>
              onChange({ ...form, dailyPrice: event.target.value })
            }
          />
        </div>
        <label htmlFor={descriptionId} className="block font-semibold">
          Deskripsi paket
        </label>
        <textarea
          id={descriptionId}
          rows={4}
          maxLength={2000}
          value={form.description}
          className="mt-2 w-full rounded-control border border-control-border bg-surface p-3 [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onChange={(event) =>
            onChange({ ...form, description: event.target.value })
          }
        />
        <div className="max-w-xs [&>div]:my-3">
          <SelectField
            label="Tujuan paket"
            value={form.purpose}
            onChange={(event) =>
              onChange({
                ...form,
                purpose:
                  event.target.value === 'PRODUCTION'
                    ? 'PRODUCTION'
                    : 'SYNTHETIC',
              })
            }
          >
            <option value="SYNTHETIC">Pengujian (sintetis)</option>
            <option value="PRODUCTION">Produksi</option>
          </SelectField>
        </div>
      </fieldset>
      <Button
        type="submit"
        disabled={disabled || saveBlocked || !dirty}
        pending={pending}
        pendingLabel="Menyimpan draft paket…"
      >
        Simpan draft paket
      </Button>
    </form>
  );
}
