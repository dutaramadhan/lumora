import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { prepareImage } from './media.image.js';
import { createMediaRepository } from './media.repository.js';
function uuid(value: string) {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      value,
    )
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value;
}
export async function createMediaService(pool: Pool) {
  const repository = createMediaRepository(pool);
  await repository.checkSchema();
  return {
    list: repository.list,
    placements: (session: AdminSession, packageId?: string) =>
      repository.placements(session, packageId ? uuid(packageId) : null),
    savePlacements: (
      session: AdminSession,
      value: unknown,
      packageId?: string,
    ) =>
      repository.savePlacements(
        session,
        packageId ? uuid(packageId) : null,
        value,
      ),
    privatePreview: (session: AdminSession, id: string) =>
      repository.privatePreview(session, uuid(id)),
    async upload(
      session: AdminSession,
      kind: 'PRODUCT' | 'EVIDENCE',
      input: unknown,
      type: string,
    ) {
      if (kind === 'PRODUCT' && session.role !== 'OWNER')
        throw new AuthError(403, 'ACCESS_DENIED');
      const image = await prepareImage(input, type);
      return repository.upload(session, kind, image);
    },
    privateContent: (session: AdminSession, id: string) =>
      repository.privateContent(session, uuid(id)),
    publicContent: (id: string) => repository.publicContent(uuid(id)),
    async change(
      session: AdminSession,
      id: string,
      action: 'publish' | 'withdraw' | 'archive',
      value: unknown,
    ) {
      uuid(id);
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new AuthError(400, 'INVALID_REQUEST');
      const input = value as Record<string, unknown>;
      const allowed =
        action === 'publish'
          ? ['version', 'approved', 'alt', 'replaces_id']
          : ['version'];
      if (
        Object.keys(input).some((key) => !allowed.includes(key)) ||
        !Number.isSafeInteger(input.version) ||
        Number(input.version) < 1 ||
        Number(input.version) >= 2147483647
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      let alt: string | undefined, replaces: string | undefined;
      if (action === 'publish') {
        if (
          input.approved !== true ||
          typeof input.alt !== 'string' ||
          !input.alt.trim() ||
          input.alt.length > 300 ||
          input.alt.includes('\0')
        )
          throw new AuthError(400, 'INVALID_REQUEST');
        alt = input.alt.trim();
        if (input.replaces_id !== undefined) {
          if (typeof input.replaces_id !== 'string')
            throw new AuthError(400, 'INVALID_REQUEST');
          replaces = uuid(input.replaces_id);
        }
      }
      return repository.change(
        session,
        id,
        input.version as number,
        action,
        alt,
        replaces,
      );
    },
  };
}
export type MediaService = Awaited<ReturnType<typeof createMediaService>>;
