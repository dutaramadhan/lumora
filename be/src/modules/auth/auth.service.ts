import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { AuthConfig } from './auth.config.js';
import { createAuthRepository } from './auth.repository.js';
import { createUserService } from './users.service.js';
import { AuthError } from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';

export const digestSession = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export function normalizeEmail(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  ) {
    throw new AuthError(400, 'INVALID_REQUEST');
  }
  return value.trim().toLowerCase();
}

export async function createAuthService(pool: Pool, config: AuthConfig) {
  const schema = await pool.query<{ ready: boolean }>(`SELECT
    to_regclass('lumora.users') IS NOT NULL AND
    to_regclass('lumora.admin_sessions') IS NOT NULL AND
    to_regclass('lumora.login_rate_limits') IS NOT NULL AND
    to_regclass('lumora.activity_logs') IS NOT NULL AND
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='lumora' AND table_name='users' AND column_name='version') AND
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='lumora' AND table_name='activity_logs' AND column_name='access_change') AS ready`);
  if (!schema.rows[0]?.ready)
    throw new Error('Auth schema migration is required');
  const repository = createAuthRepository(pool);
  const dummyHash = await hashPassword(randomBytes(32).toString('hex'));
  return {
    users: createUserService(pool),
    async login(
      email: string,
      password: string,
      ip: string,
      oldToken: string | null,
    ) {
      email = normalizeEmail(email);
      if (!password.length || password.length > 128)
        throw new AuthError(400, 'INVALID_REQUEST');
      const bucket = (kind: string, input: string) =>
        `${kind}:${createHmac('sha256', config.sessionSecret).update(input).digest('hex')}`;
      if (
        !(await repository.consumeLogin(
          bucket('ip', ip),
          bucket('account', email),
        ))
      )
        throw new AuthError(429, 'RATE_LIMITED');
      const user = await repository.findUser(email);
      const matches = await verifyPassword(
        user?.password_hash ?? dummyHash,
        password,
      );
      if (!user?.is_active || !matches) {
        await repository.failedLogin();
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      }
      const token = randomBytes(32).toString('hex');
      const csrf = randomBytes(32).toString('hex');
      const principal = await repository.createSession(
        user,
        digestSession(token),
        csrf,
        oldToken ? digestSession(oldToken) : null,
      );
      return { token, user: principal, csrf_token: csrf };
    },
    async authenticate(token: string | null) {
      const session = token
        ? await repository.findSession(digestSession(token))
        : undefined;
      if (!session) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      return session;
    },
    logout: repository.logout,
  };
}

export type AuthService = Awaited<ReturnType<typeof createAuthService>>;
