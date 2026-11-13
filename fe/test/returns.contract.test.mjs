import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from '../../be/test/support/admin-reservation-fixture.ts';
import { createReturnsClient } from '../src/lib/api/returns-admin.ts';

test('returns UI consumes Express records, inspection gate, repair, settlement and exact replay', async () => {
  const f = await createAdminReservationFixture();
  try {
    const id = f.bookingId,
      path = '/reservations/' + id,
      signal = new AbortController().signal;
    const client = createReturnsClient(async (url, options) => {
      const route = String(url).slice('/api/admin'.length),
        headers = new Headers(options.headers);
      const r =
        options.method === 'POST'
          ? await f.postAdmin(
              route,
              JSON.parse(options.body),
              'ADMIN',
              headers.get('Idempotency-Key'),
              { 'X-CSRF-Token': headers.get('X-CSRF-Token') },
            )
          : await f.getAdmin(route);
      return Response.json(r.body, { status: r.status });
    });
    const { id: evidence } = await f.image();
    const proof = { evidence_id: evidence, reason: 'Synthetic operator proof' };
    const ago = (m) => new Date(Date.now() - 60000 * m).toISOString();
    const collected = await f.postAdmin(path + '/deposits/collect', {
      ...proof,
      ledger_version: 0,
      amount: '100',
      method: 'CASH',
      reference: 'Synthetic receipt',
      occurred_at: ago(180),
      confirmed_received: true,
    });
    // Mark the prerequisite allocation as physically handed over in the isolated DB.
    assert.equal(collected.status, 200, JSON.stringify(collected.body));
    await f.db.pool.query(
      "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
      [id],
    );
    await f.db.pool.query(
      "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=$2 WHERE reservation_id=$1",
      [id, ago(120)],
    );
    const read = () => client.detail(id, signal),
      ledger = () => client.settlement(id, 1, signal);
    const run = (action, unit, body, key = randomUUID()) =>
      client.command(id, action, unit, body, key, f.admin.csrf_token);
    const {
      reservation,
      units: [first, second],
    } = await read();
    let version = reservation.version;
    const assessment = {
      ledger_version: 1,
      damage_amount: '120',
      assessment_reference: 'Agreed synthetic damage',
      policy_reference: 'Synthetic terms',
      assessment_evidence_id: evidence,
      confirmed_assessment: true,
      reason: 'Synthetic settlement',
    };
    assert.equal((await ledger()).inspectionComplete, false);
    await assert.rejects(run('settle', null, assessment), {
      code: 'INSPECTION_REQUIRED',
    });
    assert.ok((await client.list(1, signal)).items.some((r) => r.id === id));
    await run('receive', first.id, {
      ...proof,
      version: version++,
      receiver: 'Operator',
      occurred_at: ago(90),
    });
    await run('inspect', first.id, {
      evidence_id: evidence,
      version: version++,
      notes: 'Synthetic good unit',
      condition: 'GOOD',
      occurred_at: ago(80),
    });
    const partial = await read();
    assert.equal(partial.reservation.status, 'ON_RENT');
    assert.equal(partial.units.find((u) => u.id === first.id).state, 'CLEARED');
    await run('receive', second.id, {
      ...proof,
      version: version++,
      receiver: 'Operator',
      occurred_at: ago(60),
    });
    await run('inspect', second.id, {
      evidence_id: evidence,
      version: version++,
      notes: 'Synthetic damaged unit',
      condition: 'DAMAGED',
      occurred_at: ago(50),
      damage: { description: 'Synthetic repair needed', estimated_cost: '90' },
    });
    await run('review-damage', second.id, {
      ...proof,
      version: version++,
      final_cost: '120',
      confirmed_assessment: true,
    });
    assert.equal((await ledger()).inspectionComplete, true);
    const settle = {
      ...assessment,
      used: {
        amount: '80',
        reference: 'Applied',
        evidence_id: evidence,
        occurred_at: ago(10),
      },
      refunded: {
        amount: '20',
        reference: 'Returned',
        method: 'CASH',
        evidence_id: evidence,
        occurred_at: ago(10),
      },
      confirmed_refunded: true,
    };
    await assert.rejects(
      run('settle', null, {
        ...settle,
        refunded: { ...settle.refunded, amount: '21' },
      }),
      { code: 'DEPOSIT_BUDGET_EXCEEDED' },
    );
    const key = randomUUID();
    await run('settle', null, settle, key);
    await run('settle', null, settle, key);
    const d = await ledger();
    assert.equal(d.ledger.held, '0');
    assert.equal(d.ledger.used, '80');
    assert.equal(d.ledger.refunded, '20');
    assert.equal(d.excess, '20');
    assert.equal(d.outstanding, '40');
    await run('close-repair', second.id, {
      ...proof,
      version,
      occurred_at: ago(5),
      confirmed_serviceable: true,
    });
    assert.equal(
      (await read()).units.find((u) => u.id === second.id).state,
      'CLEARED',
    );
  } finally {
    await f.close();
  }
});
