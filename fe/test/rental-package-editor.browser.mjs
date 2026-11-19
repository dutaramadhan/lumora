import assert from 'node:assert/strict';
import { chromium } from 'playwright';

export async function checkRentalPackageEditor(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({ viewport: { width: 375, height: 844 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const id = '11111111-1111-4111-8111-111111111111';
  const rev1 = '22222222-2222-4222-8222-222222222222';
  const rev2 = '33333333-3333-4333-8333-333333333333';
  const csrf = 'f'.repeat(64);
  const exact = '9007199254740993';
  const long = 'Paket'.repeat(24);
  let role = 'OWNER';
  let listReads = 0;
  let state;
  let conflict = false;
  let uncertain = false;
  let expire = false;
  const writes = [];
  let finishInitial;
  const assetIds = [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ];
  const mediaWrites = [];
  let uploads = 0;
  let media = {
    version: 1,
    rows: [],
    available: [],
    hero_title: '',
    hero_subtitle: '',
    hero_cta: '',
  };
  const initial = new Promise((resolve) => {
    finishInitial = resolve;
  });

  await page.route('**/api/admin/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const send = (data, status = 200) =>
      route.fulfill({ status, json: { data } });
    const fail = (status, code) =>
      route.fulfill({
        status,
        json: { error: { code, message: 'Private response fixture' } },
      });
    if (path === '/api/admin/me')
      return send({ user: { id, role }, csrf_token: csrf });
    if (path === '/api/admin/media/product') {
      assert.equal(req.headers()['x-csrf-token'], csrf);
      return send(
        {
          id: assetIds[uploads++],
          kind: 'PRODUCT',
          version: 1,
          published: false,
          archived: false,
          alt: null,
          width: 1,
          height: 1,
        },
        201,
      );
    }
    if (path.endsWith('/preview'))
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    if (path.startsWith('/api/admin/media/placements/')) {
      if (method === 'PATCH') {
        const body = req.postDataJSON();
        assert.equal(body.version, media.version);
        mediaWrites.push(body);
        media = {
          ...media,
          version: media.version + 1,
          rows: body.images.map((row) => ({
            ...row,
            area: 'PACKAGE',
            is_cover: row.id === body.cover,
          })),
        };
      }
      return send(media);
    }
    if (!path.startsWith('/api/admin/packages')) {
      if (path.includes('/products/'))
        return send({ version: 1, draft: null, published: null });
      if (path === '/api/admin/media') return send([]);
      return fail(404, 'NOT_FOUND');
    }
    assert.equal(role, 'OWNER');
    if (method === 'GET') {
      if (++listReads === 1) {
        await initial;
        return send({ packages: [{ id, version: 1, archived: 'unexpected' }] });
      }
      return send({ packages: state ? [state] : [] });
    }
    assert.equal(req.headers()['x-csrf-token'], csrf);
    const body = req.postDataJSON();
    writes.push({ path, method, body });
    if (expire) return fail(401, 'AUTHENTICATION_REQUIRED');
    if (uncertain) {
      uncertain = false;
      return fail(503, 'REQUEST_FAILED');
    }
    if (conflict) {
      conflict = false;
      state = { ...state, version: state.version + 1 };
      return fail(409, 'PACKAGE_VERSION_CONFLICT');
    }
    if (path.endsWith('/approve')) {
      assert.deepEqual(body, {
        version: state.version,
        revision_id: state.draft.id,
        approved: true,
      });
      state = { ...state, version: state.version + 1, published: state.draft };
      return send({ id, version: state.version, published: state.published });
    }
    if (path.endsWith('/archive')) {
      assert.deepEqual(body, { version: state.version });
      state = {
        ...state,
        version: state.version + 1,
        published: null,
        archived: true,
      };
      return send({ id, version: state.version, archived: true });
    }
    const draft = { id: state ? rev2 : rev1, ...body.package };
    if (state) assert.equal(body.version, state.version);
    const missing = draft.name
      ? []
      : ['NAME_REQUIRED', 'DESCRIPTION_REQUIRED', 'RATES_REQUIRED'];
    state = {
      id,
      version: (state?.version ?? 0) + 1,
      draft,
      draft_missing: missing,
      archived: false,
      published: null,
    };
    return send(
      { id, version: state.version, draft, draft_missing: missing },
      method === 'POST' ? 201 : 200,
    );
  });

  try {
    await page.goto(`${base}/admin/products`);
    const panel = page.getByRole('region', { name: 'Paket sewa', exact: true });
    const button = (name) => panel.getByRole('button', { name, exact: true });
    const formName = panel.getByLabel('Nama paket', { exact: true });
    await panel.getByText('Memuat daftar paket…').waitFor();
    finishInitial();
    await panel
      .getByText('Daftar paket belum dapat dimuat.', { exact: false })
      .waitFor();
    await button('Muat ulang paket').click();
    await panel.getByText('Belum ada paket sewa.').waitFor();
    await button('Tambah paket').click();
    assert.equal(
      await panel.getByLabel('Tujuan paket').inputValue(),
      'SYNTHETIC',
    );
    await button('Simpan draft paket').click();
    await panel.getByText('Lengkapi draft sebelum menyetujui').waitFor();
    assert.equal(await button('Tinjau draft paket').isDisabled(), true);

    await formName.fill(long);
    await panel
      .getByLabel('Deskripsi paket')
      .fill('Standing rotary dengan hiasan dan box hantaran.');
    const price = panel.getByLabel('Tarif harian per unit (Rp)');
    await price.fill('0');
    await button('Simpan draft paket').click();
    await panel.getByText('Masukkan rupiah bulat positif.').waitFor();
    assert.equal(await price.getAttribute('aria-invalid'), 'true');
    assert.equal(writes.length, 1);
    await price.fill(exact);
    await button('Tambah paket').click();
    const discard = page.getByRole('dialog', { name: 'Ganti paket' });
    await discard.waitFor();
    await page.keyboard.press('Escape');
    await discard.waitFor({ state: 'hidden' });
    assert.equal(await price.inputValue(), exact);

    await button('Simpan draft paket').click();
    await panel.getByText('Draft paket tersimpan.', { exact: false }).waitFor();
    assert.deepEqual(writes[1].body.package.rates, [
      { days: 1, amount: exact },
    ]);
    assert.equal(state.published, null);
    await button('Tinjau draft paket').click();
    const review = page.getByRole('dialog', {
      name: 'Tinjau dan setujui draft paket',
    });
    await review.waitFor();
    assert.equal(
      await review.getByText(/9\.007\.199\.254\.740\.993/).count(),
      1,
    );
    assert.equal(
      await review.getByText('Sintetis · khusus pengujian').count(),
      1,
    );
    await page.keyboard.press('Shift+Tab');
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      'Setujui revisi paket',
    );
    await page.keyboard.press('Tab');
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      'Batal',
    );
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'hidden' });
    assert.equal(
      await button('Tinjau draft paket').evaluate(
        (node) => node === document.activeElement,
      ),
      true,
    );
    await button('Tinjau draft paket').click();
    await review.getByRole('button', { name: 'Setujui revisi paket' }).click();
    await panel.getByText('Paket disetujui.').waitFor();

    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(
        await panel.evaluate(
          (node) =>
            node.scrollWidth <= node.clientWidth + 1 &&
            document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
        true,
        `Overflow at ${width}px`,
      );
      assert.ok((await button('Arsipkan paket').boundingBox())?.height >= 44);
    }
    conflict = true;
    await formName.fill('Perubahan lokal');
    await button('Simpan draft paket').click();
    await panel
      .getByText('Paket sudah diperbarui.', { exact: false })
      .waitFor();
    assert.equal(await formName.inputValue(), 'Perubahan lokal');
    assert.equal(await button('Simpan draft paket').isDisabled(), true);
    await button('Muat ulang paket').click();
    await page
      .getByRole('dialog', { name: 'Muat ulang paket' })
      .getByRole('button', { name: 'Buang perubahan dan lanjut' })
      .click();
    await panel.getByText('Daftar paket dimuat ulang.').waitFor();
    assert.equal(await formName.inputValue(), long);

    uncertain = true;
    await formName.fill('Draft tetap tersedia');
    await button('Simpan draft paket').click();
    await panel
      .getByText('Permintaan belum dapat dipastikan.', { exact: false })
      .waitFor();
    assert.equal(await formName.inputValue(), 'Draft tetap tersedia');
    assert.equal(await button('Simpan draft paket').isDisabled(), true);
    await button('Muat ulang paket').click();
    await page
      .getByRole('dialog', { name: 'Muat ulang paket' })
      .getByRole('button', { name: 'Buang perubahan dan lanjut' })
      .click();
    await panel.getByText('Daftar paket dimuat ulang.').waitFor();

    await button('Kelola foto paket').click();
    const photos = panel.getByRole('region', { name: 'Foto paket' });
    await photos.getByLabel('Unggah foto paket').setInputFiles([
      {
        name: 'Pertama.png',
        mimeType: 'image/png',
        buffer: Buffer.from('image-one'),
      },
      {
        name: 'Kedua.png',
        mimeType: 'image/png',
        buffer: Buffer.from('image-two'),
      },
    ]);
    await photos.getByRole('img', { name: 'Kedua' }).waitFor();
    await photos.getByRole('button', { name: 'Jadikan cover' }).click();
    await photos.getByRole('button', { name: 'Majukan foto 2' }).click();
    await button('Simpan dan tampilkan').click();
    await panel.getByText('Perubahan tersimpan.').waitFor();
    assert.deepEqual(
      mediaWrites[0].images.map(({ id }) => id),
      [assetIds[1], assetIds[0]],
    );
    assert.equal(mediaWrites[0].cover, assetIds[1]);
    if (process.env.ADMIN_VISUALS_SCREENSHOT) {
      await page.screenshot({
        path: process.env.ADMIN_VISUALS_SCREENSHOT + '-package.png',
        fullPage: true,
      });
    }
    await photos.getByLabel('Ganti foto 1', { exact: true }).setInputFiles({
      name: 'Pengganti.png',
      mimeType: 'image/png',
      buffer: Buffer.from('image-replacement'),
    });
    await photos.getByLabel('Teks alternatif foto 1').fill('Foto pengganti');
    await photos
      .getByRole('button', { name: 'Hapus foto 2 dari Foto paket' })
      .click();
    await button('Simpan dan tampilkan').click();
    await panel.getByText('Perubahan tersimpan.').waitFor();
    assert.deepEqual(
      mediaWrites[1].images.map(({ id }) => id),
      [assetIds[2]],
    );
    assert.equal(mediaWrites[1].cover, assetIds[2]);
    await button('Sembunyikan foto paket').click();

    await button('Arsipkan paket').click();
    await page
      .getByRole('dialog', { name: 'Arsipkan paket' })
      .getByRole('button', { name: 'Konfirmasi arsip paket' })
      .click();
    await panel.getByText('Paket diarsipkan.').waitFor();
    assert.equal(await formName.count(), 0);
    await button('Tambah paket').click();
    await formName.fill('Isian privat sebelum sesi berakhir');
    expire = true;
    await button('Simpan draft paket').click();
    await page.getByText('Sesi berakhir.', { exact: false }).waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(
      await page
        .getByText('Isian privat sebelum sesi berakhir', { exact: true })
        .count(),
      0,
    );

    const reads = listReads;
    role = 'ADMIN';
    await page.goto(`${base}/admin/products`);
    await page.getByRole('heading', { name: 'Akses terbatas' }).waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(listReads, reads);
    assert.deepEqual(errors, []);
  } finally {
    finishInitial();
    await browser.close();
  }
}
