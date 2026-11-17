import { assertResponsive } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { csrf, ids } from './support/fulfillment.mjs';

export async function checkExpenses(base) {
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
    let allowed = false,
      reads = 0,
      saved = null;
    const posts = [];
    await page.route('**/api/admin/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      const send = (data) => route.fulfill({ json: { data } });
      if (url.pathname === '/api/admin/me')
        return allowed
          ? send({ user: { id: ids.actor, role: 'ADMIN' }, csrf_token: csrf })
          : route.fulfill({
              status: 401,
              json: { error: { code: 'AUTHENTICATION_REQUIRED' } },
            });
      if (url.pathname === '/api/admin/media/evidence')
        return send({
          id: ids.terms,
          kind: 'EVIDENCE',
          archived: false,
          published: false,
        });
      if (url.pathname === `/api/admin/media/${ids.terms}/content`)
        return route.fulfill({ contentType: 'image/png', body: image });
      assert.equal(url.pathname, '/api/admin/expenses');
      if (req.method() === 'GET') {
        reads++;
        if (url.searchParams.has('start')) {
          assert.equal(url.searchParams.get('start'), '2026-11-13');
          assert.equal(url.searchParams.get('end'), '2026-11-14');
          assert.equal(url.searchParams.get('category'), 'REPAIR');
        }
        return send({ items: saved ? [saved] : [], next_cursor: null });
      }
      assert.equal(req.headers()['x-csrf-token'], csrf);
      const body = req.postDataJSON(),
        key = req.headers()['idempotency-key'];
      assert.match(key, /^[a-f\d-]{36}$/);
      posts.push({ body, key });
      assert.deepEqual(body, {
        category: 'REPAIR',
        amount: '9007199254740993',
        spent_at: '2026-11-13T05:00:00.000Z',
        description: 'Biaya sintetis privat',
        evidence_id: ids.terms,
      });
      if (saved) {
        assert.deepEqual(posts[0], posts[1]);
        return route.fulfill({ status: 201, json: { data: saved } });
      }
      saved = {
        id: ids.booking,
        created_by: ids.actor,
        created_at: '2026-11-13T05:01:00Z',
        ...body,
      };
      return route.abort('failed');
    });
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a42kAAAAASUVORK5CYII=',
      'base64',
    );
    const button = (name) => page.getByRole('button', { name, exact: true });
    const html = await page.goto(base + '/admin/expenses');
    assert.doesNotMatch(
      await html.text(),
      /Biaya sintetis privat|9007199254740993/,
    );
    await button('Masuk').waitFor();
    assert.equal(reads, 0);
    allowed = true;
    await page.goto(base + '/admin/expenses');
    await page.getByText('Belum ada pengeluaran pada hasil ini.').waitFor();
    await button('Tambah pengeluaran').click();
    await page
      .getByLabel('Kategori (wajib)', { exact: true })
      .selectOption('REPAIR');
    await page.getByLabel('Nominal (rupiah)').fill('9999999999999999999');
    await page.getByLabel('Waktu pengeluaran (WIB)').fill('2026-11-13T12:00');
    await button('Tinjau perintah').click();
    await page
      .getByText('Isi nominal rupiah bulat positif', { exact: false })
      .waitFor();
    assert.equal(posts.length, 0);
    await page.getByLabel('Nominal (rupiah)').fill('9007199254740993');
    await page.getByLabel('Deskripsi').fill('Biaya sintetis privat');
    await page.getByLabel('Bukti pengeluaran (opsional)').setInputFiles({
      name: 'proof.png',
      mimeType: 'image/png',
      buffer: image,
    });
    await button('Unggah bukti pengeluaran').click();
    await page
      .getByText('Bukti siap ditautkan setelah perintah dikonfirmasi.')
      .waitFor();
    await button('Tinjau perintah').click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(posts.length, 0);
    await button('Tinjau perintah').click();
    await button('Kirim perintah').click();
    await button('Ulangi permintaan yang sama').click();
    const receipt = page.getByRole('region', { name: 'Pengeluaran tersimpan' });
    await receipt.getByText('Pengeluaran berhasil dicatat.').waitFor();
    assert.match(await receipt.innerText(), /9\.007\.199\.254\.740\.993/);
    assert.ok((await receipt.innerText()).includes(ids.actor));
    await receipt.getByRole('button', { name: 'Lihat bukti privat' }).click();
    await receipt
      .getByRole('img', { name: 'Bukti operasional privat' })
      .waitFor();
    await page
      .getByText('Filter kategori dan tanggal', { exact: true })
      .click();
    await page.getByLabel('Filter kategori').selectOption('REPAIR');
    await page.getByLabel('Dari tanggal (WIB)').fill('2026-11-13');
    await page.getByLabel('Sampai tanggal (WIB)').fill('2026-11-13');
    const filtered = page.waitForResponse((r) =>
      r.url().includes('start=2026-11-13'),
    );
    await button('Terapkan filter').click();
    await filtered;
    await assertResponsive(page, 'expenses');
  } finally {
    await browser.close();
  }
}
