'use client';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Button,
  CheckboxField,
  Feedback,
  SelectField,
  TextField,
} from '../ui/controls';
import { PackageContents } from '../customer/package-contents';
import { ReservationSubmit } from './reservation-submit';
import { moneyText } from './reservation-display';
import {
  createPublicCatalogClient,
  createPublicPackageClient,
  type PublicPackage,
  type PackageSelection,
  PRODUCT_SLUG,
  type PublicProduct,
} from '../../lib/api/public-catalog';
import {
  checkoutFailure,
  CheckoutError,
  createCheckoutClient,
  type CheckoutQuote,
  type CheckoutRequest,
  type QuoteRequest,
} from '../../lib/api/checkout';
import { usagePeriod } from '../../lib/availability-period';
import type { AdminIdentity } from '../../lib/api/admin';

const catalog = createPublicCatalogClient(),
  quotes = createCheckoutClient(),
  loadPackages = createPublicPackageClient();
export function ReservationManual({
  identity,
  disabled,
  onClose,
  onDone,
}: {
  identity: AdminIdentity;
  disabled: boolean;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [product, setProduct] = useState<PublicProduct | null>(null),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0);
  const [packages, setPackages] = useState<PublicPackage[]>([]);
  const [packageId, setPackageId] = useState('');
  const selectedPackage = packages.find(({ id }) => id === packageId);
  const [personal, setPersonal] = useState<Record<string, string>>({});
  function field(name: string) {
    return {
      name,
      value: personal[name] ?? '',
      onChange: (e: ChangeEvent<HTMLInputElement>) =>
        setPersonal((v) => ({ ...v, [name]: e.target.value })),
    };
  }
  const [start, setStart] = useState(''),
    [last, setLast] = useState(''),
    [quantity, setQuantity] = useState('1'),
    [method, setMethod] = useState('PICKUP'),
    [region, setRegion] = useState(''),
    [payment, setPayment] = useState('DP'),
    [quote, setQuote] = useState<CheckoutQuote | null>(null),
    [consent, setConsent] = useState(false),
    [quoting, setQuoting] = useState(false),
    [message, setMessage] = useState('');
  const quoteRequest = useRef<{
    sequence: number;
    abort: AbortController | null;
  }>({ sequence: 0, abort: null });
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setProduct(null);
    setLoadError(false);
    void Promise.all([
      catalog.product(abort.signal),
      loadPackages(abort.signal),
    ])
      .then(([p, offers]) => {
        if (abort.signal.aborted) return;
        setProduct(p);
        setPackages(offers);
      })
      .catch(() => {
        if (!abort.signal.aborted) setLoadError(true);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [reload]);
  useEffect(
    () => () => {
      quoteRequest.current.abort?.abort();
      quoteRequest.current.sequence++;
    },
    [],
  );
  function invalidate() {
    quoteRequest.current.abort?.abort();
    quoteRequest.current.sequence++;
    setQuote(null);
    setConsent(false);
    setQuoting(false);
    setMessage('');
  }
  function refreshOptions() {
    invalidate();
    setPackageId('');
    setReload((value) => value + 1);
  }
  function quoteInput(): QuoteRequest & { package: PackageSelection } {
    const p = usagePeriod({ mode: 'range', start, last, quantity });
    if (!selectedPackage) throw new Error('Pilih paket sewa.');
    if (
      !selectedPackage.description &&
      !selectedPackage.rates.some(({ days }) => days === p.days)
    )
      throw new Error(
        `Paket ini belum memiliki tarif untuk ${p.days} hari. Ubah tanggal atau pilih paket lain.`,
      );
    return {
      package: {
        id: selectedPackage.id,
        revision_id: selectedPackage.revision_id,
      },
      rental_start: p.start,
      rental_end: p.end,
      quantity: p.quantity,
      fulfillment:
        method === 'PICKUP'
          ? { method: 'PICKUP' }
          : { method: 'DELIVERY', region },
      payment_choice: payment as 'DP' | 'FULL',
    };
  }
  async function check() {
    invalidate();
    let request: ReturnType<typeof quoteInput>;
    try {
      request = quoteInput();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : 'Periksa tanggal dan jumlah unit.',
      );
      return;
    }
    const abort = new AbortController(),
      sequence = ++quoteRequest.current.sequence;
    quoteRequest.current.abort = abort;
    setQuoting(true);
    try {
      const q = await quotes.quote(request, abort.signal);
      if (sequence !== quoteRequest.current.sequence) return;
      if (q.terms_version !== product?.terms?.version) {
        setMessage(
          'Ketentuan berubah. Muat ulang ketentuan dan periksa biaya kembali.',
        );
        return;
      }
      if (
        q.package?.id !== request.package.id ||
        q.package.revision_id !== request.package.revision_id
      ) {
        refreshOptions();
        setMessage('Paket berubah. Pilih kembali dan periksa biaya.');
        return;
      }
      setQuote(q);
      setMessage(
        'Rincian biaya siap ditinjau. Unit belum ditahan dan belum ada uang dicatat.',
      );
    } catch (e) {
      if (sequence === quoteRequest.current.sequence) {
        if (e instanceof CheckoutError && e.code === 'PACKAGE_VERSION_CONFLICT')
          refreshOptions();
        setMessage(checkoutFailure(e));
      }
    } finally {
      if (sequence === quoteRequest.current.sequence) setQuoting(false);
    }
  }
  function prepare(form: HTMLFormElement) {
    if (!quote || !consent || !product?.terms)
      throw new Error(
        'Periksa rincian biaya dan setujui ketentuan sebelum melanjutkan.',
      );
    const f = new FormData(form),
      v = (key: string) => String(f.get(key) ?? '').trim(),
      q = quoteInput();
    if (
      q.rental_start !== quote.rental_start ||
      q.rental_end !== quote.rental_end ||
      q.quantity !== quote.quantity ||
      q.package.id !== quote.package?.id ||
      q.package.revision_id !== quote.package?.revision_id
    )
      throw new Error(
        'Pilihan tanggal atau paket berubah. Periksa biaya kembali.',
      );
    const booking: CheckoutRequest = {
      product_slug: PRODUCT_SLUG,
      package: q.package,
      rental_start: q.rental_start,
      rental_end: q.rental_end,
      quantity: q.quantity,
      customer: {
        full_name: v('full_name'),
        whatsapp: v('whatsapp'),
        ...(v('email') ? { email: v('email') } : {}),
      },
      event: {
        date: v('event_date'),
        ...(v('notes') ? { notes: v('notes') } : {}),
      },
      fulfillment:
        method === 'PICKUP'
          ? { type: 'PICKUP' }
          : {
              type: 'DELIVERY',
              region,
              address: v('address'),
              preferred_time: new Date(
                v('preferred_time') + ':00+07:00',
              ).toISOString(),
            },
      payment_choice: q.payment_choice,
      accepted_terms_version: quote.terms_version,
    };
    return { booking, reason: v('reason') };
  }
  if (loading)
    return (
      <Feedback kind="loading">
        Memuat produk dan ketentuan untuk reservasi manual…
      </Feedback>
    );
  if (loadError || !product?.terms || !product.rental)
    return (
      <section className="rounded-card border border-solid border-border bg-surface p-5">
        <Feedback kind="error">
          Produk, paket, atau ketentuan belum dapat dimuat. Reservasi manual
          belum dapat dikirim.
        </Feedback>
        <div className="flex gap-3">
          <Button onClick={refreshOptions} disabled={disabled}>
            Muat ulang ketentuan
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Tutup formulir
          </Button>
        </div>
      </section>
    );
  return (
    <ReservationSubmit
      kind="create"
      id={null}
      identity={identity}
      disabled={disabled}
      title="Buat reservasi manual"
      prepare={prepare}
      onClose={onClose}
      onDone={onDone}
      onStale={() => {
        refreshOptions();
        setMessage(
          'Paket atau ketentuan berubah. Pilih paket dan periksa biaya kembali.',
        );
      }}
      confirmation={
        quote ? (
          <p>
            {quote.package?.name} · Total sewa {moneyText(quote.rental_total)}.
            Ini membuat hold 30 menit, belum mengonfirmasi booking atau mencatat
            pembayaran.
          </p>
        ) : null
      }
    >
      <p className="text-text-muted">
        {product.name}. Catat kesepakatan pemesan dengan harga dan ketentuan
        yang berlaku. Pembayaran dicatat terpisah.
      </p>
      <h3>Paket sewa</h3>
      {packages.length ? (
        <SelectField
          label="Pilih paket"
          value={packageId}
          required
          onChange={(event) => {
            setPackageId(event.target.value);
            invalidate();
          }}
        >
          <option value="">Pilih paket sewa</option>
          {packages.map((offer) => (
            <option value={offer.id} key={offer.id}>
              {offer.name}
            </option>
          ))}
        </SelectField>
      ) : (
        <Feedback kind="empty">
          Belum ada paket sewa yang dipublikasikan.
        </Feedback>
      )}
      {selectedPackage && <PackageContents offer={selectedPackage} />}
      <h3>Data pemesan</h3>
      <div className="grid gap-x-5 md:grid-cols-2">
        <TextField
          {...field('full_name')}
          label="Nama lengkap"
          required
          maxLength={150}
        />
        <TextField
          {...field('whatsapp')}
          type="tel"
          label="Nomor WhatsApp"
          required
          maxLength={64}
        />
        <TextField
          {...field('email')}
          type="email"
          label="Email (opsional)"
          maxLength={254}
        />
        <TextField
          {...field('event_date')}
          type="date"
          label="Tanggal acara"
          required
        />
      </div>
      <TextField
        {...field('notes')}
        label="Catatan acara (opsional)"
        maxLength={2500}
      />
      <h3>Waktu dan unit</h3>
      <p className="text-sm text-text-muted">
        Tanggal terakhir masih dipakai. Untuk satu hari, samakan kedua tanggal.
      </p>
      <div className="grid gap-x-5 md:grid-cols-3">
        <TextField
          type="date"
          label="Tanggal mulai dipakai"
          required
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            invalidate();
          }}
        />
        <TextField
          type="date"
          label="Tanggal terakhir dipakai"
          required
          value={last}
          onChange={(e) => {
            setLast(e.target.value);
            invalidate();
          }}
        />
        <TextField
          label="Jumlah unit"
          value={quantity}
          onChange={(e) => {
            setQuantity(e.target.value);
            invalidate();
          }}
          type="number"
          min={1}
          step={1}
        />
      </div>
      <h3>Penerimaan dan biaya</h3>
      <div className="grid gap-x-5 md:grid-cols-2">
        <SelectField
          label="Cara penerimaan"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value);
            invalidate();
          }}
        >
          <option value="PICKUP">Diambil sendiri</option>
          <option value="DELIVERY" disabled={!product.regions.length}>
            Diantar
          </option>
        </SelectField>
        <SelectField
          label="Pilihan pembayaran"
          value={payment}
          onChange={(e) => {
            setPayment(e.target.value);
            invalidate();
          }}
        >
          <option value="DP">DP</option>
          <option value="FULL">Penuh</option>
        </SelectField>
      </div>
      {method === 'DELIVERY' && (
        <>
          <SelectField
            label="Wilayah pengiriman"
            required
            value={region}
            onChange={(e) => {
              setRegion(e.target.value);
              invalidate();
            }}
          >
            <option value="">Pilih wilayah</option>
            {product.regions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <TextField
            {...field('address')}
            label="Alamat pengiriman"
            required
            maxLength={2000}
          />
          <TextField
            {...field('preferred_time')}
            type="datetime-local"
            label="Waktu pengiriman yang diminta (WIB)"
            required
          />
        </>
      )}
      <Button
        disabled={quoting || disabled || !selectedPackage}
        pending={quoting}
        onClick={() => void check()}
      >
        Periksa rincian biaya
      </Button>
      {message && (
        <Feedback kind={quote ? 'notice' : 'error'}>{message}</Feedback>
      )}
      {quote && (
        <div className="mt-5 rounded-control border border-solid border-border bg-surface-soft p-4">
          <dl className="grid grid-cols-2 gap-3 [&_dd]:m-0 [&_dd]:text-right">
            <dt>Subtotal sewa</dt>
            <dd>{moneyText(quote.rental_subtotal)}</dd>
            <dt>Pengiriman</dt>
            <dd>{moneyText(quote.delivery_fee)}</dd>
            <dt>Total sewa</dt>
            <dd className="font-semibold">{moneyText(quote.rental_total)}</dd>
            <dt>Pembayaran awal</dt>
            <dd>{moneyText(quote.initial_payment)}</dd>
            <dt>Sisa setelah pembayaran awal</dt>
            <dd>{moneyText(quote.remaining_after_initial_payment)}</dd>
            <dt>Jaminan terpisah</dt>
            <dd>{moneyText(quote.deposit_expected)}</dd>
          </dl>
        </div>
      )}
      <details className="mt-5">
        <summary className="cursor-pointer font-semibold">
          Ketentuan yang berlaku
        </summary>
        {Object.entries(product.terms)
          .filter(([key]) => key !== 'version')
          .map(([key, text]) => (
            <p key={key} className="whitespace-pre-wrap text-sm">
              {text}
            </p>
          ))}
      </details>
      <CheckboxField
        label="Kesepakatan dan ketentuan ini telah disetujui pemesan"
        checked={consent}
        required
        disabled={!quote}
        onChange={(e) => setConsent(e.target.checked)}
      />
      <TextField
        {...field('reason')}
        label="Alasan pencatatan manual"
        required
        maxLength={500}
      />
      <Button variant="secondary" onClick={refreshOptions}>
        Muat ulang ketentuan
      </Button>
    </ReservationSubmit>
  );
}
