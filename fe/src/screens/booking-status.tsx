'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { CustomerShell } from '../components/customer/site-shell';
import { PackageContents } from '../components/customer/package-contents';
import { usePathname } from 'next/navigation';
import { Button, TextField } from '../components/ui/controls';
import {
  BookingError,
  bookingFailure,
  createBookingClient,
  reservationLabels,
  type Booking,
} from '../lib/api/booking';
import { rupiah } from '../lib/api/public-catalog';
import { BookingPayments } from '../components/customer/booking-payments';
import { PaymentHandoff } from '../components/customer/payment-handoff';
import {
  createFinalPayment,
  paymentFailure,
  PaymentError,
  type PaymentSession,
} from '../lib/api/payments';

const client = createBookingClient();
type Scope = Pick<Booking, 'id' | 'code' | 'csrf' | 'expires'>;
const stages = [
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'ON_RENT',
  'RETURNED',
  'COMPLETED',
] as const;
function localDate(value: string) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}
function BookingDetails({
  booking,
  paymentControls,
}: {
  booking: Booking;
  paymentControls: ReactNode;
}) {
  return (
    <div
      data-booking-private
      className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
    >
      <section className="p-6 md:p-8 bg-surface border border-solid border-border rounded-card">
        <p className="text-xs text-accent uppercase tracking-widest">
          Booking Anda
        </p>
        <h2 className="text-2xl break-all">{booking.code}</h2>
        <p className="font-semibold">{reservationLabels[booking.status]}</p>
        <dl className="grid gap-2 text-sm leading-relaxed [&_dd]:m-0">
          <dt className="text-text-muted">Periode pemakaian</dt>
          <dd>
            {localDate(booking.start)}
            {booking.last !== booking.start
              ? ` sampai ${localDate(booking.last)}`
              : ''}
          </dd>
          <dd>
            {booking.days} hari pemakaian · {booking.quantity} unit standing
            rotary
          </dd>
        </dl>
        {booking.package && (
          <>
            <h3 className="mt-6 mb-0 text-lg">Paket yang dipesan</h3>
            <PackageContents offer={booking.package} />
          </>
        )}
        <p className="text-xs text-text-muted">
          Tanggal terakhir masih termasuk pemakaian. Jam serah terima dan
          pengembalian mengikuti ketentuan yang disetujui.
        </p>
        {booking.holdExpires && (
          <p className="text-sm">
            Batas waktu hold yang tercatat:{' '}
            <time dateTime={booking.holdExpires}>
              {new Intl.DateTimeFormat('id-ID', {
                dateStyle: 'long',
                timeStyle: 'short',
                timeZone: 'Asia/Jakarta',
              }).format(new Date(booking.holdExpires))}{' '}
              WIB
            </time>
            . Berlalunya waktu tidak menetapkan status pembayaran atau pelepasan
            unit dari halaman ini.
          </p>
        )}
        <h3 className="text-xl mt-8">Tahapan pesanan</h3>
        <p className="text-xs text-text-muted">
          Panduan tahapan, bukan riwayat aktivitas. Hanya status saat ini yang
          ditandai; beberapa tahap dapat dilewati sesuai pemenuhan.
        </p>
        <ol className="list-none p-0 grid gap-3">
          {stages.map((stage) => (
            <li
              key={stage}
              aria-current={booking.status === stage ? 'step' : undefined}
              className={`p-3 border border-solid rounded-control text-sm ${booking.status === stage ? 'border-primary bg-surface-soft font-semibold' : 'border-border text-text-muted'}`}
            >
              {reservationLabels[stage]}
              {booking.status === stage ? ' · Status saat ini' : ''}
            </li>
          ))}
        </ol>
        {['CANCELLED', 'EXPIRED'].includes(booking.status) && (
          <p className="text-warning font-semibold">
            Status saat ini: {reservationLabels[booking.status]}. Tahap
            selanjutnya tidak ditandai selesai.
          </p>
        )}
        <p className="text-sm text-text-muted">
          Riwayat aktivitas belum tersedia dari layanan.
        </p>
      </section>
      <section className="p-6 md:p-8 bg-surface border border-solid border-border rounded-card self-start">
        {booking.payments ? (
          <BookingPayments booking={booking}>{paymentControls}</BookingPayments>
        ) : (
          <>
            <h2 className="text-2xl mt-0">Pembayaran & jaminan</h2>
            <p className="text-sm leading-relaxed">
              Status pembayaran belum tersedia. Status reservasi dikonfirmasi
              tidak berarti biaya sewa sudah lunas. Informasi peninjauan dana
              belum tersedia.
            </p>
            <h3 className="text-lg">Perjanjian awal</h3>
            <dl className="grid grid-cols-[1fr_auto] gap-3 text-sm [&_dd]:m-0 [&_dd]:text-right">
              <dt>Total sewa awal</dt>
              <dd>{rupiah(booking.agreement.rental)}</dd>
              <dt>DP sesuai perjanjian</dt>
              <dd>{rupiah(booking.agreement.dp)}</dd>
              <dt>Jaminan yang diharapkan</dt>
              <dd>{rupiah(booking.agreement.deposit)}</dd>
            </dl>
            <p className="text-xs text-text-muted">
              Nominal perjanjian awal adalah catatan historis, bukan saldo
              pembayaran terkini. Jaminan manual terpisah dari penerimaan sewa.
            </p>
            <dl className="grid grid-cols-[1fr_auto] gap-3 border-x-0 border-y border-solid border-border py-5 text-sm [&_dd]:m-0 [&_dd]:text-right">
              {[
                'Pembayaran bersih',
                'Sisa tagihan',
                'Jaminan diterima',
                'Jaminan digunakan',
                'Jaminan dikembalikan',
              ].map((label) => (
                <div key={label} className="contents">
                  <dt>{label}</dt>
                  <dd className="text-text-muted">Belum tersedia</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm">
              Instruksi pelunasan belum tersedia. Halaman ini tidak memulai atau
              mengonfirmasi pembayaran.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
function BookingView() {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [payBusy, setPayBusy] = useState(false),
    [finalStarted, setFinalStarted] = useState(false),
    [payMessage, setPayMessage] = useState(''),
    [paySession, setPaySession] = useState<PaymentSession | null>(null);
  const finalAttempt = useRef<{ id: string; key: string } | null>(null),
    paying = useRef(false);
  const [busy, setBusy] = useState(false);
  const [retryRead, setRetryRead] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [message, setMessage] = useState(
    'Verifikasi kode booking dan nomor WhatsApp yang digunakan saat pemesanan.',
  );
  const [blockedUntil, setBlockedUntil] = useState(0),
    [now, setNow] = useState(0);
  const code = useRef<HTMLInputElement>(null),
    phone = useRef<HTMLInputElement>(null);
  const scope = useRef<Scope | null>(null),
    pendingLogout = useRef<Scope | null>(null);
  const request = useRef<{ sequence: number; abort: AbortController | null }>({
    sequence: 0,
    abort: null,
  });
  const channel = useRef<BroadcastChannel | null>(null);
  const shield = useCallback((forget = false) => {
    setPaySession(null);
    setPayMessage('');
    setPayBusy(false);
    paying.current = false;
    if (forget) {
      setFinalStarted(false);
      finalAttempt.current = null;
      setPayMessage('');
    }
    document.documentElement.dataset.bookingHidden = 'true';
    request.current.sequence++;
    request.current.abort?.abort();
    setBooking(null);
    setBusy(false);
    setRetryRead(false);
    if (phone.current) phone.current.value = '';
    if (forget) scope.current = null;
  }, []);
  async function finalPayment() {
    const current = scope.current;
    if (
      !booking ||
      !current ||
      paying.current ||
      document.hidden ||
      pendingLogout.current
    )
      return;
    finalAttempt.current ??= { id: current.id, key: crypto.randomUUID() };
    if (finalAttempt.current.id !== current.id) return;
    const attempt = finalAttempt.current,
      sequence = request.current.sequence;
    setFinalStarted(true);
    paying.current = true;
    setPayBusy(true);
    setPaySession(null);
    setPayMessage('Menyiapkan pelunasan dari saldo yang diverifikasi server…');
    try {
      const result = await createFinalPayment(
        current.id,
        current.csrf,
        attempt.key,
      );
      if (
        sequence !== request.current.sequence ||
        document.hidden ||
        scope.current?.id !== current.id
      )
        return;
      setPaySession(result);
      setPayMessage(
        'Halaman pelunasan tersedia. Ini belum merupakan pembayaran yang terverifikasi.',
      );
    } catch (error) {
      if (sequence !== request.current.sequence) return;
      setPayMessage(paymentFailure(error));
      if (
        error instanceof PaymentError &&
        [401, 403, 404].includes(error.status)
      ) {
        shield(true);
        setMessage(paymentFailure(error));
      }
    } finally {
      if (sequence === request.current.sequence) {
        paying.current = false;
        setPayBusy(false);
      }
    }
  }
  const publish = useCallback((result: Booking) => {
    if (Date.parse(result.expires) <= Date.now()) throw new BookingError(401);
    scope.current = {
      id: result.id,
      code: result.code,
      csrf: result.csrf,
      expires: result.expires,
    };
    setBooking(result);
    setBusy(false);
    setRetryRead(false);
    document.documentElement.dataset.bookingHidden = 'false';
    setMessage(
      'Status booking telah diperbarui. Anda dapat memeriksa kembali tanpa memasukkan ulang data verifikasi.',
    );
  }, []);
  const refresh = useCallback(async () => {
    const current = scope.current;
    if (!current || pendingLogout.current || document.hidden) return;
    shield();
    if (Date.parse(current.expires) <= Date.now()) {
      scope.current = null;
      setMessage(bookingFailure(new BookingError(401)));
      return;
    }
    const sequence = ++request.current.sequence,
      abort = new AbortController();
    request.current.abort = abort;
    setBusy(true);
    setMessage('Memeriksa ulang sesi dan status booking…');
    try {
      const result = await client.read(current.id, current.code, abort.signal);
      if (sequence === request.current.sequence && !document.hidden)
        publish(result);
    } catch (error) {
      if (sequence !== request.current.sequence) return;
      if (
        error instanceof BookingError &&
        [401, 403, 404].includes(error.status)
      )
        scope.current = null;
      setRetryRead(!!scope.current);
      setMessage(bookingFailure(error));
    } finally {
      if (sequence === request.current.sequence) setBusy(false);
    }
  }, [shield, publish]);
  useEffect(() => {
    // Provider return parameters are untrusted and unnecessary for paired lookup.
    if (window.location.search)
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname,
      );
    const segment = window.location.pathname.split('/')[2];
    if (segment && code.current) {
      try {
        const value = decodeURIComponent(segment);
        if (/^[A-Za-z0-9_-]{1,64}$/.test(value)) code.current.value = value;
      } catch {
        /* Never treat route text as access proof. */
      }
    }
    const hide = () => {
      shield();
      setMessage(
        'Akses disembunyikan. Verifikasi sesi diperlukan sebelum data ditampilkan kembali.',
      );
    };
    const visibility = () => {
      if (document.hidden) hide();
      else void refresh();
    };
    const focus = () => {
      if (!document.hidden) void refresh();
    };
    channel.current =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel('lumora-booking-access');
    if (channel.current)
      channel.current.onmessage = () => {
        shield(true);
        setMessage(
          'Akses booking berubah di tab lain. Verifikasi kembali untuk melanjutkan.',
        );
      };
    const timer = setInterval(() => {
      setNow(Date.now());
      const current = scope.current ?? pendingLogout.current;
      if (current && Date.parse(current.expires) <= Date.now()) {
        shield(true);
        pendingLogout.current = null;
        setLogoutPending(false);
        setMessage(bookingFailure(new BookingError(401)));
      }
    }, 500);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', focus);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      shield(true);
      clearInterval(timer);
      channel.current?.close();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', focus);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visibility);
      delete document.documentElement.dataset.bookingHidden;
    };
  }, [refresh, shield]);
  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pendingLogout.current || blockedUntil > Date.now()) return;
    const submittedCode = code.current?.value ?? '',
      whatsapp = phone.current?.value ?? '';
    shield(true);
    setBusy(true);
    setMessage('Memverifikasi booking…');
    const sequence = ++request.current.sequence,
      abort = new AbortController();
    request.current.abort = abort;
    try {
      const result = await client.lookup(submittedCode, whatsapp, abort.signal);
      if (sequence !== request.current.sequence || document.hidden) return;
      publish(result);
      channel.current?.postMessage('changed');
    } catch (error) {
      if (sequence !== request.current.sequence) return;
      if (error instanceof BookingError && error.status === 429) {
        setBlockedUntil(Date.now() + error.retryAfter * 1000);
        setNow(Date.now());
      }
      setMessage(bookingFailure(error));
    } finally {
      if (sequence === request.current.sequence) setBusy(false);
    }
  }
  async function logout() {
    if (busy) return;
    pendingLogout.current ??= scope.current;
    if (!pendingLogout.current) return;
    shield(true);
    setBusy(true);
    setLogoutPending(true);
    channel.current?.postMessage('changed');
    setMessage('Menyembunyikan akses dan mengakhiri sesi…');
    try {
      await client.logout(pendingLogout.current.csrf);
    } catch (error) {
      if (!(error instanceof BookingError && error.status === 401)) {
        setBusy(false);
        setMessage(
          'Data disembunyikan. Keluar belum terkonfirmasi; coba lagi untuk mengakhiri sesi.',
        );
        return;
      }
    }
    pendingLogout.current = null;
    setLogoutPending(false);
    setBusy(false);
    setMessage(
      'Sesi akses telah berakhir. Verifikasi kembali untuk melihat booking.',
    );
  }
  const seconds = Math.max(0, Math.ceil((blockedUntil - now) / 1000));
  return (
    <CustomerShell>
      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-300 mx-auto px-5 md:px-10 py-10 md:py-16"
      >
        <p className="text-xs uppercase tracking-widest text-accent">
          Pantau pesanan Anda
        </p>
        <h1 className="text-4xl md:text-5xl">Cek status booking.</h1>
        <p className="text-text-muted leading-relaxed max-w-2xl">
          Gunakan kode booking dan WhatsApp saat pemesanan. Kode saja tidak
          dapat membuka detail pesanan.
        </p>
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="my-6 p-4 bg-surface-soft rounded-control text-sm"
        >
          {message}
        </div>
        {!booking && !retryRead && !logoutPending && (
          <form
            method="post"
            onSubmit={lookup}
            aria-label="Verifikasi booking"
            className="max-w-xl p-6 md:p-8 bg-surface border border-solid border-border rounded-card"
          >
            <h2 className="text-2xl mt-0">Buka detail pesanan</h2>
            <TextField
              ref={code}
              label="Kode booking"
              name="booking_code"
              required
              maxLength={64}
              autoComplete="off"
              disabled={busy}
            />
            <TextField
              ref={phone}
              label="Nomor WhatsApp"
              name="whatsapp"
              type="tel"
              required
              maxLength={64}
              autoComplete="off"
              disabled={busy}
              hint="Gunakan nomor yang dicatat saat booking, misalnya 08… atau +62…."
            />
            <Button type="submit" pending={busy} disabled={seconds > 0}>
              Verifikasi booking
            </Button>
            {seconds > 0 && (
              <p className="text-sm text-warning">
                Coba lagi dalam {seconds} detik.
              </p>
            )}
          </form>
        )}
        {booking && (
          <>
            <div className="flex gap-3 flex-wrap mb-6">
              <Button onClick={() => void refresh()}>Perbarui status</Button>
              <Button variant="secondary" onClick={() => void logout()}>
                Tutup akses booking
              </Button>
            </div>
            <BookingDetails
              booking={booking}
              paymentControls={
                <>
                  {booking.payments &&
                    booking.status === 'CONFIRMED' &&
                    BigInt(booking.payments.outstanding) > 0n &&
                    booking.payments.review_attempts === '0' &&
                    booking.payments.unresolved_received_funds === '0' &&
                    (booking.payments.pending_attempts === '0' ||
                      finalStarted) && (
                      <Button
                        pending={payBusy}
                        onClick={() => void finalPayment()}
                      >
                        {finalStarted
                          ? 'Lanjutkan permintaan pelunasan yang sama'
                          : 'Siapkan pelunasan'}
                      </Button>
                    )}
                  {payMessage && (
                    <p role="status" className="text-sm text-text-muted">
                      {payMessage}
                    </p>
                  )}
                  {paySession && (
                    <PaymentHandoff
                      session={paySession}
                      label="Buka pelunasan Midtrans"
                    />
                  )}
                </>
              }
            />
          </>
        )}
        {retryRead && (
          <Button pending={busy} onClick={() => void refresh()}>
            Periksa sesi kembali
          </Button>
        )}
        {logoutPending && (
          <Button pending={busy} onClick={() => void logout()}>
            Coba akhiri sesi kembali
          </Button>
        )}
        <p className="mt-8 text-xs text-text-muted">
          Akses berlaku maksimal 15 menit. Data tidak disimpan di penyimpanan
          browser. Pembayaran hanya ditetapkan melalui verifikasi server.
        </p>
      </main>
    </CustomerShell>
  );
}

export function BookingStatus() {
  const pathname = usePathname();
  // A new route must never reuse the previous booking's verified view/context.
  return <BookingView key={pathname} />;
}
