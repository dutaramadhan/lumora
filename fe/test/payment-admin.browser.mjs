import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
export async function checkPaymentAdmin(base) {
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
    posts = [],
    queries = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const actor = '11111111-1111-4111-8111-111111111111',
    bid = '22222222-2222-4222-8222-222222222222',
    pid = '33333333-3333-4333-8333-333333333333',
    nid = '44444444-4444-4444-8444-444444444444',
    rid = '55555555-5555-4555-8555-555555555555',
    cid = '66666666-6666-4666-8666-666666666666',
    proof = '77777777-7777-4777-8777-777777777777',
    csrf = 'a'.repeat(64);
  let role = 'OWNER',
    mode = 'empty',
    manual = 'offline',
    recorded = false,
    requested = false,
    verified = false,
    cancel = false,
    stale = true,
    resolved = false,
    holdMe = false,
    held;
  const balance = () => ({
    rental_total: '20000',
    net_paid: recorded ? '11000' : '10000',
    outstanding: recorded ? '9000' : '10000',
    verified_refunds: verified ? '100' : '0',
    unresolved_received_funds: '0',
    overpaid: '0',
  });
  const reservation = {
    id: bid,
    code: 'LMR-LEDGER',
    status: 'CONFIRMED',
    rental_start: '2090-11-05',
    rental_end: '2090-11-06',
    quantity: 1,
  };
  const payment = (id = pid) => ({
    id,
    reservation_id: bid,
    booking_code: 'LMR-LEDGER',
    source: 'MANUAL',
    kind: 'DP',
    status: 'PAID',
    amount: id === nid ? '1000' : '10000',
    currency: 'IDR',
    method: 'BANK',
    reference: id === nid ? 'ACTUAL-NEW' : 'ACTUAL-ORIGINAL',
    provider_order_id: null,
    created_by: actor,
    created_at: '2026-11-08T00:00:00Z',
    received_at: '2026-11-08T00:00:00Z',
    verified_at: '2026-11-08T00:00:01Z',
    expires_at: null,
    evidence_id: proof,
    receipt_reason: 'Synthetic receipt',
  });
  const refund = (id = rid) => ({
    id,
    payment_id: nid,
    source: 'MANUAL',
    status: id === rid && verified ? 'VERIFIED' : 'PENDING',
    amount: '100',
    reason: 'Synthetic refund',
    method: 'BANK',
    reference: 'REFUND-PLAN',
    verification_reference: id === rid && verified ? 'TRANSFER-DONE' : null,
    evidence_id: null,
    verification_evidence_id: null,
    requested_by: actor,
    approved_by: actor,
    verified_by: id === rid && verified ? actor : null,
    created_at: '2026-11-08T00:00:00Z',
    refunded_at: id === rid && verified ? '2026-11-08T02:00:00Z' : null,
    verified_at: id === rid && verified ? '2026-11-08T02:00:01Z' : null,
  });
  const detail = (id) => ({
    payment: payment(id),
    reservation,
    balance: balance(),
    refunds: {
      items:
        id === nid
          ? [
              ...(requested || verified ? [refund()] : []),
              ...(cancel ? [refund(proof)] : []),
            ]
          : [],
      next_cursor: null,
    },
    events: {
      items: [
        {
          id: proof,
          source: 'MANUAL',
          outcome: 'VERIFIED',
          reason_code: 'MANUAL_RECORDED',
          provider_status: null,
          actor_id: actor,
          created_at: '2026-11-08T00:00:00Z',
        },
      ],
      next_cursor: null,
    },
  });
  const review = () => ({
    reservation: {
      ...reservation,
      id: cid,
      code: 'LMR-REVIEW',
      status: resolved ? 'CONFIRMED' : 'EXPIRED',
    },
    balance: {
      ...balance(),
      unresolved_received_funds: resolved ? '0' : '10000',
    },
    state: resolved ? 'RESOLVED' : 'OPEN',
    state_token: (stale ? 'b' : 'c').repeat(64),
    latest_resolution: resolved
      ? {
          id: proof,
          action: 'REBOOK',
          actor_id: actor,
          reason: 'Reviewed evidence',
          policy_reference: 'Recorded approval',
          reference: 'REVIEW-PROOF',
          created_at: '2026-11-08T00:00:00Z',
        }
      : null,
    task: {
      state: resolved ? 'DONE' : 'REVIEW',
      last_reason: 'VERIFIED_FUNDS',
    },
    payments: [
      {
        id: pid,
        source: 'MANUAL',
        kind: 'DP',
        status: resolved ? 'PAID' : 'PAID_NEEDS_REVIEW',
        amount: '10000',
      },
    ],
  });
  await context.route('**/api/admin/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname,
      ok = (data) => route.fulfill({ json: { data } }),
      fail = (status, code) =>
        route.fulfill({
          status,
          json: { error: { code, message: 'private SQL provider secret' } },
        });
    if (path === '/api/admin/me') {
      if (holdMe) {
        held = route;
        return;
      }
      return ok({ user: { id: actor, role }, csrf_token: csrf });
    }
    if (req.method() === 'GET') {
      if (path === '/api/admin/payments') {
        queries.push(url.search);
        if (mode === 'error') return fail(500, 'INTERNAL_ERROR');
        return ok({
          items:
            mode === 'empty'
              ? []
              : [payment(), ...(recorded ? [payment(nid)] : [])],
          next_cursor:
            mode === 'paged' && !url.searchParams.has('after')
              ? 'opaque-next'
              : null,
        });
      }
      if (path.startsWith('/api/admin/payment-bookings/'))
        return ok({ reservation, balance: balance() });
      if (
        path === `/api/admin/payments/${pid}` ||
        path === `/api/admin/payments/${nid}`
      )
        return ok(detail(path.split('/').at(-1)));
      if (path === '/api/admin/payment-review-cases') {
        assert.equal(role, 'OWNER');
        return ok({ items: [review()], next_cursor: null });
      }
      if (path === `/api/admin/payment-review-cases/${cid}`) {
        assert.equal(role, 'OWNER');
        return ok(review());
      }
      if (path === `/api/admin/media/${proof}/content`)
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            'base64',
          ),
        });
      return fail(404, 'NOT_FOUND');
    }
    assert.equal(req.headers()['x-csrf-token'], csrf);
    if (path === '/api/admin/media/evidence')
      return ok({ id: proof, kind: 'EVIDENCE' });
    const body = req.postDataJSON(),
      key = req.headers()['idempotency-key'];
    assert.match(key, /^[a-f0-9-]{36}$/);
    posts.push({ path, body, key });
    if (path.endsWith('/manual-payments')) {
      recorded = true;
      if (manual === 'offline') return route.abort('failed');
      return ok({ payment: { id: nid } });
    }
    assert.equal(role, 'OWNER');
    if (path === `/api/admin/payments/${nid}/refunds`) {
      if (body.source === 'MIDTRANS')
        return fail(409, 'PROVIDER_REFUND_UNSUPPORTED');
      requested = true;
      return ok({ refund: { id: rid } });
    }
    if (path.endsWith('/verify')) {
      verified = true;
      requested = false;
      return ok({ refund: { id: rid } });
    }
    if (path.endsWith('/cancel')) {
      cancel = false;
      return ok({ refund: { id: proof } });
    }
    if (path.endsWith('/resolve')) {
      if (stale) {
        stale = false;
        return fail(409, 'REVIEW_CASE_CHANGED');
      }
      resolved = true;
      return ok({ resolution_id: proof });
    }
    return fail(404, 'NOT_FOUND');
  });
  const region = () => page.getByRole('region', { name: 'Detail pembayaran' });
  async function confirm(form) {
    await form.getByRole('checkbox').check();
    await form
      .getByRole('button', { name: 'Tinjau perintah', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'Konfirmasi pencatatan' })
      .getByRole('button', { name: 'Konfirmasi dan kirim', exact: true })
      .click();
  }
  try {
    assert.doesNotMatch(
      await (await fetch(base + '/admin/payments')).text(),
      /ACTUAL-ORIGINAL|LMR-LEDGER|provider_order_id/,
    );
    await page.goto(base + '/admin/payments');
    await page
      .getByText('Tidak ada pembayaran yang cocok dengan filter ini.')
      .waitFor();
    mode = 'error';
    await page
      .getByRole('button', { name: 'Muat ulang ledger', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Coba muat ledger kembali' })
      .waitFor();
    assert.doesNotMatch(
      await page.innerText('body'),
      /private SQL provider secret/,
    );
    mode = 'paged';
    await page
      .getByRole('button', { name: 'Coba muat ledger kembali' })
      .click();
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .waitFor();
    const next = page.waitForResponse(
      (r) =>
        r.url().includes('/api/admin/payments?') && r.url().includes('after='),
    );
    await page
      .getByRole('button', { name: 'Halaman berikutnya', exact: true })
      .click();
    await next;
    assert.ok(queries.some((q) => q.includes('after=opaque-next')));
    await page.getByText('Filter', { exact: true }).click();
    const filter = page.getByRole('form', { name: 'Filter pembayaran' });
    await filter.getByLabel('Sumber pembayaran').selectOption('MANUAL');
    await filter.getByLabel('Kode booking tepat').fill('LMR-LEDGER');
    await filter.getByRole('button').click();
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .waitFor();
    assert.ok(
      queries.some((q) => q.includes('source=MANUAL') && !q.includes('after=')),
    );
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .click();
    await region()
      .getByText(/ACTUAL-ORIGINAL/)
      .waitFor();
    await region().getByRole('button', { name: 'Lihat bukti privat' }).click();
    await page.getByRole('img', { name: 'Bukti pembayaran privat' }).waitFor();
    await region()
      .getByRole('button', { name: 'Catat penerimaan manual', exact: true })
      .click();
    let form = page.getByRole('form', { name: 'Catat penerimaan manual' });
    await form.getByLabel('Nominal rupiah').fill('1000');
    await form.getByLabel('Metode manual').fill('BANK');
    await form.getByLabel('Waktu diterima (WIB)').fill('2026-11-08T09:00');
    await form.getByLabel('Alasan pencatatan').fill('Synthetic receipt');
    await form.getByLabel('Referensi bukti').fill('ACTUAL-NEW');
    await form
      .getByLabel('Lampiran bukti privat', { exact: true })
      .setInputFiles({
        name: 'synthetic-proof.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    await form
      .getByRole('button', { name: 'Unggah bukti', exact: true })
      .click();
    await form.getByText('Bukti siap dilampirkan.', { exact: true }).waitFor();
    await form.getByRole('checkbox').check();
    await form
      .getByRole('button', { name: 'Tinjau perintah', exact: true })
      .click();
    await page.keyboard.press('Escape');
    assert.equal(posts.length, 0);
    await confirm(form);
    await page
      .getByRole('button', { name: 'Coba ulang perintah yang sama' })
      .waitFor();
    assert.equal(await form.getByLabel('Nominal rupiah').isDisabled(), true);
    assert.equal(posts[0].body.received_at, '2026-11-08T02:00:00.000Z');
    assert.equal(posts[0].body.evidence_id, proof);
    await page
      .getByRole('button', { name: 'Periksa catatan tanpa mengulang' })
      .click();
    await region()
      .getByText(/ACTUAL-ORIGINAL/)
      .waitFor();
    assert.equal(posts.length, 1);
    manual = 'ready';
    await page
      .getByRole('button', { name: 'Coba ulang perintah yang sama' })
      .click();
    await page.getByText(/Perintah diterima dan dicatat/).waitFor();
    await region()
      .getByText(/ACTUAL-NEW/)
      .waitFor();
    assert.deepEqual(posts[0], posts[1]);
    await region()
      .getByRole('button', { name: 'Catat rencana refund' })
      .click();
    form = page.getByRole('form', { name: 'Catat rencana refund' });
    await form.getByLabel('Sumber refund').selectOption('MIDTRANS');
    await form.getByLabel('Nominal rupiah').fill('100');
    await form.getByLabel('ID refund dari Midtrans').fill('12345');
    await form.getByLabel('Alasan pencatatan').fill('Synthetic refund');
    await form.getByLabel('Refund key merchant').fill('REFUND_KEY');
    await confirm(form);
    await page.getByText(/Metode pembayaran ini tidak mendukung/).waitFor();
    assert.equal(await form.getByLabel('Sumber refund').isDisabled(), false);
    await form.getByLabel('Sumber refund').selectOption('MANUAL');
    await form.getByLabel('Nominal rupiah').fill('100');
    await form.getByLabel('Metode manual').fill('BANK');
    await form.getByLabel('Alasan pencatatan').fill('Synthetic refund');
    await form.getByLabel('Referensi bukti').fill('REFUND-PLAN');
    await confirm(form);
    await region()
      .getByRole('button', { name: 'Verifikasi refund', exact: true })
      .waitFor();
    await region()
      .getByRole('button', { name: 'Verifikasi refund', exact: true })
      .click();
    form = page.getByRole('form', { name: 'Verifikasi refund selesai' });
    await form
      .getByLabel('Waktu refund selesai (WIB)')
      .fill('2026-11-08T10:00');
    await form.getByLabel('Referensi bukti').fill('TRANSFER-DONE');
    await confirm(form);
    await region()
      .getByText(/Selesai terverifikasi/)
      .waitFor();
    assert.equal(
      await region()
        .getByRole('button', { name: 'Verifikasi refund', exact: true })
        .count(),
      0,
    );
    cancel = true;
    await page
      .getByRole('button', { name: 'Muat ulang ledger', exact: true })
      .click();
    await region()
      .getByRole('button', { name: 'Batalkan rencana manual' })
      .waitFor();
    await region()
      .getByRole('button', { name: 'Batalkan rencana manual' })
      .click();
    form = page.getByRole('form', { name: 'Batalkan rencana refund manual' });
    await form.getByLabel('Alasan pencatatan').fill('Not disbursed');
    await confirm(form);
    await region()
      .getByText(/TRANSFER-DONE/)
      .waitFor();
    await page
      .getByRole('button', { name: 'Review kasus', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Tinjau kasus', exact: true })
      .click();
    await page.getByRole('button', { name: 'Buat keputusan review' }).click();
    form = page.getByRole('form', { name: 'Selesaikan kasus review' });
    async function fields() {
      await form.getByLabel('Keputusan kasus').selectOption('REBOOK');
      await form
        .getByLabel('Rujukan kebijakan atau persetujuan')
        .fill('Recorded approval');
      await form.getByLabel('Alasan pencatatan').fill('Reviewed evidence');
      await form.getByLabel('Referensi bukti').fill('REVIEW-PROOF');
    }
    await fields();
    await confirm(form);
    await page.getByText(/Bukti kasus berubah/).waitFor();
    await page
      .getByRole('button', { name: 'Tutup formulir', exact: true })
      .click();
    await page.getByRole('button', { name: 'Muat ulang kasus' }).click();
    await page.getByRole('button', { name: 'Buat keputusan review' }).waitFor();
    await page.getByRole('button', { name: 'Buat keputusan review' }).click();
    form = page.getByRole('form', { name: 'Selesaikan kasus review' });
    await fields();
    await confirm(form);
    await page.getByText('Kasus terselesaikan · CONFIRMED').waitFor();
    const decisions = posts.filter((p) => p.path.endsWith('/resolve'));
    assert.equal(decisions.length, 2);
    assert.notEqual(decisions[0].key, decisions[1].key);
    assert.equal(decisions[1].body.expected_token, 'c'.repeat(64));
    await page
      .getByRole('button', { name: 'Ledger pembayaran', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .click();
    await region()
      .getByText(/ACTUAL-ORIGINAL/)
      .waitFor();
    for (const width of [375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
      );
    }
    if (process.env.ADMIN_PAYMENTS_SCREENSHOT) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: process.env.ADMIN_PAYMENTS_SCREENSHOT + '-desktop.png',
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: process.env.ADMIN_PAYMENTS_SCREENSHOT + '-mobile.png',
        fullPage: true,
      });
    }
    holdMe = true;
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal(
      await page
        .locator('[data-admin-private]')
        .evaluate((e) => getComputedStyle(e).visibility),
      'hidden',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    for (let n = 0; n < 100 && !held; n++) await delay(10);
    assert.ok(held);
    role = 'ADMIN';
    holdMe = false;
    await held.fulfill({
      json: { data: { user: { id: actor, role }, csrf_token: csrf } },
    });
    await page.getByText('Admin', { exact: true }).waitFor();
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Review kasus', exact: true })
        .count(),
      0,
    );
    await page
      .getByRole('button', { name: 'Detail pembayaran', exact: true })
      .first()
      .click();
    await region()
      .getByText(/ACTUAL-ORIGINAL/)
      .waitFor();
    assert.equal(
      await region()
        .getByRole('button', { name: 'Catat rencana refund' })
        .count(),
      0,
    );
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await browser.close();
  }
}
