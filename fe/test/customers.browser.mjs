import { assertResponsive } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { csrf, ids } from './support/fulfillment.mjs';

export async function checkCustomers(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 800 },
    });
    const profile = {
      id: ids.other,
      full_name: 'Pelanggan Privat Sintetis',
      whatsapp: '+6281111111111',
      email: null,
    };
    const book = {
      id: ids.booking,
      code: 'LM-PRIVATE-CUSTOMER',
      status: 'CONFIRMED',
      quantity: 1,
      rental_start: '2026-11-13',
      rental_end: '2026-11-14',
      fulfillment: 'PICKUP',
    };
    const many = Array.from({ length: 24 }, (_, i) => ({
      ...profile,
      id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
      full_name: 'Nama sintetis ' + i,
    }));
    let allowed = false,
      reads = 0,
      fail = false;
    await page.route('**/api/admin/**', (route) => {
      const url = new URL(route.request().url());
      const send = (data) => route.fulfill({ json: { data } });
      if (url.pathname === '/api/admin/me')
        return allowed
          ? send({ user: { id: ids.actor, role: 'ADMIN' }, csrf_token: csrf })
          : route.fulfill({
              status: 401,
              json: { error: { code: 'AUTHENTICATION_REQUIRED' } },
            });
      reads++;
      if (url.pathname === '/api/admin/customers') {
        if (fail)
          return route.fulfill({
            status: 503,
            json: { error: { code: 'INTERNAL_ERROR' } },
          });
        if (url.searchParams.get('name')) {
          assert.equal(url.searchParams.get('name'), profile.full_name);
          assert.equal(url.searchParams.has('after'), false);
          return send({ items: [profile], next_cursor: null });
        }
        if (url.searchParams.get('whatsapp')) {
          assert.equal(url.searchParams.get('whatsapp'), '+62 (811) 1111-1111');
          assert.equal(url.searchParams.has('after'), false);
          return send({ items: [profile], next_cursor: null });
        }
        if (url.searchParams.get('after') === 'page_two')
          return send({ items: [], next_cursor: null });
        return send({ items: [profile, ...many], next_cursor: 'page_two' });
      }
      assert.equal(url.pathname, `/api/admin/customers/${profile.id}/history`);
      return send({ customer: profile, items: [book], next_cursor: null });
    });
    const response = await page.goto(base + '/admin/customers/' + profile.id);
    assert.doesNotMatch(
      await response.text(),
      /Pelanggan Privat Sintetis|LM-PRIVATE-CUSTOMER/,
    );
    await page.getByRole('button', { name: 'Masuk', exact: true }).waitFor();
    assert.equal(reads, 0);
    allowed = true;
    await page.goto(base + '/admin/customers');
    await page.getByRole('button', { name: 'Berikutnya' }).click();
    await page.getByText('Tidak ada pelanggan pada hasil pencarian.').waitFor();
    await page.getByRole('button', { name: 'Sebelumnya' }).click();
    await page.getByRole('link', { name: profile.full_name }).waitFor();
    const phone = page.getByLabel('Nama atau nomor WhatsApp');
    const byName = page.waitForResponse(
      (response) =>
        new URL(response.url()).searchParams.get('name') ===
          profile.full_name && response.ok(),
    );
    await phone.fill(profile.full_name);
    await byName;
    await page.getByRole('link', { name: profile.full_name }).waitFor();
    await phone.fill('+62 (811) 1111-1111');
    fail = true;
    await phone.press('Enter');
    await page.getByText('Data pelanggan belum dapat dimuat.').waitFor();
    assert.equal(
      await page.getByRole('link', { name: profile.full_name }).count(),
      0,
    );
    fail = false;
    await page.getByRole('button', { name: 'Coba lagi' }).click();
    await page.getByRole('link', { name: profile.full_name }).click();
    const booking = page.getByRole('link', { name: book.code });
    assert.equal(
      await booking.getAttribute('href'),
      '/admin/reservations/' + book.id,
    );
    assert.match(
      await page.getByRole('main').innerText(),
      /\+6281111111111|Tidak dicantumkan/,
    );
    await assertResponsive(page, 'customers');
    assert.doesNotMatch(page.url(), /81111111111/);
  } finally {
    await browser.close();
  }
}
