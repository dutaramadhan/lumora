import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { PackageContent } from './rental-package.validation.js';

interface PackageState {
  id: string;
  version: number;
  archived: boolean;
  draft_id: string | null;
  published_id: string | null;
}

export interface PackageRevision extends PackageContent {
  id: string;
}

interface PublicRevision extends PackageRevision {
  package_id: string;
}

// Keep bigint amounts as strings even when aggregating into JSON.
const revisionColumns = `r.id,r.purpose,r.name,r.items,r.description,
  (SELECT COALESCE(jsonb_agg(jsonb_build_object('days',days,'amount',amount::text) ORDER BY days),'[]'::jsonb)
   FROM unnest(r.rate_days,r.rate_amounts) AS rate(days,amount)) AS rates`;

export function createRentalPackageRepository(pool: Pool) {
  return {
    async checkSchema() {
      const { rows } = await pool.query<{ ready: boolean }>(`
        SELECT to_regclass('lumora.rental_packages') IS NOT NULL
          AND to_regclass('lumora.rental_package_revisions') IS NOT NULL
          AND to_regclass('lumora.rental_package_approvals') IS NOT NULL
          AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='lumora'
            AND table_name='rental_package_revisions' AND column_name='description') AS ready`);
      if (!rows[0]?.ready)
        throw new Error('Rental package schema migration is required');
    },
    async list(client: PoolClient, product: string) {
      const { rows } = await client.query<PackageState>(
        'SELECT id,version,archived,draft_id,published_id FROM lumora.rental_packages WHERE product_id=$1 ORDER BY id',
        [product],
      );
      const ids = rows.flatMap((row) => [row.draft_id, row.published_id]);
      const revisions = await client.query<PackageRevision>(
        `SELECT ${revisionColumns} FROM lumora.rental_package_revisions r WHERE r.id=ANY($1::uuid[])`,
        [ids],
      );
      const byId = new Map(
        revisions.rows.map((revision) => [revision.id, revision]),
      );
      return rows.map((row) => ({
        id: row.id,
        version: row.version,
        archived: row.archived,
        draft: byId.get(row.draft_id ?? '') ?? null,
        published: byId.get(row.published_id ?? '') ?? null,
      }));
    },
    async get(client: PoolClient, product: string, id: string) {
      const { rows } = await client.query<PackageState>(
        'SELECT id,version,archived,draft_id,published_id FROM lumora.rental_packages WHERE product_id=$1 AND id=$2',
        [product, id],
      );
      const state = rows[0];
      if (!state) throw new AuthError(404, 'NOT_FOUND');
      return state;
    },
    async revision(client: PoolClient, id: string) {
      const { rows } = await client.query<PackageRevision>(
        `SELECT ${revisionColumns} FROM lumora.rental_package_revisions r WHERE r.id=$1`,
        [id],
      );
      const revision = rows[0];
      if (!revision) throw new AuthError(404, 'NOT_FOUND');
      return revision;
    },
    async create(client: PoolClient, product: string) {
      const id = randomUUID();
      await client.query(
        'INSERT INTO lumora.rental_packages(id,product_id) VALUES($1,$2)',
        [id, product],
      );
      return id;
    },
    async save(
      client: PoolClient,
      id: string,
      actor: string,
      content: PackageContent,
      version: number,
    ) {
      const revision = randomUUID();
      await client.query(
        `INSERT INTO lumora.rental_package_revisions
           (id,package_id,purpose,name,items,rate_days,rate_amounts,created_by,description)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          revision,
          id,
          content.purpose,
          content.name,
          JSON.stringify(content.items),
          content.rates.map(({ days }) => days),
          content.rates.map(({ amount }) => amount),
          actor,
          content.description ?? null,
        ],
      );
      await client.query(
        'UPDATE lumora.rental_packages SET draft_id=$2,version=$3 WHERE id=$1',
        [id, revision, version],
      );
      return { id: revision, ...content };
    },
    async approve(
      client: PoolClient,
      id: string,
      revision: string,
      actor: string,
    ) {
      await client.query(
        `INSERT INTO lumora.rental_package_approvals(package_id,revision_id,approved_by)
         VALUES($1,$2,$3)`,
        [id, revision, actor],
      );
      await client.query(
        'UPDATE lumora.rental_packages SET published_id=$2,version=version+1 WHERE id=$1',
        [id, revision],
      );
    },
    async archive(client: PoolClient, id: string) {
      await client.query(
        'UPDATE lumora.rental_packages SET archived=true,published_id=NULL,version=version+1 WHERE id=$1',
        [id],
      );
    },
    async publicList(
      slug: string,
      configuration: string,
      id: string | null = null,
    ) {
      const { rows } = await pool.query<PublicRevision>(
        `SELECT p.id AS package_id,${revisionColumns}
         FROM lumora.products product
         JOIN lumora.business_config_state config ON config.product_id=product.id
         JOIN lumora.rental_packages p ON p.product_id=product.id
         JOIN lumora.rental_package_revisions r ON r.id=p.published_id AND r.package_id=p.id
         WHERE product.slug=$1 AND product.published_revision_id IS NOT NULL
           AND NOT p.archived AND r.purpose='PRODUCTION'
           AND config.published_id=$2
           AND ($3::uuid IS NULL OR p.id=$3)
         ORDER BY r.name,p.id`,
        [slug, configuration, id],
      );
      return rows;
    },
    // The caller already holds the Product lock that serializes Owner commands.
    async checkoutRevision(client: PoolClient, product: string, id: string) {
      const { rows } = await client.query<PackageRevision>(
        `SELECT ${revisionColumns}
         FROM lumora.rental_packages p
         JOIN lumora.rental_package_revisions r ON r.id=p.published_id AND r.package_id=p.id
         WHERE p.product_id=$1 AND p.id=$2 AND NOT p.archived AND r.purpose='PRODUCTION'`,
        [product, id],
      );
      return rows[0] ?? null;
    },
  };
}
