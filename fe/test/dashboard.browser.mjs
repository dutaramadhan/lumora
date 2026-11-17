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
      viewport: { width: 375, height: 820 },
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
      overdue_units: '2',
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
              status: 'READY',
              fulfillment: 'PICKUP',
              preferred_time: null,
            },
          ],
        },
        deliveries: {
          ...empty('AGREED_PREFERRED_TIME'),
          total_count: '1',
          items: [
            {
              reservation_id: ids.booking,
              unit_id: ids.unit,
              booking_code: 'LM-DELIVERY-TEST',
              unit_code: 'ROTARY-002',
              fulfillment: 'DELIVERY',
              status: 'PREPARING',
              preferred_time: '2026-11-13T03:30:00Z',
            },
          ],
        },
        returns: { ...empty('EXCLUSIVE_END_DATE_BOUNDARY'), items: 'invalid' },
      },
    };
    let releaseFailure;
    const waitForFailure = new Promise((resolve) => {
      releaseFailure = resolve;
    });
    let role = 'ADMIN',
      allowed = false,
      failure = true,
      reads = 0;
    await page.route('**/api/admin/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/admin/me')
        return allowed
          ? route.fulfill({
              json: {
                data: {
                  user: { id: ids.actor, role },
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
      if (failure) await waitForFailure;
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
    const refresh = page.getByRole('button', { name: 'Muat ulang dashboard' });
    await refresh.waitFor();
    assert.equal(await refresh.isDisabled(), true);
    releaseFailure();
    await page.getByText('Dashboard belum dapat dimuat.').waitFor();
    failure = false;
    await page.getByRole('button', { name: 'Muat ulang dashboard' }).click();
    await page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor();
    await page.getByText('Stok hari ini menunggu kebijakan jadwal.').waitFor();
    await page.getByText('Sebagian jadwal belum dapat ditampilkan.').waitFor();
    const metrics = page.getByRole('region', { name: 'Ringkasan operasional' });
    assert.equal(await metrics.getByRole('link').count(), 4);
    assert.match(
      await metrics
        .getByRole('link', { name: /Reservasi mendatang/ })
        .innerText(),
      /4/,
    );
    const attention = page.getByRole('region', { name: 'Perlu perhatian' });
    assert.equal(
      await attention.getByRole('link').first().innerText(),
      'Unit terlambat kembali',
    );
    assert.match(await attention.innerText(), /2 unit/);
    const schedule = page.getByRole('region', { name: 'Jadwal hari ini' });
    assert.match(await schedule.innerText(), /10[.:]30.*WIB/);
    assert.match(await schedule.innerText(), /Siap diserahkan/);
    assert.equal(
      await schedule.getByText('Tidak ada jadwal hari ini.').count(),
      0,
    );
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
      name: 'Ringkasan keuangan',
    });
    assert.match(await cash.innerText(), /9\.007\.199\.254\.740\.993/);
    assert.match(await cash.innerText(), /-Rp/);
    assert.match(await cash.innerText(), /Dana masuk perlu review/);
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
    for (const width of [375, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `dashboard overflow at ${width}px`,
      );
    }
    data.today_tasks.returns = {
      ...empty('EXCLUSIVE_END_DATE_BOUNDARY'),
      total_count: '1',
      items: [
        {
          ...data.today_tasks.deliveries.items[0],
          booking_code: 'LM-RETURN-TEST',
          status: 'ON_RENT',
        },
      ],
    };
    data.monthly_cash.rental_receipts = '6850000';
    data.monthly_cash.rental_refunds = '300000';
    data.monthly_cash.net_rental_cash = '6550000';
    data.monthly_cash.review_received = '250000';
    await page.getByRole('button', { name: 'Muat ulang dashboard' }).click();
    await schedule.getByText('Rencana kembali', { exact: true }).waitFor();
    const returnRow = schedule.getByRole('link', { name: /LM-RETURN-TEST/ });
    assert.equal(
      await returnRow.getAttribute('href'),
      '/admin/returns/' + ids.booking,
    );
    assert.doesNotMatch(await returnRow.locator('..').innerText(), /10[.:]30/);
    role = 'OWNER';
    await page.reload();
    await schedule.getByText('Rencana kembali', { exact: true }).waitFor();
    await page
      .getByRole('navigation', { name: 'Navigasi administrasi' })
      .getByRole('link', { name: 'Laporan', exact: true })
      .waitFor();
    if (process.env.ADMIN_DASHBOARD_SCREENSHOT) {
      for (const width of [1440, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: `${process.env.ADMIN_DASHBOARD_SCREENSHOT}-${width}.png`,
          fullPage: true,
          style: 'nextjs-portal { display: none; }',
        });
      }
    }
    data.today_tasks.handoffs = empty('OPERATIVE_START_DATE');
    data.today_tasks.deliveries = empty('AGREED_PREFERRED_TIME');
    data.today_tasks.returns = empty('EXCLUSIVE_END_DATE_BOUNDARY');
    data.overdue_units = '0';
    data.awaiting_payment_bookings = '0';
    data.pending_payment_attempts = '0';
    data.monthly_cash.review_received = '0';
    await page.getByRole('button', { name: 'Muat ulang dashboard' }).click();
    await page.getByText('Tidak ada jadwal hari ini.').waitFor();
    await page.getByText('Tidak ada tindakan tertunda.').waitFor();
    assert.equal(await page.getByText('Tidak ada jadwal hari ini.').count(), 1);
    assert.equal(
      await page.getByText('Sebagian jadwal belum dapat ditampilkan.').count(),
      0,
    );
  } finally {
    await browser.close();
  }
}
