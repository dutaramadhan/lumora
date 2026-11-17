import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';

type Entry = { id: string; alt: string; visible: boolean };
type Placement = Entry & {
  area: 'PACKAGE' | 'HERO' | 'GALLERY';
  is_cover: boolean;
};
const productSlug = 'standing-rotary-premium';

function text(value: unknown, max: number) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim();
}

function entries(value: unknown, limit: number): Entry[] {
  if (!Array.isArray(value) || value.length > limit)
    throw new AuthError(400, 'INVALID_REQUEST');
  const result = value.map((item: unknown) => {
    const row = object(item, ['id', 'alt', 'visible']);
    const alt = text(row.alt, 300);
    if (!alt || typeof row.visible !== 'boolean')
      throw new AuthError(400, 'INVALID_REQUEST');
    return { id: uuid(row.id).toLowerCase(), alt, visible: row.visible };
  });
  if (new Set(result.map(({ id }) => id)).size !== result.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  return result;
}

async function scope(client: PoolClient, packageId: string | null) {
  const product = (
    await client.query<{ id: string }>(
      'SELECT id FROM lumora.products WHERE slug=$1',
      [productSlug],
    )
  ).rows[0];
  if (!product) throw new AuthError(404, 'NOT_FOUND');
  if (!packageId) return { product: product.id, packageVersion: null };
  const pack = (
    await client.query<{ media_version: number }>(
      'SELECT media_version FROM lumora.rental_packages WHERE id=$1 AND product_id=$2 AND NOT archived',
      [packageId, product.id],
    )
  ).rows[0];
  if (!pack) throw new AuthError(404, 'NOT_FOUND');
  return { product: product.id, packageVersion: pack.media_version };
}

const copyColumns = 'version,hero_title,hero_subtitle,hero_cta';
type Copy = {
  version: number;
  hero_title: string;
  hero_subtitle: string;
  hero_cta: string;
};
const initialCopy: Copy = {
  version: 0,
  hero_title: '',
  hero_subtitle: '',
  hero_cta: '',
};

async function copy(client: PoolClient, product: string) {
  return (
    await client.query<Copy>(
      `SELECT ${copyColumns} FROM lumora.website_content WHERE product_id=$1`,
      [product],
    )
  ).rows[0];
}

export async function readPlacements(
  client: PoolClient,
  packageId: string | null,
) {
  const { product, packageVersion } = await scope(client, packageId);
  const content = packageId ? undefined : await copy(client, product);
  const rows = (
    await client.query<Placement>(
      `SELECT p.media_id AS id,p.area,p.alt,p.visible,p.is_cover FROM lumora.media_placements p
     JOIN lumora.media_objects m ON m.id=p.media_id AND m.kind='PRODUCT' AND NOT m.archived
     WHERE p.product_id=$1 AND p.package_id IS NOT DISTINCT FROM $2 ORDER BY p.position`,
      [product, packageId],
    )
  ).rows;
  if (!packageId && !content) {
    const legacy = await client.query<Entry>(
      "SELECT id,alt,true AS visible FROM lumora.media_objects WHERE kind='PRODUCT' AND published AND NOT archived ORDER BY created_at,id",
    );
    rows.push(
      ...legacy.rows.map((entry): Placement => ({
        ...entry,
        area: 'GALLERY',
        is_cover: false,
      })),
    );
    if (legacy.rows[0])
      rows.push({ ...legacy.rows[0], area: 'HERO', is_cover: false });
  }
  const available = (
    await client.query<{ id: string; alt: string | null }>(
      `SELECT m.id,coalesce(m.alt, refs.alt) AS alt FROM lumora.media_objects m
     LEFT JOIN LATERAL (SELECT p.alt FROM lumora.media_placements p
       LEFT JOIN lumora.rental_packages r ON p.package_id=r.id AND NOT r.archived
       WHERE p.media_id=m.id AND p.product_id=$1 AND (p.package_id IS NULL OR r.id IS NOT NULL) ORDER BY p.position,p.package_id LIMIT 1) refs ON true
     WHERE m.kind='PRODUCT' AND NOT m.archived AND (m.published OR refs.alt IS NOT NULL)
     ORDER BY m.created_at DESC,m.id`,
      [product],
    )
  ).rows;
  return {
    ...(content ?? initialCopy),
    version: packageVersion ?? content?.version ?? 0,
    rows,
    available,
  };
}

export async function writePlacements(
  client: PoolClient,
  packageId: string | null,
  value: unknown,
) {
  const { product, packageVersion } = await scope(client, packageId);
  const input = object(
    value,
    packageId
      ? ['version', 'images', 'cover']
      : [
          'version',
          'hero',
          'gallery',
          'hero_title',
          'hero_subtitle',
          'hero_cta',
        ],
  );
  const current = packageId
    ? packageVersion
    : ((await copy(client, product))?.version ?? 0);
  if (input.version !== current)
    throw new AuthError(409, 'MEDIA_VERSION_CONFLICT');
  const hero = packageId ? [] : entries(input.hero, 1);
  const gallery = packageId ? [] : entries(input.gallery, 100);
  const images = packageId ? entries(input.images, 24) : [];
  const cover =
    packageId && input.cover !== null ? uuid(input.cover).toLowerCase() : null;
  if (cover && !images.some(({ id }) => id === cover))
    throw new AuthError(400, 'INVALID_REQUEST');
  const ids = [
    ...new Set([...hero, ...gallery, ...images].map(({ id }) => id)),
  ];
  const allowed = await client.query(
    "SELECT id FROM lumora.media_objects WHERE id=ANY($1::uuid[]) AND kind='PRODUCT' AND NOT archived",
    [ids],
  );
  if (allowed.rowCount !== ids.length)
    throw new AuthError(400, 'INVALID_REQUEST');
  if (packageId) {
    await client.query(
      'UPDATE lumora.rental_packages SET media_version=media_version+1 WHERE id=$1',
      [packageId],
    );
  } else {
    await client.query(
      `INSERT INTO lumora.website_content(product_id,version,hero_title,hero_subtitle,hero_cta)
       VALUES($1,1,$2,$3,$4) ON CONFLICT(product_id) DO UPDATE
       SET version=lumora.website_content.version+1,hero_title=excluded.hero_title,
         hero_subtitle=excluded.hero_subtitle,hero_cta=excluded.hero_cta`,
      [
        product,
        text(input.hero_title, 160),
        text(input.hero_subtitle, 400),
        text(input.hero_cta, 60),
      ],
    );
  }
  await client.query(
    'DELETE FROM lumora.media_placements WHERE product_id=$1 AND package_id IS NOT DISTINCT FROM $2',
    [product, packageId],
  );
  for (const [area, list] of [
    ['HERO', hero],
    ['GALLERY', gallery],
    ['PACKAGE', images],
  ] as const)
    await client.query(
      `INSERT INTO lumora.media_placements(product_id,package_id,area,media_id,position,alt,visible,is_cover)
       SELECT $1,$2,$3,id,(ordinality-1)::int,alt,visible,coalesce(id=$7,false)
       FROM unnest($4::uuid[],$5::text[],$6::boolean[]) WITH ORDINALITY AS entries(id,alt,visible,ordinality)`,
      [
        product,
        packageId,
        area,
        list.map((e) => e.id),
        list.map((e) => e.alt),
        list.map((e) => e.visible),
        cover,
      ],
    );
  return { product, state: await readPlacements(client, packageId) };
}

type PublicPlacement = {
  url: string;
  alt: string;
  width: number;
  height: number;
  area: Placement['area'];
  is_cover: boolean;
};
const publicColumns = `'/api/media/' || m.id AS url,p.alt,m.width,m.height,p.area,p.is_cover`;

export async function publicWebsite(pool: Pool, product: string) {
  const { rows } = await pool.query<Copy & { photos: PublicPlacement[] }>(
    `SELECT w.version,w.hero_title,w.hero_subtitle,w.hero_cta,
       coalesce(jsonb_agg(to_jsonb(images) ORDER BY images.position) FILTER (WHERE images.url IS NOT NULL),'[]') AS photos
     FROM lumora.website_content w LEFT JOIN LATERAL (
       SELECT ${publicColumns},p.position FROM lumora.media_placements p
       JOIN lumora.media_objects m ON m.id=p.media_id AND m.kind='PRODUCT' AND NOT m.archived
       WHERE p.product_id=w.product_id AND p.package_id IS NULL AND p.visible
     ) images ON true WHERE w.product_id=$1 GROUP BY w.product_id`,
    [product],
  );
  return rows[0];
}

export async function publicPackageImages(pool: Pool, ids: string[]) {
  const { rows } = await pool.query<PublicPlacement & { package_id: string }>(
    `SELECT p.package_id,${publicColumns} FROM lumora.media_placements p
     JOIN lumora.media_objects m ON m.id=p.media_id AND m.kind='PRODUCT' AND NOT m.archived
     WHERE p.package_id=ANY($1::uuid[]) AND p.area='PACKAGE' AND p.visible ORDER BY p.position`,
    [ids],
  );
  return rows;
}
