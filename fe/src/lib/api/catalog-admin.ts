import { AdminApiError, createAdminTransport, record } from './admin';
export const PRODUCT_PATH =
  '/api/admin/products/standing-rotary-premium' as const;
export interface Content {
  name: string | null;
  description: string | null;
  specifications: { label: string; value: string }[] | null;
}
export interface Product {
  version: number;
  draft: { id: string; content: Content } | null;
  published: { id: string; content: Content } | null;
}
export interface Configuration {
  purpose: 'SYNTHETIC' | 'PRODUCTION';
  min_days: number | null;
  max_days: number | null;
  dp_percent: number;
  deposit_per_unit: string | null;
  pickup_enabled: boolean;
  rates: { days: number; amount: string }[];
  regions: { code: string; label: string; fee: string }[];
  terms: {
    rental: string | null;
    deposit: string | null;
    cancellation: string | null;
    privacy: string | null;
  };
}
export interface Settings {
  version: number;
  draft: (Configuration & { id: string }) | null;
  published: (Configuration & { id: string }) | null;
  draft_missing: string[];
  readiness: {
    commercial_ready: boolean;
    checkout_ready: boolean;
    blocking_reasons: string[];
  };
}
export interface Photo {
  id: string;
  kind: 'PRODUCT';
  version: number;
  published: boolean;
  archived: boolean;
  alt: string | null;
  width: number;
  height: number;
}
function str(v: unknown): string {
  if (typeof v !== 'string') throw new TypeError('Invalid response');
  return v;
}
function nullable(v: unknown) {
  return v === null ? null : str(v);
}
function integer(v: unknown, min = 1): number {
  if (!Number.isSafeInteger(v) || Number(v) < min)
    throw new TypeError('Invalid integer');
  return v as number;
}
function bool(v: unknown): boolean {
  if (typeof v !== 'boolean') throw new TypeError('Invalid boolean');
  return v;
}
function rows(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new TypeError('Invalid collection');
  return v;
}
function strings(v: unknown) {
  return rows(v).map(str);
}
function amount(v: unknown): string {
  const s = str(v);
  if (!/^(0|[1-9][0-9]*)$/.test(s) || BigInt(s) > 9223372036854775807n)
    throw new TypeError('Invalid money');
  return s;
}
function content(v: unknown): Content {
  const o = record(v);
  return {
    name: nullable(o.name),
    description: nullable(o.description),
    specifications:
      o.specifications === null
        ? null
        : rows(o.specifications).map((item) => {
            const r = record(item);
            return { label: str(r.label), value: str(r.value) };
          }),
  };
}
function revision(v: unknown) {
  if (v === null) return null;
  const o = record(v);
  return { id: str(o.id), content: content(o.content) };
}
export function decodeProduct(v: unknown): Product {
  const o = record(v);
  return {
    version: integer(o.version),
    draft: revision(o.draft),
    published: revision(o.published),
  };
}
function config(v: unknown): Settings['draft'] {
  if (v === null) return null;
  const o = record(v),
    t = record(o.terms);
  if (o.purpose !== 'SYNTHETIC' && o.purpose !== 'PRODUCTION')
    throw new TypeError('Invalid purpose');
  return {
    id: str(o.id),
    purpose: o.purpose,
    min_days: o.min_days === null ? null : integer(o.min_days),
    max_days: o.max_days === null ? null : integer(o.max_days),
    dp_percent: integer(o.dp_percent),
    deposit_per_unit:
      o.deposit_per_unit === null ? null : amount(o.deposit_per_unit),
    pickup_enabled: bool(o.pickup_enabled),
    rates: rows(o.rates).map((item) => {
      const r = record(item);
      return { days: integer(r.days), amount: amount(r.amount) };
    }),
    regions: rows(o.regions).map((item) => {
      const r = record(item);
      return { code: str(r.code), label: str(r.label), fee: amount(r.fee) };
    }),
    terms: {
      rental: nullable(t.rental),
      deposit: nullable(t.deposit),
      cancellation: nullable(t.cancellation),
      privacy: nullable(t.privacy),
    },
  };
}
export function decodeSettings(v: unknown): Settings {
  const o = record(v),
    r = record(o.readiness);
  return {
    version: integer(o.version),
    draft: config(o.draft),
    published: config(o.published),
    draft_missing: strings(o.draft_missing),
    readiness: {
      commercial_ready: bool(r.commercial_ready),
      checkout_ready: bool(r.checkout_ready),
      blocking_reasons: strings(r.blocking_reasons),
    },
  };
}
export function decodePhotos(v: unknown): Photo[] {
  return rows(v)
    .filter((item) => record(item).kind === 'PRODUCT')
    .map((item) => {
      const o = record(item);
      return {
        id: str(o.id),
        kind: 'PRODUCT',
        version: integer(o.version),
        published: bool(o.published),
        archived: bool(o.archived),
        alt: nullable(o.alt),
        width: integer(o.width),
        height: integer(o.height),
      };
    });
}
function id(v: string) {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)
  )
    throw new TypeError('Invalid identifier');
  return v;
}
export function createCatalogAdminClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  const mutation = async (...args: Parameters<typeof request>) => {
    const json = await request(...args);
    const actual = integer(record(json.data).version);
    const expected = record(args[1]?.body).version;
    if (!Number.isSafeInteger(expected) || actual !== Number(expected) + 1)
      throw new TypeError('Unexpected mutation version');
    return json;
  };
  return {
    product: async (signal?: AbortSignal) =>
      decodeProduct(
        (await request(PRODUCT_PATH, { ...(signal ? { signal } : {}) })).data,
      ),
    settings: async (signal?: AbortSignal) =>
      decodeSettings(
        (
          await request('/api/admin/settings', {
            ...(signal ? { signal } : {}),
          })
        ).data,
      ),
    photos: async (signal?: AbortSignal) =>
      decodePhotos(
        (await request('/api/admin/media', { ...(signal ? { signal } : {}) }))
          .data,
      ),
    saveProduct: (version: number, content: Content, csrf: string) =>
      mutation(PRODUCT_PATH, {
        method: 'PATCH',
        csrf,
        body: { version, ...content },
      }),
    saveSettings: (
      version: number,
      configuration: Configuration,
      csrf: string,
    ) =>
      mutation('/api/admin/settings', {
        method: 'PATCH',
        csrf,
        body: { version, configuration },
      }),
    productCommand: (
      action: 'publish' | 'unpublish',
      version: number,
      csrf: string,
      revision?: string,
    ) =>
      mutation(`${PRODUCT_PATH}/${action}`, {
        method: 'POST',
        csrf,
        body: {
          version,
          ...(revision ? { revision_id: id(revision), approved: true } : {}),
        },
      }),
    settingsCommand: (
      action: 'approve' | 'withdraw',
      version: number,
      csrf: string,
      revision?: string,
    ) =>
      mutation(`/api/admin/settings/${action}`, {
        method: 'POST',
        csrf,
        body: {
          version,
          ...(revision ? { revision_id: id(revision), approved: true } : {}),
        },
      }),
    mediaCommand: (
      photo: Photo,
      action: 'publish' | 'withdraw' | 'archive',
      csrf: string,
      alt?: string,
      replaces?: string,
    ) =>
      mutation(`/api/admin/media/${id(photo.id)}/${action}`, {
        method: 'POST',
        csrf,
        body: {
          version: photo.version,
          ...(action === 'publish'
            ? {
                approved: true,
                alt,
                ...(replaces ? { replaces_id: id(replaces) } : {}),
              }
            : {}),
        },
      }),
    upload: (file: File, csrf: string) => {
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        !file.size ||
        file.size > 5242880
      )
        throw new TypeError('Gunakan JPEG/PNG/WebP maksimal 5 MiB.');
      return request('/api/admin/media/product', {
        method: 'POST',
        csrf,
        binary: file,
      }).then((json) => {
        const photos = decodePhotos([json.data]);
        if (photos.length !== 1)
          throw new TypeError('Invalid upload acknowledgement');
        return photos[0]!;
      });
    },
    async preview(photo: Photo, signal: AbortSignal) {
      const response = await fetcher(
        `/api/admin/media/${id(photo.id)}/content`,
        {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        },
      );
      if (!response.ok)
        throw new AdminApiError(response.status, 'REQUEST_FAILED');
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(
          response.headers.get('content-type') ?? '',
        )
      )
        throw new TypeError('Invalid image');
      return response.blob();
    },
  };
}
export function editorError(error: unknown) {
  if (error instanceof AdminApiError) {
    if (error.code === 'CONFIGURATION_INCOMPLETE')
      return 'Lengkapi tarif setiap durasi, deposit, metode pemenuhan, dan seluruh ketentuan sebelum menyetujui konfigurasi.';
    if (error.code === 'PRODUCT_CONTENT_INCOMPLETE')
      return 'Isi dan simpan nama produk sebelum menyetujui publikasi.';
    if (error.status === 409)
      return 'Data atau versi sudah berubah. Muat ulang sebelum mengedit; perubahan lokal tetap tersedia untuk disalin.';
    if (error.status === 401) return 'Sesi berakhir. Silakan masuk kembali.';
    if (error.code === 'CSRF_INVALID')
      return 'Sesi keamanan berubah. Periksa sesi lalu tinjau dan kirim ulang secara manual.';
    if (error.status === 403)
      return 'Akses hanya untuk Owner. Periksa kembali sesi Anda.';
    if (error.status === 400)
      return 'Periksa isian, batas teks, tarif, wilayah, dan kelengkapan data.';
  }
  return 'Permintaan belum dapat dipastikan. Perubahan mungkin sudah tersimpan. Muat ulang sebelum mengulang tindakan.';
}
