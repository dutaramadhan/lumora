'use client';
import Image from 'next/image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAdminSession } from '../components/admin/session';
import { useDirty } from '../components/admin/use-dirty';
import { RentalPackageEditor } from './rental-package-editor';
import {
  Button,
  Feedback,
  TextField,
  SelectField,
  CheckboxField,
} from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import {
  createCatalogAdminClient,
  editorError,
  type Content,
  type Configuration,
  type Product,
  type Settings,
  type Photo,
} from '../lib/api/catalog-admin';
import { AdminApiError } from '../lib/api/admin';
const client = createCatalogAdminClient();
type Run = (work: () => Promise<unknown>) => Promise<boolean>;
function TextArea({
  label,
  value,
  onChange,
  max = 2500,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max?: number;
}) {
  return (
    <label className="grid gap-2 my-5 font-semibold">
      {label}
      <textarea
        className="w-full min-h-32 p-3 bg-surface text-text border border-solid border-control-border rounded-control [font-family:inherit] text-[length:inherit] font-normal resize-y focus-visible:[outline:3px_solid_var(--color-primary)] focus-visible:outline-offset-3"
        maxLength={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
function EditorSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-6 rounded-card border border-solid border-border bg-surface p-5 md:p-7"
    >
      <h2 id={`${id}-title`} className="text-2xl font-medium mt-0 mb-6">
        {title}
      </h2>
      {children}
    </section>
  );
}
function EditorNavigation({
  items,
  label,
}: {
  items: readonly (readonly [string, string])[];
  label: string;
}) {
  return (
    <nav
      aria-label={label}
      className="my-6 flex flex-wrap gap-x-5 gap-y-2 rounded-card bg-surface-soft p-4 text-sm"
    >
      {items.map(([id, text]) => (
        <a
          key={id}
          href={`#${id}`}
          className="inline-flex items-center min-h-11 underline-offset-4"
        >
          {text}
        </a>
      ))}
    </nav>
  );
}
function Confirmation({
  onConfirm,
  children,
  label,
  disabled = false,
  primary = false,
}: {
  onConfirm: () => void;
  children: ReactNode;
  label: string;
  disabled?: boolean;
  primary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        disabled={disabled}
        variant={primary ? 'primary' : 'secondary'}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={label}
        description="Periksa perubahan sebelum melanjutkan."
        onDismiss={() => setOpen(false)}
      >
        {children}
        <div className="flex flex-wrap gap-3 my-4">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Batal
          </Button>
          <Button
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            Konfirmasi
          </Button>
        </div>
      </Dialog>
    </>
  );
}
function ProductForm({
  data,
  csrf,
  run,
  busy,
}: {
  data: Product;
  csrf: string;
  run: Run;
  busy: boolean;
}) {
  const baseline = data.draft?.content ?? {
    name: null,
    description: null,
    specifications: null,
  };
  const [draft, setDraft] = useState<Content>(baseline);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useDirty(dirty);
  const specs = draft.specifications ?? [];
  const savedChanges = !!data.draft && data.draft.id !== data.published?.id;
  const canPublish = savedChanges && !!data.draft?.content.name?.trim();
  return (
    <>
      <EditorNavigation
        label="Bagian editor produk"
        items={[
          ['product-content', 'Informasi produk'],
          ['product-photos', 'Foto'],
          ['product-packages', 'Paket sewa'],
        ]}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => client.saveProduct(data.version, draft, csrf));
        }}
      >
        <fieldset
          className="min-w-0 border-0 p-0 my-4 grid gap-5"
          disabled={busy}
        >
          <legend className="sr-only">Konten produk tunggal</legend>
          <EditorSection id="product-content" title="Informasi produk">
            <p role="status" className="text-sm text-text-muted">
              {data.published
                ? 'Produk tampil ke pelanggan.'
                : 'Produk belum tampil ke pelanggan.'}
              {dirty
                ? ' Ada perubahan yang belum disimpan.'
                : canPublish && ' Perubahan tersimpan dan siap ditampilkan.'}
            </p>
            <TextField
              label="Nama produk"
              maxLength={120}
              value={draft.name ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, name: e.target.value || null })
              }
            />
            <TextArea
              label="Deskripsi"
              max={4000}
              value={draft.description ?? ''}
              onChange={(description) =>
                setDraft({ ...draft, description: description || null })
              }
            />
            <div className="mt-6 border-t border-solid border-border border-x-0 border-b-0 pt-5">
              <h3 className="m-0 text-lg">Spesifikasi (opsional)</h3>
              <div className="divide-y divide-border">
                {specs.map((spec, index) => (
                  <div
                    className="grid min-w-0 gap-x-4 gap-y-3 py-4 [&>div]:my-0 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:grid-rows-[auto_auto] lg:[&>div]:row-span-2 lg:[&>div]:grid-rows-subgrid lg:[&>div]:gap-y-3"
                    key={index}
                  >
                    <TextField
                      label={`Nama spesifikasi ${index + 1}`}
                      placeholder="Contoh: Tinggi"
                      required
                      maxLength={80}
                      value={spec.label}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          specifications: specs.map((s, i) =>
                            i === index ? { ...s, label: e.target.value } : s,
                          ),
                        })
                      }
                    />
                    <TextField
                      label={`Isi spesifikasi ${index + 1}`}
                      placeholder="Contoh: 120 cm"
                      required
                      maxLength={300}
                      value={spec.value}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          specifications: specs.map((s, i) =>
                            i === index ? { ...s, value: e.target.value } : s,
                          ),
                        })
                      }
                    />
                    <Button
                      variant="secondary"
                      aria-label={`Hapus spesifikasi ${index + 1}`}
                      className="justify-self-end sm:col-span-2 lg:col-span-1 lg:col-start-3 lg:row-start-2 lg:self-stretch"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          specifications: specs.filter((_, i) => i !== index),
                        })
                      }
                    >
                      Hapus
                    </Button>
                  </div>
                ))}
              </div>
              <div className="mt-4">
                <Button
                  disabled={specs.length >= 20}
                  variant="secondary"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      specifications: [...specs, { label: '', value: '' }],
                    })
                  }
                >
                  Tambah spesifikasi
                </Button>
              </div>
            </div>
            {savedChanges && !dirty && !canPublish && (
              <p className="text-sm text-text-muted">
                Isi nama produk agar bisa ditampilkan.
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              {dirty && <Button type="submit">Simpan perubahan</Button>}
              {!dirty && canPublish && (
                <Confirmation
                  label="Tampilkan ke pelanggan"
                  primary
                  onConfirm={() =>
                    void run(() =>
                      client.productCommand(
                        'publish',
                        data.version,
                        csrf,
                        data.draft!.id,
                      ),
                    )
                  }
                >
                  <p>Pelanggan akan melihat informasi produk berikut.</p>
                  <div className="whitespace-pre-wrap">
                    {data.draft?.content.name}
                    <p>{data.draft?.content.description}</p>
                    <dl>
                      {data.draft?.content.specifications?.map((spec) => (
                        <div key={spec.label}>
                          <dt>{spec.label}</dt>
                          <dd>{spec.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </Confirmation>
              )}
              {data.published && !dirty && (
                <Confirmation
                  label="Sembunyikan produk"
                  onConfirm={() =>
                    void run(() =>
                      client.productCommand('unpublish', data.version, csrf),
                    )
                  }
                >
                  <p>Produk dan foto tidak lagi terlihat oleh pelanggan.</p>
                </Confirmation>
              )}
            </div>
          </EditorSection>
        </fieldset>
      </form>
    </>
  );
}
const emptyConfig: Configuration = {
  purpose: 'SYNTHETIC',
  min_days: null,
  max_days: null,
  dp_percent: 50,
  deposit_per_unit: null,
  pickup_enabled: false,
  rates: [],
  regions: [],
  terms: { rental: null, deposit: null, cancellation: null, privacy: null },
};
const reasons: Record<string, string> = {
  CONFIGURATION_REQUIRED: 'Konfigurasi belum diisi.',
  MIN_DURATION_REQUIRED: 'Durasi minimum belum diisi.',
  MAX_DURATION_REQUIRED: 'Durasi maksimum belum diisi.',
  DEPOSIT_REQUIRED: 'Deposit belum diisi.',
  FULFILLMENT_REQUIRED: 'Aktifkan pengambilan atau isi wilayah pengiriman.',
  DURATION_RATES_REQUIRED: 'Isi tarif untuk setiap durasi dalam rentang.',
  RENTAL_TERMS_REQUIRED: 'Ketentuan sewa belum diisi.',
  DEPOSIT_TERMS_REQUIRED: 'Ketentuan deposit belum diisi.',
  CANCELLATION_TERMS_REQUIRED: 'Ketentuan pembatalan belum diisi.',
  PRIVACY_TERMS_REQUIRED: 'Kebijakan privasi belum diisi.',
};
function Money({
  label,
  value,
  onChange,
  required = false,
  showHint = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  showHint?: boolean;
}) {
  return (
    <TextField
      label={label}
      required={required}
      inputMode="numeric"
      pattern="0|[1-9][0-9]*"
      maxLength={19}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint={showHint ? 'Rupiah bulat, tanpa titik atau koma.' : ''}
    />
  );
}
function SettingsForm({
  data,
  csrf,
  run,
  busy,
}: {
  data: Settings;
  csrf: string;
  run: Run;
  busy: boolean;
}) {
  const baseline: Configuration = data.draft ?? emptyConfig;
  const [draft, setDraft] = useState<Configuration>(baseline);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useDirty(dirty);
  const set = <K extends keyof Configuration>(
    key: K,
    value: Configuration[K],
  ) => setDraft({ ...draft, [key]: value });
  return (
    <>
      <Feedback kind="notice">
        {data.readiness.commercial_ready
          ? 'Harga dan ketentuan produksi sudah disetujui.'
          : 'Harga dan ketentuan belum tersedia untuk pelanggan.'}{' '}
        Pemesanan pelanggan belum dibuka.
      </Feedback>
      {data.draft_missing.length > 0 && (
        <ul>
          {data.draft_missing.map((code) => (
            <li key={code}>
              {reasons[code] ?? 'Periksa kembali isian pengaturan.'}
            </li>
          ))}
        </ul>
      )}
      <EditorNavigation
        label="Bagian pengaturan bisnis"
        items={[
          ['settings-base', '01 / Dasar sewa'],
          ['settings-deposit', '02 / Deposit & pengambilan'],
          ['settings-rates', '03 / Tarif'],
          ['settings-regions', '04 / Pengiriman'],
          ['settings-terms', '05 / Ketentuan'],
          ['settings-review', '06 / Review & simpan'],
        ]}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const {
            purpose,
            min_days,
            max_days,
            dp_percent,
            deposit_per_unit,
            pickup_enabled,
            rates,
            regions,
            terms,
          } = draft;
          void run(() =>
            client.saveSettings(
              data.version,
              {
                purpose,
                min_days,
                max_days,
                dp_percent,
                deposit_per_unit,
                pickup_enabled,
                rates,
                regions,
                terms,
              },
              csrf,
            ),
          );
        }}
      >
        <fieldset
          className="min-w-0 border-0 p-0 my-4 grid gap-5"
          disabled={busy}
        >
          <legend className="font-semibold px-[0.4rem]">
            Konfigurasi bisnis
          </legend>
          <EditorSection id="settings-base" title="01 / Dasar penyewaan">
            <SelectField
              label="Tujuan konfigurasi"
              value={draft.purpose}
              onChange={(e) =>
                set(
                  'purpose',
                  e.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SYNTHETIC',
                )
              }
            >
              <option value="SYNTHETIC">
                Sintetis — hanya pengujian privat
              </option>
              <option value="PRODUCTION">
                Produksi — nilai nyata, perlu persetujuan Owner
              </option>
            </SelectField>
            <div className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-start">
              {(['min_days', 'max_days'] as const).map((key, i) => (
                <TextField
                  key={key}
                  label={i ? 'Durasi maksimum (hari)' : 'Durasi minimum (hari)'}
                  type="number"
                  min={1}
                  max={366}
                  value={draft[key] ?? ''}
                  onChange={(e) =>
                    set(
                      key,
                      e.target.value === '' ? null : Number(e.target.value),
                    )
                  }
                />
              ))}
              <TextField
                label="Persentase DP"
                type="number"
                min={1}
                max={100}
                required
                value={draft.dp_percent}
                onChange={(e) => set('dp_percent', Number(e.target.value))}
              />
            </div>
          </EditorSection>
          <EditorSection
            id="settings-deposit"
            title="02 / Deposit & pengambilan"
          >
            <Money
              label="Deposit per unit"
              value={draft.deposit_per_unit ?? ''}
              onChange={(value) => set('deposit_per_unit', value || null)}
            />
            <CheckboxField
              label="Pengambilan sendiri tersedia"
              checked={draft.pickup_enabled}
              onChange={(e) => set('pickup_enabled', e.target.checked)}
            />
          </EditorSection>
          <EditorSection
            id="settings-rates"
            title="Tarif per unit menurut durasi"
          >
            <p>
              Isi tarif untuk setiap durasi yang diizinkan. Masukkan rupiah
              bulat tanpa titik atau koma.
            </p>
            <div className="divide-y divide-border">
              {draft.rates.map((rate, index) => (
                <div
                  className="grid min-w-0 gap-x-4 gap-y-3 py-4 [&>div]:my-0 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:grid-rows-[auto_auto] lg:[&>div]:row-span-2 lg:[&>div]:grid-rows-subgrid lg:[&>div]:gap-y-3"
                  key={index}
                >
                  <TextField
                    label={`Hari tarif ${index + 1}`}
                    type="number"
                    required
                    min={1}
                    max={366}
                    value={rate.days}
                    onChange={(e) =>
                      set(
                        'rates',
                        draft.rates.map((r, i) =>
                          i === index
                            ? { ...r, days: Number(e.target.value) }
                            : r,
                        ),
                      )
                    }
                  />
                  <Money
                    label={`Rupiah tarif ${index + 1}`}
                    showHint={false}
                    required
                    value={rate.amount}
                    onChange={(amount) =>
                      set(
                        'rates',
                        draft.rates.map((r, i) =>
                          i === index ? { ...r, amount } : r,
                        ),
                      )
                    }
                  />
                  <Button
                    variant="secondary"
                    aria-label={`Hapus tarif ${index + 1}`}
                    className="justify-self-end sm:col-span-2 lg:col-span-1 lg:col-start-3 lg:row-start-2 lg:self-stretch"
                    onClick={() =>
                      set(
                        'rates',
                        draft.rates.filter((_, i) => i !== index),
                      )
                    }
                  >
                    Hapus
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="secondary"
              disabled={draft.rates.length >= 366}
              onClick={() =>
                set('rates', [
                  ...draft.rates,
                  { days: draft.min_days ?? 1, amount: '' },
                ])
              }
            >
              Tambah tarif
            </Button>
          </EditorSection>
          <EditorSection
            id="settings-regions"
            title="Wilayah dan biaya pengiriman"
          >
            {draft.regions.map((region, index) => (
              <fieldset
                className="min-w-0 border border-solid border-border bg-surface p-5 my-5 rounded-card"
                key={index}
              >
                <legend className="font-semibold px-[0.4rem]">
                  Wilayah {index + 1}
                </legend>
                <div className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-start">
                  <TextField
                    label={`Kode wilayah ${index + 1}`}
                    required
                    pattern="[a-z0-9][a-z0-9-]{0,39}"
                    value={region.code}
                    maxLength={40}
                    onChange={(e) =>
                      set(
                        'regions',
                        draft.regions.map((r, i) =>
                          i === index ? { ...r, code: e.target.value } : r,
                        ),
                      )
                    }
                  />
                  <TextField
                    label={`Nama wilayah ${index + 1}`}
                    required
                    maxLength={100}
                    value={region.label}
                    onChange={(e) =>
                      set(
                        'regions',
                        draft.regions.map((r, i) =>
                          i === index ? { ...r, label: e.target.value } : r,
                        ),
                      )
                    }
                  />
                  <Money
                    label={`Biaya wilayah ${index + 1}`}
                    required
                    value={region.fee}
                    onChange={(fee) =>
                      set(
                        'regions',
                        draft.regions.map((r, i) =>
                          i === index ? { ...r, fee } : r,
                        ),
                      )
                    }
                  />
                </div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    set(
                      'regions',
                      draft.regions.filter((_, i) => i !== index),
                    )
                  }
                >
                  Hapus wilayah {index + 1}
                </Button>
              </fieldset>
            ))}
            <Button
              variant="secondary"
              disabled={draft.regions.length >= 50}
              onClick={() =>
                set('regions', [
                  ...draft.regions,
                  { code: '', label: '', fee: '' },
                ])
              }
            >
              Tambah wilayah
            </Button>
          </EditorSection>
          <EditorSection
            id="settings-terms"
            title="05 / Ketentuan yang disetujui Owner"
          >
            {(['rental', 'deposit', 'cancellation', 'privacy'] as const).map(
              (key, i) => (
                <TextArea
                  key={key}
                  label={
                    [
                      'Ketentuan sewa',
                      'Ketentuan deposit',
                      'Ketentuan pembatalan',
                      'Kebijakan privasi',
                    ][i]!
                  }
                  value={draft.terms[key] ?? ''}
                  onChange={(value) =>
                    set('terms', { ...draft.terms, [key]: value || null })
                  }
                />
              ),
            )}
          </EditorSection>
          <EditorSection id="settings-review" title="06 / Review dan simpan">
            {dirty && (
              <Feedback kind="notice">
                Ada perubahan pengaturan belum tersimpan. Draft tidak langsung
                berlaku publik.
              </Feedback>
            )}
            <div className="flex flex-wrap gap-3 my-4">
              <Button type="submit" disabled={!dirty}>
                Simpan draft pengaturan
              </Button>
              <Confirmation
                label="Setujui konfigurasi tersimpan"
                disabled={
                  dirty ||
                  !data.draft ||
                  data.draft.id === data.published?.id ||
                  data.draft_missing.length > 0
                }
                onConfirm={() =>
                  void run(() =>
                    client.settingsCommand(
                      'approve',
                      data.version,
                      csrf,
                      data.draft!.id,
                    ),
                  )
                }
              >
                <p>
                  Tujuan:{' '}
                  {data.draft?.purpose === 'PRODUCTION'
                    ? 'Produksi — tinjau harga dan ketentuan pelanggan'
                    : 'Sintetis — tidak menjadi harga publik'}
                  . Tinjau semua isian tersimpan di formulir. Persetujuan harga
                  tidak mengaktifkan checkout.
                </p>
                <p>
                  Durasi {data.draft?.min_days}–{data.draft?.max_days} hari. DP{' '}
                  {data.draft?.dp_percent}%. Deposit per unit Rp
                  {data.draft?.deposit_per_unit ?? 'belum diisi'}.
                </p>
                <ul>
                  {data.draft?.rates.map((rate) => (
                    <li key={rate.days}>
                      {rate.days} hari: Rp{rate.amount} per unit
                    </li>
                  ))}
                </ul>
                <ul>
                  {data.draft?.regions.map((region) => (
                    <li key={region.code}>
                      {region.label}: Rp{region.fee} per pesanan
                    </li>
                  ))}
                </ul>
                {data.draft &&
                  Object.entries(data.draft.terms).map(([key, text]) => (
                    <p className="whitespace-pre-wrap" key={key}>
                      {
                        (
                          {
                            rental: 'Sewa',
                            deposit: 'Deposit',
                            cancellation: 'Pembatalan',
                            privacy: 'Privasi',
                          } as Record<string, string>
                        )[key]
                      }
                      : {text}
                    </p>
                  ))}
              </Confirmation>
              {data.published && (
                <Confirmation
                  label="Tarik konfigurasi aktif"
                  disabled={dirty}
                  onConfirm={() =>
                    void run(() =>
                      client.settingsCommand('withdraw', data.version, csrf),
                    )
                  }
                >
                  <p>
                    Harga dan ketentuan ini tidak lagi tampil ke pelanggan.
                    Pesanan yang sudah dibuat tetap sama.
                  </p>
                </Confirmation>
              )}
            </div>
          </EditorSection>
        </fieldset>
      </form>
    </>
  );
}
export function OwnerEditor({ section }: { section: 'product' | 'settings' }) {
  const { state, refresh } = useAdminSession();
  const identity = state.kind === 'ready' ? state.identity : null;
  const [data, setData] = useState<Product | Settings | null>(null),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setData(null);
    setError('');
    if (identity?.role !== 'OWNER') {
      setLoading(false);
      return;
    }
    void (
      section === 'product'
        ? client.product(abort.signal)
        : client.settings(abort.signal)
    )
      .then((value) => {
        if (!abort.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(editorError(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [section, revision, identity?.id, identity?.role]);
  const run: Run = async (work) => {
    if (inFlight.current || !identity) return false;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      heading.current?.focus();
      setNotice('Perubahan tersimpan.');
      setRevision((v) => v + 1);
      return true;
    } catch (e) {
      setError(editorError(e));
      if (
        e instanceof AdminApiError &&
        (e.status === 401 || e.status === 403)
      ) {
        await refresh();
      }
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <section className="max-w-256 wrap-anywhere" aria-label="Editor Owner">
      <h1 ref={heading} tabIndex={-1}>
        {section === 'product' ? 'Produk' : 'Pengaturan bisnis'}
      </h1>
      {loading && <Feedback kind="loading">Memuat data Owner…</Feedback>}
      {busy && <Feedback kind="loading">Memproses perintah Owner…</Feedback>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!loading && (section !== 'product' || error) && (
        <Confirmation
          label="Muat ulang data"
          disabled={busy}
          onConfirm={() => setRevision((v) => v + 1)}
        >
          <p>Perubahan yang belum disimpan akan dibuang.</p>
        </Confirmation>
      )}
      {data &&
        identity?.role === 'OWNER' &&
        (section === 'product' ? (
          <>
            <ProductForm
              key={revision}
              data={data as Product}
              csrf={identity.csrf}
              run={run}
              busy={busy}
            />
          </>
        ) : (
          <SettingsForm
            key={revision}
            data={data as Settings}
            csrf={identity.csrf}
            run={run}
            busy={busy}
          />
        ))}
      {section === 'product' && identity?.role === 'OWNER' && (
        <>
          <PhotoEditor csrf={identity.csrf} refresh={refresh} />
          <RentalPackageEditor
            csrf={identity.csrf}
            validating={state.kind === 'ready' && state.validating}
          />
        </>
      )}
    </section>
  );
}

function PhotoCard({
  photo,
  photos,
  csrf,
  run,
  busy,
  refresh,
  preview,
  onPreview,
}: {
  photo: Photo;
  photos: Photo[];
  csrf: string;
  run: Run;
  busy: boolean;
  refresh: () => Promise<void>;
  preview: boolean;
  onPreview: () => void;
}) {
  const [alt, setAlt] = useState(photo.alt ?? ''),
    [replaces, setReplaces] = useState(''),
    [image, setImage] = useState(''),
    [error, setError] = useState('');
  useDirty(
    !photo.published &&
      !photo.archived &&
      (alt !== (photo.alt ?? '') || replaces !== ''),
  );
  useEffect(() => {
    setImage('');
    if (!preview) return;
    setError('');
    const abort = new AbortController();
    let url = '';
    void client
      .preview(photo, abort.signal)
      .then((blob) => {
        if (!abort.signal.aborted) {
          url = URL.createObjectURL(blob);
          setImage(url);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) {
          setError('Pratinjau privat belum tersedia.');
          if (e instanceof AdminApiError && e.status === 401) void refresh();
        }
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo.id, refresh, preview]);
  return (
    <fieldset
      className="min-w-0 border border-solid border-border bg-surface p-5 my-5 rounded-card"
      disabled={busy}
    >
      <legend className="font-semibold px-[0.4rem]">
        Foto{' '}
        {photo.published ? 'publik' : photo.archived ? 'diarsipkan' : 'draft'}
      </legend>
      <Button variant="secondary" onClick={onPreview}>
        {preview ? 'Tutup pratinjau' : 'Lihat pratinjau'}
      </Button>
      {preview && image && (
        <Image
          unoptimized
          width={photo.width}
          height={photo.height}
          className="block w-[min(100%,_20rem)] h-auto max-h-80 object-contain"
          src={image}
          alt={photo.alt ?? 'Pratinjau privat foto yang belum disetujui'}
        />
      )}
      {error && <p role="status">{error}</p>}
      {!photo.archived && (
        <>
          <TextField
            label="Deskripsi foto"
            maxLength={300}
            value={alt}
            disabled={photo.published}
            onChange={(e) => setAlt(e.target.value)}
          />
          {photo.published ? (
            <p>Tarik foto sebelum mengubah deskripsinya.</p>
          ) : (
            <SelectField
              label="Ganti foto publik (opsional)"
              value={replaces}
              onChange={(e) => setReplaces(e.target.value)}
            >
              <option value="">Tambahkan tanpa mengganti</option>
              {photos
                .filter((p) => p.published && p.id !== photo.id)
                .map((p, i) => (
                  <option value={p.id} key={p.id}>
                    {p.alt ?? `Foto ${i + 1}`}
                  </option>
                ))}
            </SelectField>
          )}
          <div className="flex flex-wrap gap-3 my-4">
            {photo.published ? (
              <Confirmation
                label="Tarik foto"
                onConfirm={() =>
                  void run(() => client.mediaCommand(photo, 'withdraw', csrf))
                }
              >
                <p>Foto ini dihapus dari tampilan publik.</p>
              </Confirmation>
            ) : (
              <Confirmation
                label="Publikasikan foto"
                disabled={!alt.trim()}
                onConfirm={() =>
                  void run(() =>
                    client.mediaCommand(
                      photo,
                      'publish',
                      csrf,
                      alt,
                      replaces || undefined,
                    ),
                  )
                }
              >
                <p>
                  Pastikan Anda berhak memublikasikan foto ini. Deskripsi: {alt}
                  . {replaces ? 'Foto yang dipilih akan diganti.' : ''}
                </p>
              </Confirmation>
            )}
            <Confirmation
              label="Arsipkan foto"
              onConfirm={() =>
                void run(() => client.mediaCommand(photo, 'archive', csrf))
              }
            >
              <p>Foto yang diarsipkan tidak dapat dipublikasikan lagi.</p>
            </Confirmation>
          </div>
        </>
      )}
    </fieldset>
  );
}
function PhotoEditor({
  csrf,
  refresh,
}: {
  csrf: string;
  refresh: () => Promise<void>;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(null),
    [revision, setRevision] = useState(0),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  useDirty(file !== null);
  useEffect(() => {
    const abort = new AbortController();
    void client
      .photos(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setPhotos(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(editorError(e));
      });
    return () => abort.abort();
  }, [revision]);
  const run: Run = async (work) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
      heading.current?.focus();
      setFile(null);
      setPhotos(null);
      setRevision((v) => v + 1);
      return true;
    } catch (e) {
      setError(editorError(e));
      if (e instanceof AdminApiError && (e.status === 401 || e.status === 403))
        await refresh();
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <section id="product-photos" tabIndex={-1} aria-label="Foto produk">
      <h2 ref={heading} tabIndex={-1}>
        Foto produk
      </h2>
      {busy && <Feedback kind="loading">Memproses foto…</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (file) void run(() => client.upload(file, csrf));
        }}
      >
        <fieldset
          className="min-w-0 border border-solid border-border bg-surface p-5 my-5 rounded-card"
          disabled={busy}
        >
          <legend className="font-semibold px-[0.4rem]">
            Unggah foto produk
          </legend>
          <label htmlFor="product-photo">File foto</label>
          <p
            id="product-photo-hint"
            className="mt-1 mb-3 text-sm text-text-muted"
          >
            JPG, PNG, atau WebP. Maksimal 5 MB.
          </p>
          <input
            key={revision}
            id="product-photo"
            aria-describedby="product-photo-hint"
            type="file"
            className="max-w-full min-h-[44px] [font-family:inherit] text-[length:inherit] focus-visible:[outline:3px_solid_var(--color-primary)] focus-visible:outline-offset-3"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const next = e.target.files?.[0] ?? null;
              if (
                next &&
                (!['image/jpeg', 'image/png', 'image/webp'].includes(
                  next.type,
                ) ||
                  next.size > 5242880 ||
                  next.size === 0)
              ) {
                setError(
                  'Pilih foto JPG, PNG, atau WebP yang tidak kosong dan maksimal 5 MB.',
                );
                setFile(null);
              } else {
                setError('');
                setFile(next);
              }
            }}
          />
          <div className="flex flex-wrap gap-3 my-4">
            <Button type="submit" disabled={!file}>
              Unggah foto
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setPhotos(null);
                setRevision((v) => v + 1);
              }}
            >
              Muat ulang foto
            </Button>
          </div>
        </fieldset>
      </form>
      {photos === null ? (
        <Feedback kind="loading">Memuat foto privat…</Feedback>
      ) : photos.length === 0 ? (
        <Feedback kind="empty">Belum ada foto produk.</Feedback>
      ) : (
        photos.map((photo) => (
          <PhotoCard
            key={`${photo.id}-${photo.version}`}
            photo={photo}
            photos={photos}
            csrf={csrf}
            run={run}
            busy={busy}
            refresh={refresh}
            preview={previewId === photo.id}
            onPreview={() =>
              setPreviewId(previewId === photo.id ? null : photo.id)
            }
          />
        ))
      )}
    </section>
  );
}
