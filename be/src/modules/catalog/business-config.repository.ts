import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import type { BusinessPolicy } from './business-config.validation.js';
import type { quote } from './business-quote.js';
export interface PolicyRevision extends BusinessPolicy {
  id: string;
}
interface State {
  product_id: string;
  version: number;
  draft_id: string | null;
  published_id: string | null;
}
export function createBusinessConfigRepository(pool: Pool) {
  async function load(
    client: Pool | PoolClient,
    id: string | null,
  ): Promise<PolicyRevision | null> {
    if (!id) return null;
    const revision = (
      await client.query<Omit<PolicyRevision, 'rates' | 'regions'>>(
        'SELECT id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms FROM lumora.business_config_revisions WHERE id=$1 AND sealed',
        [id],
      )
    ).rows[0];
    if (!revision) return null;
    const rates = (
      await client.query<BusinessPolicy['rates'][number]>(
        'SELECT days,amount FROM lumora.business_config_rates WHERE revision_id=$1 ORDER BY days',
        [id],
      )
    ).rows;
    const regions = (
      await client.query<BusinessPolicy['regions'][number]>(
        'SELECT code,label,fee FROM lumora.business_config_regions WHERE revision_id=$1 ORDER BY code',
        [id],
      )
    ).rows;
    return { ...revision, rates, regions };
  }
  return {
    // Checkout already holds Product; load the current approved revision using
    // that same client rather than an unlocked publicPolicy read.
    async checkoutPolicy(client: PoolClient, product: string) {
      const row = (
        await client.query<{
          published_revision_id: string | null;
          published_id: string | null;
        }>(
          'SELECT p.published_revision_id,s.published_id FROM lumora.products p JOIN lumora.business_config_state s ON s.product_id=p.id LEFT JOIN lumora.business_config_approvals a ON a.product_id=p.id AND a.revision_id=s.published_id WHERE p.id=$1 AND (s.published_id IS NULL OR a.revision_id IS NOT NULL)',
          [product],
        )
      ).rows[0];
      if (!row?.published_revision_id) throw new AuthError(404, 'NOT_FOUND');
      return load(client, row.published_id);
    },
    async checkSchema() {
      const result = await pool.query(
        "SELECT to_regclass('lumora.business_config_state') IS NOT NULL AND to_regclass('lumora.business_config_revisions') IS NOT NULL AND to_regclass('lumora.business_config_rates') IS NOT NULL AND to_regclass('lumora.business_config_regions') IS NOT NULL AND to_regclass('lumora.business_config_approvals') IS NOT NULL AND to_regclass('lumora.quote_adjustment_authorizations') IS NOT NULL AS ready",
      );
      if (!result.rows[0]?.ready)
        throw new Error('Business configuration schema migration is required');
    },
    async published(slug: string) {
      const product = (
        await pool.query<{
          published_id: string | null;
          published_revision_id: string | null;
        }>(
          `SELECT s.published_id,p.published_revision_id FROM lumora.products p JOIN lumora.business_config_state s ON s.product_id=p.id WHERE p.slug=$1`,
          [slug],
        )
      ).rows[0];
      if (!product || !product.published_revision_id)
        throw new AuthError(404, 'NOT_FOUND');
      return load(pool, product.published_id);
    },
    async withOwner<T>(
      session: AdminSession,
      work: (tx: {
        client: PoolClient;
        audit: (action: string, id: string, type?: string) => Promise<unknown>;
        state: State;
        draft: PolicyRevision | null;
        published: PolicyRevision | null;
        save: (value: BusinessPolicy) => Promise<string>;
        approve: (id: string) => Promise<void>;
        withdraw: () => Promise<void>;
        authorize: (
          snapshot: ReturnType<typeof quote>,
          reason: string,
        ) => Promise<string>;
      }) => Promise<T>,
    ) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const product = (
          await client.query<{ id: string }>(
            'SELECT id FROM lumora.products ORDER BY id FOR UPDATE',
          )
        ).rows[0];
        if (!product)
          throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
        const actor = (
          await client.query<{ role: string }>(
            'SELECT role FROM lumora.users WHERE id=$1 AND is_active FOR SHARE',
            [session.user_id],
          )
        ).rows[0];
        const valid = await client.query(
          'SELECT 1 FROM lumora.admin_sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()',
          [session.user_id, session.token_hash],
        );
        if (!actor || !valid.rowCount)
          throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
        if (actor.role !== 'OWNER') throw new AuthError(403, 'ACCESS_DENIED');
        const state = (
          await client.query<State>(
            'SELECT product_id,version,draft_id,published_id FROM lumora.business_config_state WHERE product_id=$1',
            [product.id],
          )
        ).rows[0];
        if (!state) throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
        const audit = (action: string, id: string, type = 'BUSINESS_CONFIG') =>
          client.query(
            'INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,$4,$5)',
            [randomUUID(), session.user_id, action, type, id],
          );
        const result = await work({
          client,
          audit,
          state,
          draft: await load(client, state.draft_id),
          published: await load(client, state.published_id),
          async save(value) {
            const id = randomUUID();
            await client.query(
              'INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
              [
                id,
                product.id,
                value.purpose,
                value.min_days,
                value.max_days,
                value.dp_percent,
                value.deposit_per_unit,
                value.pickup_enabled,
                value.terms,
                session.user_id,
              ],
            );
            await client.query(
              'INSERT INTO lumora.business_config_rates(revision_id,days,amount) SELECT $1,days,amount FROM unnest($2::integer[],$3::bigint[]) AS r(days,amount)',
              [
                id,
                value.rates.map((row) => row.days),
                value.rates.map((row) => row.amount),
              ],
            );
            await client.query(
              'INSERT INTO lumora.business_config_regions(revision_id,code,label,fee) SELECT $1,code,label,fee FROM unnest($2::text[],$3::text[],$4::bigint[]) AS r(code,label,fee)',
              [
                id,
                value.regions.map((row) => row.code),
                value.regions.map((row) => row.label),
                value.regions.map((row) => row.fee),
              ],
            );
            await client.query(
              'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
              [id],
            );
            await client.query(
              'UPDATE lumora.business_config_state SET draft_id=$2,version=version+1 WHERE product_id=$1',
              [product.id, id],
            );
            await audit('BUSINESS_CONFIG_DRAFT_UPDATED', id);
            return id;
          },
          async approve(id) {
            await client.query(
              'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3) ON CONFLICT(revision_id) DO NOTHING',
              [id, product.id, session.user_id],
            );
            await client.query(
              'UPDATE lumora.business_config_state SET published_id=$2,version=version+1 WHERE product_id=$1',
              [product.id, id],
            );
            await audit('BUSINESS_CONFIG_APPROVED', id);
          },
          async withdraw() {
            await client.query(
              'UPDATE lumora.business_config_state SET published_id=NULL,version=version+1 WHERE product_id=$1',
              [product.id],
            );
            await audit('BUSINESS_CONFIG_WITHDRAWN', state.published_id!);
          },
          async authorize(snapshot, reason) {
            const id = randomUUID();
            await client.query(
              'INSERT INTO lumora.quote_adjustment_authorizations(id,revision_id,amount,reason,snapshot,authorized_by) VALUES($1,$2,$3,$4,$5,$6)',
              [
                id,
                snapshot.configuration_version,
                snapshot.adjustment,
                reason.trim(),
                snapshot,
                session.user_id,
              ],
            );
            await audit(
              'QUOTE_ADJUSTMENT_AUTHORIZED',
              id,
              'QUOTE_AUTHORIZATION',
            );
            return id;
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
