import { createDatabase } from '../src/database/pool.js';
import { loadDatabaseUrl } from '../src/database/config.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { createUserService } from '../src/modules/auth/users.service.js';

let database: ReturnType<typeof createDatabase> | undefined;
try {
  if (
    process.env.CONFIRM_OWNER_RECOVERY !== 'recover-existing-owner' ||
    process.stdin.isTTY
  )
    throw new Error('Explicit operator confirmation and secure stdin required');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 1024) throw new Error('Input too large');
    chunks.push(bytes);
  }
  const encoded = await hashPassword(
    Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, ''),
  );
  database = createDatabase(loadDatabaseUrl(process.env));
  await createUserService(database.pool).recoverOwner(
    process.env.RECOVER_OWNER_ID ?? '',
    encoded,
  );
  console.info(JSON.stringify({ event: 'owner_recovered' }));
} catch {
  console.error(JSON.stringify({ event: 'owner_recovery_failed' }));
  process.exitCode = 1;
} finally {
  await database?.close();
}
