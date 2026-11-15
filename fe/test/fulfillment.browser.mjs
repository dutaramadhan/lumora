import { releaseWidths } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
  detail,
  deposits,
  row,
  stage,
  ids,
  csrf,
  stamp,
} from './support/fulfillment.mjs';

export async function checkFulfillment(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  try {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        timezoneId: 'America/New_York',
      }),
      page = await context.newPage();
    const path = `/api/admin/reservations/${ids.booking}`,
      posts = [],
      errors = [],
      image = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a42kAAAAASUVORK5CYII=',
        'base64',
      );
    let d = detail(),
      p = deposits(),
      collectReceipt,
      mode = 'normal',
      role = 'ADMIN';
    page.on('pageerror', (e) => errors.push(e.message));
    const send = (route, data) => route.fulfill({ json: { data } }),
      fail = (route, status, code) =>
        route.fulfill({ status, json: { error: { code } } });
    await context.route('**/api/admin/**', async (route) => {
      const req = route.request(),
        u = new URL(req.url()),
        routePath = u.pathname;
      if (routePath === '/api/admin/me')
        return send(route, { user: { id: ids.actor, role }, csrf_token: csrf });
      if (routePath === '/api/admin/deliveries') {
        const n = Number(u.searchParams.get('page'));
        assert.ok(u.searchParams.get('start') < u.searchParams.get('end'));
        if (mode === 'list-error') return fail(route, 503, 'INTERNAL_ERROR');
        return send(route, {
          items: n === 1 ? [row(d)] : [],
          pagination: { page: n, page_size: 20, has_more: n === 1 },
          is_availability: false,
        });
      }
      if (routePath === path + '/fulfillment') return send(route, d);
      if (routePath === path + '/deposits') return send(route, p);
      if (routePath === '/api/admin/media/evidence') {
        assert.equal(req.headers()['x-csrf-token'], csrf);
        return send(route, {
          id: ids.terms,
          kind: 'EVIDENCE',
          archived: false,
          published: false,
        });
      }
      if (routePath === `/api/admin/media/${ids.terms}/content`)
        return route.fulfill({ contentType: 'image/png', body: image });
      if (req.method() !== 'POST' || !routePath.startsWith(path + '/'))
        throw new Error(`Unexpected fulfillment path ${routePath}`);
      const action = routePath.slice(path.length + 1),
        body = req.postDataJSON(),
        key = req.headers()['idempotency-key'];
      assert.match(key, /^[a-f\d-]{36}$/);
      assert.equal(req.headers()['x-csrf-token'], csrf);
      posts.push({ action, body, key });
      if (action === 'deposits/collect') {
        if (collectReceipt) {
          assert.deepEqual(posts.at(-1), posts.at(-2));
          return send(route, collectReceipt);
        }
        assert.equal(body.confirmed_received, true);
        assert.equal(body.ledger_version, 0);
        assert.equal(body.occurred_at, '2026-11-09T05:00:02.000Z');
        p.ledger = {
          ...p.ledger,
          id: ids.other,
          version: 1,
          collected: body.amount,
          held: body.amount,
          status: 'HELD',
        };
        d.deposit.held_amount = body.amount;
        p.history.items.push({
          ...body,
          id: ids.event,
          deposit_id: ids.other,
          movement_type: 'COLLECTED',
          actor_id: ids.actor,
          recorded_at: stamp,
        });
        collectReceipt = { ledger: p.ledger, recorded_ids: [ids.event] };
        return route.abort('failed');
      }
      if (mode === 'unsafe') return fail(route, 409, 'INVENTORY_NOT_AVAILABLE');
      if (mode === 'stale') {
        d.reservation.version++;
        return fail(route, 409, 'RESERVATION_VERSION_CONFLICT');
      }
      assert.equal(body.version, d.reservation.version);
      if (action === 'handover') {
        assert.deepEqual(
          body.units.map((u) => u.reservation_unit_id),
          [ids.unit, ids.second],
        );
        assert.equal(body.units[0].occurred_at, '2026-11-09T05:01:00.000Z');
      }
      return send(route, stage(d, action, body));
    });
    const button = (name) => page.getByRole('button', { name, exact: true }),
      main = page.getByRole('main'),
      text = (value) => main.getByText(value, { exact: false });
    async function review(reason) {
      await page.getByLabel('Alasan pencatatan').fill(reason);
      await button('Tinjau perintah').click();
      await page.getByRole('dialog').waitFor();
    }
    async function upload(label) {
      const ready = page.getByText(
        'Bukti siap ditautkan setelah perintah dikonfirmasi.',
      );
      const index = await ready.count();
      await page.getByLabel(`${label} (wajib)`, { exact: true }).setInputFiles({
        name: 'proof.png',
        mimeType: 'image/png',
        buffer: image,
      });
      await button('Unggah ' + label.toLowerCase()).click();
      await ready.nth(index).waitFor();
    }
    const initial = await context.request.get(
      base + `/admin/deliveries/${ids.booking}`,
    );
    assert.equal(initial.status(), 200);
    assert.doesNotMatch(
      await initial.text(),
      /Pelanggan sintetis privat|081234000000/,
    );
    await page.goto(base + '/admin/deliveries');
    await text('LM-FULFILLMENT').waitFor();
    await button('Berikutnya').click();
    await text('Tidak ada pengiriman atau pickup').waitFor();
    mode = 'list-error';
    await button('Mendatang (31 hari)').click();
    await text('Daftar belum dapat dimuat').waitFor();
    mode = 'normal';
    await button('Coba muat ulang').click();
    await text('LM-FULFILLMENT').waitFor();
    await page.getByRole('link', { name: 'LM-FULFILLMENT' }).click();
    await text('Deposit aktual belum mencukupi').waitFor();
    assert.equal(await button('Catat serah terima').isDisabled(), true);
    await button('Catat penerimaan deposit').click();
    await page.getByLabel('Nominal deposit diterima').fill('2000');
    await page.getByLabel('Metode penerimaan').fill('CASH');
    await page.getByLabel('Referensi penerimaan').fill('SYNTHETIC-CASH-1');
    await page.getByLabel('Waktu penerimaan (WIB)').fill('2026-11-09T12:00:02');
    await upload('Bukti deposit');
    await page.getByLabel('Saya memastikan uang deposit').check();
    await review('Deposit aktual sintetis');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(posts.length, 0);
    await review('Deposit aktual sintetis');
    await button('Kirim perintah').click();
    await button('Ulangi permintaan yang sama').waitFor();
    assert.equal(
      await page.getByLabel('Referensi penerimaan').isDisabled(),
      true,
    );
    const session = page.waitForResponse((r) =>
      r.url().endsWith('/api/admin/me'),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await session;
    await button('Ulangi permintaan yang sama').click();
    await text('Pencatatan dikonfirmasi backend').waitFor();
    assert.deepEqual(posts[0], posts[1]);
    await button('Catat serah terima').click();
    for (const [i, code] of ['ROTARY-001', 'ROTARY-002'].entries()) {
      await page
        .getByLabel('Penerima ' + code)
        .fill('Penerima sintetis ' + (i + 1));
      await page
        .getByLabel(`Waktu aktual ${code} (WIB)`)
        .fill('2026-11-09T12:01');
      await upload('Bukti ' + code);
    }
    await page.getByLabel('Saya mengonfirmasi seluruh unit').check();
    mode = 'unsafe';
    await review('Pickup aktual sintetis');
    await button('Kirim perintah').click();
    await text('Unit tidak aman diserahkan').waitFor();
    assert.equal(await text('Pencatatan dikonfirmasi backend').count(), 0);
    mode = 'normal';
    await review('Pickup aktual sintetis');
    await button('Kirim perintah').click();
    await text('Tahap dilewati: Disiapkan, Siap diserahkan').waitFor();
    await text('Penerima: Penerima sintetis 2').waitFor();
    assert.equal(await text('Rencana penyerahan:').count(), 1);
    assert.equal(await button('Catat serah terima').count(), 0);
    const unit = main.getByRole('article').filter({ hasText: 'ROTARY-001' });
    await unit.getByRole('button', { name: 'Lihat bukti privat' }).click();
    const proof = unit.getByRole('img', { name: 'Bukti operasional privat' });
    await proof.waitFor();
    assert.match(await proof.getAttribute('src'), /^blob:/);
    await unit.getByRole('button', { name: 'Sembunyikan bukti' }).click();
    await proof.waitFor({ state: 'detached' });
    for (const width of [320, ...releaseWidths, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `Overflow at ${width}`,
      );
    }
    d = detail('DELIVERY');
    await button('Muat data terbaru').click();
    await text('Alamat pengiriman sintetis privat').waitFor();
    assert.equal(await button('Catat serah terima').count(), 0);
    await button('Mulai persiapan').click();
    mode = 'stale';
    await review('Cek versi sintetis');
    await button('Kirim perintah').click();
    await text('Versi atau alokasi berubah').waitFor();
    assert.equal(await page.getByLabel('Alasan pencatatan').count(), 0);
    mode = 'normal';
    await button('Mulai persiapan').click();
    await review('Persiapan sintetis');
    await button('Kirim perintah').click();
    await button('Tandai siap diserahkan').waitFor();
    assert.equal(await button('Catat serah terima').count(), 0);
    await button('Tandai siap diserahkan').click();
    await review('Siap sintetis');
    await button('Kirim perintah').click();
    await button('Catat serah terima').waitFor();
    await button('Catat penerimaan deposit').click();
    await page.getByLabel('Referensi penerimaan').fill('DRAFT-PRIVATE');
    role = 'OWNER';
    const refreshed = page.waitForResponse((r) =>
      r.url().endsWith('/api/admin/me'),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refreshed;
    await page
      .getByLabel('Referensi penerimaan')
      .waitFor({ state: 'detached' });
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage]).includes(
          'DRAFT-PRIVATE',
        ),
      ),
      false,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
