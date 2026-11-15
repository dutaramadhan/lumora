import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkPayments(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'id-ID',
    }),
    page = await context.newPage(),
    errors = [],
    posts = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = '11111111-1111-4111-8111-111111111111',
    csrf = 'a'.repeat(64),
    paymentId = '22222222-2222-4222-8222-222222222222';
  let status = 'CONFIRMED',
    state = 'PARTIALLY_PAID',
    review = false,
    mode = 'offline',
    pending = false,
    reads = 0,
    held;
  const booking = () => ({
    data: {
      reservation_id: id,
      booking_code: 'LMR-PAY',
      status,
      rental_start: '2090-11-05',
      rental_end: '2090-11-06',
      quantity: 1,
      hold_expires_at: new Date(Date.now() + 60000).toISOString(),
      server_time: new Date().toISOString(),
      product: { slug: 'standing-rotary-premium' },
      agreement_price: {
        currency: 'IDR',
        rental_total: '20000',
        dp_due: '10000',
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
      rental_payments: {
        currency: 'IDR',
        net_paid: review ? '0' : state === 'PAID' ? '20000' : '10000',
        outstanding: review ? '20000' : state === 'PAID' ? '0' : '10000',
        verified_refunds: '0',
        overpaid: '0',
        unresolved_received_funds: review ? '10000' : '0',
        pending_attempts: pending ? '1' : '0',
        review_attempts: review ? '1' : '0',
        state: review ? 'UNPAID' : state,
        attempts: [
          {
            id: paymentId,
            kind: 'FINAL',
            status: review
              ? 'PAID_NEEDS_REVIEW'
              : pending
                ? 'PENDING'
                : state === 'PAID'
                  ? 'PAID'
                  : 'FAILED',
            amount: '10000',
            expires_at: new Date(Date.now() + 600000).toISOString(),
          },
        ],
      },
      csrf_token: csrf,
      context_expires_at: new Date(Date.now() + 900000).toISOString(),
    },
  });
  const ready = {
    data: {
      integration_status: 'READY',
      payment_id: paymentId,
      status: 'PENDING',
      snap_token: paymentId,
      redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${paymentId}`,
    },
  };
  await context.route('**/api/**', async (route) => {
    const r = route.request(),
      path = new URL(r.url()).pathname;
    if (path === '/api/booking/lookup')
      return route.fulfill({ json: booking() });
    if (path === `/api/booking/${id}`) {
      reads++;
      return route.fulfill({ json: booking() });
    }
    if (path === `/api/payments/${id}/final`) {
      posts.push({ body: r.postDataJSON(), headers: r.headers() });
      assert.deepEqual(r.postDataJSON(), {});
      assert.equal(r.headers()['x-csrf-token'], csrf);
      if (mode === 'offline') return route.abort('failed');
      if (mode === 'slow') {
        held = route;
        return;
      }
      if (mode === 'gate')
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: 'FINAL_PAYMENT_NOT_READY',
              message: 'private provider body',
            },
          },
        });
      pending = true;
      return route.fulfill({ json: ready });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND' } },
    });
  });
  const form = () => page.getByRole('form', { name: 'Verifikasi booking' });
  const details = () => page.locator('[data-booking-private]');
  async function lookup() {
    await form().getByLabel('Kode booking').fill('LMR-PAY');
    await form().getByLabel('Nomor WhatsApp').fill('081111111111');
    await form().getByRole('button', { name: 'Verifikasi booking' }).click();
    await details().waitFor();
  }
  async function refresh() {
    const response = page.waitForResponse(`**/api/booking/${id}`);
    await page
      .getByRole('button', { name: 'Perbarui status', exact: true })
      .click();
    await response;
    await details().waitFor();
  }
  try {
    await page.goto(
      `${base}/booking/LMR-PAY?transaction_status=settlement&status_code=200&order_id=forged`,
    );
    assert.equal(await details().count(), 0);
    await lookup();
    await page.getByText('Dibayar sebagian', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).search, '');
    await page
      .getByRole('button', { name: 'Siapkan pelunasan', exact: true })
      .click();
    await page
      .getByText(/Hasil permintaan pembayaran belum dapat dipastikan/)
      .waitFor();
    assert.equal(posts.length, 1);
    mode = 'ready';
    await page
      .getByRole('button', {
        name: 'Lanjutkan permintaan pelunasan yang sama',
        exact: true,
      })
      .click();
    await page.getByRole('link', { name: /Buka pelunasan Midtrans/ }).waitFor();
    assert.equal(posts.length, 2);
    assert.equal(
      posts[0].headers['idempotency-key'],
      posts[1].headers['idempotency-key'],
    );
    assert.equal(
      await page
        .getByRole('link', { name: /Buka pelunasan Midtrans/ })
        .getAttribute('rel'),
      'noopener noreferrer',
    );
    assert.equal(
      await page
        .getByRole('link', { name: /Buka pelunasan Midtrans/ })
        .getAttribute('target'),
      '_blank',
    );
    const handoff = page.getByRole('link', { name: /Buka pelunasan Midtrans/ });
    const target = await handoff.getAttribute('href');
    await page
      .context()
      .route('https://app.sandbox.midtrans.com/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<title>Simulasi Snap</title><main>Snap fixture</main>',
        }),
      );
    const popupReady = page.waitForEvent('popup');
    await handoff.press('Enter');
    const popup = await popupReady;
    await popup.getByText('Snap fixture').waitFor();
    assert.equal(popup.url(), target);
    await popup.close();
    const before = reads;
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await details().waitFor();
    assert.ok(reads > before);
    assert.equal(posts.length, 2);
    assert.equal(
      await page.getByRole('link', { name: /Buka pelunasan Midtrans/ }).count(),
      0,
    );
    await page.getByText('Dibayar sebagian', { exact: true }).waitFor();
    // A return or callback is never independent payment truth.
    review = true;
    pending = false;
    await refresh();
    await page
      .getByText('Dana memerlukan peninjauan Admin', { exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole('button', { name: /pelunasan/ }).count(),
      0,
    );
    review = false;
    state = 'PAID';
    await refresh();
    await page.getByText('Lunas', { exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /pelunasan/ }).count(),
      0,
    );
    state = 'PARTIALLY_PAID';
    status = 'EXPIRED';
    await refresh();
    assert.equal(
      await page.getByRole('button', { name: /pelunasan/ }).count(),
      0,
    );
    status = 'CANCELLED';
    await refresh();
    assert.equal(
      await page.getByRole('button', { name: /pelunasan/ }).count(),
      0,
    );
    status = 'CONFIRMED';
    mode = 'gate';
    await refresh();
    await page
      .getByRole('button', { name: /Lanjutkan permintaan pelunasan/ })
      .click();
    await page.getByText(/Pelunasan online belum dibuka/).waitFor();
    assert.doesNotMatch(await page.innerText('body'), /private provider body/);
    mode = 'slow';
    await page
      .getByRole('button', { name: /Lanjutkan permintaan pelunasan/ })
      .click();
    for (let n = 0; n < 100 && !held; n++) await delay(20);
    assert.ok(held);
    await page.waitForFunction(
      () => document.querySelector('button[aria-busy="true"]') !== null,
    );
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.locator('[data-booking-private]').waitFor({ state: 'detached' });
    await held.fulfill({ json: ready });
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await details().waitFor();
    assert.equal(
      await page.getByRole('link', { name: /Buka pelunasan Midtrans/ }).count(),
      0,
    );
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
      );
    }
    if (process.env.PAYMENTS_SCREENSHOT) {
      await page.screenshot({
        path: process.env.PAYMENTS_SCREENSHOT + '-desktop.png',
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: process.env.PAYMENTS_SCREENSHOT + '-mobile.png',
        fullPage: true,
      });
    }
    const storage = await page.evaluate(() => [
      localStorage.length,
      sessionStorage.length,
    ]);
    assert.deepEqual(storage, [0, 0]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
  }
}
