import { releaseWidths } from './support/responsive.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { ids, csrf, stamp, deposits } from './support/fulfillment.mjs';

export async function checkReturns(base) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 844 },
      timezoneId: 'America/New_York',
    });
    const routeBase = '/api/admin/reservations/' + ids.booking;
    const booking = {
      id: ids.booking,
      code: 'LM-RETURN-TEST',
      status: 'ON_RENT',
      version: 3,
      quantity: 2,
      rental_end: '2026-11-10',
    };
    const unit = (id, unit_id, code) => ({
      id,
      unit_id,
      code,
      allocation_state: 'HANDED_OVER',
      handed_over_at: stamp,
      returned_at: null,
      inspection_cleared_at: null,
      condition: 'GOOD',
      is_active: true,
      receipt: null,
      inspection: null,
      damage: null,
    });
    const first = unit(ids.unit, ids.event, 'ROTARY-001'),
      second = unit(ids.second, ids.maintenance, 'ROTARY-002');
    const d = {
      reservation: booking,
      units: [first, second],
      physical_readiness: 'NOT_ASSERTED',
    };
    const p = deposits();
    Object.assign(p.ledger, {
      id: ids.other,
      version: 1,
      collected: '2000',
      held: '2000',
      status: 'HELD',
      inspection_complete: false,
      damage_assessed: null,
      damage_outstanding: null,
      excess_damage: null,
      damage_received: '0',
    });
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a42kAAAAASUVORK5CYII=',
      'base64',
    );
    const writes = [],
      errors = [];
    let allowed = false,
      lose = true,
      settlementError = true,
      receipt;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/admin/**', async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      const send = (data) => route.fulfill({ json: { data } });
      const deny = (status, code) =>
        route.fulfill({ status, json: { error: { code } } });
      if (!allowed) return deny(401, 'AUTHENTICATION_REQUIRED');
      if (path === '/api/admin/me')
        return send({
          user: { id: ids.actor, role: 'ADMIN' },
          csrf_token: csrf,
        });
      if (path === '/api/admin/returns')
        return send({
          items: [{ ...booking, returned: 0, cleared: 0 }],
          pagination: { page: 1, page_size: 20, has_more: false },
        });
      if (path === routeBase + '/returns') return send(d);
      if (path === routeBase + '/deposits') return send(p);
      if (path === '/api/admin/media/evidence')
        return send({
          id: ids.terms,
          kind: 'EVIDENCE',
          archived: false,
          published: false,
        });
      if (path === '/api/admin/media/' + ids.terms + '/content')
        return route.fulfill({ contentType: 'image/png', body: image });
      assert.equal(req.method(), 'POST');
      const body = req.postDataJSON(),
        key = req.headers()['idempotency-key'];
      assert.equal(req.headers()['x-csrf-token'], csrf);
      writes.push({ path, body, key });
      if (path.endsWith('/receive')) {
        if (!lose) {
          assert.deepEqual(writes.at(-1), writes.at(-2));
          return send(receipt);
        }
        lose = false;
        assert.equal(body.occurred_at, '2026-11-09T06:00:00.000Z');
        first.returned_at = body.occurred_at;
        first.allocation_state = 'RETURNED_PENDING_INSPECTION';
        first.receipt = {
          reservation_unit_id: first.id,
          receiver: body.receiver,
          reason: body.reason,
          evidence_id: ids.terms,
          actor_id: ids.actor,
          recorded_at: stamp,
        };
        booking.version++;
        receipt = {
          reservation: {
            id: booking.id,
            status: booking.status,
            version: booking.version,
          },
          reservation_unit_id: first.id,
          action: 'receive',
        };
        return route.abort('failed');
      }
      if (path === routeBase + '/returns/complete') {
        assert.deepEqual(body, {
          version: booking.version,
          confirmed_complete: true,
        });
        booking.version++;
        booking.status = 'COMPLETED';
        return send({
          reservation: booking,
          reservation_unit_id: null,
          action: 'complete',
        });
      }
      assert.equal(path, routeBase + '/deposits/settle');
      if (settlementError) {
        settlementError = false;
        return deny(409, 'INSPECTION_REQUIRED');
      }
      assert.equal(body.confirmed_refunded, true);
      assert.equal(body.refunded.amount, '2000');
      Object.assign(p.ledger, {
        claim_id: ids.event,
        version: 2,
        damage_assessed: '0',
        damage_outstanding: '0',
        excess_damage: '0',
        held: '0',
        refunded: '2000',
        status: 'REFUNDED',
      });
      p.assessment = {
        id: ids.event,
        deposit_id: ids.other,
        amount: '0',
        assessment_reference: body.assessment_reference,
        policy_reference: body.policy_reference,
        evidence_id: ids.terms,
        actor_id: ids.actor,
      };
      return send({ ledger: p.ledger, recorded_ids: [ids.maintenance] });
    });
    const btn = (name) => page.getByRole('button', { name, exact: true });
    async function upload(label) {
      const ready = page.getByText(
        'Bukti siap ditautkan setelah perintah dikonfirmasi.',
      );
      const n = await ready.count();
      await page.getByLabel(label + ' (wajib)', { exact: true }).setInputFiles({
        name: 'proof.png',
        mimeType: 'image/png',
        buffer: image,
      });
      await btn('Unggah ' + label.toLowerCase()).click();
      await ready.nth(n).waitFor();
    }
    const response = await page.goto(base + '/admin/returns/' + ids.booking);
    assert.doesNotMatch(await response.text(), /LM-RETURN-TEST|ROTARY-001/);
    await btn('Masuk').waitFor();
    allowed = true;
    await page.goto(base + '/admin/returns');
    await page.getByRole('link', { name: 'LM-RETURN-TEST' }).click();
    await page
      .getByText(
        'Selesaikan inspeksi semua unit sebelum menyelesaikan deposit.',
        {
          exact: false,
        },
      )
      .waitFor();
    assert.equal(await btn('Selesaikan deposit').isDisabled(), true);
    await page
      .getByRole('article', { name: 'ROTARY-001' })
      .getByRole('button', { name: 'Catat unit kembali' })
      .click();
    await page.getByLabel('Penerima unit').fill('Penerima sintetis');
    await page.getByLabel('Waktu aktual (WIB)').fill('2026-11-09T13:00');
    await page
      .getByLabel('Alasan pencatatan')
      .fill('Bukti pengembalian sintetis');
    await upload('Bukti privat');
    await btn('Tinjau perintah').click();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(writes.length, 0);
    await btn('Tinjau perintah').click();
    await btn('Kirim perintah').click();
    await btn('Ulangi permintaan yang sama').click();
    await page.getByText('1 dari 2 unit kembali', { exact: false }).waitFor();
    await page
      .getByRole('article', { name: 'ROTARY-002' })
      .getByText('Masih disewa')
      .waitFor();
    for (const [i, u] of d.units.entries()) {
      u.returned_at = stamp;
      u.inspection = {
        id: i ? ids.actor : ids.event,
        reservation_unit_id: u.id,
        inspector_id: ids.actor,
        notes: 'Hasil inspeksi sintetis',
        condition: i ? 'DAMAGED' : 'GOOD',
        inspected_at: stamp,
        evidence_id: ids.terms,
      };
      u.allocation_state = i ? 'RETURNED_PENDING_INSPECTION' : 'CLEARED';
      u.condition = u.inspection.condition;
      u.inspection_cleared_at = i ? null : stamp;
    }
    second.damage = {
      description: 'Kerusakan sintetis',
      estimated_cost: '2000',
      review: {
        return_item_id: ids.actor,
        final_cost: '0',
        evidence_id: ids.terms,
        actor_id: ids.actor,
        reason: 'Penilaian sintetis',
        recorded_at: stamp,
      },
      repair: null,
    };
    booking.status = 'RETURNED';
    p.ledger.inspection_complete = true;
    await btn('Muat data terbaru').click();
    await page.getByText('Terblokir · perbaikan diperlukan').waitFor();
    await btn('Tandai reservasi selesai').click();
    await page.getByLabel('Saya mengonfirmasi reservasi selesai').check();
    await btn('Tinjau perintah').click();
    await btn('Kirim perintah').click();
    await page.getByText('Selesai', { exact: true }).waitFor();
    await page.getByText('Terblokir · perbaikan diperlukan').waitFor();
    await btn('Selesaikan deposit').click();
    await page.getByLabel('Referensi penilaian').fill('REF-SYNTHETIC');
    await page.getByLabel('Rujukan kebijakan').fill('Kebijakan sintetis');
    await page.getByLabel('Alasan pencatatan').fill('Pengembalian uang aktual');
    await upload('Bukti penilaian');
    await page
      .getByLabel('Saya mengonfirmasi penilaian biaya kerusakan')
      .check();
    await page.getByLabel('Catat uang deposit yang sudah dikembalikan').check();
    const amount = page.getByLabel('Nominal pengembalian deposit');
    await amount.fill('2001');
    await page.getByLabel('Metode pengembalian deposit').fill('CASH');
    await page
      .getByLabel('Referensi pengembalian deposit')
      .fill('REFUND-SYNTHETIC');
    await page
      .getByLabel('Waktu pengembalian deposit (WIB)')
      .fill('2026-11-09T13:30');
    await upload('Bukti pengembalian deposit');
    await page
      .getByLabel('Saya sudah mengembalikan uang sesuai nominal tersebut')
      .check();
    await btn('Tinjau perintah').click();
    await page
      .getByText(
        'Jumlah penggunaan dan pengembalian melebihi deposit dipegang.',
      )
      .waitFor();
    assert.equal(writes.length, 3);
    await amount.fill('2000');
    await btn('Tinjau perintah').click();
    await btn('Kirim perintah').click();
    await page
      .getByText('Backend belum menyatakan inspeksi seluruh unit lengkap.', {
        exact: false,
      })
      .waitFor();
    await btn('Tinjau perintah').click();
    await btn('Kirim perintah').click();
    await page.getByRole('heading', { name: 'Penilaian tercatat' }).waitFor();
    assert.equal(await btn('Selesaikan deposit').isDisabled(), true);
    for (const width of [320, ...releaseWidths]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
