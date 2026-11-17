import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const version = '11111111-1111-4111-8111-111111111111',
  photo2 = '22222222-2222-4222-8222-222222222222';
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
  'base64',
);
export async function checkPublicCatalog(base) {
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
  let mode = 'empty',
    failImage = false,
    blocked = 0,
    requests = 0;
  const terms = {
    version,
    rental: 'Ketentuan sewa fixture disetujui.',
    deposit: 'Ketentuan deposit fixture.',
    cancellation: 'Ketentuan pembatalan fixture.',
    privacy: 'Kebijakan privasi fixture disetujui.',
  };
  const product = {
    slug: 'standing-rotary-premium',
    name: 'Produk fixture yang disetujui',
    description: 'Deskripsi fixture yang disetujui Owner.',
    content_revision: version,
    specifications: [
      { label: 'Atribut terverifikasi fixture', value: 'Nilai nyata fixture' },
    ],
    photos: [
      {
        url: `/api/media/${version}`,
        alt: 'Foto fixture pertama',
        width: 1,
        height: 1,
      },
      {
        url: `/api/media/${photo2}`,
        alt: 'Foto fixture kedua',
        width: 1,
        height: 1,
      },
    ],
    published_rental_policy: {
      version,
      basis: 'PER_UNIT_EXACT_DURATION',
      min_days: 1,
      max_days: 1,
      dp_percent: 50,
      rates: [{ days: 1, amount: '9007199254740993' }],
      terms: terms.rental,
    },
    deposit_policy: { version, per_unit: '401', terms: terms.deposit },
    service_regions: [
      { code: 'fixture', label: 'Wilayah fixture', fee: '101' },
    ],
    configuration_readiness: {
      commercial_ready: true,
      checkout_ready: false,
      blocking_reasons: [],
    },
    is_bookable: false,
    terms,
  };
  const offer = {
    id: 'a1111111-1111-4111-8111-111111111111',
    revision_id: 'b1111111-1111-4111-8111-111111111111',
    name: 'Paket Stand dan Box',
    description: 'Standing rotary dengan dua box hantaran.',
    items: [],
    rates: [{ days: 1, amount: '650000' }],
  };
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path.startsWith('/api/admin/') || req.method() !== 'GET') {
      blocked++;
      throw new Error('Unexpected privileged/mutating public request');
    }
    if (path.startsWith('/api/media/'))
      return route.fulfill(
        failImage
          ? { status: 404, body: '' }
          : { contentType: 'image/png', body: image },
      );
    if (path === '/api/products/standing-rotary-premium/packages')
      return route.fulfill({
        json: { data: { packages: mode === 'unknown' ? [] : [offer] } },
      });
    if (path === '/api/availability') {
      const { searchParams } = new URL(req.url());
      const start = searchParams.get('start');
      const end = searchParams.get('end');
      const quantity = Number(searchParams.get('quantity'));
      assert.equal(start, '2090-11-05');
      assert.equal(end, '2090-11-09');
      return route.fulfill({
        json: {
          data: {
            start,
            end,
            requested_quantity: quantity,
            available_quantity: 3,
            can_fulfill: quantity <= 3,
            is_provisional: true,
          },
        },
      });
    }
    assert.equal(path, '/api/products/standing-rotary-premium');
    requests++;
    if (mode === 'loading') {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    if (mode === 'empty')
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: '{"error":{"code":"NOT_FOUND"}}',
      });
    if (mode === 'error')
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":{"message":"private backend error"}}',
      });
    const data =
      mode === 'unknown'
        ? {
            ...product,
            description: null,
            specifications: null,
            photos: [],
            configuration_readiness: { commercial_ready: false },
            terms: null,
            published_rental_policy: null,
            deposit_policy: null,
            service_regions: [],
          }
        : product;
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data }),
    });
  });
  try {
    await page.goto(base);
    await page
      .getByText('Informasi produk belum tersedia untuk publik.', {
        exact: true,
      })
      .waitFor();
    assert.equal(await page.locator('a[href^="https://wa.me"]').count(), 0);
    assert.ok(!(await page.locator('body').innerText()).includes('Rp850'));
    assert.equal(
      await page.locator('meta[name=robots]').getAttribute('content'),
      'noindex, nofollow',
    );
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByRole('dialog');
    await menu.getByRole('link', { name: 'Galeri', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'galeri');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(
      await page
        .getByRole('button', { name: 'Menu', exact: true })
        .evaluate((e) => e === document.activeElement),
      true,
    );
    mode = 'error';
    await page
      .getByRole('button', { name: 'Muat ulang informasi', exact: true })
      .click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Informasi produk belum dapat dimuat' })
      .waitFor();
    assert.ok(
      !(await page.locator('body').innerText()).includes(
        'private backend error',
      ),
    );
    mode = 'loading';
    await page
      .getByRole('button', { name: 'Muat ulang informasi', exact: true })
      .click();
    await page.getByText('Memuat informasi produk…', { exact: true }).waitFor();
    await page
      .getByRole('heading', { name: product.name, exact: true })
      .waitFor();
    assert.equal(
      await page.getByText('Nilai nyata fixture', { exact: true }).count(),
      0,
    );
    await page
      .getByRole('button', {
        name: 'Foto 1: Foto fixture pertama',
        exact: true,
      })
      .focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(
      await page
        .getByRole('button', {
          name: 'Foto 2: Foto fixture kedua',
          exact: true,
        })
        .getAttribute('aria-pressed'),
      'true',
    );
    await page
      .getByRole('button', {
        name: 'Perbesar foto: Foto fixture kedua',
        exact: true,
      })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Sebelumnya', exact: true })
      .click();
    assert.equal(
      await page.getByRole('dialog').getAttribute('aria-modal'),
      'true',
    );
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.goto(`${base}/products/standing-rotary-premium`);
    await page
      .getByRole('heading', { name: product.name, exact: true })
      .waitFor();
    assert.equal(
      await page.getByText('Nilai nyata fixture', { exact: true }).count(),
      0,
    );
    await page.getByText(/^Rp\s*650\.000$/).waitFor();
    assert.doesNotMatch(
      await page.locator('main').innerText(),
      /9\.007\.199\.254\.740\.993/,
    );
    assert.equal(
      await page.getByRole('form', { name: 'Cek tanggal acara Anda' }).count(),
      0,
    );
    await page
      .getByRole('link', { name: `Pesan paket ${offer.name}`, exact: true })
      .click();
    await page.waitForURL(`**/pemesanan?package=${offer.id}`);
    await page.reload();
    await page.getByLabel('Paket sewa').waitFor();
    assert.equal(await page.getByLabel('Paket sewa').inputValue(), offer.id);
    const booking = page.getByRole('form', { name: 'Cek tanggal acara Anda' });
    await booking.getByLabel('Beberapa hari').check();
    await booking
      .getByLabel('Tanggal mulai', { exact: false })
      .fill('2090-11-05');
    await booking
      .getByLabel('Tanggal terakhir dipakai', { exact: false })
      .fill('2090-11-08');
    await booking.getByLabel('Jumlah unit').fill('4');
    await booking
      .getByRole('button', { name: 'Cek ketersediaan', exact: true })
      .click();
    await booking
      .getByRole('status')
      .getByText(/Pilihan 4 unit belum terpenuhi/)
      .waitFor();
    const checkout = booking.getByRole('link', {
      name: 'Lengkapi detail pesanan',
    });
    assert.equal(await checkout.count(), 0);

    await booking.getByLabel('Jumlah unit').fill('3');
    await booking
      .getByRole('button', { name: 'Periksa ulang ketersediaan', exact: true })
      .click();
    await checkout.waitFor();
    const destination = new URL(await checkout.getAttribute('href'), base);
    assert.equal(destination.pathname, '/checkout');
    assert.deepEqual(Object.fromEntries(destination.searchParams), {
      mode: 'range',
      start: '2090-11-05',
      last: '2090-11-08',
      quantity: '3',
      package: offer.id,
      package_revision: offer.revision_id,
    });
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
    if (process.env.PUBLIC_CATALOG_SCREENSHOT)
      await page.screenshot({
        path: process.env.PUBLIC_CATALOG_SCREENSHOT + '_product.png',
        fullPage: true,
      });
    await page.goto(`${base}/terms`);
    await page.getByText(terms.cancellation, { exact: true }).waitFor();
    await page.goto(`${base}/privacy`);
    await page.getByText(terms.privacy, { exact: true }).waitFor();
    mode = 'unknown';
    await page.goto(`${base}/products/standing-rotary-premium`);
    await page
      .getByText('Belum ada paket sewa yang dipublikasikan.', { exact: false })
      .first()
      .waitFor();
    assert.equal(await page.locator('img').count(), 0);
    assert.ok(!(await page.locator('body').innerText()).includes('9.007.199'));
    await page.goto(`${base}/terms`);
    await page
      .getByText('Dokumen yang disetujui belum tersedia.', { exact: false })
      .waitFor();
    assert.equal(
      await page.getByText(terms.rental, { exact: true }).count(),
      0,
    );
    mode = 'ready';
    failImage = true;
    await page.goto(base);
    await page
      .getByRole('heading', { name: product.name, exact: true })
      .waitFor();
    await page.getByText('Foto belum dapat dimuat.', { exact: true }).waitFor();
    const failedThumbnail = page.getByRole('button', {
      name: 'Foto 1: Foto fixture pertama',
      exact: true,
    });
    await failedThumbnail.scrollIntoViewIfNeeded();
    await failedThumbnail.getByText('—', { exact: true }).waitFor();
    assert.equal(await failedThumbnail.locator('img').count(), 0);
    failImage = false;
    await page
      .getByRole('button', { name: 'Coba muat foto utama', exact: true })
      .click();
    await page
      .getByRole('img', { name: 'Foto fixture pertama', exact: true })
      .first()
      .waitFor();
    const navigationGap = await page
      .getByRole('navigation', { name: 'Navigasi utama', exact: true })
      .evaluate((element) => parseFloat(getComputedStyle(element).columnGap));
    assert.ok(navigationGap >= 16, 'desktop links retain readable spacing');
    assert.equal(
      await page
        .getByLabel('Tanggal acara (wajib)', { exact: true })
        .isDisabled(),
      false,
    );
    assert.equal(
      await page.getByLabel('Jumlah unit', { exact: true }).isDisabled(),
      false,
    );
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const numberLines = await page
        .locator('#cara-sewa ol li > span')
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return new Set([...range.getClientRects()].map((rect) => rect.top))
              .size;
          }),
        );
      assert.deepEqual(
        numberLines,
        [1, 1, 1, 1],
        `step numbers must not split at ${width}`,
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `home overflow ${width}`,
      );
    }
    const heroLink = page.getByRole('link', {
      name: 'Jelajahi Produk',
      exact: true,
    });
    assert.equal(await heroLink.getAttribute('href'), '#produk');
    assert.ok((await heroLink.boundingBox()).height >= 44);
    await heroLink.click();
    await page.waitForURL('**/#produk');

    const bookingAction = page
      .getByRole('navigation', { name: 'Navigasi utama' })
      .getByRole('link', { name: 'Pesan Sekarang', exact: true });
    await bookingAction.click();
    await page.waitForURL('**/#pemesanan');

    const cancellation = page
      .locator('#faq')
      .getByText('Bagaimana ketentuan pembatalan?', { exact: true });
    await cancellation.focus();
    await page.keyboard.press('Enter');
    await page
      .locator('#faq')
      .getByText(terms.cancellation, { exact: true })
      .waitFor();
    await page.keyboard.press('Enter');
    assert.equal(await cancellation.locator('..').getAttribute('open'), null);
    const galleryAction = await page
      .getByRole('button', { name: 'Foto berikutnya', exact: true })
      .evaluate((element) => {
        const css = getComputedStyle(element);
        return {
          border: parseFloat(css.borderTopWidth),
          color: css.borderTopColor,
          weight: Number(css.fontWeight),
        };
      });
    assert.ok(galleryAction.border >= 1);
    assert.equal(galleryAction.color, 'rgb(139, 116, 101)');
    assert.ok(galleryAction.weight >= 600, 'action labels retain emphasis');
    if (process.env.PUBLIC_CATALOG_SCREENSHOT)
      await page.screenshot({
        path: process.env.PUBLIC_CATALOG_SCREENSHOT + '_home.png',
        fullPage: true,
      });
    assert.equal(blocked, 0);
    assert.ok(requests >= 8);
    assert.deepEqual(errors, []);
    console.log(
      'Public catalog browser checks passed: loading/404/error/retry, approved product/prices/legal, unknown fields, media failure, mobile menu/focus, keyboard gallery, unavailable booking, six responsive widths',
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
