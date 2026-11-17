import { releaseWidths } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

export async function checkAvailability(base) {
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
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let mode = 'two',
    held = null;
  const requests = [];
  function result(url, count) {
    return {
      data: {
        start: url.searchParams.get('start'),
        end: url.searchParams.get('end'),
        requested_quantity: Number(url.searchParams.get('quantity')),
        available_quantity: count,
        can_fulfill: count >= Number(url.searchParams.get('quantity')),
        is_provisional: true,
      },
    };
  }
  await context.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    assert.equal(request.method(), 'GET');
    if (url.pathname === '/api/products/standing-rotary-premium/packages')
      return route.fulfill({ json: { data: { packages: [] } } });
    if (url.pathname === '/api/products/standing-rotary-premium')
      return route.fulfill({
        status: 404,
        json: { error: { code: 'NOT_FOUND' } },
      });
    assert.equal(url.pathname, '/api/availability');
    requests.push(url);
    if (mode === 'slow') {
      held = { route, url };
      return;
    }
    if (mode === 'network') return route.abort('failed');
    if (['400', '404', '409', '503'].includes(mode))
      return route.fulfill({
        status: Number(mode),
        json: { error: { message: 'private backend fixture' } },
      });
    return route.fulfill({
      json: result(url, mode === 'two' ? 2 : mode === 'one' ? 1 : 0),
    });
  });
  try {
    await page.goto(base);
    const form = page.getByRole('form', { name: 'Cek tanggal acara Anda' });
    const status = form.getByRole('status');
    const button = () =>
      form.getByRole('button', { name: /^(Cek|Periksa ulang) ketersediaan$/ });
    await status.getByText(/Pilih tanggal pemakaian/).waitFor();
    assert.equal(requests.length, 0);
    await button().click();
    const start = form.getByLabel('Tanggal acara', { exact: false });
    assert.equal(await start.getAttribute('aria-invalid'), 'true');
    assert.equal(
      await start.evaluate((el) => document.activeElement === el),
      true,
    );
    assert.ok(await start.getAttribute('aria-describedby'));
    await start.fill('2026-11-05');
    await form.getByLabel('Jumlah unit').fill('2');
    await form.getByLabel('Jumlah unit').focus();
    await page.keyboard.press('Tab');
    assert.equal(
      await button().evaluate((el) => document.activeElement === el),
      true,
    );
    await page.keyboard.press('Enter');
    await status.getByText(/2 unit tersedia/).waitFor();
    const checkout = form.getByRole('link', {
      name: 'Lengkapi detail pesanan',
    });
    const checkoutUrl = new URL(await checkout.getAttribute('href'), base);
    assert.equal(checkoutUrl.pathname, '/checkout');
    assert.equal(checkoutUrl.searchParams.get('start'), '2026-11-05');
    assert.equal(checkoutUrl.searchParams.get('quantity'), '2');
    assert.equal(requests.at(-1).searchParams.get('end'), '2026-11-06');
    assert.equal(await status.getAttribute('aria-live'), 'polite');
    await form.getByLabel('Satu hari', { exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await checkout.count(), 0);
    assert.equal(
      await form.getByLabel('Beberapa hari', { exact: true }).isChecked(),
      true,
    );
    await status.getByText(/Pilihan berubah/).waitFor();
    assert.doesNotMatch(await status.innerText(), /2 unit tersedia/);
    const last = form.getByLabel('Tanggal terakhir dipakai', { exact: false });
    await last.fill('2026-11-04');
    await button().click();
    assert.equal(await last.getAttribute('aria-invalid'), 'true');
    assert.equal(
      await last.evaluate((el) => document.activeElement === el),
      true,
    );
    await last.fill('2026-11-08');
    assert.match(await form.innerText(), /Durasi pemakaian: 4 hari/);
    mode = 'one';
    await button().click();
    await status.getByText(/1 unit tersedia/).waitFor();
    assert.match(await status.innerText(), /Pilihan 2 unit belum terpenuhi/);
    assert.equal(requests.at(-1).searchParams.get('end'), '2026-11-09');
    await form.getByLabel('Jumlah unit').fill('1');
    await button().click();
    await status.getByText(/Jumlah pilihan Anda dapat dipenuhi/).waitFor();
    mode = '409';
    await button().click();
    await status.getByText(/Ketersediaan berubah/).waitFor();
    assert.equal(await last.inputValue(), '2026-11-08');
    assert.equal(
      await form.getByLabel('Tanggal mulai', { exact: false }).inputValue(),
      '2026-11-05',
    );
    for (const [next, message] of [
      ['400', /belum sesuai ketentuan/],
      ['503', /ketentuan operasional belum lengkap/],
      ['404', /produk belum tersedia/],
      ['network', /Periksa koneksi/],
    ]) {
      mode = next;
      await button().click();
      await status.getByText(message).waitFor();
      assert.equal(await last.inputValue(), '2026-11-08');
    }
    mode = 'slow';
    await button().click();
    await form
      .getByRole('button', { name: 'Memeriksa ketersediaan…', exact: true })
      .waitFor();
    assert.equal(
      await form
        .getByRole('button', { name: 'Memeriksa ketersediaan…', exact: true })
        .isDisabled(),
      true,
    );
    const deadline = Date.now() + 3000;
    while (!held && Date.now() < deadline) await delay(20);
    assert.ok(held);
    await last.fill('2026-11-09');
    mode = 'zero';
    await button().click();
    await status.getByText(/Belum ada unit tersedia/).waitFor();
    await held.route.fulfill({ json: result(held.url, 2) }).catch(() => {});
    await delay(100);
    assert.match(await status.innerText(), /Belum ada unit tersedia/);
    assert.match(await form.innerText(), /Pengecekan tidak menahan unit/);
    assert.equal(await form.getByRole('link').count(), 0);
    assert.doesNotMatch(await form.innerText(), /private backend fixture/);
    mode = 'two';
    await button().click();
    await status.getByText(/2 unit tersedia/).waitFor();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await status.getByText(/halaman ditinggalkan/).waitFor();
    await page.evaluate(() => {
      delete document.hidden;
    });
    for (const width of [320, ...releaseWidths]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
        `availability overflow ${width}`,
      );
    }
    if (process.env.AVAILABILITY_SCREENSHOT) {
      mode = 'one';
      await button().click();
      await status.getByText(/1 unit tersedia/).waitFor();
      await page.locator('#pemesanan').screenshot({
        path: process.env.AVAILABILITY_SCREENSHOT + '_desktop.png',
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#pemesanan').screenshot({
        path: process.env.AVAILABILITY_SCREENSHOT + '_mobile.png',
      });
    }
    await page.goto(`${base}/products/standing-rotary-premium`);
    await page.getByText('Belum ada paket sewa yang dipublikasikan.').waitFor();
    assert.equal(await form.count(), 0);
    await page.goto(`${base}/pemesanan`);
    await page.getByText('Belum ada paket sewa yang dipublikasikan.').waitFor();
    assert.equal(await form.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
