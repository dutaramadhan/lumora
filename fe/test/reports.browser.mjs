import { assertResponsive } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { csrf, ids } from './support/fulfillment.mjs';

export async function checkReports(base) {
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
    const current = {
      rental_outstanding: '120',
      damage_outstanding: '25',
      deposit_held: '50',
      unresolved_received_funds: '70',
      pending_attempts: '1',
      review_attempts: '1',
    };
    const cash = {
      rental_received: '10000',
      rental_refunded: '1000',
      net_rental_cash: '9000',
      damage_received: '20',
      expenses: '9007199254740993',
      operational_cash_surplus: '-9007199254731973',
      review_received: '70',
      review_refunded: '0',
      deposit_collected: '100',
      deposit_used: '40',
      deposit_refunded: '10',
    };
    let role = 'ADMIN',
      reads = 0,
      fail = true,
      empty = false;
    const requests = [];
    await page.route('**/api/admin/**', (route) => {
      const url = new URL(route.request().url()),
        send = (data) => route.fulfill({ json: { data } });
      if (url.pathname === '/api/admin/me')
        return send({ user: { id: ids.actor, role }, csrf_token: csrf });
      assert.equal(role, 'OWNER');
      reads++;
      if (url.pathname === '/api/admin/reports/outstanding')
        return send({
          currency: 'IDR',
          items: empty
            ? []
            : [
                {
                  id: ids.booking,
                  code: 'LM-PRIVATE-REPORT',
                  status: 'RETURNED',
                  ...current,
                },
              ],
          next_cursor: null,
        });
      assert.equal(url.pathname, '/api/admin/reports/cash-summary');
      const start = url.searchParams.get('start'),
        end = url.searchParams.get('end');
      requests.push({ start, end });
      return fail
        ? route.fulfill({
            status: 503,
            json: { error: { code: 'INTERNAL_ERROR' } },
          })
        : send({
            period: { start, end, timezone: 'Asia/Jakarta' },
            currency: 'IDR',
            cash,
            current,
          });
    });
    const response = await page.goto(base + '/admin/reports');
    assert.doesNotMatch(
      await response.text(),
      /LM-PRIVATE-REPORT|9007199254740993/,
    );
    await page
      .getByText('Bagian ini hanya dapat diakses oleh Owner.', { exact: false })
      .waitFor();
    assert.equal(reads, 0);
    role = 'OWNER';
    await page.goto(base + '/admin/reports');
    await page
      .getByText('Ringkasan kas belum dapat dimuat.', { exact: false })
      .waitFor();
    const link = page.getByRole('link', { name: 'LM-PRIVATE-REPORT' });
    assert.equal(
      await link.getAttribute('href'),
      '/admin/reservations/' + ids.booking,
    );
    fail = false;
    await page.getByRole('button', { name: 'Muat ulang ringkasan' }).click();
    const period = page.getByRole('region', { name: 'Kas periode' });
    await period
      .getByRole('heading', { name: 'Surplus kas operasional' })
      .waitFor();
    await period.getByText('Rincian arus kas', { exact: true }).click();
    assert.match(await period.innerText(), /9\.007\.199\.254\.740\.993/);
    assert.match(await period.innerText(), /-Rp/);
    await page.getByLabel('Dari tanggal (WIB)').fill('2026-11-13');
    await page.getByLabel('Sampai tanggal (WIB)').fill('2026-11-12');
    const before = requests.length;
    await page.getByRole('button', { name: 'Tampilkan laporan' }).click();
    await page
      .getByText('Isi rentang tanggal yang valid.', { exact: false })
      .waitFor();
    assert.equal(requests.length, before);
    await page.getByLabel('Sampai tanggal (WIB)').fill('2026-11-13');
    const filtered = page.waitForResponse((r) =>
      r.url().includes('start=2026-11-13&end=2026-11-14'),
    );
    await page.getByRole('button', { name: 'Tampilkan laporan' }).click();
    await filtered;
    const breakdown = period.getByText('Rincian arus kas', { exact: true });
    if ((await breakdown.locator('..').getAttribute('open')) === null)
      await breakdown.click();
    await period.getByText('Penerimaan sewa bersih').waitFor();
    await assertResponsive(page, 'reports');
    empty = true;
    await page.getByRole('button', { name: 'Muat ulang saldo' }).click();
    await page
      .getByText('Tidak ada reservasi dengan saldo', { exact: false })
      .waitFor();
  } finally {
    await browser.close();
  }
}
