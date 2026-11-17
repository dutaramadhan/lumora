import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
  ids,
  csrf,
  unitChoices,
  listRow,
  detail,
  calendar,
  publicProduct,
  snapshot,
  receipt,
} from './support/reservations.mjs';

export async function checkReservations(base) {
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
  let role = 'OWNER',
    mode = 'empty',
    current = detail(),
    created = null,
    createdReceipt = null,
    dropCreate = true,
    reschedule = 'version',
    calendarMore = true,
    holdMe = false,
    releaseMe,
    heldStarted;
  const respond = (route, data, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(
        status === 200 || status === 201
          ? { data, meta: { request_id: ids.event } }
          : { error: { code: data }, meta: { request_id: ids.event } },
      ),
    });
  function rowFrom(d) {
    const r = listRow();
    return {
      ...r,
      id: d.reservation.id,
      code: d.reservation.booking_code,
      status: d.reservation.status,
      version: d.reservation.version,
      rental_start: d.reservation.rental_start,
      rental_end: d.reservation.rental_end,
      quantity: d.reservation.quantity,
      customer_name: d.customer.full_name,
      fulfillment: d.fulfillment.type,
      rental_total: d.payments.rental_total,
      net_paid: d.payments.net_paid,
      outstanding: d.payments.outstanding,
      aggregate_payment_state: d.payments.aggregate_payment_state,
      units: d.allocations.map((u) => ({
        id: u.unit_id,
        code: u.code,
        allocation_state: u.allocation_state,
      })),
    };
  }
  const frozenPackage = {
    id: 'a1111111-1111-4111-8111-111111111111',
    revision_id: 'b1111111-1111-4111-8111-111111111111',
    name: 'Standing rotary dan box',
    items: [{ name: 'Box hantaran', quantity: 2 }],
  };
  const offer = { ...frozenPackage, rates: [{ days: 1, amount: '10000' }] };
  await context.route(
    '**/api/products/standing-rotary-premium**',
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/packages'))
        return respond(route, { packages: [offer] });
      if (route.request().method() === 'POST') {
        assert.equal(
          path,
          `/api/products/standing-rotary-premium/packages/${offer.id}/quote`,
        );
        const { revision_id, quote: q } = route.request().postDataJSON();
        assert.equal(revision_id, offer.revision_id);
        return respond(route, {
          snapshot: {
            ...snapshot(q),
            schema_version: 2,
            package: frozenPackage,
          },
          readiness: {},
        });
      }
      const product = publicProduct();
      product.published_rental_policy.rates = [];
      return respond(route, product);
    },
  );
  await context.route('**/api/admin/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (path === '/api/admin/me') {
      if (holdMe) {
        await new Promise((resolve) => {
          releaseMe = resolve;
          heldStarted?.();
        });
        holdMe = false;
      }
      return respond(route, {
        user: { id: ids.actor, role },
        csrf_token: csrf,
      });
    }
    if (path === '/api/admin/inventory')
      return respond(route, { items: unitChoices });
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      posts.push({
        path,
        body,
        key: req.headers()['idempotency-key'],
        csrf: req.headers()['x-csrf-token'],
      });
      assert.equal(req.headers()['x-csrf-token'], csrf);
      assert.match(req.headers()['idempotency-key'], /^[a-f0-9-]{36}$/);
      if (path === '/api/admin/reservations') {
        if (!created) {
          const b = body.booking,
            q = snapshot({
              rental_start: b.rental_start,
              rental_end: b.rental_end,
              quantity: b.quantity,
              fulfillment:
                b.fulfillment.type === 'PICKUP'
                  ? { method: 'PICKUP' }
                  : { method: 'DELIVERY', region: b.fulfillment.region },
              payment_choice: b.payment_choice,
            });
          created = detail();
          created.reservation = {
            ...created.reservation,
            id: ids.other,
            booking_code: 'LMR-MANUAL-TEST',
            rental_start: b.rental_start,
            rental_end: b.rental_end,
            quantity: b.quantity,
          };
          created.customer = {
            ...created.customer,
            full_name: b.customer.full_name,
            whatsapp: b.customer.whatsapp,
            email: b.customer.email ?? null,
          };
          created.event = { date: b.event.date, notes: b.event.notes ?? null };
          created.fulfillment = {
            type: b.fulfillment.type,
            address: b.fulfillment.address ?? null,
            preferred_time: b.fulfillment.preferred_time ?? null,
          };
          created.agreement.pricing_snapshot = q;
          created.allocations = created.allocations.slice(0, b.quantity);
          created.payments = {
            ...created.payments,
            reservation_id: ids.other,
            rental_total: q.rental_total,
            outstanding: q.rental_total,
          };
          created.deposit.expected_amount = q.deposit_expected;
          createdReceipt = receipt(rowFrom(created));
        }
        if (dropCreate) {
          dropCreate = false;
          return route.abort('failed');
        }
        return respond(route, createdReceipt);
      }
      if (path.endsWith('/reschedule')) {
        if (reschedule === 'version') {
          current.reservation.version++;
          reschedule = 'inventory';
          return respond(route, 'RESERVATION_VERSION_CONFLICT', 409);
        }
        if (reschedule === 'inventory') {
          reschedule = 'success';
          return respond(route, 'INVENTORY_NOT_AVAILABLE', 409);
        }
        current.reservation.rental_start = body.rental_start;
        current.reservation.rental_end = body.rental_end;
        current.reservation.version++;
      } else if (path.endsWith('/approve-without-payment')) {
        assert.equal(role, 'OWNER');
        assert.equal(body.approved, true);
        current.reservation.status = 'CONFIRMED';
        current.reservation.version++;
        current.allocations.forEach((u) => {
          u.allocation_state = 'RESERVED';
        });
      } else if (path.endsWith('/cancel')) {
        current.reservation.status = 'CANCELLED';
        current.reservation.version++;
        current.allocations.forEach((u) => {
          u.allocation_state = 'RELEASED';
        });
      } else return respond(route, 'NOT_FOUND', 404);
      return respond(route, receipt(rowFrom(current)));
    }
    if (path === '/api/admin/reservations') {
      queries.push(url.searchParams.toString());
      if (mode === 'error') return respond(route, 'TEMPORARY_UNAVAILABLE', 503);
      if (mode === 'empty')
        return respond(route, { items: [], next_cursor: null });
      if (url.searchParams.has('after'))
        return respond(route, {
          items: [
            {
              ...listRow(),
              id: ids.other,
              code: 'LMR-PAGE-TWO',
              customer_name: 'Pemesan halaman dua',
            },
          ],
          next_cursor: null,
        });
      return respond(route, {
        items: [...(created ? [rowFrom(created)] : []), rowFrom(current)],
        next_cursor: 'cGFnZTI',
      });
    }
    if (path.startsWith('/api/admin/reservations/'))
      return respond(
        route,
        path.endsWith(ids.other) && created ? created : current,
      );
    if (path === '/api/admin/calendar') {
      const month = url.searchParams.get('month'),
        c = calendar(month);
      if (month !== '2091-11') c.items = [];
      if (url.searchParams.has('unit_id')) {
        c.units = c.units.filter(
          (u) => u.id === url.searchParams.get('unit_id'),
        );
        c.items = c.items.filter(
          (e) => e.unit_id === url.searchParams.get('unit_id'),
        );
      }
      if (url.searchParams.has('after')) c.items = [];
      else if (
        calendarMore &&
        month === '2091-11' &&
        !url.searchParams.has('unit_id')
      )
        c.next_cursor = 'Y2FsMg';
      return respond(route, c);
    }
    return respond(route, 'NOT_FOUND', 404);
  });
  try {
    const html = await (
      await fetch(base + '/admin/reservations/' + ids.booking)
    ).text();
    assert.ok(!html.includes('Pemesan sintetis'));
    assert.ok(!html.includes('+628111111111'));
    await page.goto(base + '/admin/reservations');
    await page.getByText('Tidak ada reservasi yang sesuai filter.').waitFor();
    mode = 'error';
    const filters = page.getByRole('form', { name: 'Filter reservasi' });
    const advanced = filters.getByRole('button', {
      name: 'Filter',
      exact: true,
    });
    await advanced.click();
    await page
      .getByRole('button', { name: 'Muat ulang data', exact: true })
      .click();
    await page.getByText(/Data atau hasil permintaan belum/).waitFor();
    assert.equal(
      await page.getByText('Tidak ada reservasi yang sesuai filter.').count(),
      0,
    );
    mode = 'list';
    await page
      .getByRole('button', { name: 'Muat ulang data', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Pemesan sintetis', exact: true })
      .waitFor();
    await page.getByRole('button', { name: 'Berikutnya', exact: true }).click();
    await page.getByRole('heading', { name: 'Pemesan halaman dua' }).waitFor();
    assert.ok(queries.some((q) => q.includes('after=')));
    await page.getByRole('button', { name: 'Sebelumnya', exact: true }).click();
    await page
      .getByRole('heading', { name: 'Pemesan sintetis', exact: true })
      .waitFor();
    await page
      .getByRole('table', { name: 'Daftar reservasi' })
      .getByRole('cell', { name: /Pemesan sintetis/ })
      .waitFor();
    if (process.env.ADMIN_WORKSPACE_SCREENSHOT) {
      await advanced.click();
      const original = page.viewportSize();
      for (const width of [1440, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: `${process.env.ADMIN_WORKSPACE_SCREENSHOT}-${width}.png`,
          fullPage: true,
          style: 'nextjs-portal { display: none; }',
        });
      }
      if (original) await page.setViewportSize(original);
      await advanced.click();
    }
    await filters
      .getByLabel('Kode booking atau nama', { exact: true })
      .fill('LMR-RESERVATION-TEST');
    assert.equal(await advanced.getAttribute('aria-expanded'), 'true');
    await filters.getByLabel('Filter mulai dipakai').fill('2091-11-05');
    await filters.getByLabel('Filter terakhir dipakai').fill('2091-11-08');
    await filters.getByRole('button', { name: 'Terapkan filter' }).click();
    await page
      .getByRole('heading', { name: 'Pemesan sintetis', exact: true })
      .waitFor();
    assert.ok(
      queries.some(
        (q) => q.includes('start=2091-11-05') && q.includes('end=2091-11-09'),
      ),
    );
    await page
      .getByRole('button', { name: 'Reservasi baru', exact: true })
      .click();
    const manual = () =>
      page.getByRole('form', { name: 'Buat reservasi manual', exact: true });
    await manual().getByLabel('Nama lengkap').fill('Pemesan manual uji');
    await manual().getByLabel('Nomor WhatsApp').fill('081111111111');
    await manual().getByLabel('Tanggal acara').fill('2091-11-05');
    await manual().getByLabel('Tanggal mulai dipakai').fill('2091-11-05');
    await manual().getByLabel('Tanggal terakhir dipakai').fill('2091-11-05');
    await manual().getByLabel('Jumlah unit').fill('2');
    await manual().getByLabel('Cara penerimaan').selectOption('DELIVERY');
    await manual().getByLabel('Wilayah pengiriman').selectOption('synthetic');
    await manual()
      .getByLabel('Alamat pengiriman')
      .fill('Alamat sintetis untuk pengujian');
    await manual()
      .getByLabel('Waktu pengiriman yang diminta')
      .fill('2091-11-05T10:15');
    await manual()
      .getByLabel('Alasan pencatatan manual')
      .fill('Kesepakatan WhatsApp sintetis');
    await manual()
      .getByRole('button', { name: 'Muat ulang ketentuan' })
      .click();
    await manual().getByLabel('Nama lengkap').waitFor();
    assert.equal(
      await manual().getByLabel('Nama lengkap').inputValue(),
      'Pemesan manual uji',
    );
    assert.equal(
      await manual()
        .getByRole('button', { name: 'Periksa rincian biaya' })
        .isDisabled(),
      true,
    );
    await manual().getByLabel('Pilih paket').selectOption(offer.id);
    await manual().getByText('2 × Box hantaran').waitFor();
    await manual()
      .getByRole('button', { name: 'Periksa rincian biaya' })
      .click();
    await manual()
      .getByText(/Rincian biaya siap ditinjau/)
      .waitFor();
    await manual()
      .getByLabel('Kesepakatan dan ketentuan ini telah disetujui pemesan')
      .check();
    if (process.env.ADMIN_RESERVATIONS_SCREENSHOT) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 950 });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
          true,
        );
        await page.screenshot({
          path:
            process.env.ADMIN_RESERVATIONS_SCREENSHOT +
            '-manual-' +
            (width === 1440 ? 'desktop' : 'mobile') +
            '.png',
          fullPage: true,
        });
      }
    }
    await manual().getByRole('button', { name: 'Tinjau perintah' }).click();
    await page
      .getByRole('dialog', { name: 'Konfirmasi perintah reservasi' })
      .getByRole('button', { name: 'Kirim perintah' })
      .click();
    await manual()
      .getByText(/Isian dipertahankan/)
      .waitFor();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.booking.rental_start, '2091-11-05');
    assert.equal(posts[0].body.booking.rental_end, '2091-11-06');
    assert.equal(
      posts[0].body.booking.fulfillment.preferred_time,
      '2091-11-05T03:15:00.000Z',
    );
    assert.equal(posts[0].body.booking.quantity, 2);
    assert.deepEqual(posts[0].body.booking.package, {
      id: offer.id,
      revision_id: offer.revision_id,
    });
    assert.equal(posts[0].body.booking.accepted_terms_version, ids.terms);
    assert.equal('amount' in posts[0].body, false);
    assert.equal(await manual().getByLabel('Nama lengkap').isDisabled(), true);
    await page
      .getByRole('link', { name: 'Lihat kalender unit', exact: true })
      .click();
    assert.ok(page.url().endsWith('/admin/reservations'));
    await manual()
      .getByRole('button', { name: 'Ulangi permintaan yang sama' })
      .click();
    await page.getByText(/Reservasi manual tercatat/).waitFor();
    assert.deepEqual(posts[0], posts[1]);
    await page
      .getByRole('link', { name: 'Buka detail terbaru', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Pemesan manual uji', exact: true })
      .waitFor();
    await page.getByText('Jaminan terpisah', { exact: true }).waitFor();
    assert.ok(page.url().includes(ids.other));
    await page.goto(base + '/admin/reservations/' + ids.booking);
    await page
      .getByRole('heading', { name: 'Pemesan sintetis', exact: true })
      .waitFor();
    const action = (name) => page.getByRole('form', { name, exact: true });
    const fillAction = async (name) => {
      await action(name)
        .getByLabel('Alasan tindakan')
        .fill('Permintaan pemesan sintetis');
      await action(name)
        .getByLabel('Referensi kebijakan')
        .fill('Ketentuan sintetis yang berlaku');
    };
    const sendAction = async (name) => {
      await action(name)
        .getByRole('button', { name: 'Tinjau perintah' })
        .click();
      await page
        .getByRole('dialog', { name: 'Konfirmasi perintah reservasi' })
        .getByRole('button', { name: 'Kirim perintah' })
        .click();
    };
    await page
      .getByRole('button', { name: 'Ubah tanggal', exact: true })
      .click();
    await fillAction('Ubah tanggal reservasi');
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal mulai dipakai')
      .fill('2092-11-05');
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal terakhir dipakai')
      .fill('2092-11-08');
    await sendAction('Ubah tanggal reservasi');
    await page
      .getByText(/Data reservasi berubah. Periksa detail terbaru/)
      .waitFor();
    await page
      .getByRole('button', { name: 'Ubah tanggal', exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Ubah tanggal', exact: true })
      .click();
    await fillAction('Ubah tanggal reservasi');
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal mulai dipakai')
      .fill('2092-11-05');
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal terakhir dipakai')
      .fill('2092-11-08');
    await sendAction('Ubah tanggal reservasi');
    await action('Ubah tanggal reservasi')
      .getByText(/Unit untuk tanggal tersebut tidak lagi tersedia/)
      .waitFor();
    assert.equal(
      await action('Ubah tanggal reservasi')
        .getByLabel('Tanggal mulai dipakai')
        .isEnabled(),
      true,
    );
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal mulai dipakai')
      .fill('2092-11-06');
    await action('Ubah tanggal reservasi')
      .getByLabel('Tanggal terakhir dipakai')
      .fill('2092-11-09');
    await sendAction('Ubah tanggal reservasi');
    await page
      .getByText(/Perintah tercatat. Detail dan saldo terkini/)
      .waitFor();
    await page
      .getByRole('button', { name: 'Ubah tanggal', exact: true })
      .waitFor();
    const moves = posts.filter((p) => p.path.endsWith('/reschedule'));
    assert.equal(moves[0].body.version, 1);
    assert.equal(moves[1].body.version, 2);
    assert.equal(moves[2].body.version, 2);
    assert.notEqual(moves[1].key, moves[2].key);
    assert.equal(moves[2].body.rental_end, '2092-11-10');
    assert.equal(current.agreement.pricing_snapshot.rental_start, '2091-11-05');
    await page
      .getByRole('button', { name: 'Setujui tanpa pembayaran', exact: true })
      .click();
    await fillAction('Setujui tanpa pembayaran');
    await action('Setujui tanpa pembayaran')
      .getByLabel('Saya sebagai Owner')
      .check();
    await sendAction('Setujui tanpa pembayaran');
    await page
      .getByRole('button', { name: 'Batalkan reservasi', exact: true })
      .waitFor();
    await page.getByText('Dikonfirmasi', { exact: true }).waitFor();
    await page.getByText('Belum dibayar', { exact: true }).waitFor();
    assert.equal(current.payments.net_paid, '0');
    await page
      .getByRole('button', { name: 'Batalkan reservasi', exact: true })
      .click();
    await fillAction('Batalkan reservasi');
    const before = posts.length;
    await action('Batalkan reservasi')
      .getByRole('button', { name: 'Tinjau perintah' })
      .click();
    await page.keyboard.press('Escape');
    assert.equal(posts.length, before);
    await sendAction('Batalkan reservasi');
    await page.getByText('Dibatalkan', { exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Ubah tanggal', exact: true })
        .count(),
      0,
    );
    assert.equal(current.payments.verified_refunds, '0');
    await page.goto(base + '/admin/calendar');
    await page.getByLabel('Bulan kalender').waitFor();
    await page.getByLabel('Bulan kalender').fill('2091-11');
    await page
      .getByRole('heading', { name: 'November 2091', exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: /Hold \/ menunggu pembayaran LMR/ })
      .click();
    await page.getByRole('region', { name: 'Ringkasan jadwal' }).waitFor();
    await page.waitForFunction(
      () => document.activeElement?.textContent === 'Ringkasan jadwal',
    );
    await page
      .getByRole('link', { name: /Buka detail reservasi LMR/ })
      .waitFor();
    await page
      .getByRole('button', { name: 'Daftar jadwal', exact: true })
      .press('Enter');
    const schedule = page.getByRole('region', { name: 'Daftar jadwal unit' });
    await schedule.getByText('Inspeksi sintetis').waitFor();
    const scheduleTree = await schedule.ariaSnapshot();
    assert.match(scheduleTree, /region "Daftar jadwal unit"/);
    assert.match(scheduleTree, /link "Buka reservasi/);
    await page
      .getByRole('region', { name: 'Daftar jadwal unit' })
      .getByText('Inspeksi sintetis')
      .waitFor();
    await page
      .getByRole('button', { name: 'Jadwal berikutnya', exact: true })
      .click();
    await page.getByText(/Tidak ada jadwal tercatat/).waitFor();
    await page
      .getByRole('button', { name: 'Jadwal sebelumnya', exact: true })
      .click();
    await page
      .getByRole('region', { name: 'Daftar jadwal unit' })
      .getByText('Inspeksi sintetis')
      .waitFor();
    const filteredCalendar = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/admin/calendar' &&
        new URL(response.url()).searchParams.get('unit_id') === ids.second &&
        response.ok(),
    );
    await page.getByLabel('Unit kalender').selectOption(ids.second);
    await filteredCalendar;
    await page
      .getByRole('region', { name: 'Daftar jadwal unit' })
      .getByRole('link', { name: /Buka reservasi/ })
      .waitFor({ state: 'hidden' });
    await page
      .getByRole('region', { name: 'Daftar jadwal unit' })
      .getByText('Inspeksi sintetis')
      .waitFor();
    assert.equal(
      await page
        .getByRole('region', { name: 'Daftar jadwal unit' })
        .getByRole('link', { name: /Buka reservasi/ })
        .count(),
      0,
    );
    current = detail();
    await page.goto(base + '/admin/reservations/' + ids.booking);
    await page
      .getByRole('button', { name: 'Setujui tanpa pembayaran', exact: true })
      .click();
    await fillAction('Setujui tanpa pembayaran');
    await action('Setujui tanpa pembayaran')
      .getByLabel('Saya sebagai Owner')
      .check();
    await action('Setujui tanpa pembayaran')
      .getByRole('button', { name: 'Tinjau perintah' })
      .click();
    const priorPosts = posts.length;
    role = 'ADMIN';
    holdMe = true;
    const verificationStarted = new Promise((resolve) => {
      heldStarted = resolve;
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await verificationStarted;
    await page.waitForFunction(
      () => document.documentElement.dataset.adminHidden === 'true',
    );
    assert.equal(
      await page
        .getByRole('dialog', { name: 'Konfirmasi perintah reservasi' })
        .isVisible(),
      false,
    );
    releaseMe();
    await page.getByText('Admin', { exact: true }).waitFor();
    await page
      .getByRole('heading', { name: 'Pemesan sintetis', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Setujui tanpa pembayaran', exact: true })
        .count(),
      0,
    );
    assert.equal(posts.length, priorPosts);
    for (const path of [
      '/admin/reservations',
      '/admin/reservations/' + ids.booking,
      '/admin/calendar',
    ]) {
      await page.goto(base + path);
      if (path.includes('calendar')) {
        calendarMore = false;
        await page.getByLabel('Bulan kalender').fill('2091-11');
        await page
          .getByRole('heading', { name: 'November 2091', exact: true })
          .waitFor();
      } else
        await page
          .getByRole('heading', {
            name: path.endsWith(ids.booking)
              ? 'Pemesan sintetis'
              : 'Daftar reservasi',
            exact: true,
          })
          .waitFor();
      for (const width of [375, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 950 });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
          true,
          path + ' width ' + width,
        );
      }
      if (process.env.ADMIN_RESERVATIONS_SCREENSHOT) {
        const suffix = path.includes('calendar')
          ? 'calendar'
          : path.endsWith(ids.booking)
            ? 'detail'
            : 'list';
        await page.screenshot({
          path:
            process.env.ADMIN_RESERVATIONS_SCREENSHOT +
            '-' +
            suffix +
            '-desktop.png',
          fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
          path:
            process.env.ADMIN_RESERVATIONS_SCREENSHOT +
            '-' +
            suffix +
            '-mobile.png',
          fullPage: true,
        });
      }
    }
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    assert.deepEqual(errors, []);
  } finally {
    releaseMe?.();
    await context.close();
    await browser.close();
  }
}
