import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
  ids,
  unit as baseUnit,
  second,
  maintenance as baseBlock,
  photo as basePhoto,
  allocation,
  summary,
  envelope,
  stamp,
} from './support/inventory.mjs';
import { csrf } from './support/reservations.mjs';
export async function checkInventory(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'id-ID',
      timezoneId: 'America/New_York',
    }),
    page = await context.newPage(),
    errors = [],
    posts = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let unit = { ...baseUnit },
    mode = 'empty',
    commandMode = 'normal',
    role = 'OWNER',
    block = null,
    photos = [],
    changes = [],
    allocationPage = 1,
    receipt = null;
  const newUnit = {
    ...second,
    id: 'c0300000-0000-4000-8000-000000000099',
    code: 'ROTARY-003',
    condition: null,
    is_active: false,
  };
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a42kAAAAASUVORK5CYII=',
    'base64',
  );
  const respond = (route, data, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ data }),
    });
  const sendPage = (route, items, page = 1, total = items.length) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(envelope(items, page, total)),
    });
  await context.route('**/api/admin/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (path === '/api/admin/me')
      return respond(route, {
        user: { id: ids.actor, role },
        csrf_token: csrf,
      });
    if (path === '/api/admin/inventory') {
      if (req.method() === 'POST') {
        assert.deepEqual(req.postDataJSON(), {});
        assert.equal(req.headers()['x-csrf-token'], csrf);
        assert.match(req.headers()['idempotency-key'], /^[a-f0-9-]{36}$/);
        return respond(route, { unit: newUnit }, 201);
      }

      if (mode === 'error')
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'INTERNAL_ERROR' } }),
        });
      return sendPage(route, mode === 'empty' ? [] : [unit, second]);
    }
    if (path === `/api/admin/inventory/${newUnit.id}/summary`)
      return respond(route, summary(newUnit));
    if (path.endsWith('/summary'))
      return respond(route, {
        ...summary(unit),
        schedule: {
          ...summary(unit).schedule,
          current: [
            {
              ...allocation,
              id: ids.other,
              status: 'ON_RENT',
              allocation_state: 'HANDED_OVER',
              rental_start: '2026-01-05',
              rental_end: '2026-01-06',
              handed_over_at: stamp,
            },
          ],
          next: allocation,
        },
      });
    if (path.endsWith('/history')) {
      const p = Number(url.searchParams.get('page') ?? 1),
        kind = url.searchParams.get('kind');
      if (kind === 'maintenance')
        return sendPage(route, block ? [block] : [], p);
      if (kind === 'changes') return sendPage(route, changes, p);
      allocationPage = p;
      return sendPage(
        route,
        [
          {
            ...allocation,
            id: p === 1 ? ids.event : ids.other,
            booking_code: undefined,
          },
        ],
        p,
        21,
      );
    }
    if (path.endsWith('/photos') && req.method() === 'GET')
      return sendPage(route, photos, Number(url.searchParams.get('page')));
    if (path === `/api/admin/media/${ids.terms}/content`)
      return route.fulfill({ contentType: 'image/png', body: image });
    if (path === '/api/admin/media/evidence') {
      assert.equal(req.headers()['x-csrf-token'], csrf);
      assert.equal(req.headers()['content-type'], 'image/png');
      return respond(
        route,
        { id: ids.terms, kind: 'EVIDENCE', published: false, archived: false },
        201,
      );
    }
    if (req.method() === 'POST') {
      const body = req.postDataJSON(),
        key = req.headers()['idempotency-key'];
      posts.push({ path, body, key });
      assert.equal(req.headers()['x-csrf-token'], csrf);
      assert.match(key, /^[a-f0-9-]{36}$/);
      if (
        commandMode === 'conflict' ||
        commandMode === 'stale' ||
        commandMode === 'policy'
      ) {
        const code =
          commandMode === 'conflict'
            ? 'INVENTORY_NOT_AVAILABLE'
            : commandMode === 'stale'
              ? 'INVENTORY_VERSION_CONFLICT'
              : 'BUSINESS_CONFIGURATION_REQUIRED';
        if (commandMode === 'stale')
          unit = { ...unit, version: unit.version + 1 };
        return route.fulfill({
          status: commandMode === 'policy' ? 503 : 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code, message: 'secret backend diagnostic' },
          }),
        });
      }
      if (commandMode === 'replay') return respond(route, receipt);
      const before = { ...unit };
      unit = { ...unit, version: unit.version + 1 };
      if (path.endsWith('/condition')) {
        unit = {
          ...unit,
          condition: body.condition,
          is_active: body.is_active,
        };
        changes = [
          {
            id: ids.event,
            action: 'CONDITION_CHANGED',
            actor_id: ids.actor,
            reason: body.reason,
            before_state: before,
            after_state: unit,
            created_at: stamp,
          },
          ...changes,
        ];
        receipt = { unit };
      } else if (path.endsWith('/maintenance')) {
        block = {
          ...baseBlock,
          start_date: body.start_date,
          end_date: body.end_date,
          reason: body.reason,
        };
        receipt = { unit, maintenance: { ...block, unit_id: ids.unit } };
      } else if (path.endsWith('/cancel')) {
        block = {
          ...block,
          status: 'CANCELLED',
          version: block.version + 1,
          cancelled_at: stamp,
        };
        receipt = { unit, maintenance: { ...block, unit_id: ids.unit } };
      } else if (path.endsWith('/photos')) {
        photos = [{ ...basePhoto, caption: body.caption, reason: body.reason }];
        receipt = { unit, photo: photos[0] };
      } else throw Error('Unexpected mutation ' + path);
      if (commandMode === 'lost') {
        commandMode = 'replay';
        return route.abort('failed');
      }
      return respond(route, receipt);
    }
    throw Error('Unexpected inventory fixture route ' + path);
  });
  const click = async (name) => {
    await page.getByRole('button', { name, exact: true }).click();
  };
  const form = () => page.getByRole('form');
  const review = async () => {
    await click('Lanjut ke konfirmasi');
    await page
      .getByRole('dialog', { name: 'Konfirmasi perintah inventori' })
      .waitFor();
  };
  const confirm = async () => {
    await review();
    await click('Simpan perubahan');
  };
  const openCondition = async () => {
    await click('Ubah kondisi dan status');
    await form().getByLabel('Kondisi aktual').selectOption('MINOR_DAMAGE');
    await form().getByLabel('Unit diaktifkan').uncheck();
    await form()
      .getByLabel('Alasan perubahan kondisi / aktivasi')
      .fill('Penilaian sintetis operator');
  };
  try {
    const html = await (await fetch(base + '/admin/inventory')).text();
    assert.doesNotMatch(
      html,
      /Kondisi aktual unit sintetis|LM-SYNTHETIC|csrf_token/,
    );
    await page.goto(base + '/admin/inventory');
    await page.getByText('Belum ada unit yang tercatat.').waitFor();
    await click('Tambah unit');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Tambah unit', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'ROTARY-003', exact: true })
      .waitFor();
    await page.getByText('Nonaktif', { exact: true }).first().waitFor();
    await form().getByLabel('Kondisi aktual').waitFor();
    await page.reload();
    await page.getByText('Belum ada unit yang tercatat.').waitFor();
    mode = 'error';
    await click('Muat ulang daftar unit');
    await page.getByRole('main').getByRole('alert').waitFor();
    assert.equal(
      await page.getByText('Belum ada unit yang tercatat.').count(),
      0,
    );
    mode = 'normal';
    await click('Muat ulang daftar unit');
    await click('Lihat unit ROTARY-001');
    await page
      .getByRole('heading', { name: 'ROTARY-001', exact: true })
      .waitFor();
    await page.getByText('LM-SYNTHETIC', { exact: true }).first().waitFor();
    assert.match(await page.getByRole('main').innerText(), /inspeksi/);
    assert.match(await page.getByRole('main').innerText(), /Belum ada catatan/);
    commandMode = 'conflict';
    await openCondition();
    await confirm();
    await page.getByRole('alert').filter({ hasText: 'berbenturan' }).waitFor();
    assert.equal(
      await form()
        .getByLabel('Alasan perubahan kondisi / aktivasi')
        .inputValue(),
      'Penilaian sintetis operator',
    );
    assert.equal(await form().getByLabel('Kondisi aktual').isEnabled(), true);
    assert.equal(
      await page.getByText('Perintah tercatat.', { exact: false }).count(),
      0,
    );
    commandMode = 'stale';
    await confirm();
    await page.getByText('Versi berubah.', { exact: false }).waitFor();
    assert.equal(await form().count(), 0);
    commandMode = 'lost';
    await openCondition();
    await confirm();
    await page.getByText('Hasil belum dipastikan.', { exact: false }).waitFor();
    assert.equal(await form().getByLabel('Kondisi aktual').isDisabled(), true);
    const lost = posts.at(-1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page
      .getByRole('button', { name: 'Ulangi permintaan yang sama', exact: true })
      .waitFor({ state: 'visible' });
    await click('Ulangi permintaan yang sama');
    await page.getByText('Perintah tercatat.', { exact: false }).waitFor();
    assert.deepEqual(posts.at(-1), lost);
    assert.equal(await form().count(), 0);
    commandMode = 'policy';
    await click('Jadwalkan perawatan');
    await form().getByLabel('Mulai maintenance').fill('2091-11-05');
    await form()
      .getByLabel('Alasan maintenance')
      .fill('Perawatan terjadwal sintetis');
    await confirm();
    await page
      .getByRole('alert')
      .filter({ hasText: 'belum disetujui' })
      .waitFor();
    assert.equal(posts.at(-1).body.end_date, '2091-11-06');
    assert.equal(
      await form().getByLabel('Mulai maintenance').isEnabled(),
      true,
    );
    await form().getByLabel('Hari terakhir maintenance').fill('2091-11-08');
    commandMode = 'normal';
    await confirm();
    await page.getByText('Perintah tercatat.', { exact: false }).waitFor();
    assert.equal(posts.at(-1).body.end_date, '2091-11-09');
    await click('Riwayat maintenance');
    await page.getByText('Maintenance aktif', { exact: true }).waitFor();
    await click('Batalkan blok maintenance');
    await form()
      .getByLabel('Alasan pembatalan maintenance')
      .fill('Jadwal dibatalkan sintetis');
    const count = posts.length;
    await review();
    await page.keyboard.press('Escape');
    assert.equal(posts.length, count);
    await confirm();
    await click('Riwayat maintenance');
    await page.getByText('Dibatalkan', { exact: true }).waitFor();
    assert.equal(unit.condition, 'MINOR_DAMAGE');
    assert.equal(unit.is_active, false);
    await click('Riwayat sewa');
    await click('Berikutnya');
    await page.getByText('Halaman 2 · 21 catatan', { exact: true }).waitFor();
    assert.equal(allocationPage, 2);
    await click('Sebelumnya');
    await page.getByText('Halaman 1 · 21 catatan', { exact: true }).waitFor();
    await click('Tambah foto unit');
    await page
      .getByLabel('Foto unit (JPEG/PNG/WebP, maksimal 5 MiB)')
      .setInputFiles({
        name: 'unit.png',
        mimeType: 'image/png',
        buffer: image,
      });
    await click('Unggah foto privat');
    await page
      .getByText('Foto terunggah secara privat, belum ditautkan ke unit.', {
        exact: false,
      })
      .waitFor();
    await form()
      .getByLabel('Keterangan foto')
      .fill('Kondisi aktual unit sintetis');
    await form()
      .getByLabel('Alasan pencatatan foto')
      .fill('Dokumentasi sintetis');
    await confirm();
    await click('Foto unit');
    await page
      .getByRole('heading', { name: 'Kondisi aktual unit sintetis' })
      .waitFor();
    await click('Lihat foto privat');
    await page
      .getByRole('img', { name: 'Kondisi aktual unit sintetis' })
      .waitFor();
    assert.equal(
      await page
        .getByRole('img', { name: 'Kondisi aktual unit sintetis' })
        .evaluate((img) => img.src.startsWith('blob:')),
      true,
    );
    await click('Sembunyikan foto');
    assert.equal(
      await page
        .getByRole('img', { name: 'Kondisi aktual unit sintetis' })
        .count(),
      0,
    );
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        'inventory overflow ' + width,
      );
    }
    if (process.env.ADMIN_INVENTORY_SCREENSHOT) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: process.env.ADMIN_INVENTORY_SCREENSHOT + '-detail.png',
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: process.env.ADMIN_INVENTORY_SCREENSHOT + '-mobile.png',
        fullPage: true,
      });
    }
    // Same-role revalidation preserves an unresolved key; identity change discards private forms.
    await openCondition();
    await review();
    role = 'ADMIN';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByText('Admin', { exact: true }).waitFor();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(await form().count(), 0);
    assert.equal(posts.length > 0, true);
    assert.deepEqual(
      await page.evaluate(() => ({
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
      })),
      { local: [], session: [] },
    );
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error(
      error.message +
        '\nPage errors: ' +
        JSON.stringify(errors) +
        '\nSynthetic inventory UI at failure:\n' +
        (await page.locator('body').innerText({ timeout: 3000 })),
      { cause: error },
    );
  } finally {
    await browser.close();
  }
}
