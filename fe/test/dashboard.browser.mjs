import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { csrf, ids } from './support/fulfillment.mjs';

export async function checkDashboard(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
      timezoneId: 'America/New_York',
    });
    const empty = (basis) => ({
      basis,
      is_schedule: true,
      items: [],
      total_count: '0',
    });
    const data = {
      business_date: '2026-11-13',
      timezone: 'Asia/Jakarta',
      available_today: {
        available: false,
        quantity: null,
        reason: 'BUSINESS_CONFIGURATION_REQUIRED',
        is_provisional: true,
      },
      on_rent_units: '1',
      future_bookings: '4',
      awaiting_payment_bookings: '3',
      pending_payment_attempts: '2',
      overdue_units: '0',
      monthly_cash: {
        start: '2026-11-01',
        end: '2026-12-01',
        currency: 'IDR',
        excludes_deposits: true,
        rental_receipts: '9007199254740993',
        rental_refunds: '9007199254740994',
        net_rental_cash: '-1',
        review_received: '50',
        review_refunds: '0',
      },
      today_tasks: {
        handoffs: {
          ...empty('OPERATIVE_START_DATE'),
          total_count: '26',
          items: [
            {
              reservation_id: ids.booking,
              unit_id: ids.unit,
              booking_code: 'LM-DASH-TEST',
              unit_code: 'ROTARY-001',
              fulfillment: 'PICKUP',
              preferred_time: null,
            },
          ],
        },
        deliveries: empty('AGREED_PREFERRED_TIME'),
        returns: { ...empty('EXCLUSIVE_END_DATE_BOUNDARY'), items: 'invalid' },
      },
    };
    let allowed = false,
      failure = true,
      reads = 0;
    await page.route('**/api/admin/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/admin/me')
        return allowed
          ? route.fulfill({
              json: {
                data: {
                  user: { id: ids.actor, role: 'ADMIN' },
                  csrf_token: csrf,
                },
              },
            })
          : route.fulfill({
              status: 401,
              json: { error: { code: 'AUTHENTICATION_REQUIRED' } },
            });
      assert.equal(path, '/api/admin/dashboard');
      reads++;
      return failure
        ? route.fulfill({
            status: 503,
            json: { error: { code: 'INTERNAL_ERROR' } },
          })
        : route.fulfill({ json: { data } });
    });
    const response = await page.goto(base + '/admin');
    assert.doesNotMatch(await response.text(), /LM-DASH-TEST|9007199254740993/);
    await page.getByRole('button', { name: 'Masuk', exact: true }).waitFor();
    assert.equal(reads, 0);
    allowed = true;
    await page.goto(base + '/admin');
    await page.getByText('Dashboard belum dapat dimuat.').waitFor();
    failure = false;
    await page.getByRole('button', { name: 'Muat ulang dashboard' }).click();
    await page.getByText('Menunggu kebijakan jadwal.').waitFor();
    await page.getByText('Sebagian data dashboard', { exact: false }).waitFor();
    await page.getByText('Tidak ada tugas terjadwal.').waitFor();
    assert.equal(
      await page
        .getByRole('link', { name: 'LM-DASH-TEST · ROTARY-001' })
        .getAttribute('href'),
      '/admin/deliveries/' + ids.booking,
    );
    assert.equal(
      await page
        .getByRole('link', { name: 'Percobaan pembayaran tertunda' })
        .getAttribute('href'),
      '/admin/payments',
    );
    const cash = page.getByRole('region', {
      name: 'Penerimaan sewa dan perhatian',
    });
    assert.match(await cash.innerText(), /9\.007\.199\.254\.740\.993/);
    assert.match(await cash.innerText(), /-Rp/);
    assert.equal(
      await page.getByRole('link', { name: 'Laporan', exact: true }).count(),
      0,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    data.today_tasks.returns = empty('EXCLUSIVE_END_DATE_BOUNDARY');
    await page.getByRole('button', { name: 'Muat ulang dashboard' }).click();
    await page.getByText('Tidak ada tugas terjadwal.').nth(1).waitFor();
    assert.equal(
      await page.getByText('Sebagian data dashboard', { exact: false }).count(),
      0,
    );
  } finally {
    await browser.close();
  }
}
