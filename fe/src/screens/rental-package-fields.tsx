'use client';

import { useId, useRef, useState } from 'react';
import {
  Button,
  Feedback,
  SelectField,
  TextField,
} from '../components/ui/controls';
import {
  positiveRupiah,
  type PackageContent,
} from '../lib/api/rental-packages';

export interface PackageForm {
  purpose: PackageContent['purpose'];
  name: string;
  items: { name: string; quantity: string }[];
  rates: { days: string; amount: string }[];
}

export function packageForm(value?: PackageContent | null): PackageForm {
  return {
    purpose: value?.purpose ?? 'SYNTHETIC',
    name: value?.name ?? '',
    items:
      value?.items.map(({ name, quantity }) => ({
        name,
        quantity: String(quantity),
      })) ?? [],
    rates:
      value?.rates.map(({ days, amount }) => ({
        days: String(days),
        amount,
      })) ?? [],
  };
}

function inRange(value: string, max: number) {
  return /^[1-9][0-9]{0,2}$/.test(value) && Number(value) <= max;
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
  const id = useId();
  const addItem = useRef<HTMLButtonElement>(null);
  const addRate = useRef<HTMLButtonElement>(null);
  const [submitted, setSubmitted] = useState(false);
  const days = new Map<string, number>();
  for (const rate of form.rates)
    days.set(rate.days, (days.get(rate.days) ?? 0) + 1);
  const itemErrors = form.items.map((item) => ({
    name: item.name.trim() ? '' : 'Isi nama kelengkapan atau hapus baris.',
    quantity: inRange(item.quantity, 100)
      ? ''
      : 'Isi jumlah bulat antara 1 dan 100.',
  }));
  const rateErrors = form.rates.map((rate) => ({
    days: !inRange(rate.days, 366)
      ? 'Isi durasi bulat antara 1 dan 366 hari.'
      : (days.get(rate.days) ?? 0) > 1
        ? 'Durasi yang sama hanya boleh diisi sekali.'
        : '',
    amount: positiveRupiah(rate.amount)
      ? ''
      : 'Isi rupiah bulat positif hingga 9223372036854775807.',
  }));
  const invalid = [...itemErrors, ...rateErrors].some((entry) =>
    Object.values(entry).some(Boolean),
  );
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || saveBlocked || !dirty) return;
        if (invalid) {
          setSubmitted(true);
          const target = event.currentTarget;
          requestAnimationFrame(() =>
            target.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
          );
          return;
        }
        setSubmitted(false);
        onSave({
          purpose: form.purpose,
          name: form.name.trim() || null,
          items: form.items.map(({ name, quantity }) => ({
            name: name.trim(),
            quantity: Number(quantity),
          })),
          rates: form.rates.map(({ days, amount }) => ({
            days: Number(days),
            amount,
          })),
        });
      }}
    >
      <fieldset
        className="min-w-0 border-0 p-0 space-y-6"
        disabled={disabled || pending}
      >
        <div className="grid min-w-0 gap-x-5 sm:grid-cols-2">
          <TextField
            label="Nama paket"
            value={form.name}
            maxLength={120}
            onChange={(event) =>
              onChange({ ...form, name: event.target.value })
            }
          />
          <SelectField
            label="Tujuan paket"
            hint="Paket sintetis hanya untuk pengujian dan tidak tampil ke pelanggan."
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
            <option value="SYNTHETIC">Sintetis</option>
            <option value="PRODUCTION">Produksi</option>
          </SelectField>
        </div>
        <fieldset className="min-w-0 rounded-control border border-border px-4 pb-4">
          <legend className="px-2 font-semibold">Isi paket</legend>
          <p className="text-sm text-text-muted">
            Tulis kelengkapan untuk setiap unit sewaan.
          </p>
          {form.items.map((item, index) => (
            <div
              key={index}
              className="grid min-w-0 gap-x-4 border-t border-border pb-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
            >
              <TextField
                id={`${id}-item-${index}`}
                label={`Kelengkapan ${index + 1}`}
                value={item.name}
                maxLength={120}
                error={(submitted && itemErrors[index]?.name) || ''}
                onChange={(event) =>
                  onChange({
                    ...form,
                    items: form.items.map((row, i) =>
                      i === index ? { ...row, name: event.target.value } : row,
                    ),
                  })
                }
              />
              <TextField
                label={`Jumlah kelengkapan ${index + 1}`}
                inputMode="numeric"
                maxLength={3}
                value={item.quantity}
                error={(submitted && itemErrors[index]?.quantity) || ''}
                onChange={(event) =>
                  onChange({
                    ...form,
                    items: form.items.map((row, i) =>
                      i === index
                        ? { ...row, quantity: event.target.value }
                        : row,
                    ),
                  })
                }
              />
              <Button
                variant="secondary"
                className="justify-self-start"
                onClick={() => {
                  onChange({
                    ...form,
                    items: form.items.filter((_, i) => i !== index),
                  });
                  requestAnimationFrame(() => addItem.current?.focus());
                }}
              >
                Hapus kelengkapan {index + 1}
              </Button>
            </div>
          ))}
          <Button
            ref={addItem}
            variant="secondary"
            disabled={form.items.length >= 30}
            onClick={() => {
              onChange({
                ...form,
                items: [...form.items, { name: '', quantity: '' }],
              });
              requestAnimationFrame(() =>
                document
                  .getElementById(`${id}-item-${form.items.length}`)
                  ?.focus(),
              );
            }}
          >
            Tambah kelengkapan
          </Button>
        </fieldset>
        <fieldset className="min-w-0 rounded-control border border-border px-4 pb-4">
          <legend className="px-2 font-semibold">Tarif menurut durasi</legend>
          <p className="text-sm text-text-muted">
            Isi total sewa per unit untuk setiap durasi, dalam rupiah tanpa
            pemisah.
          </p>
          {form.rates.map((rate, index) => (
            <div
              key={index}
              className="grid min-w-0 gap-x-4 border-t border-border pb-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <TextField
                id={`${id}-rate-${index}`}
                label={`Durasi tarif ${index + 1} (hari)`}
                inputMode="numeric"
                maxLength={3}
                value={rate.days}
                error={(submitted && rateErrors[index]?.days) || ''}
                onChange={(event) =>
                  onChange({
                    ...form,
                    rates: form.rates.map((row, i) =>
                      i === index ? { ...row, days: event.target.value } : row,
                    ),
                  })
                }
              />
              <TextField
                label={`Harga tarif ${index + 1} (rupiah)`}
                inputMode="numeric"
                maxLength={19}
                value={rate.amount}
                error={(submitted && rateErrors[index]?.amount) || ''}
                onChange={(event) =>
                  onChange({
                    ...form,
                    rates: form.rates.map((row, i) =>
                      i === index
                        ? { ...row, amount: event.target.value }
                        : row,
                    ),
                  })
                }
              />
              <Button
                variant="secondary"
                className="justify-self-start"
                onClick={() => {
                  onChange({
                    ...form,
                    rates: form.rates.filter((_, i) => i !== index),
                  });
                  requestAnimationFrame(() => addRate.current?.focus());
                }}
              >
                Hapus tarif {index + 1}
              </Button>
            </div>
          ))}
          <Button
            ref={addRate}
            variant="secondary"
            disabled={form.rates.length >= 366}
            onClick={() => {
              onChange({
                ...form,
                rates: [...form.rates, { days: '', amount: '' }],
              });
              requestAnimationFrame(() =>
                document
                  .getElementById(`${id}-rate-${form.rates.length}`)
                  ?.focus(),
              );
            }}
          >
            Tambah tarif
          </Button>
        </fieldset>
        {submitted && invalid && (
          <Feedback kind="error">
            Periksa kelengkapan dan tarif yang ditandai.
          </Feedback>
        )}
      </fieldset>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={disabled || saveBlocked || !dirty}
          pending={pending}
          pendingLabel="Menyimpan draft paket…"
        >
          Simpan draft paket
        </Button>
        {dirty && (
          <span className="text-sm text-text-muted">
            Perubahan belum tersimpan
          </span>
        )}
      </div>
    </form>
  );
}
