export type AdminRole = 'ADMIN' | 'OWNER';
export interface AdminIdentity {
  id: string;
  role: AdminRole;
  csrf: string;
}
export const ADMIN_AUTH_EVENT = 'lumora-admin-auth';
let authRevision = 0;
export function advanceAdminRequestContext() {
  authRevision++;
}
export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super('Permintaan administrasi gagal.');
  }
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Unexpected API response');
  return value as Record<string, unknown>;
}
export function createAdminTransport(fetcher: typeof fetch = fetch) {
  return async (
    path: `/api/admin/${string}`,
    options: {
      method?: 'GET' | 'POST' | 'PATCH';
      body?: unknown;
      csrf?: string;
      signal?: AbortSignal;
      notify?: boolean;
      binary?: Blob;
      key?: string;
    } = {},
  ) => {
    const url = new URL(path, 'https://lumora.invalid');
    if (options.binary && options.body !== undefined)
      throw new TypeError('Ambiguous request body');
    if (
      !path.startsWith('/api/admin/') ||
      !url.pathname.startsWith('/api/admin/') ||
      path.includes('\\')
    )
      throw new TypeError('Expected same-origin admin API');
    if (options.csrf !== undefined && !/^[a-f0-9]{64}$/.test(options.csrf))
      throw new TypeError('Invalid CSRF context');
    if (
      options.key !== undefined &&
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options.key)
    )
      throw new TypeError('Invalid command key');
    const deadline = AbortSignal.timeout(15000);
    const revision = authRevision;
    const response = await fetcher(path, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(options.binary
          ? { 'Content-Type': options.binary.type }
          : options.body !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
        ...(options.csrf ? { 'X-CSRF-Token': options.csrf } : {}),
        ...(options.key ? { 'Idempotency-Key': options.key } : {}),
      },
      signal: options.signal
        ? AbortSignal.any([options.signal, deadline])
        : deadline,
      ...(options.binary
        ? { body: options.binary }
        : options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
    });
    if (!response.ok) {
      let code = 'REQUEST_FAILED';
      try {
        const error = record(record(await response.json()).error);
        if (typeof error.code === 'string') code = error.code;
      } catch {
        /* Do not expose response bodies. */
      }
      if (
        revision === authRevision &&
        options.notify !== false &&
        typeof window !== 'undefined' &&
        (response.status === 401 || response.status === 403)
      )
        window.dispatchEvent(
          new CustomEvent(ADMIN_AUTH_EVENT, {
            detail: { status: response.status, code },
          }),
        );
      const retry = Number(response.headers.get('Retry-After'));
      throw new AdminApiError(
        response.status,
        code,
        Number.isInteger(retry) && retry > 0 && retry <= 86400
          ? retry
          : undefined,
      );
    }
    return record(await response.json());
  };
}
function decodeIdentity(json: Record<string, unknown>): AdminIdentity {
  const data = record(json.data);
  const user = record(data.user);
  if (
    typeof user.id !== 'string' ||
    !['ADMIN', 'OWNER'].includes(String(user.role)) ||
    typeof data.csrf_token !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.csrf_token)
  )
    throw new TypeError('Unexpected session response');
  return { id: user.id, role: user.role as AdminRole, csrf: data.csrf_token };
}
export function createAdminAuthClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  return {
    async me(signal?: AbortSignal) {
      return decodeIdentity(
        await request('/api/admin/me', {
          ...(signal ? { signal } : {}),
          notify: false,
        }),
      );
    },
    async login(email: string, password: string) {
      return decodeIdentity(
        await request('/api/admin/auth/login', {
          method: 'POST',
          body: { email, password },
          notify: false,
        }),
      );
    },
    async logout(csrf: string) {
      const json = await request('/api/admin/auth/logout', {
        method: 'POST',
        body: {},
        csrf,
        notify: false,
      });
      if (record(json.data).logged_out !== true)
        throw new TypeError('Unexpected logout response');
    },
  };
}
