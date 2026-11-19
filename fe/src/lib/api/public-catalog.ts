import { ApiError } from './client';
export const PRODUCT_SLUG = 'standing-rotary-premium';
export const PRODUCT_URL = `/products/${PRODUCT_SLUG}`;
export const BOOKING_URL = '/pemesanan';
export interface PackageSelection {
  id: string;
  revision_id: string;
}
export interface PackageSnapshot extends PackageSelection {
  name: string;
  description?: string;
  items: { name: string; quantity: number }[];
}
export interface PublicPackage extends PackageSnapshot {
  rates: { days: number; amount: string }[];
  photos?: PublicPhoto[];
  cover?: PublicPhoto;
}
export interface PublicPhoto {
  url: string;
  alt: string;
  width: number;
  height: number;
}
export interface PublicProduct {
  name: string;
  description: string | null;
  specifications: { label: string; value: string }[];
  photos: PublicPhoto[];
  website?: {
    hero: PublicPhoto | null;
    title: string;
    subtitle: string;
    cta: string;
  };
  rental: {
    version: string;
    min_days: number | null;
    max_days: number | null;
    dp_percent: number;
    rates: { days: number; amount: string }[];
    terms: string;
  } | null;
  deposit: { version: string; per_unit: string; terms: string } | null;
  regions: { code: string; label: string; fee: string }[];
  terms: {
    version: string;
    rental: string;
    deposit: string;
    cancellation: string;
    privacy: string;
  } | null;
}
function obj(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid catalog');
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 10000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new TypeError('Invalid text');
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('Invalid list');
  return value;
}
function int(value: unknown, max = 366): number {
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > max)
    throw new TypeError('Invalid integer');
  return value as number;
}
function uuid(value: unknown) {
  const s = text(value, 36);
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s)
  )
    throw new TypeError('Invalid version');
  return s;
}
function money(value: unknown) {
  const s = text(value, 19);
  if (!/^(0|[1-9][0-9]*)$/.test(s) || BigInt(s) > 9223372036854775807n)
    throw new TypeError('Invalid money');
  return s;
}
export function rupiah(value: string) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(BigInt(money(value)));
}
export function decodePackageSnapshot(value: unknown): PackageSnapshot {
  const p = obj(value);
  const items = list(p.items);
  const description =
    p.description === undefined ? undefined : text(p.description, 2000);
  if (
    (!description && !items.length) ||
    items.length > 30 ||
    (description && items.length)
  )
    throw new TypeError('Invalid package contents');
  return {
    id: uuid(p.id),
    revision_id: uuid(p.revision_id),
    name: text(p.name, 120),
    ...(description ? { description } : {}),
    items: items.map((item) => {
      const entry = obj(item);
      return {
        name: text(entry.name, 120),
        quantity: int(entry.quantity, 100),
      };
    }),
  };
}

export function createPublicPackageClient(fetcher: typeof fetch = fetch) {
  return async (signal: AbortSignal): Promise<PublicPackage[]> => {
    const value = await readCatalog(
      fetcher,
      `/api/products/${PRODUCT_SLUG}/packages`,
      signal,
    );
    const packages = list(obj(obj(value).data).packages).map((value) => {
      const rates = list(obj(value).rates).map((rate) => {
        const { days, amount } = obj(rate);
        const price = money(amount);
        if (price === '0') throw new TypeError('Invalid package rate');
        return { days: int(days), amount: price };
      });
      if (
        !rates.length ||
        new Set(rates.map(({ days }) => days)).size !== rates.length
      )
        throw new TypeError('Invalid package durations');
      const snapshot = decodePackageSnapshot(value);
      if (snapshot.description && (rates.length !== 1 || rates[0]?.days !== 1))
        throw new TypeError('Invalid daily rate');
      const offer = obj(value);
      return {
        ...snapshot,
        rates,
        ...(offer.photos === undefined
          ? {}
          : { photos: list(offer.photos).map(decodePhoto) }),
        ...(offer.cover === undefined
          ? {}
          : { cover: decodePhoto(offer.cover) }),
      };
    });
    if (new Set(packages.map(({ id }) => id)).size !== packages.length)
      throw new TypeError('Duplicate package');
    return packages;
  };
}
function decodePhoto(value: unknown): PublicPhoto {
  const f = obj(value),
    url = text(f.url, 100);
  if (
    !/^\/api\/media\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      url,
    )
  )
    throw new TypeError('Invalid public photo');
  return {
    url,
    alt: text(f.alt, 300),
    width: int(f.width, 2400),
    height: int(f.height, 2400),
  };
}

function decodeWebsite(value: unknown): NonNullable<PublicProduct['website']> {
  const site = obj(value);
  const optionalText = (value: unknown, max: number) =>
    value === '' ? '' : text(value, max);
  return {
    hero: site.hero === null ? null : decodePhoto(site.hero),
    title: optionalText(site.title, 160),
    subtitle: optionalText(site.subtitle, 400),
    cta: optionalText(site.cta, 60),
  };
}

export function decodePublicProduct(value: unknown): PublicProduct {
  const p = obj(obj(value).data);
  if (p.slug !== PRODUCT_SLUG) throw new TypeError('Invalid product');
  uuid(p.content_revision);
  const core = {
    name: text(p.name, 120),
    description: p.description === null ? null : text(p.description, 4000),
    specifications:
      p.specifications === null
        ? []
        : list(p.specifications).map((value) => {
            const s = obj(value);
            return { label: text(s.label, 80), value: text(s.value, 300) };
          }),
    photos: list(p.photos).map(decodePhoto),
    ...(p.website === undefined ? {} : { website: decodeWebsite(p.website) }),
  };
  // Older/unconfigured API responses remain a safe content-only projection.
  if (
    p.configuration_readiness === undefined ||
    obj(p.configuration_readiness).commercial_ready !== true
  )
    return { ...core, rental: null, deposit: null, regions: [], terms: null };
  const r = obj(p.published_rental_policy),
    d = obj(p.deposit_policy),
    t = obj(p.terms);
  const version = uuid(r.version);
  if (
    r.basis !== 'PER_UNIT_EXACT_DURATION' ||
    uuid(d.version) !== version ||
    uuid(t.version) !== version
  )
    throw new TypeError('Mixed policy versions');
  const minimum = r.min_days === null ? null : int(r.min_days),
    maximum = r.max_days === null ? null : int(r.max_days);
  if (minimum !== null && maximum !== null && minimum > maximum)
    throw new TypeError('Invalid duration');
  return {
    ...core,
    rental: {
      version,
      min_days: minimum,
      max_days: maximum,
      dp_percent: int(r.dp_percent, 100),
      rates: list(r.rates).map((value) => {
        const row = obj(value);
        return { days: int(row.days), amount: money(row.amount) };
      }),
      terms: text(r.terms),
    },
    deposit: { version, per_unit: money(d.per_unit), terms: text(d.terms) },
    regions: list(p.service_regions).map((value) => {
      const row = obj(value);
      return {
        code: text(row.code, 40),
        label: text(row.label, 100),
        fee: money(row.fee),
      };
    }),
    terms: {
      version,
      rental: text(t.rental),
      deposit: text(t.deposit),
      cancellation: text(t.cancellation),
      privacy: text(t.privacy),
    },
  };
}
async function readCatalog(
  fetcher: typeof fetch,
  path: string,
  signal?: AbortSignal,
) {
  const response = await fetcher(path, {
    method: 'GET',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json() as Promise<unknown>;
}

export function createPublicCatalogClient(fetcher: typeof fetch = fetch) {
  return {
    async product(signal?: AbortSignal) {
      return decodePublicProduct(
        await readCatalog(fetcher, `/api/products/${PRODUCT_SLUG}`, signal),
      );
    },
  };
}
