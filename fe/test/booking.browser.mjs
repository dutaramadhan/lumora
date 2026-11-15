import { releaseWidths } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

export async function checkBooking(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'id-ID',
  });
  const page = await context.newPage(),
    errors = [],
    calls = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = '11111111-1111-4111-8111-111111111111',
    csrf = 'a'.repeat(64);
  let lookupMode = 'wrong',
    readMode = 'ready',
    logoutMode = 'fail',
    status = 'AWAITING_PAYMENT',
    held;
  function booking() {
    return {
      data: {
        reservation_id: id,
        booking_code: 'LMR-TEST',
        status,
        rental_start: '2026-11-05',
        rental_end: '2026-11-09',
        quantity: 2,
        hold_expires_at: '2020-11-01T00:30:00Z',
        product: { slug: 'standing-rotary-premium' },
        package: {
          id,
          revision_id: id,
          name: 'Paket historis fixture',
          items: [{ name: 'Box saat dipesan', quantity: 2 }],
        },
        agreement_price: {
          currency: 'IDR',
          rental_total: '9007199254740993',
          dp_due: '4503599627370497',
          deposit_expected: '802',
          is_original_agreement: true,
        },
        financials: {
          available: false,
          net_paid: null,
          outstanding: null,
          deposit_collected: null,
          deposit_used: null,
          deposit_refunded: null,
        },
        csrf_token: csrf,
        context_expires_at: new Date(
          Date.now() + (lookupMode === 'expiring' ? 1500 : 900000),
        ).toISOString(),
        internal_notes: 'private SQL fixture',
        customer_whatsapp: 'private phone',
      },
    };
  }
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    calls.push({
      path,
      method: req.method(),
      body: req.postData(),
      headers: req.headers(),
    });
    const failed = (code, retry) =>
      route.fulfill({
        status: code,
        headers: retry ? { 'Retry-After': '1' } : {},
        json: { error: { message: 'private SQL fixture' } },
      });
    if (path === '/api/booking/lookup') {
      assert.deepEqual(req.postDataJSON(), {
        booking_code: 'LMR-TEST',
        whatsapp: '081111111111',
      });
      if (lookupMode === 'wrong') return failed(404);
      if (lookupMode === 'throttle') return failed(429, true);
      return route.fulfill({ json: booking() });
    }
    if (path === '/api/booking/logout') {
      assert.equal(req.headers()['x-csrf-token'], csrf);
      assert.deepEqual(req.postDataJSON(), {});
      if (logoutMode === 'fail') return failed(500);
      return failed(401);
    }
    assert.equal(path, `/api/booking/${id}`);
    assert.equal(req.method(), 'GET');
    if (readMode === 'slow') {
      held = route;
      return;
    }
    if (readMode === 'network') return route.abort('failed');
    if (readMode === '401') return failed(401);
    if (readMode === 'other') {
      const b = booking();
      b.data.reservation_id = '22222222-2222-4222-8222-222222222222';
      return route.fulfill({ json: b });
    }
    return route.fulfill({ json: booking() });
  });
  const form = () => page.getByRole('form', { name: 'Verifikasi booking' });
  async function lookup() {
    await form().getByLabel('Kode booking').fill('LMR-TEST');
    await form().getByLabel('Nomor WhatsApp').fill('081111111111');
    await form().getByRole('button', { name: 'Verifikasi booking' }).click();
  }
  const detail = () => page.locator('[data-booking-private]');
  try {
    const response = await page.goto(
      `${base}/booking/LMR-TEST?status=CONFIRMED`,
    );
    assert.match(response.headers()['cache-control'], /private/);
    assert.match(response.headers()['cache-control'], /no-store/);
    assert.equal(response.headers()['referrer-policy'], 'no-referrer');
    assert.match(response.headers()['x-robots-tag'], /noindex/);
    assert.equal(
      await page.locator('meta[name="robots"]').getAttribute('content'),
      'noindex, nofollow',
    );
    assert.equal(
      await form().getByLabel('Kode booking').inputValue(),
      'LMR-TEST',
    );
    assert.equal(calls.length, 0);
    assert.equal(await detail().count(), 0);
    await lookup();
    await page.getByText(/Booking tidak dapat diverifikasi/).waitFor();
    assert.equal(await detail().count(), 0);
    assert.doesNotMatch(await page.innerText('body'), /private SQL fixture/);
    lookupMode = 'throttle';
    await lookup();
    await page.getByText(/Terlalu banyak percobaan/).waitFor();
    assert.equal(await form().getByRole('button').isDisabled(), true);
    await page.waitForFunction(
      () => !document.querySelector('form button')?.disabled,
    );
    lookupMode = 'ready';
    await lookup();
    await page
      .getByRole('heading', { name: 'LMR-TEST', exact: true })
      .waitFor();
    assert.match(await detail().innerText(), /4 hari pemakaian · 2 unit/);
    await detail().getByText('Paket historis fixture').waitFor();
    await detail().getByText('2 × Box saat dipesan').waitFor();
    assert.ok(calls.every(({ path }) => path.startsWith('/api/booking/')));
    assert.match(
      await detail().innerText(),
      /5 November 2026 sampai 8 November 2026/,
    );
    assert.match(await detail().innerText(), /9\.007\.199\.254\.740\.993/);
    assert.match(
      await detail().innerText(),
      /Status pembayaran belum tersedia/,
    );
    assert.equal(await page.locator('[aria-current="step"]').count(), 1);
    assert.match(
      await page.locator('[aria-current="step"]').innerText(),
      /Menunggu pembayaran/,
    );
    status = 'CONFIRMED';
    await page.getByRole('button', { name: 'Perbarui status' }).click();
    await page
      .locator('[aria-current="step"]')
      .getByText(/Pesanan dikonfirmasi/)
      .waitFor();
    assert.match(
      await detail().innerText(),
      /tidak berarti biaya sewa sudah lunas/,
    );
    for (const width of [320, ...releaseWidths]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `overflow ${width}`,
      );
    }
    if (process.env.BOOKING_SCREENSHOT) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${process.env.BOOKING_SCREENSHOT}_desktop.png`,
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: `${process.env.BOOKING_SCREENSHOT}_mobile.png`,
        fullPage: true,
      });
    }
    await page
      .getByRole('link', { name: 'Cek status booking', exact: true })
      .click();
    await form().waitFor();
    assert.equal(await detail().count(), 0);
    assert.equal(await form().getByLabel('Kode booking').inputValue(), '');
    await lookup();
    await page
      .getByRole('heading', { name: 'LMR-TEST', exact: true })
      .waitFor();
    readMode = 'network';
    await page.getByRole('button', { name: 'Perbarui status' }).click();
    await page.getByRole('button', { name: 'Periksa sesi kembali' }).waitFor();
    assert.equal(await detail().count(), 0);
    readMode = 'other';
    await page.getByRole('button', { name: 'Periksa sesi kembali' }).click();
    await page.getByRole('button', { name: 'Periksa sesi kembali' }).waitFor();
    assert.equal(await detail().count(), 0);
    readMode = 'ready';
    status = 'EXPIRED';
    await page.getByRole('button', { name: 'Periksa sesi kembali' }).click();
    await page
      .getByText(
        'Status saat ini: Reservasi kedaluwarsa. Tahap selanjutnya tidak ditandai selesai.',
      )
      .waitFor();
    assert.equal(await page.locator('[aria-current="step"]').count(), 0);
    // Synchronous shield protects DOM before React commits; visible restoration
    // performs a scoped GET, never an automatic new lookup.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await detail().count(), 0);
    status = 'CONFIRMED';
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page
      .getByRole('heading', { name: 'LMR-TEST', exact: true })
      .waitFor();
    readMode = 'slow';
    await page.getByRole('button', { name: 'Perbarui status' }).click();
    while (!held) await delay(10);
    await page.evaluate(() => {
      const c = new BroadcastChannel('lumora-booking-access');
      c.postMessage('changed');
      setTimeout(() => c.close(), 100);
    });
    await page.getByText(/Akses booking berubah di tab lain/).waitFor();
    await held.fulfill({ json: booking() }).catch(() => {});
    await delay(100);
    assert.equal(await detail().count(), 0);
    readMode = 'ready';
    await lookup();
    await page
      .getByRole('heading', { name: 'LMR-TEST', exact: true })
      .waitFor();
    await page.getByRole('button', { name: 'Tutup akses booking' }).click();
    await page.getByText(/Keluar belum terkonfirmasi/).waitFor();
    assert.equal(await detail().count(), 0);
    logoutMode = 'expired';
    await page
      .getByRole('button', { name: 'Coba akhiri sesi kembali' })
      .click();
    await page.getByText(/Sesi akses telah berakhir/).waitFor();
    lookupMode = 'expiring';
    await lookup();
    await page
      .getByRole('heading', { name: 'LMR-TEST', exact: true })
      .waitFor();
    await page.getByText(/Sesi akses berakhir/).waitFor();
    assert.equal(await detail().count(), 0);
    assert.deepEqual(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
      { local: 0, session: 0 },
    );
    assert.equal(calls.filter((c) => c.path.endsWith('/lookup')).length, 6);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
  }
}
