import {
  AdminApiError as UserApiError,
  createAdminTransport,
  createAdminAuthClient,
} from './admin';
export interface ManagedUser {
  id: string;
  email: string;
  role: 'ADMIN' | 'OWNER';
  is_active: boolean;
  version: number;
}
export interface UserInput {
  email: string;
  role: 'ADMIN' | 'OWNER';
  password?: string;
  is_active?: boolean;
  version?: number;
}
export { AdminApiError as UserApiError } from './admin';
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Unexpected API response');
  return value as Record<string, unknown>;
}
function decodeUser(value: unknown): ManagedUser {
  const user = object(value);
  if (
    typeof user.id !== 'string' ||
    typeof user.email !== 'string' ||
    !['ADMIN', 'OWNER'].includes(String(user.role)) ||
    typeof user.is_active !== 'boolean' ||
    !Number.isSafeInteger(user.version) ||
    Number(user.version) < 1
  )
    throw new TypeError('Unexpected user response');
  return {
    id: user.id,
    email: user.email,
    role: user.role as ManagedUser['role'],
    is_active: user.is_active,
    version: user.version as number,
  };
}
export function createUserClient(fetcher: typeof fetch = fetch) {
  const transport = createAdminTransport(fetcher);
  function request(
    path: string,
    signal?: AbortSignal,
    mutation?: { method: 'POST' | 'PATCH'; csrf: string; body: UserInput },
  ) {
    return transport(`/api/admin/${path}`, {
      ...(signal ? { signal } : {}),
      ...(mutation
        ? { method: mutation.method, csrf: mutation.csrf, body: mutation.body }
        : {}),
    });
  }
  return {
    me: createAdminAuthClient(fetcher).me,
    async list(page: number, signal?: AbortSignal) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000000)
        throw new TypeError('Invalid page');
      const json = await request(`users?page=${page}&page_size=20`, signal);
      const data = object(json.data);
      const pagination = object(object(json.meta).pagination);
      if (
        !Array.isArray(data.items) ||
        !Number.isSafeInteger(pagination.total) ||
        Number(pagination.total) < 0 ||
        pagination.page !== page ||
        pagination.page_size !== 20
      )
        throw new TypeError('Unexpected collection response');
      return {
        items: data.items.map(decodeUser),
        total: pagination.total as number,
      };
    },
    async save(input: UserInput, csrf: string, id?: string) {
      if (id && !/^[a-f0-9-]{36}$/i.test(id))
        throw new TypeError('Invalid user identifier');
      const json = await request(id ? `users/${id}` : 'users', undefined, {
        method: id ? 'PATCH' : 'POST',
        csrf,
        body: input,
      });
      return decodeUser(object(json.data).user);
    },
  };
}
export function userErrorMessage(error: unknown): string {
  if (error instanceof UserApiError) {
    if (error.status === 401)
      return 'Sesi berakhir. Silakan masuk kembali melalui halaman administrasi.';
    if (error.code === 'CSRF_INVALID')
      return 'Sesi keamanan berubah. Muat ulang halaman sebelum mencoba kembali.';
    if (error.status === 403)
      return 'Hanya Owner yang dapat mengelola akses pengguna.';
    if (error.code === 'LAST_ACTIVE_OWNER')
      return 'Owner aktif terakhir harus dipertahankan. Aktifkan Owner lain terlebih dahulu.';
    if (error.code === 'EMAIL_ALREADY_EXISTS')
      return 'Email sudah digunakan. Gunakan email lain.';
    if (error.code === 'USER_VERSION_CONFLICT')
      return 'Pengguna sudah diubah. Muat ulang daftar sebelum mengedit kembali.';
    if (error.status === 400)
      return 'Periksa email, peran, dan kata sandi (15–128 karakter tanpa baris baru).';
  }
  return 'Tidak dapat memproses permintaan. Periksa koneksi, lalu coba lagi. Perubahan mungkin sudah tersimpan; muat ulang daftar sebelum mengulang.';
}
