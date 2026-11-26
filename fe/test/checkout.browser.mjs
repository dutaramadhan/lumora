import { releaseWidths } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkCheckout(base) {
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
  });
  const page = await context.newPage(),
    errors = [],
    submissions = [],
    quotes = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let productReady = false,
    quoteMode = 'ready',
    checkoutMode = 'unavailable',
    heldQuote,
    heldCheckout;
  const version = '11111111-1111-4111-8111-111111111111';
  const bundle = {
    id: '22222222-2222-4222-8222-222222222222',
    revision_id: '33333333-3333-4333-8333-333333333333',
    name: 'Paket fixture dengan box',
    items: [{ name: 'Box fixture', quantity: 2 }],
    rates: [
      { days: 1, amount: '1001' },
      { days: 4, amount: '9007199254740993' },
    ],
  };
  const shortBundle = {
    ...bundle,
    id: '44444444-4444-4444-8444-444444444444',
    name: 'Paket satu hari fixture',
    rates: [{ days: 1, amount: '1001' }],
  };
  let activeBundle = bundle,
    packagesMode = 'error';
  function frozenPackage(selection) {
    const offer = selection.id === bundle.id ? bundle : shortBundle;
    return { ...selection, name: offer.name, items: offer.items };
  }
  const terms = {
    version,
    rental: 'Sewa fixture disetujui',
    deposit: 'Jaminan fixture terpisah',
    cancellation: 'Pembatalan fixture',
    privacy: 'Privasi fixture',
  };
  const price = {
    currency: 'IDR',
    rental_subtotal: '9007199254740993',
    delivery_fee: '101',
    rental_total: '9007199254741094',
    dp_due: '4503599627370547',
    initial_payment: '4503599627370547',
    remaining_after_initial_payment: '4503599627370547',
    deposit_expected: '802',
  };
  const product = {
    slug: 'standing-rotary-premium',
    name: 'Standing fixture',
    content_revision: version,
    description: null,
    specifications: [],
    photos: [],
    configuration_readiness: { commercial_ready: true },
    published_rental_policy: {
      version,
      basis: 'PER_UNIT_EXACT_DURATION',
      min_days: 1,
      max_days: 4,
      dp_percent: 50,
      rates: [
        { days: 1, amount: '1001' },
        { days: 4, amount: '9007199254740993' },
      ],
      terms: terms.rental,
    },
    deposit_policy: { version, per_unit: '401', terms: terms.deposit },
    service_regions: [
      { code: 'fixture', label: 'Wilayah fixture', fee: '101' },
    ],
    terms,
  };
  function quote(body) {
    const amounts =
      body.package.id === bundle.id &&
      body.package.revision_id !== bundle.revision_id
        ? {
            ...price,
            rental_subtotal: '9007199254741993',
            rental_total: '9007199254742094',
            dp_due: '4503599627371047',
            initial_payment: '4503599627371047',
            remaining_after_initial_payment: '4503599627371047',
          }
        : price;
    return {
      data: {
        snapshot: {
          ...body,
          ...amounts,
          ...(body.payment_choice === 'FULL'
            ? {
                initial_payment: amounts.rental_total,
                remaining_after_initial_payment: '0',
              }
            : {}),
          schema_version: 2,
          package: frozenPackage(body.package),
          configuration_version: version,
          terms_version: version,
          rental_days: body.rental_end === '2026-11-09' ? 4 : 1,
          fulfillment: {
            ...body.fulfillment,
            region: body.fulfillment.region ?? null,
          },
        },
      },
    };
  }
  function receipt(body) {
    return {
      data: {
        reservation_id: version,
        booking_code: 'LMR-SYNTHETIC',
        is_creation_receipt: true,
        creation_status: 'AWAITING_PAYMENT',
        created_at: '2020-11-01T00:00:00Z',
        hold_expires_at: '2020-11-01T00:30:00Z',
        rental_start: body.rental_start,
        rental_end: body.rental_end,
        quantity: body.quantity,
        price: quote(body).data.snapshot,
        package: frozenPackage(body.package),
        payment: {
          integration_status: 'NOT_INTEGRATED',
          snap_token: null,
          redirect_url: null,
        },
      },
    };
  }
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === '/api/products/standing-rotary-premium')
      return route.fulfill({
        status: productReady ? 200 : 404,
        json: productReady
          ? { data: product }
          : { error: { code: 'NOT_FOUND' } },
      });
    if (path === '/api/products/standing-rotary-premium/packages') {
      assert.equal(req.method(), 'GET');
      return route.fulfill(
        packagesMode === 'error'
          ? { status: 503, json: { error: { code: 'REQUEST_FAILED' } } }
          : {
              json: {
                data: {
                  packages:
                    packagesMode === 'empty' ? [] : [activeBundle, shortBundle],
                },
              },
            },
      );
    }
    assert.equal(req.method(), 'POST');
    const body = req.postDataJSON();
    if (path.endsWith('/quote')) {
      assert.match(path, /\/packages\/[0-9a-f-]+\/quote$/);
      const input = {
        ...body.quote,
        package: { id: path.split('/').at(-2), revision_id: body.revision_id },
      };
      quotes.push(input);
      if (quoteMode === 'conflict')
        return route.fulfill({
          status: 409,
          json: { error: { code: 'PACKAGE_VERSION_CONFLICT' } },
        });
      if (quoteMode === 'slow') {
        heldQuote = { route, body: input };
        return;
      }
      return route.fulfill({ json: quote(input) });
    }
    assert.equal(path, '/api/reservations/checkout');
    submissions.push({ body, key: req.headers()['idempotency-key'] });
    if (checkoutMode === 'network') return route.abort('failed');
    if (checkoutMode === 'slow') {
      heldCheckout = { route, body };
      return;
    }
    if (checkoutMode === 'ready') {
      const result = receipt(body);
      result.data.created_at = '2026-11-08T00:00:00Z';
      result.data.hold_expires_at = '2026-11-08T00:30:00Z';
      result.data.payment = {
        integration_status: 'READY',
        payment_id: version,
        status: 'PENDING',
        snap_token: version,
        redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${version}`,
      };
      return route.fulfill({
        status: 201,
        headers: { 'X-Server-Time': '2026-11-08T00:00:00Z' },
        json: result,
      });
    }
    return route.fulfill({
      status: checkoutMode === 'unavailable' ? 503 : 409,
      json: {
        error: {
          code:
            checkoutMode === 'unavailable'
              ? 'CHECKOUT_NOT_READY'
              : checkoutMode === 'terms'
                ? 'TERMS_VERSION_CONFLICT'
                : checkoutMode === 'package'
                  ? 'PACKAGE_VERSION_CONFLICT'
                  : 'INVENTORY_NOT_AVAILABLE',
          message: 'private SQL fixture',
        },
      },
    });
  });
  try {
    await page.goto(`${base}/checkout?mode=single&start=2026-11-05&quantity=1`);
    const form = page.getByRole('form', { name: 'Form pemesanan' });
    const check = form.getByRole('button', {
      name: 'Periksa rincian biaya',
      exact: true,
    });
    const send = form.getByRole('button', {
      name: 'Kirim pesanan',
      exact: true,
    });
    const consent = form.getByRole('checkbox');
    const packageSelect = form.getByLabel('Pilih paket', { exact: false });
    const chooseBundle = () =>
      packageSelect.selectOption({ label: bundle.name });
    await page
      .getByText('Ketentuan produk belum dapat dimuat. Coba muat ulang.')
      .waitFor();
    assert.equal(await check.isDisabled(), true);
    assert.equal(await send.isDisabled(), true);
    await form.getByText('Pilihan paket belum dapat dimuat.').waitFor();
    packagesMode = 'empty';
    await form.getByRole('button', { name: 'Muat ulang paket' }).click();
    await form
      .getByText('Belum ada paket sewa yang tersedia untuk dipesan.')
      .waitFor();
    assert.equal(await check.isDisabled(), true);
    productReady = true;
    packagesMode = 'ready';
    await form.getByRole('button', { name: 'Muat ulang ketentuan' }).click();
    await packageSelect.waitFor();
    assert.equal(await check.isDisabled(), true);
    const checkoutUrl = `${base}/checkout?mode=single&start=2026-11-05&quantity=1`;
    await page.goto(
      `${checkoutUrl}&package=${bundle.id}&package_revision=${bundle.revision_id}`,
    );
    await packageSelect.waitFor();
    assert.equal(
      await packageSelect.inputValue(),
      `${bundle.id}/${bundle.revision_id}`,
    );
    await page.goto(
      `${checkoutUrl}&package=${bundle.id}&package_revision=${version}`,
    );
    await packageSelect.waitFor();
    assert.equal(await packageSelect.inputValue(), '');
    await packageSelect.focus();
    // Native select type-ahead works across the desktop menu behaviors.
    await page.keyboard.type('Paket fixture');
    assert.equal(
      await packageSelect.inputValue(),
      `${bundle.id}/${bundle.revision_id}`,
    );
    await form.getByText('2 × Box fixture').waitFor();
    await form.getByText('Lihat tarif menurut durasi').click();
    await form.getByText('4 hari per unit', { exact: true }).waitFor();
    await check.waitFor();
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('button')].find(
          (b) => b.textContent === 'Periksa rincian biaya',
        )?.disabled,
    );
    assert.equal(
      await form.getByLabel('Tanggal pemakaian').inputValue(),
      '2026-11-05',
    );
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    assert.equal(quotes.at(-1).rental_end, '2026-11-06');
    await consent.check();
    await packageSelect.selectOption({ label: shortBundle.name });
    assert.equal(await consent.isChecked(), false);
    assert.equal(await send.isDisabled(), true);
    await chooseBundle();
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    await consent.check();
    await send.click();
    assert.equal(
      await form
        .getByLabel('Nama lengkap')
        .evaluate((el) => document.activeElement === el),
      true,
    );
    assert.equal(submissions.length, 0);
    await form.getByLabel('Nama lengkap').fill('Pemesan sintetis');
    await form.getByLabel('Nomor WhatsApp').fill('081111111111');
    await form.getByLabel('Tanggal acara').fill('2026-11-05');
    await form.getByLabel('Metode penerimaan').selectOption('DELIVERY');
    assert.equal(await consent.isChecked(), false);
    assert.equal(await send.isDisabled(), true);
    await form.getByLabel('Wilayah pengiriman').selectOption('fixture');
    await form.getByLabel('Alamat pengiriman').fill('Alamat fixture privat');
    await form
      .getByLabel('Waktu pengiriman yang diinginkan (WIB)')
      .fill('2026-11-05T09:30');
    await form.getByLabel('Beberapa hari', { exact: true }).check();
    await form.getByLabel('Tanggal terakhir dipakai').fill('2026-11-08');
    await form.getByLabel('Jumlah unit').fill('2');
    await packageSelect.selectOption({ label: shortBundle.name });
    await form
      .getByText('Paket ini belum memiliki tarif untuk 4 hari.', {
        exact: false,
      })
      .waitFor();
    assert.equal(await check.isDisabled(), true);
    await chooseBundle();
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    assert.equal(quotes.at(-1).rental_end, '2026-11-09');
    assert.equal(quotes.at(-1).quantity, 2);
    assert.match(await form.innerText(), /4 hari pemakaian/);
    assert.match(await form.innerText(), /9\.007\.199\.254\.741\.094/);
    await form.getByLabel('Pilihan pembayaran').selectOption('FULL');
    assert.equal(await send.isDisabled(), true);
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    assert.equal(quotes.at(-1).payment_choice, 'FULL');
    // A late quote cannot restore price/consent after a quantity edit.
    quoteMode = 'slow';
    await check.click();
    await page.waitForFunction(() =>
      document.querySelector('button[aria-busy="true"]'),
    );
    while (!heldQuote) await delay(10);
    await form.getByLabel('Jumlah unit').fill('1');
    await heldQuote.route
      .fulfill({ json: quote(heldQuote.body) })
      .catch(() => {});
    await delay(100);
    assert.equal(await consent.isDisabled(), true);
    quoteMode = 'ready';
    await form.getByLabel('Jumlah unit').fill('2');
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    await consent.check();
    await send.click();
    await form.getByText(/Pemesanan belum dibuka/).waitFor();
    assert.equal(
      submissions[0].body.fulfillment.preferred_time,
      '2026-11-05T09:30:00+07:00',
    );
    assert.equal(submissions[0].body.customer.email, undefined);
    assert.equal(submissions[0].body.event.notes, undefined);
    assert.equal(submissions[0].body.accepted_terms_version, version);
    assert.deepEqual(submissions[0].body.package, {
      id: bundle.id,
      revision_id: bundle.revision_id,
    });
    assert.equal(
      submissions[0].body.fulfillment.address,
      'Alamat fixture privat',
    );
    assert.equal(
      await form.getByLabel('Nama lengkap').inputValue(),
      'Pemesan sintetis',
    );
    assert.equal(await form.getByLabel('Nama lengkap').isDisabled(), false);
    for (const mode of ['conflict', 'terms']) {
      checkoutMode = mode;
      await check.click();
      await form.getByText(/Rincian biaya siap/).waitFor();
      await consent.check();
      await send.click();
      const error = form.getByRole('status').filter({
        hasText: mode === 'terms' ? /Ketentuan berubah/ : /tidak lagi tersedia/,
      });
      await error.waitFor();
      for (const width of releaseWidths) {
        await page.setViewportSize({ width, height: 844 });
        await error.scrollIntoViewIfNeeded();
        assert.ok(
          await error.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const top = Math.max(box.top, 0),
              bottom = Math.min(box.bottom, innerHeight);
            return (
              bottom > top &&
              element.contains(
                document.elementFromPoint(
                  (box.left + box.right) / 2,
                  (top + bottom) / 2,
                ),
              )
            );
          }),
          `Checkout alert is covered at ${width}px`,
        );
      }
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await consent.isChecked(), false);
      assert.equal(await send.isDisabled(), true);
    }
    assert.notEqual(submissions.at(-1).key, submissions[0].key);
    assert.doesNotMatch(await page.innerText('body'), /private SQL fixture/);
    quoteMode = 'conflict';
    activeBundle = {
      ...bundle,
      revision_id: '55555555-5555-4555-8555-555555555555',
    };
    await check.click();
    await form.getByText(/Paket berubah atau ditarik/).waitFor();
    await packageSelect.waitFor();
    assert.equal(await packageSelect.inputValue(), '');
    assert.equal(await send.isDisabled(), true);
    assert.equal(
      await form.getByLabel('Nama lengkap').inputValue(),
      'Pemesan sintetis',
    );
    quoteMode = 'ready';
    await chooseBundle();
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    assert.equal(quotes.at(-1).package.revision_id, activeBundle.revision_id);
    assert.match(await form.innerText(), /9\.007\.199\.254\.742\.094/);
    checkoutMode = 'package';
    await consent.check();
    await send.click();
    await form.getByText(/Paket berubah atau ditarik/).waitFor();
    await packageSelect.waitFor();
    assert.equal(await packageSelect.inputValue(), '');
    await chooseBundle();
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    for (const width of [320, ...releaseWidths]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `overflow ${width}`,
      );
    }
    if (process.env.CHECKOUT_SCREENSHOT) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${process.env.CHECKOUT_SCREENSHOT}_desktop.png`,
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: `${process.env.CHECKOUT_SCREENSHOT}_mobile.png`,
        fullPage: true,
      });
    }
    checkoutMode = 'network';
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    await consent.check();
    await send.click();
    const retry = form.getByRole('button', {
      name: 'Coba ulang permintaan yang sama',
    });
    await retry.waitFor();
    assert.equal(await form.getByLabel('Nama lengkap').isDisabled(), true);
    const lost = submissions.at(-1);
    checkoutMode = 'unavailable';
    await retry.click();
    await retry.waitFor();
    assert.deepEqual(submissions.at(-1), lost);
    assert.equal(await form.getByLabel('Nama lengkap').isDisabled(), true);
    assert.doesNotMatch(await form.innerText(), /belum ada booking/);
    checkoutMode = 'slow';
    await retry.click();
    while (!heldCheckout) await delay(10);
    assert.equal(await form.getByLabel('Nama lengkap').isDisabled(), true);
    assert.equal(
      await form.getByRole('button', { name: 'Memproses…' }).isDisabled(),
      true,
    );
    assert.deepEqual(submissions.at(-1), lost);
    await heldCheckout.route.fulfill({
      status: 201,
      json: receipt(heldCheckout.body),
    });
    await page
      .getByRole('heading', { name: 'Bukti pembuatan pesanan' })
      .waitFor();
    await page.getByText('2 × Box fixture').waitFor();
    await page.getByText(/Batas waktu awal telah lewat/).waitFor();
    assert.match(
      await page.innerText('body'),
      /Pembayaran online belum tersedia/,
    );
    assert.equal(
      await page.getByRole('form', { name: 'Form pemesanan' }).count(),
      0,
    );
    assert.deepEqual(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
      { local: 0, session: 0 },
    );
    assert.equal(
      await page.locator('meta[name="robots"]').getAttribute('content'),
      'noindex, nofollow',
    );
    // Server time drives the countdown even if the browser's calendar is later.
    checkoutMode = 'ready';
    await page.goto(`${base}/checkout?mode=single&start=2090-11-05&quantity=1`);
    await form.getByLabel('Nama lengkap').fill('Pemesan sintetis');
    await form.getByLabel('Nomor WhatsApp').fill('081111111111');
    await form.getByLabel('Tanggal acara').fill('2090-11-05');
    await chooseBundle();
    await check.click();
    await form.getByText(/Rincian biaya siap/).waitFor();
    await consent.check();
    await send.click();
    const handoff = page.getByRole('link', {
      name: /Buka pembayaran Midtrans/,
    });
    await handoff.waitFor();
    assert.equal(
      await handoff.getAttribute('href'),
      `https://app.sandbox.midtrans.com/snap/v4/redirection/${version}`,
    );
    assert.equal(await handoff.getAttribute('rel'), 'noopener noreferrer');
    await page.getByText(/Sisa waktu hold: 29:/).waitFor();
    assert.doesNotMatch(
      await page.innerText('body'),
      /Pembayaran berhasil|Sewa sudah lunas/,
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
  }
}
