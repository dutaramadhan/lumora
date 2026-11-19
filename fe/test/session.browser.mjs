import { assertResponsive } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { calendar } from './support/reservations.mjs';

export async function checkAdminSession(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  let checks = 0;
  const owner = { id: '11111111-1111-4111-8111-111111111111', role: 'OWNER' };
  const admin = { id: '22222222-2222-4222-8222-222222222222', role: 'ADMIN' };
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  let identity = null;
  let csrf = 'a'.repeat(64);
  let loginMode = 'invalid';
  let logoutMode = 'good';
  let meMode = 'good';
  let userError = '';
  let writes = 0;
  const errors = [];
  const secretEmail = 'private-record@example.test';
  const record = {
    id: owner.id,
    email: secretEmail,
    role: 'OWNER',
    is_active: true,
    version: 1,
  };
  await context.route('**/api/admin/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const send = (value, status = 200, headers = {}) =>
      route.fulfill({
        status,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(value),
      });
    const denied = () =>
      send({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401);
    if (path.endsWith('/auth/login')) {
      assert.equal(request.headers()['x-csrf-token'], undefined);
      assert.deepEqual(request.postDataJSON(), {
        email: 'owner@example.test',
        password: 'browser-only-password',
      });
      if (loginMode === 'invalid') return denied();
      if (loginMode === 'rate')
        return send(
          {
            error: { code: 'RATE_LIMITED', message: 'private backend message' },
          },
          429,
          { 'Retry-After': '900' },
        );
      identity = owner;
      return send({ data: { user: identity, csrf_token: csrf } });
    }
    if (path.endsWith('/me')) {
      if (meMode === 'failure')
        return send({ error: { code: 'INTERNAL_ERROR' } }, 503);
      return identity
        ? send({ data: { user: identity, csrf_token: csrf } })
        : denied();
    }
    if (path.endsWith('/auth/logout')) {
      assert.equal(request.headers()['x-csrf-token'], csrf);
      if (logoutMode === 'failure') return route.abort('failed');
      identity = null;
      return send({ data: { logged_out: true } });
    }
    if (!identity) return denied();
    if (path === '/api/admin/users' && request.method() === 'GET') {
      assert.equal(identity.role, 'OWNER');
      return send({
        data: { items: [record] },
        meta: { pagination: { page: 1, page_size: 20, total: 1 } },
      });
    }
    if (path === '/api/admin/users' && request.method() === 'POST') {
      writes++;
      if (userError === 'CSRF_INVALID') {
        csrf = 'b'.repeat(64);
        return send({ error: { code: userError } }, 403);
      }
      if (userError === 'ACCESS_DENIED') {
        identity = admin;
        return send({ error: { code: userError } }, 403);
      }
      assert.equal(request.headers()['x-csrf-token'], csrf);
      return send(
        {
          data: {
            user: {
              ...record,
              id: admin.id,
              email: 'new@example.test',
              role: 'ADMIN',
            },
          },
        },
        201,
      );
    }
    if (
      [
        '/api/admin/products/standing-rotary-premium',
        '/api/admin/settings',
        '/api/admin/media',
        '/api/admin/packages',
      ].includes(path)
    )
      return send({ error: { code: 'INTERNAL_ERROR' } }, 503);
    if (path === '/api/admin/media/placements') {
      assert.equal(identity.role, 'OWNER');
      return send({
        data: {
          version: 0,
          rows: [],
          available: [],
          hero_title: '',
          hero_subtitle: '',
          hero_cta: '',
        },
      });
    }
    if (path === '/api/admin/dashboard')
      return send({ error: { code: 'INTERNAL_ERROR' } }, 503);
    if (path.startsWith('/api/admin/reports/'))
      return send({ error: { code: 'INTERNAL_ERROR' } }, 503);
    if (path === '/api/admin/customers' || path === '/api/admin/expenses')
      return send({ data: { items: [], next_cursor: null } });
    if (path === '/api/admin/payments')
      return send({ data: { items: [], next_cursor: null } });
    if (path === '/api/admin/deliveries' || path === '/api/admin/returns')
      return send({
        data: {
          items: [],
          pagination: { page: 1, page_size: 20, has_more: false },
          is_availability: false,
        },
      });
    if (path === '/api/admin/reservations' && request.method() === 'GET')
      return send({ data: { items: [], next_cursor: null } });
    if (path === '/api/admin/inventory' && request.method() === 'GET')
      return send({
        data: { items: [] },
        meta: { pagination: { page: 1, page_size: 100, total: 0 } },
      });
    if (path === '/api/admin/calendar' && request.method() === 'GET')
      return send({
        data: {
          ...calendar(new URL(request.url()).searchParams.get('month')),
          items: [],
        },
      });
    throw new Error('Unexpected protected API path');
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  async function login(mode = 'good') {
    loginMode = mode;
    await page
      .getByLabel('Email (wajib)', { exact: true })
      .fill('owner@example.test');
    await page
      .getByLabel('Kata sandi (wajib)', { exact: true })
      .fill('browser-only-password');
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  }
  async function createUser() {
    await page
      .getByRole('button', { name: 'Tambah pengguna', exact: true })
      .click();
    await page
      .getByLabel('Email (wajib)', { exact: true })
      .fill('new@example.test');
    await page
      .getByLabel('Kata sandi awal (wajib)', { exact: true })
      .fill('browser-only-password');
    await page
      .getByRole('button', { name: 'Buat pengguna', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Konfirmasi dan simpan' })
      .click();
  }
  try {
    await page.goto(
      `${base}/admin/settings/users?next=https://evil.example.test`,
    );
    await page
      .getByRole('heading', { name: 'Masuk administrasi', exact: true })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    checks++;
    await login('invalid');
    await page
      .getByRole('alert')
      .filter({ hasText: 'Email atau kata sandi' })
      .waitFor();
    assert.equal(
      await page.getByLabel('Kata sandi (wajib)', { exact: true }).inputValue(),
      '',
    );
    checks++;
    await login('rate');
    await page
      .getByRole('alert')
      .filter({ hasText: 'Terlalu banyak' })
      .waitFor();
    assert.equal(
      (await page.locator('body').innerText()).includes(
        'private backend message',
      ),
      false,
    );
    checks++;
    await login();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    assert.equal(new URL(page.url()).origin, base);
    checks++;
    const menu = page.getByRole('button', { name: 'Menu administrasi' });
    await menu.click();
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    const nav = page.getByRole('navigation', { name: 'Navigasi administrasi' });
    assert.equal(await nav.getByRole('link').count(), 14);
    assert.equal(
      await nav
        .getByRole('link', { name: 'Akses pengguna', exact: true })
        .getAttribute('aria-current'),
      'page',
    );
    checks++;
    await nav.getByRole('link', { name: 'Reservasi', exact: true }).click();
    await page
      .getByRole('heading', { name: 'Reservasi', exact: true })
      .waitFor();
    await page.waitForFunction(() =>
      document
        .querySelector('#admin-content')
        ?.contains(document.activeElement),
    );
    await menu.click();
    await nav.getByRole('link', { name: 'Kalender', exact: true }).focus();
    await page.keyboard.press('Escape');
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    assert.equal(
      await menu.evaluate((element) => element === document.activeElement),
      true,
    );
    checks++;
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
        `shell overflow ${width}`,
      );
      checks++;
    }
    await page.setViewportSize({ width: 1024, height: 900 });
    const compact = page.getByRole('button', { name: 'Ringkas navigasi' });
    await compact.click();
    assert.equal(await compact.getAttribute('aria-pressed'), 'true');
    await nav.getByRole('link', { name: 'Reservasi', exact: true }).waitFor();
    await compact.click();
    assert.equal(await compact.getAttribute('aria-pressed'), 'false');
    for (const name of [
      'Paket Sewa',
      'Konten Website',
      'Reservasi',
      'Kalender',
      'Inventaris',
      'Pelanggan',
      'Pembayaran',
      'Pengiriman',
      'Pengembalian',
      'Pengeluaran',
      'Laporan',
      'Pengaturan',
    ]) {
      await nav.getByRole('link', { name, exact: true }).click();
      await page
        .getByRole('heading', {
          name:
            name === 'Pengaturan'
              ? 'Pengaturan bisnis'
              : name === 'Kalender'
                ? 'Kalender unit'
                : name === 'Inventaris'
                  ? 'Inventaris fisik'
                  : name === 'Pengiriman'
                    ? 'Pengiriman & pickup'
                    : name,
          exact: true,
        })
        .waitFor();
      await assertResponsive(page, 'admin ' + name);
      if (name === 'Pembayaran')
        await page
          .getByRole('heading', { name: 'Daftar pembayaran', exact: true })
          .waitFor();
      if (name === 'Reservasi')
        await page
          .getByText('Tidak ada reservasi yang sesuai filter.')
          .waitFor();
      if (name === 'Kalender')
        await page
          .getByRole('button', { name: 'Daftar jadwal', exact: true })
          .waitFor();
      if (
        ![
          'Paket Sewa',
          'Konten Website',
          'Pengaturan',
          'Pembayaran',
          'Reservasi',
          'Kalender',
          'Inventaris',
          'Pengiriman',
          'Pengembalian',
          'Pelanggan',
          'Pengeluaran',
          'Laporan',
        ].includes(name)
      )
        assert.match(
          await page.getByRole('main').innerText(),
          /belum tersedia/,
        );
    }
    checks++;
    await nav
      .getByRole('link', { name: 'Akses pengguna', exact: true })
      .click();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    userError = 'CSRF_INVALID';
    if (process.env.UI_SCREENSHOT_DIR)
      await page.screenshot({
        path: `${process.env.UI_SCREENSHOT_DIR}/issue21-admin-desktop.png`,
        fullPage: true,
      });
    await createUser();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Sesi keamanan berubah' })
      .waitFor();
    assert.equal(writes, 1);
    checks++;
    userError = '';
    await page.getByRole('button', { name: 'Muat ulang daftar' }).click();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    await createUser();
    await page
      .getByRole('status')
      .filter({ hasText: 'Akses tersimpan' })
      .waitFor();
    assert.equal(writes, 2);
    checks++;
    userError = 'ACCESS_DENIED';
    await createUser();
    await page
      .getByRole('heading', { name: 'Akses terbatas', exact: true })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    assert.equal(
      await nav
        .getByRole('link', { name: 'Akses pengguna', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await nav.getByRole('link', { name: 'Laporan', exact: true }).count(),
      0,
    );
    checks++;
    identity = owner;
    userError = '';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByText(secretEmail, { exact: true }).waitFor();
    meMode = 'failure';
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal(
      await page
        .locator('[data-admin-private]')
        .evaluate((element) => getComputedStyle(element).visibility),
      'hidden',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await page
      .getByRole('alert')
      .filter({ hasText: 'Sesi belum dapat diperiksa' })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    checks++;
    meMode = 'good';
    await page
      .getByRole('button', { name: 'Periksa sesi', exact: true })
      .click();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    identity = null;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page
      .getByRole('heading', { name: 'Masuk administrasi', exact: true })
      .waitFor();
    await page
      .getByRole('status')
      .filter({ hasText: 'Sesi berakhir' })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    checks++;
    await login();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    const other = await context.newPage();
    await other.goto(`${base}/admin/settings/users`);
    await other.getByText(secretEmail, { exact: true }).waitFor();
    await page.bringToFront();
    await page.getByText(secretEmail, { exact: true }).waitFor();
    logoutMode = 'failure';
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Keluar belum dapat diverifikasi' })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    checks++;
    logoutMode = 'good';
    await page
      .getByRole('button', { name: 'Coba keluar lagi', exact: true })
      .click();
    await page
      .getByRole('status')
      .filter({ hasText: 'Anda sudah keluar' })
      .waitFor();
    await other
      .getByRole('heading', { name: 'Masuk administrasi', exact: true })
      .waitFor();
    assert.equal(
      await other.getByText(secretEmail, { exact: true }).count(),
      0,
    );
    checks++;
    await page.goBack();
    await page
      .getByRole('heading', { name: 'Masuk administrasi', exact: true })
      .waitFor();
    assert.equal(await page.getByText(secretEmail, { exact: true }).count(), 0);
    checks++;
    assert.deepEqual(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
      { local: 0, session: 0 },
    );
    assert.deepEqual(errors, []);
    checks++;
    if (process.env.UI_SCREENSHOT_DIR)
      await page.screenshot({
        path: `${process.env.UI_SCREENSHOT_DIR}/issue21-sign-in.png`,
        fullPage: true,
      });
    const entry = await context.newPage();
    await entry.goto(`${base}/admin/login?next=https://evil.example.test`);
    await entry
      .getByRole('heading', { name: 'Masuk administrasi', exact: true })
      .waitFor();
    await entry
      .getByLabel('Email (wajib)', { exact: true })
      .fill('owner@example.test');
    await entry
      .getByLabel('Kata sandi (wajib)', { exact: true })
      .fill('browser-only-password');
    await entry.getByRole('button', { name: 'Masuk', exact: true }).click();
    await entry.waitForURL(`${base}/admin`);
    await entry.getByRole('button', { name: 'Keluar', exact: true }).waitFor();
    assert.equal(new URL(entry.url()).origin, base);
    checks++;
    console.info(`Admin session browser checks passed: ${checks}`);
  } finally {
    await context.close();
    await browser.close();
  }
}
