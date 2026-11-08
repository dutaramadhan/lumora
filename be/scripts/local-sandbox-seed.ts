import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { hash } from 'argon2';
import { createCatalogService } from '../src/modules/catalog/catalog.service.js';
import { createBusinessConfigService } from '../src/modules/catalog/business-config.service.js';
import { digestSession } from '../src/modules/auth/auth.service.js';
import { assertSandboxDatabase } from '../src/config/local-sandbox.js';

// Called only by the explicit development setup command, never app startup.
export async function seedLocalSandbox(pool: Pool) {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Development only');
  const current = (
    await pool.query(
      "SELECT current_database() name,to_regclass('lumora.local_sandbox_guard') marker",
    )
  ).rows[0];
  if (!/^lumora_(?:test_[a-f0-9]{32}_)?sandbox$/.test(current.name))
    throw new Error('Sandbox database required');
  if (current.marker) {
    await assertSandboxDatabase(pool);
    return;
  }
  const counts = (
    await pool.query(
      'SELECT (SELECT count(*) FROM lumora.users)+(SELECT count(*) FROM lumora.reservations)+(SELECT count(*) FROM lumora.activity_logs) n',
    )
  ).rows[0];
  if (counts.n !== '0')
    throw new Error('Refusing to seed an existing application database');
  const actor = randomUUID(),
    token = digestSession(randomBytes(32).toString('hex')),
    csrf = randomBytes(32).toString('hex');
  await pool.query(
    "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'fixture@local-sandbox.invalid',$2,'OWNER')",
    [actor, await hash(randomBytes(64))],
  );
  await pool.query(
    "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '5 minutes')",
    [token, actor, csrf],
  );
  const session = {
    user_id: actor,
    role: 'OWNER' as const,
    token_hash: token,
    csrf_token: csrf,
  };
  try {
    const settings = await createBusinessConfigService(pool),
      catalog = await createCatalogService(pool, settings);
    const content = await catalog.update(session, 'standing-rotary-premium', {
      version: 1,
      name: 'SANDBOX — Standing Rotary (data uji)',
      description:
        'Data sintetis untuk uji Midtrans sandbox. Bukan harga, spesifikasi atau ketentuan bisnis yang disetujui.',
    });
    await catalog.publish(session, 'standing-rotary-premium', {
      version: content.version,
      revision_id: content.draft.id,
      approved: true,
    });
    const original = await settings.get(session);
    const draft = await settings.update(session, {
      version: original.version,
      configuration: {
        purpose: 'PRODUCTION',
        min_days: 1,
        max_days: 4,
        dp_percent: 50,
        deposit_per_unit: '1000',
        pickup_enabled: true,
        rates: [1, 2, 3, 4].map((days) => ({
          days,
          amount: String(days * 10000),
        })),
        regions: [],
        terms: {
          rental:
            'SANDBOX: tarif sintetis Rp10.000 per unit per hari, durasi 1–4 hari. Bukan kebijakan produksi.',
          deposit:
            'SANDBOX: perkiraan jaminan manual Rp1.000 per unit, tidak dibayar melalui Midtrans.',
          cancellation:
            'SANDBOX: tidak ada pembatalan atau refund otomatis. Kebijakan produksi belum disetujui.',
          privacy:
            'SANDBOX: gunakan nama dan nomor uji, jangan masukkan data pelanggan asli.',
        },
      },
    });
    // Legacy public/quote contract requires this label. This isolated marked DB
    // is an engineering fixture; nothing is approved/copied into the normal DB.
    await settings.approve(session, {
      version: draft.version,
      revision_id: draft.draft.id,
      approved: true,
    });
    await pool.query(
      "UPDATE lumora.inventory_units SET is_active=true,condition='GOOD'",
    );
    await pool.query(
      'CREATE TABLE lumora.local_sandbox_guard(id boolean PRIMARY KEY CHECK(id),ready boolean NOT NULL); INSERT INTO lumora.local_sandbox_guard VALUES(true,true)',
    );
  } finally {
    await pool.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1',
      [token],
    );
    await pool.query('UPDATE lumora.users SET is_active=false WHERE id=$1', [
      actor,
    ]);
  }
}
