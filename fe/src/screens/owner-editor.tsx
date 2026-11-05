'use client';
import Image from 'next/image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAdminSession } from '../components/admin/session';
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
const dirtyForms = new Set<symbol>();
function useDirty(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const ticket = Symbol();
    dirtyForms.add(ticket);
    const leave = (event: MouseEvent) => {
      if (
        dirtyForms.values().next().value !== ticket ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element ? event.target.closest('a') : null;
      if (
        !link ||
        link.target === '_blank' ||
        link.hasAttribute('download') ||
        link.href === window.location.href
      )
        return;
      const destination = new URL(link.href);
      if (
        destination.origin === window.location.origin &&
        destination.pathname === window.location.pathname &&
        destination.search === window.location.search &&
        destination.hash
      )
        return;
      if (
        !window.confirm(
          'Perubahan belum tersimpan. Tinggalkan halaman dan buang perubahan?',
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const before = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', before);
    document.addEventListener('click', leave, true);
    return () => {
      dirtyForms.delete(ticket);
      window.removeEventListener('beforeunload', before);
      document.removeEventListener('click', leave, true);
    };
  }, [dirty]);
}
function Confirmation({
  onConfirm,
  children,
  label,
  disabled = false,
}: {
  onConfirm: () => void;
  children: ReactNode;
  label: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        disabled={disabled}
        variant="secondary"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={label}
        description="Tinjau sebelum melanjutkan. Tindakan ini dicatat oleh server."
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
  return (
    <>
      <Feedback kind="notice">
        {data.published
          ? 'Konten publik memiliki revisi tersendiri. Mengubah draft tidak langsung mengubah publikasi.'
          : 'Produk belum dipublikasikan.'}
      </Feedback>
      <p className="text-xs text-text-muted">
        Versi produk {data.version} · menyimpan draft tidak memublikasikan
      </p>
      <EditorNavigation
        label="Bagian editor produk"
        items={[
          ['product-content', '01 / Konten'],
          ['product-specs', '02 / Spesifikasi'],
          ['product-review', '03 / Review & simpan'],
          ['product-photos', '04 / Foto'],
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
          <legend className="font-semibold px-[0.4rem]">
            Konten produk tunggal
          </legend>
          <EditorSection id="product-content" title="01 / Konten produk">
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
          </EditorSection>
          <EditorSection id="product-specs" title="02 / Spesifikasi nyata">
            <p>
              Kosongkan atribut yang belum dikonfirmasi. Jangan menebak dari
              foto.
            </p>
            {specs.map((spec, index) => (
              <div
                className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-end"
                key={index}
              >
                <TextField
                  label={`Atribut ${index + 1}`}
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
                  label={`Nilai ${index + 1}`}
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
                  onClick={() =>
                    setDraft({
                      ...draft,
                      specifications: specs.filter((_, i) => i !== index),
                    })
                  }
                >
                  Hapus spesifikasi {index + 1}
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-3 my-4">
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
              <Button type="submit" disabled={!dirty}>
                Simpan draft produk
              </Button>
            </div>
          </EditorSection>
          <EditorSection id="product-review" title="03 / Review dan simpan">
            {dirty && (
              <Feedback kind="notice">
                Ada perubahan produk belum tersimpan. Simpan sebelum menyetujui
                publikasi.
              </Feedback>
            )}
            <div className="flex flex-wrap gap-3 my-4">
              <Confirmation
                label="Setujui publikasi produk"
                disabled={
                  dirty || !data.draft || data.draft.id === data.published?.id
                }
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
                <p>Anda menyetujui kebenaran konten draft yang tersimpan.</p>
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
              {data.published && (
                <Confirmation
                  label="Tarik publikasi produk"
                  disabled={dirty}
                  onConfirm={() =>
                    void run(() =>
                      client.productCommand('unpublish', data.version, csrf),
                    )
                  }
                >
                  <p>
                    Produk dan foto publik tidak akan dapat diakses. Riwayat
                    tetap disimpan.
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
  APPROVED_PRODUCTION_CONFIGURATION_REQUIRED:
    'Konfigurasi produksi belum lengkap dan disetujui.',
  BOOKING_PAYMENT_AND_OPERATIONAL_GATES_REQUIRED:
    'Checkout menunggu booking, pembayaran, dan kebijakan operasional yang disetujui.',
};
function Money({
  label,
  value,
  onChange,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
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
      hint="Rupiah bulat, tanpa titik/koma. Tidak dihitung di browser."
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
          ? 'Konfigurasi komersial produksi disetujui.'
          : 'Konfigurasi komersial belum siap untuk publik.'}{' '}
        Harga baru tidak mengubah snapshot booking lama. Checkout masih
        dinonaktifkan.
      </Feedback>
      <ul>
        {[...data.draft_missing, ...data.readiness.blocking_reasons].map(
          (code) => (
            <li key={code}>
              {reasons[code] ?? 'Masih ada persyaratan yang perlu ditinjau.'}
            </li>
          ),
        )}
      </ul>
      <p className="text-xs text-text-muted">
        Versi konfigurasi {data.version} ·{' '}
        {data.draft?.purpose === 'SYNTHETIC'
          ? 'Draft sintetis untuk pengujian privat'
          : 'Draft dan publikasi dikelola terpisah'}
      </p>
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
            <div className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-end">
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
            title="03 / Tarif total per unit menurut durasi"
          >
            <p>
              Isi setiap durasi yang diizinkan. Tidak ada tarif perpanjangan
              otomatis.
            </p>
            {draft.rates.map((rate, index) => (
              <div
                className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-end"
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
                  onClick={() =>
                    set(
                      'rates',
                      draft.rates.filter((_, i) => i !== index),
                    )
                  }
                >
                  Hapus tarif {index + 1}
                </Button>
              </div>
            ))}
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
            title="04 / Wilayah dan biaya pengiriman"
          >
            {draft.regions.map((region, index) => (
              <fieldset
                className="min-w-0 border border-solid border-border bg-surface p-5 my-5 rounded-card"
                key={index}
              >
                <legend className="font-semibold px-[0.4rem]">
                  Wilayah {index + 1}
                </legend>
                <div className="grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-end">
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
                    ? 'Produksi — konfirmasi nilai dan terms nyata'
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
                    Harga dan terms aktif ditarik; versi lama dan snapshot tetap
                    disimpan.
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
      setNotice(
        'Tersimpan. Server memperbarui versi; riwayat lama tetap dipertahankan.',
      );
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
        {section === 'product' ? 'Produk Lumora' : 'Pengaturan bisnis'}
      </h1>
      {loading && <Feedback kind="loading">Memuat data Owner…</Feedback>}
      {busy && <Feedback kind="loading">Memproses perintah Owner…</Feedback>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!loading && (
        <Confirmation
          label="Muat ulang data"
          disabled={busy}
          onConfirm={() => setRevision((v) => v + 1)}
        >
          <p>
            Perubahan lokal yang belum disimpan akan dibuang. Muat ulang untuk
            memeriksa hasil atau konflik versi.
          </p>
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
        <PhotoEditor csrf={identity.csrf} refresh={refresh} />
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
        {preview ? 'Tutup pratinjau privat' : 'Lihat pratinjau privat'}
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
      <p>
        {photo.width} × {photo.height} piksel.{' '}
        {photo.archived ? 'Asli dan riwayat tetap disimpan privat.' : ''}
      </p>
      {error && <p role="status">{error}</p>}
      {!photo.archived && (
        <>
          <TextField
            label="Alt foto"
            maxLength={300}
            value={alt}
            disabled={photo.published}
            onChange={(e) => setAlt(e.target.value)}
          />
          {photo.published ? (
            <p>Tarik foto sebelum mengubah alt dan menyetujui ulang.</p>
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
                label="Setujui foto dan alt"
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
                  Anda menyetujui foto asli produk, hak publikasi dan alt: {alt}
                  .{' '}
                  {replaces
                    ? 'Foto publik yang dipilih ditarik secara atomik.'
                    : ''}
                </p>
              </Confirmation>
            )}
            <Confirmation
              label="Arsipkan foto"
              onConfirm={() =>
                void run(() => client.mediaCommand(photo, 'archive', csrf))
              }
            >
              <p>
                Foto tidak dapat dipublikasikan kembali; file asli, referensi
                dan audit tetap dipertahankan.
              </p>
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
        Foto produk dan alt
      </h2>
      {busy && <Feedback kind="loading">Memproses foto…</Feedback>}
      <p>
        JPEG/PNG/WebP hingga 5 MiB, satu frame, maksimal 16 juta piksel. Server
        memeriksa file. Unggah tidak langsung mempublikasikan foto. Foto
        mengikuti urutan unggah. Daftar mencakup foto produk di antara 100 media
        terbaru.
      </p>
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
          <input
            key={revision}
            id="product-photo"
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
                setError('Gunakan JPEG/PNG/WebP tidak kosong hingga 5 MiB.');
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
        <Feedback kind="empty">
          Tidak ada foto produk dalam daftar media terbaru.
        </Feedback>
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
