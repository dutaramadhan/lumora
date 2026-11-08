import {
  sandboxMethods,
  type MidtransSandboxConfig,
} from './midtrans.config.js';
export interface SnapAttempt {
  kind?: 'DP' | 'FULL' | 'FINAL';
  id: string;
  reservation_id: string;
  provider_order_id: string;
  merchant_id: string;
  amount: string;
  created_at: string;
  hold_created_at: string;
  expires_at: string;
  enabled_payments: string[];
}
export interface SnapSession {
  token: string;
  redirectUrl: string;
}
export class SnapFailure extends Error {
  constructor(readonly kind: 'NOT_SENT' | 'REJECTED' | 'UNKNOWN') {
    super('Midtrans request could not be completed');
  }
}
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function validateFinishUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SnapFailure('NOT_SENT');
  }
  if (
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.pathname !== '/booking' ||
    url.search ||
    url.hash
  )
    throw new SnapFailure('NOT_SENT');
  return url.href;
}
export function decodeSnapSession(value: unknown): SnapSession {
  if (
    !value ||
    typeof value !== 'object' ||
    !('token' in value) ||
    !('redirect_url' in value) ||
    typeof value.token !== 'string' ||
    !uuid.test(value.token) ||
    typeof value.redirect_url !== 'string'
  )
    throw new SnapFailure('UNKNOWN');
  const url = new URL(value.redirect_url);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'app.sandbox.midtrans.com' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/snap\/v[234]\/(redirection|vtweb)\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      url.pathname,
    )
  )
    throw new SnapFailure('UNKNOWN');
  return { token: value.token, redirectUrl: url.href };
}
export function snapPayload(
  attempt: SnapAttempt,
  timeoutMs = 5000,
  now = Date.now(),
  finishUrl?: string,
) {
  if (
    !attempt.enabled_payments.length ||
    attempt.enabled_payments.some(
      (method) => !sandboxMethods.some((allowed) => allowed === method),
    )
  )
    throw new SnapFailure('NOT_SENT');
  if (
    !/^[A-Za-z0-9._~-]{1,50}$/.test(attempt.provider_order_id) ||
    !/^[1-9][0-9]{0,18}$/.test(attempt.amount) ||
    BigInt(attempt.amount) > 9223372036854775807n
  )
    throw new SnapFailure('NOT_SENT');
  const created = Date.parse(attempt.hold_created_at),
    expires = Date.parse(attempt.expires_at);
  const pageMinutes = Math.floor((expires - now - timeoutMs) / 60000);
  const duration =
    attempt.kind === 'FINAL' ? Math.floor((expires - created) / 60000) : 30;
  if (
    !Number.isFinite(created) ||
    !Number.isFinite(expires) ||
    (attempt.kind !== 'FINAL' && expires - created !== 1800000) ||
    duration < 5 ||
    duration > 30 ||
    pageMinutes < 5
  )
    throw new SnapFailure('NOT_SENT');
  // Floor the absolute start to seconds; this never extends the original hold.
  const start =
    new Date(Math.floor(created / 1000) * 1000 + 7 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ') + ' +0700';
  const rest = {
    ...(finishUrl
      ? { callbacks: { finish: validateFinishUrl(finishUrl) } }
      : {}),
    enabled_payments: attempt.enabled_payments,
    expiry: { start_time: start, unit: 'minutes', duration },
    language: 'id',
  };
  // gross_amount is a JSON integer, emitted from validated digits without Number
  // conversion. Everything else is encoded normally; no global JSON overrides.
  return `{"transaction_details":{"order_id":${JSON.stringify(attempt.provider_order_id)},"gross_amount":${attempt.amount}},${JSON.stringify(rest).slice(1)}`;
}
export async function boundedJson(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new SnapFailure('UNKNOWN');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 16384) {
        await reader.cancel();
        throw new SnapFailure('UNKNOWN');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(data)) as unknown;
}
export function createMidtransSandboxAdapter(
  config: MidtransSandboxConfig,
  fetcher: typeof fetch = fetch,
  timeoutMs = 5000,
  finishUrl?: string,
) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Basic ${Buffer.from(config.serverKey + ':').toString('base64')}`,
  };
  const signal = (shutdown?: AbortSignal) =>
    shutdown
      ? AbortSignal.any([shutdown, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
  const lookup = async (
    order: string,
    shutdown?: AbortSignal,
  ): Promise<{ kind: 'NOT_FOUND' } | { kind: 'FOUND'; value: unknown }> => {
    if (!/^[A-Za-z0-9._~-]{1,50}$/.test(order))
      throw new SnapFailure('NOT_SENT');
    try {
      const response = await fetcher(
        `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(order)}/status`,
        { method: 'GET', headers, redirect: 'error', signal: signal(shutdown) },
      );
      const value = await boundedJson(response);
      if (
        [200, 404].includes(response.status) &&
        value &&
        typeof value === 'object' &&
        'status_code' in value &&
        value.status_code === '404'
      )
        return { kind: 'NOT_FOUND' };
      if (response.status !== 200) throw new SnapFailure('UNKNOWN');
      return { kind: 'FOUND', value };
    } catch {
      throw new SnapFailure('UNKNOWN');
    }
  };
  return {
    merchantId: config.merchantId,
    methods: [...config.methods],
    lookup,
    async cancelPending(order: string, shutdown?: AbortSignal) {
      if (!/^[A-Za-z0-9._~-]{1,50}$/.test(order))
        throw new SnapFailure('NOT_SENT');
      const response = await fetcher(
        `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(order)}/cancel`,
        {
          method: 'POST',
          headers,
          redirect: 'error',
          signal: signal(shutdown),
        },
      );
      const value = await boundedJson(response);
      if (
        response.status !== 200 ||
        !value ||
        typeof value !== 'object' ||
        !('status_code' in value) ||
        value.status_code !== '200'
      )
        throw new SnapFailure('UNKNOWN');
      // Caller must fetch and verify authoritative terminal status afterwards.
    },
    async cancelSnap(token: string, shutdown?: AbortSignal) {
      if (!uuid.test(token)) throw new SnapFailure('NOT_SENT');
      const response = await fetcher(
        `https://app.sandbox.midtrans.com/snap/v1/transactions/${token}/cancel`,
        {
          method: 'POST',
          headers,
          redirect: 'error',
          signal: signal(shutdown),
        },
      );
      const value = await boundedJson(response);
      if (!value || typeof value !== 'object') throw new SnapFailure('UNKNOWN');
      if (
        response.status === 200 &&
        'canceled_at' in value &&
        typeof value.canceled_at === 'string' &&
        /^\d{4}-\d{2}-\d{2}T/.test(value.canceled_at) &&
        Number.isFinite(Date.parse(value.canceled_at))
      )
        return;
      if (
        [200, 400, 409].includes(response.status) &&
        'error_messages' in value &&
        Array.isArray(value.error_messages) &&
        value.error_messages.length === 1 &&
        value.error_messages[0] === 'token already canceled'
      )
        return;
      throw new SnapFailure('UNKNOWN');
    },
    async status(order: string): Promise<unknown> {
      if (!/^[A-Za-z0-9._~-]{1,50}$/.test(order))
        throw new SnapFailure('NOT_SENT');
      try {
        const response = await fetcher(
          `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(order)}/status`,
          {
            method: 'GET',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new SnapFailure('UNKNOWN');
        }
        return await boundedJson(response);
      } catch {
        throw new SnapFailure('UNKNOWN');
      }
    },
    async create(attempt: SnapAttempt): Promise<SnapSession> {
      if (attempt.merchant_id !== config.merchantId)
        throw new SnapFailure('UNKNOWN');
      const body = snapPayload(attempt, timeoutMs, Date.now(), finishUrl);
      try {
        const response = await fetcher(
          'https://app.sandbox.midtrans.com/snap/v1/transactions',
          {
            method: 'POST',
            headers,
            body,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
        // Only unambiguous authentication rejection on the single first send can
        // compensate. Duplicate/validation/5xx bodies are never release authority.
        if ([401, 403].includes(response.status)) {
          await response.body?.cancel();
          throw new SnapFailure('REJECTED');
        }
        if (response.status !== 201) {
          await response.body?.cancel();
          throw new SnapFailure('UNKNOWN');
        }
        return decodeSnapSession(await boundedJson(response));
      } catch (error) {
        if (error instanceof SnapFailure) throw error;
        throw new SnapFailure('UNKNOWN');
      }
    },
    async observe(
      attempt: SnapAttempt,
    ): Promise<
      'NOT_FOUND' | 'MISMATCH' | 'UNAVAILABLE' | 'PENDING' | 'PAID' | 'TERMINAL'
    > {
      if (attempt.merchant_id !== config.merchantId) return 'MISMATCH';
      try {
        const response = await fetcher(
          `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(attempt.provider_order_id)}/status`,
          {
            method: 'GET',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
        const value = await boundedJson(response);
        if (!value || typeof value !== 'object') return 'UNAVAILABLE';
        const row = value as Record<string, unknown>;
        if (
          (response.status === 404 || response.status === 200) &&
          row.status_code === '404'
        )
          return 'NOT_FOUND';
        if (response.status !== 200) return 'UNAVAILABLE';
        if (
          row.order_id !== attempt.provider_order_id ||
          row.merchant_id !== attempt.merchant_id ||
          typeof row.gross_amount !== 'string' ||
          !/^[0-9]+\.00$/.test(row.gross_amount) ||
          BigInt(row.gross_amount.slice(0, -3)) !== BigInt(attempt.amount)
        )
          return 'MISMATCH';
        if (
          ['settlement', 'capture', 'refund', 'partial_refund'].includes(
            String(row.transaction_status),
          )
        )
          return 'PAID';
        if (
          ['expire', 'deny', 'cancel', 'failure'].includes(
            String(row.transaction_status),
          )
        )
          return 'TERMINAL';
        return row.transaction_status === 'pending' ? 'PENDING' : 'UNAVAILABLE';
      } catch {
        return 'UNAVAILABLE';
      }
    },
  };
}
export type MidtransSandboxAdapter = ReturnType<
  typeof createMidtransSandboxAdapter
>;
