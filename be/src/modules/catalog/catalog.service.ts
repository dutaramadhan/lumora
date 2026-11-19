import type { Pool } from 'pg';
import { publicWebsite } from '../media/visual-placements.js';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { createCatalogRepository } from './catalog.repository.js';
import type { ProductContent } from './catalog.types.js';
import {
  configurationReadiness,
  type BusinessConfigService,
} from './business-config.service.js';

function body(value: unknown, allowed: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value as Record<string, unknown>;
}
function version(value: unknown): number {
  if (
    !Number.isSafeInteger(value) ||
    Number(value) < 1 ||
    Number(value) >= 2147483647
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value as number;
}
function text(value: unknown, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > max || value.includes('\0'))
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim() || null;
}
function specifications(value: unknown): ProductContent['specifications'] {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 20)
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.map((item) => {
    const entry = body(item, ['label', 'value']);
    const label = text(entry.label, 80);
    const content = text(entry.value, 300);
    if (!label || !content) throw new AuthError(400, 'INVALID_REQUEST');
    return { label, value: content };
  });
}
const emptyContent: ProductContent = {
  name: null,
  description: null,
  specifications: null,
};
function contentDto(content: ProductContent): ProductContent {
  return {
    name: content.name,
    description: content.description,
    specifications:
      content.specifications?.map((item) => ({
        label: item.label,
        value: item.value,
      })) ?? null,
  };
}
export async function createCatalogService(
  pool: Pool,
  configuration?: BusinessConfigService,
) {
  const repository = createCatalogRepository(pool);
  await repository.checkSchema();
  return {
    async publicProduct(slug: string) {
      const row = await repository.publicProduct(slug);
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      const current = configuration
        ? await configuration.publicPolicy(slug)
        : null;
      const website = await publicWebsite(pool, row.id);
      const photo = ({
        url,
        alt,
        width,
        height,
      }: NonNullable<typeof website>['photos'][number]) => ({
        url,
        alt,
        width,
        height,
      });
      return {
        slug: row.slug,
        ...contentDto(row.content),
        content_revision: row.revision_id,
        photos: website
          ? website.photos.filter(({ area }) => area === 'GALLERY').map(photo)
          : await repository.publicPhotos(),
        ...(website
          ? {
              website: {
                hero:
                  website.photos
                    .filter(({ area }) => area === 'HERO')
                    .map(photo)[0] ?? null,
                title: website.hero_title,
                subtitle: website.hero_subtitle,
                cta: website.hero_cta,
              },
            }
          : {}),
        published_rental_policy: current
          ? {
              version: current.id,
              basis: 'PER_UNIT_EXACT_DURATION',
              min_days: current.min_days,
              max_days: current.max_days,
              dp_percent: current.dp_percent,
              rates: current.rates,
              terms: current.terms.rental,
            }
          : null,
        deposit_policy: current
          ? {
              version: current.id,
              per_unit: current.deposit_per_unit,
              terms: current.terms.deposit,
            }
          : null,
        service_regions: current?.regions ?? [],
        ...(configuration
          ? {
              terms: current ? { version: current.id, ...current.terms } : null,
              configuration_readiness: configurationReadiness(current),
            }
          : {}),
        is_bookable: false,
      };
    },
    async get(session: AdminSession, slug: string) {
      return repository.withOwner(session, slug, async (tx) => ({
        id: tx.product.id,
        slug: tx.product.slug,
        version: tx.product.version,
        draft: tx.draft
          ? { id: tx.draft.id, content: contentDto(tx.draft.content) }
          : null,
        published: tx.published
          ? { id: tx.published.id, content: contentDto(tx.published.content) }
          : null,
        units: tx.units,
      }));
    },
    async update(session: AdminSession, slug: string, value: unknown) {
      const input = body(value, [
        'version',
        'name',
        'description',
        'specifications',
      ]);
      const expected = version(input.version);
      if (Object.keys(input).length < 2)
        throw new AuthError(400, 'INVALID_REQUEST');
      const patch: Partial<ProductContent> = {};
      if ('name' in input) patch.name = text(input.name, 120);
      if ('description' in input)
        patch.description = text(input.description, 4000);
      if ('specifications' in input)
        patch.specifications = specifications(input.specifications);
      return repository.withOwner(session, slug, async (tx) => {
        if (expected !== tx.product.version)
          throw new AuthError(409, 'PRODUCT_VERSION_CONFLICT');
        const content: ProductContent = {
          ...(tx.draft?.content ?? emptyContent),
          ...patch,
        };
        const id = await tx.append(content);
        await tx.pointDraft(id);
        return {
          version: expected + 1,
          draft: { id, content: contentDto(content) },
        };
      });
    },
    async publish(session: AdminSession, slug: string, value: unknown) {
      const input = body(value, ['version', 'revision_id', 'approved']);
      const expected = version(input.version);
      if (
        input.approved !== true ||
        typeof input.revision_id !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
          input.revision_id,
        )
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      return repository.withOwner(session, slug, async (tx) => {
        if (
          expected !== tx.product.version ||
          !tx.draft ||
          tx.draft?.id !== input.revision_id
        )
          throw new AuthError(409, 'PRODUCT_VERSION_CONFLICT');
        if (!tx.draft.content.name)
          throw new AuthError(409, 'PRODUCT_CONTENT_INCOMPLETE');
        if (tx.product.published_revision_id === tx.draft.id)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await tx.publish(tx.draft.id);
        return { version: expected + 1, published_revision: tx.draft.id };
      });
    },
    async unpublish(session: AdminSession, slug: string, value: unknown) {
      const input = body(value, ['version']);
      const expected = version(input.version);
      return repository.withOwner(session, slug, async (tx) => {
        if (expected !== tx.product.version)
          throw new AuthError(409, 'PRODUCT_VERSION_CONFLICT');
        if (!tx.product.published_revision_id)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await tx.publish(null);
        return { version: expected + 1, published_revision: null };
      });
    },
  };
}
export type CatalogService = Awaited<ReturnType<typeof createCatalogService>>;
