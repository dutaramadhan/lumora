export class ApiError extends Error {
  constructor(readonly status: number) {
    super('Permintaan tidak dapat diproses. Silakan coba lagi.');
    this.name = 'ApiError';
  }
}

// Browser-only transport boundary. No Next handlers, business calculations,
// session authority, provider verification or assumed response envelope here.
export function createApiClient(fetcher: typeof fetch = fetch) {
  return {
    async get<T>(
      path: `/api/${string}`,
      decode: (json: unknown) => T,
      signal?: AbortSignal,
    ): Promise<T> {
      const url = new URL(path, 'https://lumora.invalid');
      if (
        !path.startsWith('/api/') ||
        !url.pathname.startsWith('/api/') ||
        path.includes('\\')
      ) {
        throw new TypeError('Expected a same-origin /api/ path');
      }
      const response = await fetcher(path, {
        method: 'GET',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new ApiError(response.status);
      const json: unknown = await response.json();
      return decode(json);
    },
  };
}
