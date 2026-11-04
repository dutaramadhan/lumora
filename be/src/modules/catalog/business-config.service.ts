import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createBusinessConfigRepository,
  type PolicyRevision,
} from './business-config.repository.js';
import {
  missingPolicy,
  object,
  policy,
  uuid,
  version,
} from './business-config.validation.js';
import { quote } from './business-quote.js';
function ready(revision: PolicyRevision | null) {
  return (
    !!revision &&
    revision.purpose === 'PRODUCTION' &&
    missingPolicy(revision).length === 0
  );
}
export function configurationReadiness(revision: PolicyRevision | null) {
  return {
    commercial_ready: ready(revision),
    checkout_ready: false,
    blocking_reasons: [
      ...(!ready(revision)
        ? ['APPROVED_PRODUCTION_CONFIGURATION_REQUIRED']
        : []),
      'BOOKING_PAYMENT_AND_OPERATIONAL_GATES_REQUIRED',
    ],
  };
}
export async function createBusinessConfigService(pool: Pool) {
  const repository = createBusinessConfigRepository(pool);
  await repository.checkSchema();
  return {
    async get(session: AdminSession) {
      return repository.withOwner(session, async (tx) => ({
        version: tx.state.version,
        draft: tx.draft,
        published: tx.published,
        draft_missing: tx.draft
          ? missingPolicy(tx.draft)
          : ['CONFIGURATION_REQUIRED'],
        readiness: configurationReadiness(tx.published),
      }));
    },
    async update(session: AdminSession, value: unknown) {
      const input = object(value, ['version', 'configuration']);
      const expected = version(input.version);
      const configuration = policy(input.configuration);
      return repository.withOwner(session, async (tx) => {
        if (tx.state.version !== expected)
          throw new AuthError(409, 'CONFIGURATION_VERSION_CONFLICT');
        const id = await tx.save(configuration);
        return {
          version: expected + 1,
          draft: { id, ...configuration },
          draft_missing: missingPolicy(configuration),
        };
      });
    },
    async approve(session: AdminSession, value: unknown) {
      const input = object(value, ['version', 'revision_id', 'approved']);
      const expected = version(input.version),
        id = uuid(input.revision_id);
      if (input.approved !== true) throw new AuthError(400, 'INVALID_REQUEST');
      return repository.withOwner(session, async (tx) => {
        if (tx.state.version !== expected || !tx.draft || tx.draft.id !== id)
          throw new AuthError(409, 'CONFIGURATION_VERSION_CONFLICT');
        if (missingPolicy(tx.draft).length)
          throw new AuthError(409, 'CONFIGURATION_INCOMPLETE');
        if (tx.state.published_id === id)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await tx.approve(id);
        return {
          version: expected + 1,
          published_revision: id,
          readiness: configurationReadiness(tx.draft),
        };
      });
    },
    async withdraw(session: AdminSession, value: unknown) {
      const input = object(value, ['version']);
      const expected = version(input.version);
      return repository.withOwner(session, async (tx) => {
        if (tx.state.version !== expected)
          throw new AuthError(409, 'CONFIGURATION_VERSION_CONFLICT');
        if (!tx.state.published_id)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await tx.withdraw();
        return {
          version: expected + 1,
          readiness: configurationReadiness(null),
        };
      });
    },
    async publicPolicy(slug: string) {
      const current = await repository.published(slug);
      return ready(current) ? current : null;
    },
    async publicQuote(slug: string, value: unknown) {
      const current = await repository.published(slug);
      if (!ready(current) || !current)
        throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
      return {
        snapshot: quote(current, current.id, value),
        readiness: configurationReadiness(current),
      };
    },
    async preview(session: AdminSession, value: unknown) {
      const input = object(value, ['revision_id', 'quote']);
      const id = uuid(input.revision_id);
      return repository.withOwner(session, async (tx) => {
        if (!tx.published || tx.published.id !== id)
          throw new AuthError(409, 'CONFIGURATION_VERSION_CONFLICT');
        if (missingPolicy(tx.published).length)
          throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
        const snapshot = quote(tx.published, id, input.quote, true);
        let authorization: string | null = null;
        if (snapshot.adjustment !== '0')
          authorization = await tx.authorize(
            snapshot,
            (input.quote as { adjustment_reason: string }).adjustment_reason,
          );
        return {
          snapshot,
          adjustment_authorization: authorization,
          synthetic: tx.published.purpose === 'SYNTHETIC',
          readiness: configurationReadiness(tx.published),
        };
      });
    },
  };
}
export type BusinessConfigService = Awaited<
  ReturnType<typeof createBusinessConfigService>
>;
