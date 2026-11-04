import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import type {
  ProductRow,
  ContentRevision,
  ProductContent,
} from './catalog.types.js';

export function createCatalogRepository(pool: Pool) {
  async function revision(
    client: Pool | PoolClient,
    id: string | null,
  ): Promise<ContentRevision | null> {
    if (!id) return null;
    return (
      (
        await client.query<ContentRevision>(
          'SELECT id,content FROM lumora.product_content_revisions WHERE id=$1',
          [id],
        )
      ).rows[0] ?? null
    );
  }
  async function units(client: PoolClient, id: string) {
    return (
      await client.query<{
        id: string;
        code: string;
        condition: 'GOOD' | 'MINOR_DAMAGE' | 'DAMAGED' | null;
        is_active: boolean;
      }>(
        'SELECT id,code,condition,is_active FROM lumora.inventory_units WHERE product_id=$1 ORDER BY code',
        [id],
      )
    ).rows;
  }
  return {
    async checkSchema() {
      const result = await pool.query<{ ready: boolean }>(
        `SELECT to_regclass('lumora.products') IS NOT NULL AND to_regclass('lumora.product_content_revisions') IS NOT NULL AND to_regclass('lumora.product_publications') IS NOT NULL AND to_regclass('lumora.inventory_units') IS NOT NULL AS ready`,
      );
      if (!result.rows[0]?.ready)
        throw new Error('Catalog schema migration is required');
    },
    async publicProduct(slug: string) {
      return (
        await pool.query<
          ProductRow & { content: ProductContent; revision_id: string }
        >(
          `SELECT p.id,p.slug,p.version,r.id AS revision_id,r.content FROM lumora.products p
        JOIN lumora.product_publications a ON a.product_id=p.id AND a.revision_id=p.published_revision_id
        JOIN lumora.product_content_revisions r ON r.product_id=a.product_id AND r.id=a.revision_id WHERE p.slug=$1`,
          [slug],
        )
      ).rows[0];
    },
    async publicPhotos() {
      return (
        await pool.query<{
          id: string;
          alt: string;
          width: number;
          height: number;
        }>(
          "SELECT id,alt,width,height FROM lumora.media_objects WHERE kind='PRODUCT' AND published AND NOT archived ORDER BY created_at,id",
        )
      ).rows.map((row) => ({
        url: `/api/media/${row.id}`,
        alt: row.alt,
        width: row.width,
        height: row.height,
      }));
    },
    async withOwner<T>(
      session: AdminSession,
      slug: string,
      work: (tx: {
        product: ProductRow;
        draft: ContentRevision | null;
        published: ContentRevision | null;
        units: Awaited<ReturnType<typeof units>>;
        append: (content: ProductContent) => Promise<string>;
        pointDraft: (id: string) => Promise<void>;
        publish: (id: string | null) => Promise<void>;
      }) => Promise<T>,
    ) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Product first, matching the shared allocation/settings lock protocol.
        const product = (
          await client.query<ProductRow>(
            'SELECT id,slug,version,draft_revision_id,published_revision_id FROM lumora.products WHERE slug=$1 FOR UPDATE',
            [slug],
          )
        ).rows[0];
        const actor = (
          await client.query<{ role: string }>(
            'SELECT role FROM lumora.users WHERE id=$1 AND is_active FOR SHARE',
            [session.user_id],
          )
        ).rows[0];
        // A fresh statement after acquiring the user lock also observes session
        // revocation committed while we were waiting for that lock.
        const valid = await client.query(
          'SELECT 1 FROM lumora.admin_sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()',
          [session.user_id, session.token_hash],
        );
        if (!actor || !valid.rowCount)
          throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
        if (actor.role !== 'OWNER') throw new AuthError(403, 'ACCESS_DENIED');
        if (!product) throw new AuthError(404, 'NOT_FOUND');
        const audit = async (action: string, target: string, type: string) =>
          client.query(
            'INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,$4,$5)',
            [randomUUID(), session.user_id, action, type, target],
          );
        const result = await work({
          product,
          draft: await revision(client, product.draft_revision_id),
          published: await revision(client, product.published_revision_id),
          units: await units(client, product.id),
          async append(content) {
            const id = randomUUID();
            await client.query(
              'INSERT INTO lumora.product_content_revisions(id,product_id,content,created_by) VALUES($1,$2,$3,$4)',
              [id, product.id, content, session.user_id],
            );
            await audit('PRODUCT_DRAFT_UPDATED', id, 'PRODUCT_REVISION');
            return id;
          },
          async pointDraft(id) {
            await client.query(
              'UPDATE lumora.products SET draft_revision_id=$2,version=version+1 WHERE id=$1',
              [product.id, id],
            );
          },
          async publish(id) {
            if (id)
              await client.query(
                'INSERT INTO lumora.product_publications(product_id,revision_id,approved_by) VALUES($1,$2,$3) ON CONFLICT(revision_id) DO NOTHING',
                [product.id, id, session.user_id],
              );
            await client.query(
              'UPDATE lumora.products SET published_revision_id=$2,version=version+1 WHERE id=$1',
              [product.id, id],
            );
            await audit(
              id ? 'PRODUCT_PUBLISHED' : 'PRODUCT_UNPUBLISHED',
              id ?? product.id,
              id ? 'PRODUCT_REVISION' : 'PRODUCT',
            );
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
