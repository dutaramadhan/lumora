import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { readPlacements, writePlacements } from './visual-placements.js';
import type { prepareImage } from './media.image.js';

type MediaRow = {
  id: string;
  kind: 'PRODUCT' | 'EVIDENCE';
  version: number;
  archived: boolean;
  published: boolean;
  alt: string | null;
  width: number;
  height: number;
};
const fields = 'id,kind,version,archived,published,alt,width,height';
export function createMediaRepository(pool: Pool) {
  async function transaction<T>(
    session: AdminSession,
    owner: boolean,
    work: (client: PoolClient) => Promise<T>,
  ) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT id FROM lumora.products ORDER BY id FOR UPDATE',
      );
      const actor = (
        await client.query<{ role: string }>(
          'SELECT role FROM lumora.users WHERE id=$1 AND is_active FOR SHARE',
          [session.user_id],
        )
      ).rows[0];
      const valid = await client.query(
        'SELECT 1 FROM lumora.admin_sessions WHERE token_hash=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()',
        [session.token_hash, session.user_id],
      );
      if (!actor || !valid.rowCount)
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      if (owner && actor.role !== 'OWNER')
        throw new AuthError(403, 'ACCESS_DENIED');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async function audit(
    client: PoolClient,
    session: AdminSession,
    action: string,
    id: string,
  ) {
    await client.query(
      "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'MEDIA',$4)",
      [randomUUID(), session.user_id, action, id],
    );
  }
  async function get(client: PoolClient, id: string) {
    const row = (
      await client.query<MediaRow>(
        `SELECT ${fields} FROM lumora.media_objects WHERE id=$1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!row) throw new AuthError(404, 'NOT_FOUND');
    return row;
  }
  return {
    placements(session: AdminSession, packageId: string | null) {
      return transaction(session, true, (client) =>
        readPlacements(client, packageId),
      );
    },
    savePlacements(
      session: AdminSession,
      packageId: string | null,
      value: unknown,
    ) {
      return transaction(session, true, async (client) => {
        const result = await writePlacements(client, packageId, value);
        await audit(
          client,
          session,
          packageId ? 'PACKAGE_MEDIA_UPDATED' : 'WEBSITE_CONTENT_UPDATED',
          packageId ?? result.product,
        );
        return result.state;
      });
    },
    async privatePreview(session: AdminSession, id: string) {
      return transaction(session, true, async (client) => {
        const row = (
          await client.query<{ preview: Buffer }>(
            "SELECT preview FROM lumora.media_objects WHERE id=$1 AND kind='PRODUCT' AND NOT archived",
            [id],
          )
        ).rows[0];
        if (!row) throw new AuthError(404, 'NOT_FOUND');
        return row.preview;
      });
    },
    async checkSchema() {
      const result = await pool.query(
        "SELECT to_regclass('lumora.media_objects') IS NOT NULL AND to_regclass('lumora.media_approvals') IS NOT NULL AND to_regclass('lumora.media_placements') IS NOT NULL AND to_regclass('lumora.website_content') IS NOT NULL AS ready",
      );
      if (!result.rows[0]?.ready)
        throw new Error('Media schema migration is required');
    },
    async upload(
      session: AdminSession,
      kind: 'PRODUCT' | 'EVIDENCE',
      image: Awaited<ReturnType<typeof prepareImage>>,
    ) {
      return transaction(session, kind === 'PRODUCT', async (client) => {
        const id = randomUUID();
        const result = await client.query<MediaRow>(
          `INSERT INTO lumora.media_objects(id,kind,original,original_type,sha256,preview,width,height,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${fields}`,
          [
            id,
            kind,
            image.original,
            image.type,
            createHash('sha256').update(image.original).digest('hex'),
            image.preview,
            image.width,
            image.height,
            session.user_id,
          ],
        );
        await audit(client, session, 'MEDIA_UPLOADED', id);
        return result.rows[0]!;
      });
    },
    async list(session: AdminSession) {
      return transaction(
        session,
        false,
        async (client) =>
          (
            await client.query<MediaRow>(
              `SELECT ${fields} FROM lumora.media_objects ORDER BY created_at DESC,id DESC LIMIT 100`,
            )
          ).rows,
      );
    },
    async privateContent(session: AdminSession, id: string) {
      return transaction(session, false, async (client) => {
        await get(client, id);
        return (
          await client.query<{ original: Buffer; original_type: string }>(
            'SELECT original,original_type FROM lumora.media_objects WHERE id=$1',
            [id],
          )
        ).rows[0]!;
      });
    },
    async publicContent(id: string) {
      const result = await pool.query<{ preview: Buffer }>(
        `SELECT preview FROM lumora.media_objects WHERE id=$1 AND kind='PRODUCT' AND NOT archived AND (
          (published AND EXISTS (
            SELECT FROM lumora.products p WHERE p.published_revision_id IS NOT NULL
              AND NOT EXISTS (SELECT FROM lumora.website_content w WHERE w.product_id=p.id)
          )) OR EXISTS (
            SELECT FROM lumora.media_placements placement
            JOIN lumora.products p ON p.id=placement.product_id AND p.published_revision_id IS NOT NULL
            WHERE placement.media_id=media_objects.id AND placement.visible AND (
              placement.package_id IS NULL OR EXISTS (
                SELECT FROM lumora.rental_packages package
                JOIN lumora.rental_package_revisions revision ON revision.id=package.published_id AND revision.purpose='PRODUCTION'
                JOIN lumora.business_config_state state ON state.product_id=p.id
                JOIN lumora.business_config_revisions config ON config.id=state.published_id AND config.purpose='PRODUCTION' AND config.sealed
                WHERE package.id=placement.package_id AND NOT package.archived
              )
            )
          )
        )`,
        [id],
      );
      if (!result.rows[0]) throw new AuthError(404, 'NOT_FOUND');
      return result.rows[0].preview;
    },
    async change(
      session: AdminSession,
      id: string,
      version: number,
      action: 'publish' | 'withdraw' | 'archive',
      alt?: string,
      replaces?: string,
    ) {
      return transaction(session, true, async (client) => {
        const row = await get(client, id);
        if (row.version !== version)
          throw new AuthError(409, 'MEDIA_VERSION_CONFLICT');
        if (action === 'publish') {
          if (row.kind !== 'PRODUCT') throw new AuthError(403, 'ACCESS_DENIED');
          if (row.archived || row.published)
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          if (replaces) {
            const previous = await get(client, replaces);
            if (
              previous.kind !== 'PRODUCT' ||
              !previous.published ||
              previous.archived ||
              replaces === id
            )
              throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
            await client.query(
              'UPDATE lumora.media_objects SET published=false,version=version+1 WHERE id=$1',
              [replaces],
            );
            await audit(client, session, 'MEDIA_REPLACED', replaces);
          }
          const approval = randomUUID();
          await client.query(
            'INSERT INTO lumora.media_approvals(id,media_id,alt,approved_by) VALUES($1,$2,$3,$4)',
            [approval, id, alt, session.user_id],
          );
          await client.query(
            'UPDATE lumora.media_objects SET published=true,alt=$2,approval_id=$3,version=version+1 WHERE id=$1',
            [id, alt, approval],
          );
        } else {
          if (row.archived || (action === 'withdraw' && !row.published))
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          await client.query(
            'UPDATE lumora.media_objects SET published=false,archived=$2,version=version+1 WHERE id=$1',
            [id, action === 'archive'],
          );
        }
        await audit(client, session, `MEDIA_${action.toUpperCase()}`, id);
        return {
          ...row,
          version: version + 1,
          published: action === 'publish',
          archived: action === 'archive',
          alt: action === 'publish' ? alt! : row.alt,
        };
      });
    },
  };
}
