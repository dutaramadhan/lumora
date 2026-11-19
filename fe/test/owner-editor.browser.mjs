import assert from 'node:assert/strict';
import { chromium } from 'playwright';
export async function checkOwnerEditor(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = '11111111-1111-4111-8111-111111111111',
    csrf = 'a'.repeat(64),
    photoId = '22222222-2222-4222-8222-222222222222';
  let role = 'OWNER',
    fail = '',
    writes = 0,
    visual = {
      version: 0,
      rows: [],
      available: [{ id: photoId, alt: 'Foto paket tersimpan' }],
      hero_title: '',
      hero_subtitle: '',
      hero_cta: '',
    },
    product = {
      version: 1,
      draft: {
        id,
        content: {
          name: null,
          description: null,
          specifications: [{ label: 'Atribut lama', value: 'Nilai fixture' }],
        },
      },
      published: null,
    };
  let settings = {
    version: 1,
    draft: null,
    published: null,
    draft_missing: ['CONFIGURATION_REQUIRED'],
    readiness: {
      commercial_ready: false,
      checkout_ready: false,
      blocking_reasons: ['BOOKING_PAYMENT_AND_OPERATIONAL_GATES_REQUIRED'],
    },
  };
  await context.route('**/api/admin/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname,
      method = req.method();
    const send = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ data }),
      });
    if (path === '/api/admin/dashboard')
      return route.fulfill({
        status: 503,
        json: { error: { code: 'INTERNAL_ERROR' } },
      });
    if (path === '/api/admin/me')
      return send({ user: { id, role }, csrf_token: csrf });
    if (role !== 'OWNER')
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: '{"error":{"code":"ACCESS_DENIED"}}',
      });
    if (method !== 'GET') {
      writes++;
      assert.equal(req.headers()['x-csrf-token'], csrf);
      if (fail)
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: fail, message: 'private error' },
          }),
        });
    }
    if (path === '/api/admin/media/placements') {
      if (method === 'PATCH') {
        const body = req.postDataJSON();
        assert.equal(body.version, visual.version);
        const { hero, gallery, hero_title, hero_subtitle, hero_cta } = body;
        visual = {
          ...visual,
          version: visual.version + 1,
          hero_title,
          hero_subtitle,
          hero_cta,
          rows: [
            ...hero.map((row) => ({ ...row, area: 'HERO', is_cover: false })),
            ...gallery.map((row) => ({
              ...row,
              area: 'GALLERY',
              is_cover: false,
            })),
          ],
        };
      }
      return send(visual);
    }
    if (path.endsWith('/preview'))
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    if (path.startsWith('/api/admin/products/')) {
      if (method === 'PATCH') {
        const body = req.postDataJSON();
        assert.equal(body.version, product.version);
        product = {
          ...product,
          version: product.version + 1,
          draft: {
            id,
            content: {
              name: body.name,
              description: body.description,
              specifications: body.specifications,
            },
          },
        };
      } else if (method === 'POST') {
        const body = req.postDataJSON();
        assert.equal(body.version, product.version);
        product = {
          ...product,
          version: product.version + 1,
          published: path.endsWith('/unpublish') ? null : product.draft,
        };
      }
      return send(product);
    }
    if (path.startsWith('/api/admin/settings')) {
      if (method === 'PATCH') {
        const body = req.postDataJSON();
        assert.deepEqual(body.configuration.rates, []);
        settings = {
          ...settings,
          version: settings.version + 1,
          draft: { id, ...body.configuration },
          draft_missing: [],
        };
      } else if (method === 'POST') {
        const body = req.postDataJSON();
        assert.equal(body.version, settings.version);
        settings = {
          ...settings,
          version: settings.version + 1,
          published: path.endsWith('/withdraw') ? null : settings.draft,
        };
      }
      return send(settings);
    }
    if (path === '/api/admin/packages' && method === 'GET')
      return send({ packages: [] });
    throw new Error(`Unexpected ${path}`);
  });
  const confirm = async () => {
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Konfirmasi', exact: true })
      .click();
  };
  try {
    await page.goto(`${base}/admin/products`);
    await page
      .getByRole('button', { name: 'Informasi produk', exact: true })
      .click();
    await page.getByLabel('Nama produk', { exact: true }).waitFor();
    await page
      .getByLabel('Nama produk', { exact: true })
      .fill('Produk nyata untuk fixture');
    await page
      .getByLabel('Deskripsi', { exact: true })
      .fill('Deskripsi privat fixture');
    assert.equal(await page.getByText(/spesifikasi|Atribut lama/i).count(), 0);
    assert.equal(
      await page
        .getByRole('button', { name: 'Tampilkan ke pelanggan', exact: true })
        .count(),
      0,
    );
    const dialogHandler = (d) => d.dismiss();
    let anchorDialogs = 0;
    const anchorDialogHandler = (dialog) => {
      anchorDialogs++;
      void dialog.dismiss();
    };
    page.on('dialog', anchorDialogHandler);
    const writesBeforeAnchor = writes;
    await page.getByRole('button', { name: 'Paket sewa', exact: true }).click();
    await page
      .getByRole('button', { name: 'Informasi produk', exact: true })
      .click();
    assert.equal(
      anchorDialogs,
      0,
      'section navigation must not discard drafts',
    );
    assert.equal(writes, writesBeforeAnchor);
    assert.equal(
      await page.getByLabel('Nama produk', { exact: true }).inputValue(),
      'Produk nyata untuk fixture',
    );
    page.off('dialog', anchorDialogHandler);
    page.on('dialog', dialogHandler);
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
    assert.equal(new URL(page.url()).pathname, '/admin/products');
    page.off('dialog', dialogHandler);
    await page
      .getByRole('button', { name: 'Simpan perubahan', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Tampilkan ke pelanggan', exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Tampilkan ke pelanggan', exact: true })
      .click();
    assert.equal(
      await page.getByRole('dialog').getByText('Atribut lama').count(),
      0,
    );
    await confirm();
    await page
      .getByText('Produk tampil ke pelanggan.', {
        exact: false,
      })
      .waitFor();
    assert.equal(
      product.published.content.specifications[0].value,
      'Nilai fixture',
    );
    assert.equal(
      await page
        .getByRole('heading', { name: 'Paket Sewa', exact: true })
        .evaluate((element) => element === document.activeElement),
      true,
    );
    await page.getByRole('button', { name: 'Sembunyikan produk' }).click();
    await confirm();
    await page
      .getByText('Produk belum tampil ke pelanggan.', { exact: false })
      .waitFor();
    assert.equal(product.published, null);
    await page.getByRole('button', { name: 'Tampilkan ke pelanggan' }).click();
    await confirm();
    await page
      .getByText('Produk tampil ke pelanggan.', { exact: true })
      .waitFor();
    await page.goto(`${base}/admin/content`);
    const hero = page.getByRole('region', { name: 'Hero beranda' });
    const gallery = page.getByRole('region', { name: 'Galeri website' });
    for (const area of [hero, gallery]) {
      await area.getByRole('button', { name: 'Pilih foto tersimpan' }).click();
      await area.getByRole('button', { name: 'Foto paket tersimpan' }).click();
      await area.getByRole('img', { name: 'Foto paket tersimpan' }).waitFor();
    }
    await page.getByLabel('Judul hero', { exact: true }).fill('Hero fixture');
    await gallery.getByLabel('Tampilkan di website').uncheck();
    await page.getByRole('button', { name: 'Simpan dan tampilkan' }).click();
    await page.getByText('Perubahan tersimpan.').waitFor();
    assert.equal(visual.hero_title, 'Hero fixture');
    if (process.env.ADMIN_VISUALS_SCREENSHOT) {
      await page.setViewportSize({ width: 375, height: 844 });
      await page.screenshot({
        path: process.env.ADMIN_VISUALS_SCREENSHOT + '-website.png',
        fullPage: true,
      });
    }
    assert.deepEqual(
      visual.rows.map(({ id, visible }) => ({ id, visible })),
      [
        { id: photoId, visible: true },
        { id: photoId, visible: false },
      ],
    );
    await gallery
      .getByRole('button', { name: 'Hapus foto 1 dari Galeri website' })
      .click();
    await page.getByRole('button', { name: 'Simpan dan tampilkan' }).click();
    await page.getByText('Perubahan tersimpan.').waitFor();
    assert.equal(visual.rows.length, 1);
    assert.equal(visual.rows[0].area, 'HERO');
    await page.goto(`${base}/admin/settings`);
    assert.equal(
      await page.getByLabel(/Durasi minimum|Durasi maksimum/).count(),
      0,
    );
    await page.getByLabel('Deposit per unit', { exact: true }).fill('401');
    await page
      .getByLabel('Pengambilan sendiri tersedia', { exact: true })
      .check();
    assert.equal(
      await page.getByText('Tarif per unit menurut durasi').count(),
      0,
    );
    assert.equal(
      await page
        .getByRole('main')
        .getByRole('link', { name: 'Paket Sewa', exact: true })
        .getAttribute('href'),
      '/admin/products#product-packages',
    );
    await page
      .getByRole('button', { name: 'Tambah wilayah', exact: true })
      .click();
    await page
      .getByLabel('Kode wilayah 1 (wajib)', { exact: true })
      .fill('fixture');
    await page
      .getByLabel('Nama wilayah 1 (wajib)', { exact: true })
      .fill('Wilayah fixture');
    await page
      .getByLabel('Biaya wilayah 1 (wajib)', { exact: true })
      .fill('101');
    for (const name of [
      'Ketentuan sewa',
      'Ketentuan deposit',
      'Ketentuan pembatalan',
      'Kebijakan privasi',
    ])
      await page
        .getByLabel(name, { exact: true })
        .fill('Terms fixture sintetis');
    await page
      .getByRole('button', { name: 'Simpan draft pengaturan', exact: true })
      .click();
    await page
      .getByRole('button', {
        name: 'Setujui konfigurasi tersimpan',
        exact: true,
      })
      .click();
    await confirm();
    await page
      .getByRole('button', { name: 'Tarik konfigurasi aktif', exact: true })
      .waitFor();
    assert.deepEqual(settings.published.rates, []);
    const chromeBorders = await page.locator('header').evaluate((element) => {
      const css = getComputedStyle(element);
      return [css.borderTopWidth, css.borderLeftWidth, css.borderBottomWidth];
    });
    assert.deepEqual(chromeBorders, ['0px', '0px', '1px']);
    const feedbackBorder = await page
      .getByRole('status')
      .filter({ hasText: 'Perubahan tersimpan.' })
      .evaluate((element) => getComputedStyle(element).borderInlineStartWidth);
    assert.equal(feedbackBorder, '4px', 'feedback retains its visual accent');
    if (process.env.OWNER_EDITOR_SCREENSHOT)
      await page.screenshot({
        path: process.env.OWNER_EDITOR_SCREENSHOT + '_settings.png',
        fullPage: true,
      });
    fail = 'CONFIGURATION_VERSION_CONFLICT';
    await page.getByLabel('Deposit per unit', { exact: true }).fill('402');
    page.on('dialog', anchorDialogHandler);
    const writesBeforeSettingsAnchor = writes;
    await page
      .getByRole('navigation', {
        name: 'Bagian pengaturan bisnis',
        exact: true,
      })
      .getByRole('link', { name: 'Ketentuan & kebijakan', exact: true })
      .click();
    assert.equal(anchorDialogs, 0);
    assert.equal(writes, writesBeforeSettingsAnchor);
    assert.equal(
      await page.getByLabel('Deposit per unit', { exact: true }).inputValue(),
      '402',
    );
    assert.equal(
      await page
        .getByRole('button', {
          name: 'Setujui konfigurasi tersimpan',
          exact: true,
        })
        .isDisabled(),
      true,
    );
    page.off('dialog', anchorDialogHandler);
    const before = writes;
    await page
      .getByRole('button', { name: 'Simpan draft pengaturan', exact: true })
      .click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Data atau versi' })
      .waitFor();
    assert.equal(
      await page.getByLabel('Deposit per unit', { exact: true }).inputValue(),
      '402',
    );
    assert.equal(writes, before + 1);
    assert.ok(
      !(await page.locator('body').innerText()).includes('private error'),
    );
    await page
      .getByRole('button', { name: 'Muat ulang data', exact: true })
      .click();
    await confirm();
    await page.getByLabel('Deposit per unit', { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel('Deposit per unit', { exact: true }).inputValue(),
      '401',
    );
    fail = '';
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
        `overflow ${width}`,
      );
    }
    role = 'ADMIN';
    const beforeDenied = writes;
    await page.goto(`${base}/admin/products`);
    await page
      .getByRole('heading', { name: 'Akses terbatas', exact: true })
      .waitFor();
    assert.equal(
      await page.getByLabel('Nama produk', { exact: true }).count(),
      0,
    );
    assert.equal(writes, beforeDenied);
    assert.deepEqual(errors, []);
    console.log(
      'Owner editor browser checks passed: product/specs, approval, website hero, gallery reuse and visibility, settings/fees/terms, precise money, unsaved navigation, conflict/reload, responsive and role denial',
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
