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
    media = [],
    product = { version: 1, draft: null, published: null };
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
    if (path === '/api/admin/media/product') {
      assert.equal(req.headers()['content-type'], 'image/png');
      media = [
        {
          id: photoId,
          kind: 'PRODUCT',
          version: 1,
          published: false,
          archived: false,
          alt: null,
          width: 1,
          height: 1,
        },
      ];
      return send(media[0], 201);
    }
    if (path.endsWith('/content'))
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    if (path === '/api/admin/media') return send(media);
    if (path.startsWith(`/api/admin/media/${photoId}/`)) {
      const body = req.postDataJSON();
      media = media.map((p) => ({
        ...p,
        version: p.version + 1,
        published: path.endsWith('/publish'),
        archived: path.endsWith('/archive'),
        alt: body.alt ?? p.alt,
      }));
      return send(media[0]);
    }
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
        assert.equal(body.configuration.rates[0].amount, '9007199254740993');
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
    await page.getByLabel('Nama produk', { exact: true }).waitFor();
    assert.equal(await page.getByText('Belum ada foto produk.').count(), 1);
    await page
      .getByLabel('Nama produk', { exact: true })
      .fill('Produk nyata untuk fixture');
    await page
      .getByLabel('Deskripsi', { exact: true })
      .fill('Deskripsi privat fixture');
    await page
      .getByRole('button', { name: 'Tambah spesifikasi', exact: true })
      .click();
    await page
      .getByLabel('Nama spesifikasi 1 (wajib)', { exact: true })
      .fill('Atribut dikonfirmasi');
    await page
      .getByLabel('Isi spesifikasi 1 (wajib)', { exact: true })
      .fill('Nilai fixture');
    await page.setViewportSize({ width: 1440, height: 900 });
    const specField = await page
      .getByLabel('Isi spesifikasi 1 (wajib)')
      .boundingBox();
    const removeSpec = await page
      .getByRole('button', { name: 'Hapus spesifikasi 1' })
      .boundingBox();
    assert.ok(specField && removeSpec);
    assert.ok(Math.abs(specField.y - removeSpec.y) < 2);
    assert.ok(
      Math.abs(
        specField.y + specField.height - removeSpec.y - removeSpec.height,
      ) < 2,
    );
    await page.setViewportSize({ width: 390, height: 844 });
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
    await page
      .getByRole('navigation', { name: 'Bagian editor produk', exact: true })
      .getByRole('link', { name: 'Informasi produk', exact: true })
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
    assert.equal(
      await page
        .locator('#product-content')
        .evaluate((e) => e === document.activeElement),
      true,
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
        .getByRole('heading', { name: 'Produk', exact: true })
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
    const upload = page.getByLabel('File foto', { exact: true });
    const uploadStyle = await upload.evaluate((element) => {
      const css = getComputedStyle(element);
      return {
        fontSize: css.fontSize,
        surroundingFontSize: getComputedStyle(element.parentElement).fontSize,
        height: element.getBoundingClientRect().height,
      };
    });
    assert.equal(uploadStyle.fontSize, uploadStyle.surroundingFontSize);
    assert.ok(uploadStyle.height >= 44, 'upload target remains accessible');
    await upload.focus();
    assert.equal(
      await upload.evaluate(
        (element) => getComputedStyle(element).outlineWidth,
      ),
      '3px',
    );
    await upload.setInputFiles({
      name: 'fixture.png',
      mimeType: 'image/png',
      buffer: Buffer.from('synthetic-upload'),
    });
    await page
      .getByRole('button', { name: 'Unggah foto', exact: true })
      .click();
    await page
      .getByLabel('Deskripsi foto', { exact: true })
      .fill('Deskripsi foto yang disetujui');
    await page
      .getByRole('button', { name: 'Publikasikan foto', exact: true })
      .click();
    await confirm();
    await page
      .getByRole('button', { name: 'Tarik foto', exact: true })
      .waitFor();
    assert.equal(media[0].alt, 'Deskripsi foto yang disetujui');
    await page
      .getByRole('button', { name: 'Lihat pratinjau', exact: true })
      .click();
    await page
      .getByRole('img', { name: 'Deskripsi foto yang disetujui', exact: true })
      .waitFor();
    if (process.env.OWNER_EDITOR_SCREENSHOT)
      await page.screenshot({
        path: process.env.OWNER_EDITOR_SCREENSHOT + '_product.png',
        fullPage: true,
      });
    await page.getByRole('button', { name: 'Tarik foto', exact: true }).click();
    await confirm();
    await page
      .getByRole('button', { name: 'Arsipkan foto', exact: true })
      .click();
    await confirm();
    await page.getByText('Foto diarsipkan', { exact: false }).waitFor();
    await page.goto(`${base}/admin/settings`);
    await page.getByLabel('Durasi minimum (hari)', { exact: true }).waitFor();
    await page.getByLabel('Durasi minimum (hari)', { exact: true }).fill('1');
    await page.getByLabel('Durasi maksimum (hari)', { exact: true }).fill('1');
    await page.getByLabel('Deposit per unit', { exact: true }).fill('401');
    await page
      .getByLabel('Pengambilan sendiri tersedia', { exact: true })
      .check();
    await page
      .getByRole('button', { name: 'Tambah tarif', exact: true })
      .click();
    await page
      .getByLabel('Rupiah tarif 1 (wajib)', { exact: true })
      .fill('9007199254740993');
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
    assert.equal(settings.published.rates[0].amount, '9007199254740993');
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
      .getByRole('link', { name: '05 / Ketentuan', exact: true })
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
      'Owner editor browser checks passed: product/specs, approval, binary/photo alt/archive, settings/fees/terms, precise money, unsaved navigation, conflict/reload, responsive and role denial',
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
