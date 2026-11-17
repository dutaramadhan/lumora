import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';

export function createAvailabilityRepository(pool: Pool) {
  return {
    async checkSchema() {
      const result = await pool.query(`SELECT
        to_regclass('lumora.reservations') IS NOT NULL AND
        to_regclass('lumora.reservation_units') IS NOT NULL AND
        to_regclass('lumora.maintenance_blocks') IS NOT NULL AS ready`);
      if (!result.rows[0]?.ready)
        throw new Error('Reservation schema migration is required');
    },
    async product() {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM lumora.products WHERE slug='standing-rotary-premium'",
      );
      if (!result.rows[0]) throw new AuthError(404, 'NOT_FOUND');
      return result.rows[0].id;
    },
    // Called only after the common Product lock, so publication/config withdrawal
    // cannot race a count evaluated against withdrawn settings.
    async requirePublished(client: PoolClient, product: string) {
      const result = await client.query<{
        published_revision_id: string | null;
        config_id: string | null;
      }>(
        `SELECT p.published_revision_id,r.id AS config_id FROM lumora.products p
        LEFT JOIN lumora.business_config_state s ON s.product_id=p.id
        LEFT JOIN lumora.business_config_approvals a ON a.product_id=p.id AND a.revision_id=s.published_id
        LEFT JOIN lumora.business_config_revisions r ON r.id=a.revision_id AND r.sealed AND r.purpose='PRODUCTION'
        WHERE p.id=$1`,
        [product],
      );
      const row = result.rows[0];
      if (!row?.published_revision_id) throw new AuthError(404, 'NOT_FOUND');
      if (!row.config_id)
        throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
    },
  };
}
