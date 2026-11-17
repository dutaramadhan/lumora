'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CustomerShell } from '../components/customer/site-shell';
import { PackageContents } from '../components/customer/package-contents';
import {
  Button,
  Feedback,
  SelectField,
  TextField,
} from '../components/ui/controls';
import {
  createPublicCatalogClient,
  createPublicPackageClient,
  PRODUCT_SLUG,
  PRODUCT_URL,
  rupiah,
  type PublicProduct,
  type PublicPackage,
} from '../lib/api/public-catalog';
import {
  checkoutFailure,
  CheckoutError,
  createCheckoutClient,
  isDefinitiveFailure,
  type CheckoutPrice,
  type CheckoutQuote,
  type CheckoutRequest,
  type CreationReceipt,
  type QuoteRequest,
} from '../lib/api/checkout';
import { usagePeriod, type UsageSelection } from '../lib/availability-period';
import {
  HoldCountdown,
  PaymentHandoff,
} from '../components/customer/payment-handoff';

const client = createCheckoutClient(),
  catalog = createPublicCatalogClient(),
  loadPackages = createPublicPackageClient();

function packageKey(offer: Pick<PublicPackage, 'id' | 'revision_id'>) {
  return `${offer.id}/${offer.revision_id}`;
}
function PriceSummary({ price }: { price: CheckoutPrice }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-sm [&_dd]:m-0 [&_dd]:text-right">
      {(
        [
          ['Sewa', price.rental_subtotal],
          ['Pengiriman', price.delivery_fee],
          ['Total sewa', price.rental_total],
          ['Dibayar sekarang', price.initial_payment],
          [
            'Sisa setelah pembayaran ini',
            price.remaining_after_initial_payment,
          ],
          ['Jaminan terpisah', price.deposit_expected],
        ] as const
      ).map(([label, amount]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className={label === 'Total sewa' ? 'font-bold' : ''}>
            {rupiah(amount)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function Receipt({ receipt }: { receipt: CreationReceipt }) {
  const [expired, setExpired] = useState(
    Date.parse(receipt.serverTime) +
      Math.max(0, Date.now() - receipt.receivedAt) >=
      Date.parse(receipt.hold_expires_at),
  );
  useEffect(() => {
    const timer = setInterval(
      () =>
        setExpired(
          Date.parse(receipt.serverTime) +
            Math.max(0, Date.now() - receipt.receivedAt) >=
            Date.parse(receipt.hold_expires_at),
        ),
      1000,
    );
    return () => clearInterval(timer);
  }, [receipt]);
  return (
    <section
      aria-labelledby="receipt-title"
      className="bg-surface border border-solid border-border rounded-card p-6 md:p-9"
    >
      <h2 id="receipt-title" className="text-2xl">
        Bukti pembuatan pesanan
      </h2>
      <p>
        Kode booking: <strong>{receipt.booking_code}</strong>
      </p>
      <Link href={`/booking/${encodeURIComponent(receipt.booking_code)}`}>
        Verifikasi untuk melihat status terkini
      </Link>
      <p role="status">
        {expired
          ? 'Batas waktu awal telah lewat. Bukti ini tidak menunjukkan status booking terkini atau pelepasan stok.'
          : 'Pesanan dibuat pada waktu yang tercatat. Bukti ini bukan konfirmasi pembayaran atau status booking terkini.'}
      </p>
      <p>
        Batas waktu awal:{' '}
        <time dateTime={receipt.hold_expires_at}>
          {new Intl.DateTimeFormat('id-ID', {
            dateStyle: 'long',
            timeStyle: 'short',
            timeZone: 'Asia/Jakarta',
          }).format(new Date(receipt.hold_expires_at))}{' '}
          WIB
        </time>
      </p>
      <PriceSummary price={receipt.price} />
      {receipt.package && <PackageContents offer={receipt.package} />}
      <HoldCountdown
        deadline={receipt.hold_expires_at}
        serverTime={receipt.serverTime}
        receivedAt={receipt.receivedAt}
      />
      {receipt.payment && !expired && (
        <PaymentHandoff session={receipt.payment} />
      )}
      <Feedback kind="notice">
        {receipt.payment
          ? 'Halaman pembayaran tersedia; pembukaan halaman bukan bukti pembayaran.'
          : 'Pembayaran online belum tersedia untuk bukti ini.'}{' '}
        Jaminan dicatat secara manual dan terpisah dari biaya sewa.
      </Feedback>
    </section>
  );
}
export function GuestCheckout() {
  const [product, setProduct] = useState<PublicProduct | null>(null);
  const [catalogState, setCatalogState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [catalogReload, setCatalogReload] = useState(0);
  const [packages, setPackages] = useState<
    PublicPackage[] | 'loading' | 'error'
  >('loading');
  const [selectedPackage, setSelectedPackage] = useState('');
  const offer = Array.isArray(packages)
    ? packages.find((entry) => packageKey(entry) === selectedPackage)
    : undefined;
  const [selection, setSelection] = useState<UsageSelection>({
    mode: 'single',
    start: '',
    last: '',
    quantity: '1',
  });
  const [method, setMethod] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [region, setRegion] = useState('');
  const [payment, setPayment] = useState<'DP' | 'FULL'>('DP');
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [consent, setConsent] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState(
    'Pilih periode dan pemenuhan, lalu periksa rincian biaya. Pengecekan biaya tidak menahan unit.',
  );
  const [uncertain, setUncertain] = useState(false);
  const [receipt, setReceipt] = useState<CreationReceipt | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const attempt = useRef<{
    key: string;
    body: CheckoutRequest;
    uncertain: boolean;
  } | null>(null);
  const quoteRequest = useRef<{
    sequence: number;
    abort: AbortController | null;
  }>({ sequence: 0, abort: null });
  const sendingRef = useRef(false);
  function invalidate() {
    quoteRequest.current.abort?.abort();
    quoteRequest.current.sequence++;
    setQuoting(false);
    setQuote(null);
    setConsent(false);
  }
  function reloadCatalog(clearPackage = false) {
    invalidate();
    if (clearPackage) setSelectedPackage('');
    setCatalogState('loading');
    setPackages('loading');
    setCatalogReload((n) => n + 1);
  }
  useEffect(() => {
    const abort = new AbortController();
    catalog
      .product(abort.signal)
      .then((value) => {
        if (abort.signal.aborted) return;
        setProduct(value);
        setCatalogState('ready');
      })
      .catch(() => {
        if (!abort.signal.aborted) setCatalogState('error');
      });
    void loadPackages(abort.signal)
      .then((values) => {
        if (!abort.signal.aborted) {
          setPackages(values);
          setSelectedPackage((previous) =>
            values.some((entry) => packageKey(entry) === previous)
              ? previous
              : '',
          );
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setPackages('error');
      });
    return () => abort.abort();
  }, [catalogReload]);
  useEffect(() => {
    const request = quoteRequest.current;
    // The URL can carry dates and a package preference. The catalog verifies the package revision.
    // No quote, hold, price or permission is carried into checkout.
    const params = new URLSearchParams(window.location.search);
    const id = params.get('package');
    const revision_id = params.get('package_revision');
    if (id && revision_id) setSelectedPackage(packageKey({ id, revision_id }));
    const initial: UsageSelection = {
      mode: params.get('mode') === 'range' ? 'range' : 'single',
      start: params.get('start') ?? '',
      last: params.get('last') ?? '',
      quantity: params.get('quantity') ?? '1',
    };
    try {
      usagePeriod(initial);
      setSelection(initial);
    } catch {
      /* Ignore invalid preferences. */
    }
    const hide = () => {
      if (document.hidden && !attempt.current) {
        request.abort?.abort();
        request.sequence++;
        setQuote(null);
        setConsent(false);
        setQuoting(false);
        setMessage(
          'Periksa ulang biaya setelah kembali ke halaman ini. Pilihan Anda tetap tersimpan.',
        );
      }
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (attempt.current) event.preventDefault();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      request.abort?.abort();
      request.sequence++;
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);
  function changePeriod(patch: Partial<UsageSelection>) {
    invalidate();
    setSelection((previous) => ({ ...previous, ...patch }));
  }
  function request(): QuoteRequest {
    const period = usagePeriod(selection);
    return {
      ...(offer && {
        package: { id: offer.id, revision_id: offer.revision_id },
      }),
      rental_start: period.start,
      rental_end: period.end,
      quantity: period.quantity,
      fulfillment: method === 'PICKUP' ? { method } : { method, region },
      payment_choice: payment,
    };
  }
  async function checkQuote() {
    invalidate();
    let input: QuoteRequest;
    try {
      input = request();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Periksa tanggal pemakaian.',
      );
      form.current?.querySelector<HTMLInputElement>('[name="start"]')?.focus();
      return;
    }
    if (method === 'DELIVERY' && !region) {
      setMessage('Pilih wilayah pengiriman terlebih dahulu.');
      return;
    }
    if (!input.package || !rate) return;
    const abort = new AbortController(),
      sequence = ++quoteRequest.current.sequence;
    quoteRequest.current.abort = abort;
    setQuoting(true);
    setMessage('Memeriksa rincian biaya dari server…');
    try {
      const result = await client.quote(input, abort.signal);
      if (sequence !== quoteRequest.current.sequence) return;
      if (!product?.terms || result.terms_version !== product.terms.version) {
        setMessage(
          'Ketentuan berubah. Muat ulang ketentuan sebelum melanjutkan.',
        );
        return;
      }
      setQuote(result);
      setMessage(
        'Rincian biaya siap ditinjau. Unit belum ditahan; persetujuan ketentuan diperlukan sebelum mengirim pesanan.',
      );
    } catch (error) {
      if (sequence === quoteRequest.current.sequence) {
        if (
          error instanceof CheckoutError &&
          (error.status === 404 || error.code === 'PACKAGE_VERSION_CONFLICT')
        ) {
          reloadCatalog(true);
          setMessage(
            'Paket berubah atau ditarik. Pilih paket yang tersedia dan periksa kembali biaya.',
          );
          return;
        }
        setMessage(
          error instanceof CheckoutError &&
            [400, 429, 503].includes(error.status)
            ? checkoutFailure(error)
            : 'Rincian biaya belum dapat dimuat. Periksa koneksi Anda dan coba kembali.',
        );
      }
    } finally {
      if (sequence === quoteRequest.current.sequence) setQuoting(false);
    }
  }
  async function send() {
    if (!attempt.current || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setUncertain(false);
    setMessage('Mengirim pesanan. Mohon tunggu…');
    try {
      const result = await client.checkout(
        attempt.current.body,
        attempt.current.key,
      );
      setReceipt(result);
      attempt.current = null;
      setQuote(null);
      setMessage('Bukti pembuatan diterima. Pembayaran belum terintegrasi.');
    } catch (error) {
      // A later gate/validation failure cannot disprove an earlier lost success.
      // Once uncertain, only a valid replay receipt resolves this attempt.
      const definitive =
        !attempt.current!.uncertain && isDefinitiveFailure(error);
      if (definitive) {
        attempt.current = null;
        if (
          error instanceof CheckoutError &&
          error.code === 'PACKAGE_VERSION_CONFLICT'
        )
          reloadCatalog(true);
        else invalidate();
      } else attempt.current!.uncertain = true;
      setUncertain(!definitive);
      setMessage(
        definitive
          ? checkoutFailure(error)
          : 'Hasil pengiriman belum dapat dipastikan. Coba ulang permintaan yang sama; jangan membuat pesanan baru. Jika layanan belum tersedia, tunggu sebelum mencoba kembali.',
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      sendingRef.current ||
      attempt.current ||
      !quote?.package ||
      !consent ||
      !product?.terms
    )
      return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? '').trim();
    const input = request();
    const preferred = text('preferred_time');
    // This datetime-local field is explicitly Jakarta wall time, independent of
    // browser timezone; the backend validates and converts the timestamp to UTC.
    const fulfillment: CheckoutRequest['fulfillment'] =
      method === 'PICKUP'
        ? { type: 'PICKUP' }
        : {
            type: 'DELIVERY',
            region,
            address: text('address'),
            preferred_time: `${preferred}:00+07:00`,
          };
    attempt.current = {
      key: crypto.randomUUID(),
      uncertain: false,
      body: {
        product_slug: PRODUCT_SLUG,
        rental_start: input.rental_start,
        rental_end: input.rental_end,
        quantity: input.quantity,
        customer: {
          full_name: text('full_name'),
          whatsapp: text('whatsapp'),
          ...(text('email') ? { email: text('email') } : {}),
        },
        event: {
          date: text('event_date'),
          ...(text('notes') ? { notes: text('notes') } : {}),
        },
        fulfillment,
        payment_choice: payment,
        accepted_terms_version: quote.terms_version,
        package: {
          id: quote.package.id,
          revision_id: quote.package.revision_id,
        },
      },
    };
    await send();
  }
  const locked = sending || uncertain || !!receipt;
  let periodText = 'Satu hari maupun beberapa hari dapat dipilih.';
  let days: number | undefined;
  try {
    const p = usagePeriod(selection);
    days = p.days;
    periodText = `${selection.start}${selection.mode === 'range' ? ` sampai ${selection.last}` : ''} · ${p.days} hari pemakaian · ${p.quantity} unit`;
  } catch {
    /* Initial/invalid selection has no duration. */
  }
  const rate = offer?.rates.find(
    (entry) => entry.days === (offer.description ? 1 : days),
  );
  return (
    <CustomerShell>
      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-300 mx-auto px-5 md:px-10 py-10 md:py-16"
      >
        <Link href={PRODUCT_URL} className="text-sm text-text-muted">
          ← Kembali ke produk
        </Link>
        <p className="mt-8 text-xs uppercase tracking-[0.2em] text-accent font-semibold">
          Rencanakan acara Anda
        </p>
        <h1 className="text-4xl md:text-5xl mt-3 mb-4">
          Lengkapi pesanan Anda.
        </h1>
        <p className="text-text-muted max-w-2xl leading-relaxed">
          Pilih periode dan paket, tinjau biaya, lalu lengkapi detail acara.
          Jaminan dicatat terpisah dari pembayaran sewa.
        </p>
        {receipt ? (
          <Receipt receipt={receipt} />
        ) : (
          <form
            ref={form}
            onSubmit={submit}
            aria-label="Form pemesanan"
            className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] items-start"
          >
            <div className="lg:hidden p-5 bg-surface rounded-card border border-solid border-border">
              <p className="font-semibold mt-0">Ringkasan biaya</p>
              <p className="text-sm text-text-muted">
                {quote
                  ? `${rupiah(quote.rental_total)} total sewa · ${rupiah(quote.initial_payment)} dibayar sekarang`
                  : 'Rincian biaya akan muncul setelah diperiksa oleh server.'}
              </p>
              <a
                href="#rincian-pesanan"
                className="text-sm inline-flex items-center min-h-11"
              >
                Tinjau biaya & ketentuan
              </a>
            </div>
            <fieldset
              disabled={locked}
              className="border-0 m-0 p-0 min-w-0 grid gap-6"
            >
              <legend className="sr-only">Detail pesanan</legend>
              <section className="p-5 md:p-8 bg-surface rounded-card border border-solid border-border">
                <h2 className="text-2xl mt-0">01 · Periode pemakaian</h2>
                <fieldset className="m-0 mb-5 p-0 border-0 flex gap-6 flex-wrap">
                  <legend className="sr-only">Jenis periode</legend>
                  {(['single', 'range'] as const).map((mode) => (
                    <label
                      key={mode}
                      className="min-h-11 flex items-center gap-2"
                    >
                      <input
                        type="radio"
                        name="period_mode"
                        checked={selection.mode === mode}
                        onChange={() => changePeriod({ mode })}
                      />
                      {mode === 'single' ? 'Satu hari' : 'Beberapa hari'}
                    </label>
                  ))}
                </fieldset>
                <div className="grid sm:grid-cols-2 items-start gap-4">
                  <TextField
                    name="start"
                    label={
                      selection.mode === 'single'
                        ? 'Tanggal pemakaian'
                        : 'Tanggal mulai'
                    }
                    type="date"
                    required
                    value={selection.start}
                    onChange={(e) => changePeriod({ start: e.target.value })}
                  />
                  {selection.mode === 'range' && (
                    <TextField
                      label="Tanggal terakhir dipakai"
                      type="date"
                      required
                      value={selection.last}
                      onChange={(e) => changePeriod({ last: e.target.value })}
                    />
                  )}
                  <TextField
                    label="Jumlah unit"
                    value={selection.quantity}
                    onChange={(e) => changePeriod({ quantity: e.target.value })}
                    type="number"
                    min={1}
                    step={1}
                  />
                </div>
                <p className="text-sm text-text-muted">
                  {periodText}. Tanggal terakhir masih termasuk pemakaian.
                </p>
              </section>
              <section
                aria-labelledby="checkout-package"
                className="min-w-0 p-5 md:p-8 bg-surface rounded-card border border-solid border-border"
              >
                <h2 id="checkout-package" className="text-2xl mt-0">
                  Paket sewa
                </h2>
                {packages === 'loading' && (
                  <Feedback kind="loading">Memuat pilihan paket…</Feedback>
                )}
                {packages === 'error' && (
                  <>
                    <Feedback kind="error">
                      Pilihan paket belum dapat dimuat.
                    </Feedback>
                    <Button variant="secondary" onClick={() => reloadCatalog()}>
                      Muat ulang paket
                    </Button>
                  </>
                )}
                {Array.isArray(packages) &&
                  (packages.length === 0 ? (
                    <Feedback kind="empty">
                      Belum ada paket sewa yang tersedia untuk dipesan.
                    </Feedback>
                  ) : (
                    <SelectField
                      label="Pilih paket"
                      required
                      value={offer ? selectedPackage : ''}
                      onChange={(event) => {
                        invalidate();
                        setSelectedPackage(event.target.value);
                        setMessage(
                          'Periksa rincian biaya untuk paket dan periode yang dipilih.',
                        );
                      }}
                    >
                      <option value="">Pilih paket sewa</option>
                      {packages.map((entry) => (
                        <option key={entry.id} value={packageKey(entry)}>
                          {entry.name}
                        </option>
                      ))}
                    </SelectField>
                  ))}
                {offer && (
                  <>
                    <PackageContents offer={offer} />
                    {rate && (
                      <p className="text-sm">
                        Tarif{' '}
                        {offer.description ? 'harian' : `${rate.days} hari`} per
                        unit <strong>{rupiah(rate.amount)}</strong>
                      </p>
                    )}
                    {days !== undefined && !rate && (
                      <Feedback kind="notice">
                        Paket ini belum memiliki tarif untuk {days} hari. Pilih
                        durasi atau paket lain.
                      </Feedback>
                    )}
                    {!offer.description && (
                      <details className="mt-4 text-sm">
                        <summary className="flex min-h-11 cursor-pointer items-center font-medium underline underline-offset-4">
                          Lihat tarif menurut durasi
                        </summary>
                        <dl className="space-y-2">
                          {offer.rates.map(({ days, amount }) => (
                            <div
                              key={days}
                              className="flex flex-wrap justify-between gap-x-3"
                            >
                              <dt>{days} hari per unit</dt>
                              <dd className="m-0 font-medium tabular-nums">
                                {rupiah(amount)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    )}
                  </>
                )}
              </section>
              <section className="p-5 md:p-8 bg-surface rounded-card border border-solid border-border">
                <h2 className="text-2xl mt-0">02 · Data pemesan & acara</h2>
                <div className="grid sm:grid-cols-2 items-start gap-4">
                  <TextField
                    name="full_name"
                    label="Nama lengkap"
                    autoComplete="name"
                    required
                    maxLength={150}
                  />
                  <TextField
                    name="whatsapp"
                    label="Nomor WhatsApp"
                    type="tel"
                    autoComplete="tel"
                    required
                    maxLength={64}
                    hint="Contoh format: 08… atau +62…"
                  />
                  <TextField
                    name="email"
                    label="Email (opsional)"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                  />
                  <TextField
                    name="event_date"
                    label="Tanggal acara"
                    type="date"
                    required
                  />
                </div>
                <label className="grid gap-2 mt-4 text-sm font-semibold">
                  Catatan acara (opsional)
                  <textarea
                    name="notes"
                    maxLength={2500}
                    rows={3}
                    className="w-full box-border p-3 rounded-control border border-solid border-control-border bg-surface text-text [font:inherit] focus-visible:outline-primary"
                  />
                </label>
              </section>
              <section className="p-5 md:p-8 bg-surface rounded-card border border-solid border-border">
                <h2 className="text-2xl mt-0">03 · Pemenuhan pesanan</h2>
                <SelectField
                  label="Metode penerimaan"
                  value={method}
                  onChange={(e) => {
                    invalidate();
                    setMethod(e.target.value as typeof method);
                  }}
                >
                  <option value="PICKUP">Ambil sendiri</option>
                  <option value="DELIVERY">Diantar</option>
                </SelectField>
                {method === 'DELIVERY' && (
                  <div className="grid gap-4 mt-4">
                    <SelectField
                      label="Wilayah pengiriman"
                      required
                      value={region}
                      onChange={(e) => {
                        invalidate();
                        setRegion(e.target.value);
                      }}
                    >
                      <option value="">Pilih wilayah yang tersedia</option>
                      {product?.regions.map((item) => (
                        <option key={item.code} value={item.code}>
                          {item.label}
                        </option>
                      ))}
                    </SelectField>
                    <TextField
                      name="address"
                      label="Alamat pengiriman"
                      autoComplete="street-address"
                      maxLength={2000}
                      required
                    />
                    <TextField
                      name="preferred_time"
                      label="Waktu pengiriman yang diinginkan (WIB)"
                      type="datetime-local"
                      step={60}
                      required
                      hint="Gunakan waktu Jakarta (WIB). Waktu yang diinginkan tetap mengikuti persetujuan operasional."
                    />
                  </div>
                )}
                <p className="text-sm text-text-muted">
                  Metode penerimaan mengikuti ketentuan yang disetujui. Server
                  memeriksa kelayakan pilihan Anda.
                </p>
              </section>
            </fieldset>
            <aside
              id="rincian-pesanan"
              className="bg-surface border border-solid border-border rounded-card p-5 md:p-8 lg:sticky lg:top-6"
            >
              <h2 className="text-2xl mt-0">Rincian pesanan</h2>
              <p className="text-text-muted text-sm">
                {product?.name ?? 'Standing rotary'} · {periodText}
              </p>
              <SelectField
                label="Pilihan pembayaran"
                disabled={locked}
                value={payment}
                onChange={(e) => {
                  invalidate();
                  setPayment(e.target.value as typeof payment);
                }}
              >
                <option value="DP">DP sesuai ketentuan</option>
                <option value="FULL">Lunas biaya sewa</option>
              </SelectField>
              {catalogState === 'loading' && (
                <Feedback kind="loading">Memuat ketentuan produk…</Feedback>
              )}
              {catalogState === 'error' && (
                <Feedback kind="error">
                  Ketentuan produk belum dapat dimuat. Coba muat ulang.
                </Feedback>
              )}
              {catalogState === 'ready' && !product?.terms && (
                <Feedback kind="notice">
                  Harga dan ketentuan belum tersedia. Pemesanan belum dapat
                  dilanjutkan.
                </Feedback>
              )}
              <div className="flex flex-wrap gap-3 my-5">
                <Button
                  disabled={
                    locked ||
                    catalogState !== 'ready' ||
                    !product?.terms ||
                    !offer ||
                    (days !== undefined && !rate)
                  }
                  pending={quoting}
                  pendingLabel="Memeriksa biaya…"
                  onClick={checkQuote}
                >
                  Periksa rincian biaya
                </Button>
                <Button
                  variant="secondary"
                  disabled={locked}
                  onClick={() => reloadCatalog()}
                >
                  Muat ulang ketentuan
                </Button>
              </div>
              {quote && (
                <>
                  {quote.package && (
                    <p className="font-semibold wrap-anywhere">
                      {quote.package.name}
                    </p>
                  )}
                  <PriceSummary price={quote} />
                </>
              )}
              <p className="text-xs text-text-muted leading-relaxed">
                Sisa di atas adalah perkiraan setelah pembayaran pilihan Anda,
                bukan saldo pembayaran terverifikasi. Jaminan manual tidak
                termasuk pembayaran sewa. Pengecekan biaya tidak menahan stok.
              </p>
              {product?.terms && (
                <details className="border-x-0 border-y border-solid border-border py-4 my-5">
                  <summary className="cursor-pointer min-h-11">
                    Baca ketentuan sewa
                  </summary>
                  {(
                    ['rental', 'deposit', 'cancellation', 'privacy'] as const
                  ).map((key) => (
                    <p
                      key={key}
                      className="whitespace-pre-wrap text-sm leading-relaxed"
                    >
                      {product.terms![key]}
                    </p>
                  ))}
                </details>
              )}
              <label className="flex gap-3 items-start text-sm leading-relaxed min-h-11">
                <input
                  type="checkbox"
                  required
                  checked={consent}
                  disabled={!quote || locked}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-1 size-5 shrink-0"
                />
                Saya menyetujui ketentuan sewa, pembatalan, jaminan, dan privasi
                yang ditampilkan.
              </label>
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="my-5 p-4 bg-surface-soft rounded-control text-sm leading-relaxed"
              >
                {message}
              </div>
              {uncertain ? (
                <Button pending={sending} onClick={send}>
                  Coba ulang permintaan yang sama
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={!quote || !consent || locked}
                  pending={sending}
                >
                  Kirim pesanan
                </Button>
              )}
              {uncertain && (
                <p className="text-sm text-warning">
                  Data dikunci agar percobaan ulang tidak membuat pesanan
                  berbeda. Tetap di halaman ini; data dan kunci tidak disimpan
                  setelah halaman ditutup.
                </p>
              )}
              <p className="text-xs text-text-muted">
                Konfirmasi pembayaran hanya berasal dari verifikasi server.
                Halaman ini tidak mensimulasikan pembayaran berhasil.
              </p>
            </aside>
          </form>
        )}
      </main>
    </CustomerShell>
  );
}
