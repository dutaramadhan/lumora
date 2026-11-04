import { createDatabase } from '../src/database/pool.js';
import { loadDatabaseUrl } from '../src/database/config.js';
import { normalizeEmail } from '../src/modules/auth/auth.service.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { createAuthRepository } from '../src/modules/auth/auth.repository.js';

let database: ReturnType<typeof createDatabase> | undefined;
try {
  if (process.stdin.isTTY)
    throw new Error('Supply password through secure stdin');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 1024) throw new Error('Input too large');
    chunks.push(bytes);
  }
  const password = Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
  const email = normalizeEmail(process.env.BOOTSTRAP_OWNER_EMAIL);
  const encoded = await hashPassword(password);
  database = createDatabase(loadDatabaseUrl(process.env));
  await createAuthRepository(database.pool).bootstrapOwner(email, encoded);
  console.info(JSON.stringify({ event: 'owner_bootstrapped' }));
} catch {
  console.error(JSON.stringify({ event: 'owner_bootstrap_failed' }));
  process.exitCode = 1;
} finally {
  await database?.close();
}
