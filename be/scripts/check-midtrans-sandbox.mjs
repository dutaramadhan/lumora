// Explicit operator-run provider smoke, never part of offline CI. Uses only a
// disposable DB/synthetic inputs and sandbox token creation, never a real charge.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadMidtransSandboxConfig } from '../src/modules/payments/midtrans.config.ts';
import { createSnapFixture } from '../test/support/snap-fixture.ts';
import { boundedJson } from '../src/modules/payments/midtrans.adapter.ts';

const config = loadMidtransSandboxConfig(process.env);
if (!config) {
  process.stderr.write(
    'Sandbox credentials are required in the local environment; no provider request was sent.\n',
  );
  process.exitCode = 1;
} else {
  let fixture;
  let shape = null;
  let providerStatus = null,
    providerDate = null,
    networkCode = null,
    snapPosts = 0;
  const transport = async (url, init) => {
    if (init?.method === 'POST') snapPosts++;
    try {
      const response = await fetch(url, init);
      providerStatus = response.status;
      providerDate = response.headers.get('date');
      if (response.status === 201) {
        const body = await boundedJson(response.clone());
        const redirect =
          typeof body?.redirect_url === 'string'
            ? new URL(body.redirect_url)
            : null;
        shape = {
          token_type: typeof body?.token,
          token_length:
            typeof body?.token === 'string' ? body.token.length : null,
          sandbox_host: redirect?.hostname === 'app.sandbox.midtrans.com',
          version:
            redirect?.pathname.match(/^\/snap\/(v[0-9]+)\//)?.[1] ?? null,
          query: !!redirect?.search,
          fragment: !!redirect?.hash,
        };
      }
      return response;
    } catch (error) {
      const code = error?.cause?.code;
      networkCode = [
        'ENOTFOUND',
        'EAI_AGAIN',
        'ECONNREFUSED',
        'ECONNRESET',
        'ETIMEDOUT',
        'UND_ERR_CONNECT_TIMEOUT',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
        'SELF_SIGNED_CERT_IN_CHAIN',
      ].includes(code)
        ? code
        : 'NETWORK_ERROR';
      throw error;
    }
  };
  try {
    fixture = await createSnapFixture(transport, config);
    const input = fixture.input(2),
      key = randomUUID();
    const result = await fixture.service.checkout(input, key);
    assert.equal(result.receipt.payment.integration_status, 'READY');
    const repeat = await fixture.service.checkout(input, key);
    assert.deepEqual(repeat.receipt.payment, result.receipt.payment);
    assert.equal(snapPosts, 1);
    // Never print the key, token, redirect, payload, credentials or private IDs.
    process.stdout.write(
      JSON.stringify({
        event: 'midtrans_sandbox_token_creation_verified',
        replay_verified: true,
        payment_verified: false,
      }) + '\n',
    );
  } catch {
    let state = null;
    try {
      if (fixture)
        state = (
          await fixture.db.pool.query(
            'SELECT state,failure_code FROM lumora.payment_initiations LIMIT 1',
          )
        ).rows[0];
    } catch {
      /* Diagnostics must not disclose a raw database failure. */
    }
    process.stderr.write(
      JSON.stringify({
        event: 'midtrans_sandbox_verification_failed',
        http_status: providerStatus,
        provider_date: providerDate,
        network_code: networkCode,
        initiation_state: state?.state ?? 'NOT_STARTED',
        failure_code: state?.failure_code ?? null,
        response_shape: shape,
      }) + '\n',
    );
    process.exitCode = 1;
  } finally {
    try {
      await fixture?.close();
    } catch {
      process.stderr.write('Sandbox test database cleanup failed.\n');
      process.exitCode = 1;
    }
  }
}
