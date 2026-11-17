import { AdminApiError, createAdminTransport, record } from './admin';

export interface PackageContent {
  purpose: 'SYNTHETIC' | 'PRODUCTION';
  name: string | null;
  description?: string | null;
  items: { name: string; quantity: number }[];
  rates: { days: number; amount: string }[];
}
type Revision = PackageContent & { id: string };
export interface RentalPackage {
  id: string;
  version: number;
  archived: boolean;
  draft: Revision | null;
  published: Revision | null;
  draftMissing: string[];
}

export function positiveRupiah(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function id(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  )
    throw new TypeError('Invalid package identifier');
  return value;
}

function integer(value: unknown, max: number) {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > max
  )
    throw new TypeError('Invalid package number');
  return value;
}

function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120)
    throw new TypeError('Invalid package label');
  return value;
}

function revision(value: unknown): Revision {
  const raw = record(value);
  if (
    (raw.purpose !== 'SYNTHETIC' && raw.purpose !== 'PRODUCTION') ||
    !Array.isArray(raw.items) ||
    raw.items.length > 30 ||
    !Array.isArray(raw.rates) ||
    raw.rates.length > 366
  )
    throw new TypeError('Invalid package revision');
  const rates = raw.rates.map((value: unknown) => {
    const { days, amount } = record(value);
    if (!positiveRupiah(amount)) throw new TypeError('Invalid package price');
    return { days: integer(days, 366), amount };
  });
  if (new Set(rates.map(({ days }) => days)).size !== rates.length)
    throw new TypeError('Duplicate package duration');
  return {
    id: id(raw.id),
    purpose: raw.purpose,
    name: raw.name === null ? null : text(raw.name),
    rates,
    description:
      typeof raw.description === 'string' && raw.description.length <= 2000
        ? raw.description
        : null,
    items: raw.items.map((value: unknown) => {
      const { name, quantity } = record(value);
      return { name: text(name), quantity: integer(quantity, 100) };
    }),
  };
}

function draftMissing(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
    throw new TypeError('Invalid package completeness');
  return value;
}

function published(value: unknown) {
  const result = revision(value);
  if (
    !result.name ||
    !(result.description ?? result.items.length) ||
    !result.rates.length
  )
    throw new TypeError('Incomplete approved package');
  return result;
}

function rentalPackage(value: unknown): RentalPackage {
  const raw = record(value);
  if (
    typeof raw.archived !== 'boolean' ||
    (raw.archived && raw.published !== null)
  )
    throw new TypeError('Invalid package state');
  return {
    id: id(raw.id),
    version: integer(raw.version, 2147483647),
    archived: raw.archived,
    draft: raw.draft === null ? null : revision(raw.draft),
    published: raw.published === null ? null : published(raw.published),
    draftMissing: draftMissing(raw.draft_missing),
  };
}

const path = '/api/admin/packages' as const;
export function createRentalPackageClient(fetcher: typeof fetch = fetch) {
  const request = createAdminTransport(fetcher);
  const ack = (value: unknown, expectedVersion: number, packageId?: string) => {
    const raw = record(value);
    const actualId = id(raw.id);
    if (
      raw.version !== expectedVersion ||
      (packageId && actualId !== packageId)
    )
      throw new TypeError('Unexpected package acknowledgement');
    return { raw, id: actualId, version: expectedVersion };
  };
  return {
    async list(signal: AbortSignal) {
      const { packages } = record((await request(path, { signal })).data);
      if (!Array.isArray(packages)) throw new TypeError('Invalid package list');
      const rows = packages.map(rentalPackage);
      if (new Set(rows.map((row) => row.id)).size !== rows.length)
        throw new TypeError('Duplicate package identifier');
      return rows;
    },
    async save(
      content: PackageContent,
      current: RentalPackage | null,
      csrf: string,
      signal: AbortSignal,
    ): Promise<RentalPackage> {
      const body = current
        ? { version: current.version, package: content }
        : { package: content };
      if (new TextEncoder().encode(JSON.stringify(body)).length > 16 * 1024)
        throw new AdminApiError(413, 'REQUEST_TOO_LARGE');
      const response = await request(
        current ? `${path}/${id(current.id)}` : path,
        {
          method: current ? 'PATCH' : 'POST',
          csrf,
          body,
          signal,
        },
      );
      const saved = ack(
        response.data,
        (current?.version ?? 0) + 1,
        current?.id,
      );
      return {
        id: saved.id,
        version: saved.version,
        archived: false,
        draft: revision(saved.raw.draft),
        published: current?.published ?? null,
        draftMissing: draftMissing(saved.raw.draft_missing),
      };
    },
    async approve(
      current: RentalPackage,
      csrf: string,
      signal: AbortSignal,
    ): Promise<RentalPackage> {
      const review = id(current.draft?.id);
      const { data } = await request(`${path}/${id(current.id)}/approve`, {
        method: 'POST',
        csrf,
        signal,
        body: { version: current.version, revision_id: review, approved: true },
      });
      const saved = ack(data, current.version + 1, current.id);
      const approved = published(saved.raw.published);
      if (approved.id !== review)
        throw new TypeError('Unexpected approved revision');
      return { ...current, version: saved.version, published: approved };
    },
    async archive(
      current: RentalPackage,
      csrf: string,
      signal: AbortSignal,
    ): Promise<RentalPackage> {
      const { data } = await request(`${path}/${id(current.id)}/archive`, {
        method: 'POST',
        csrf,
        signal,
        body: { version: current.version },
      });
      const saved = ack(data, current.version + 1, current.id);
      if (saved.raw.archived !== true)
        throw new TypeError('Missing archive acknowledgement');
      return {
        ...current,
        version: saved.version,
        archived: true,
        published: null,
      };
    },
  };
}
