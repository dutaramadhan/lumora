import type { Pool } from 'pg';
import { publicPackageImages } from '../media/visual-placements.js';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createBusinessConfigRepository,
  type PolicyRevision,
} from './business-config.repository.js';
import {
  missingPolicy,
  object,
  uuid,
  version,
} from './business-config.validation.js';
import { quote } from './business-quote.js';
import {
  createRentalPackageRepository,
  type PackageRevision,
} from './rental-package.repository.js';
import { missingPackage, packageContent } from './rental-package.validation.js';

export function packageQuote(
  policy: PolicyRevision | null,
  packageId: string,
  revision: PackageRevision,
  input: unknown,
) {
  if (policy?.purpose !== revision.purpose || missingPolicy(policy).length)
    throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
  return {
    ...quote(
      { ...policy, rates: revision.rates },
      policy.id,
      input,
      false,
      revision.description != null,
    ),
    schema_version: 2 as const,
    package: {
      id: packageId,
      revision_id: revision.id,
      name: revision.name,
      items: revision.items,
      ...(revision.description == null
        ? {}
        : { description: revision.description }),
    },
  };
}

export async function createRentalPackageService(pool: Pool) {
  const repository = createRentalPackageRepository(pool);
  const settings = createBusinessConfigRepository(pool);
  await repository.checkSchema();

  return {
    list(session: AdminSession) {
      return settings.withOwner(session, async (tx) => ({
        packages: (await repository.list(tx.client, tx.state.product_id)).map(
          (item) => ({
            ...item,
            draft_missing: item.draft ? missingPackage(item.draft) : [],
          }),
        ),
      }));
    },
    create(session: AdminSession, value: unknown) {
      const input = object(value, ['package']);
      const content = packageContent(input.package);
      return settings.withOwner(session, async (tx) => {
        const id = await repository.create(tx.client, tx.state.product_id);
        const draft = await repository.save(
          tx.client,
          id,
          session.user_id,
          content,
          1,
        );
        await tx.audit('RENTAL_PACKAGE_DRAFT_CREATED', id, 'RENTAL_PACKAGE');
        return {
          id,
          version: 1,
          draft,
          draft_missing: missingPackage(content),
        };
      });
    },
    update(session: AdminSession, packageId: string, value: unknown) {
      const id = uuid(packageId);
      const input = object(value, ['version', 'package']);
      const expected = version(input.version);
      const content = packageContent(input.package);
      return settings.withOwner(session, async (tx) => {
        const state = await repository.get(tx.client, tx.state.product_id, id);
        if (state.version !== expected)
          throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
        if (state.archived)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        const draft = await repository.save(
          tx.client,
          id,
          session.user_id,
          content,
          expected + 1,
        );
        await tx.audit('RENTAL_PACKAGE_DRAFT_UPDATED', id, 'RENTAL_PACKAGE');
        return {
          id,
          version: expected + 1,
          draft,
          draft_missing: missingPackage(content),
        };
      });
    },
    approve(session: AdminSession, packageId: string, value: unknown) {
      const id = uuid(packageId);
      const input = object(value, ['version', 'revision_id', 'approved']);
      const expected = version(input.version);
      const revision = uuid(input.revision_id).toLowerCase();
      if (input.approved !== true) throw new AuthError(400, 'INVALID_REQUEST');
      return settings.withOwner(session, async (tx) => {
        const state = await repository.get(tx.client, tx.state.product_id, id);
        if (state.version !== expected || state.draft_id !== revision)
          throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
        if (state.archived || state.published_id === revision)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        const published = await repository.revision(tx.client, revision);
        if (missingPackage(published).length)
          throw new AuthError(409, 'PACKAGE_INCOMPLETE');
        await repository.approve(tx.client, id, revision, session.user_id);
        await tx.audit('RENTAL_PACKAGE_APPROVED', id, 'RENTAL_PACKAGE');
        return { id, version: expected + 1, published };
      });
    },
    archive(session: AdminSession, packageId: string, value: unknown) {
      const id = uuid(packageId);
      const expected = version(object(value, ['version']).version);
      return settings.withOwner(session, async (tx) => {
        const state = await repository.get(tx.client, tx.state.product_id, id);
        if (state.version !== expected)
          throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
        if (state.archived)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await repository.archive(tx.client, id);
        await tx.audit('RENTAL_PACKAGE_ARCHIVED', id, 'RENTAL_PACKAGE');
        return { id, version: expected + 1, archived: true };
      });
    },
    preview(session: AdminSession, packageId: string, value: unknown) {
      const id = uuid(packageId);
      return settings.withOwner(session, async (tx) => {
        const state = await repository.get(tx.client, tx.state.product_id, id);
        if (!state.published_id) throw new AuthError(404, 'NOT_FOUND');
        const revision = await repository.revision(
          tx.client,
          state.published_id,
        );
        return {
          snapshot: packageQuote(tx.published, id, revision, value),
          synthetic: revision.purpose === 'SYNTHETIC',
        };
      });
    },
    async publicList(slug: string) {
      // Existing product visibility and business policy remain authoritative.
      const policy = await settings.published(slug);
      if (policy?.purpose !== 'PRODUCTION' || missingPolicy(policy).length)
        return { packages: [] };
      const packages = await repository.publicList(slug, policy.id);
      const images = await publicPackageImages(
        pool,
        packages.map(({ package_id }) => package_id),
      );
      const byPackage = new Map<string, typeof images>();
      for (const image of images) {
        const found = byPackage.get(image.package_id);
        if (found) found.push(image);
        else byPackage.set(image.package_id, [image]);
      }
      const photo = ({ url, alt, width, height }: (typeof images)[number]) => ({
        url,
        alt,
        width,
        height,
      });
      return {
        packages: packages
          .map(({ package_id, id, name, items, rates, description }) => ({
            id: package_id,
            revision_id: id,
            name,
            items,
            ...(byPackage.has(package_id)
              ? (() => {
                  const photos = byPackage.get(package_id)!;
                  return {
                    photos: photos.map(photo),
                    cover: photo(
                      photos.find(({ is_cover }) => is_cover) ?? photos[0]!,
                    ),
                  };
                })()
              : {}),
            ...(description == null ? {} : { description }),
            rates:
              description != null
                ? rates
                : rates.filter(
                    ({ days }) =>
                      (policy.min_days === null || days >= policy.min_days) &&
                      (policy.max_days === null || days <= policy.max_days),
                  ),
          }))
          .filter(({ rates }) => rates.length > 0),
      };
    },
    async publicQuote(slug: string, packageId: string, value: unknown) {
      const id = uuid(packageId).toLowerCase();
      const input = object(value, ['revision_id', 'quote']);
      const expected = uuid(input.revision_id).toLowerCase();
      const policy = await settings.published(slug);
      if (policy?.purpose !== 'PRODUCTION' || missingPolicy(policy).length)
        throw new AuthError(404, 'NOT_FOUND');
      const [revision] = await repository.publicList(slug, policy.id, id);
      if (!revision) throw new AuthError(404, 'NOT_FOUND');
      if (revision.id !== expected)
        throw new AuthError(409, 'PACKAGE_VERSION_CONFLICT');
      return { snapshot: packageQuote(policy, id, revision, input.quote) };
    },
  };
}

export type RentalPackageService = Awaited<
  ReturnType<typeof createRentalPackageService>
>;
