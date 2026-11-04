import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AuthUser, type AdminSession } from './auth.types.js';

export function createAuthRepository(pool: Pool) {
  async function transaction<T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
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
    client: Pool | PoolClient,
    action: string,
    userId: string | null,
  ) {
    await client.query(
      'INSERT INTO lumora.activity_logs(id, actor_id, action, object_type, object_id) VALUES ($1,$2,$3,$4,$2)',
      [randomUUID(), userId, action, 'USER'],
    );
  }
  async function consume(bucket: string, limit: number): Promise<boolean> {
    const result = await pool.query<{ attempts: number }>(
      `
      INSERT INTO lumora.login_rate_limits(bucket_hash, window_started_at, attempts)
      VALUES ($1, statement_timestamp(), 1)
      ON CONFLICT (bucket_hash) DO UPDATE SET
        attempts = CASE WHEN lumora.login_rate_limits.window_started_at <= statement_timestamp() - interval '15 minutes'
          THEN 1 ELSE LEAST(lumora.login_rate_limits.attempts + 1, $2 + 1) END,
        window_started_at = CASE WHEN lumora.login_rate_limits.window_started_at <= statement_timestamp() - interval '15 minutes'
          THEN statement_timestamp() ELSE lumora.login_rate_limits.window_started_at END
      RETURNING attempts`,
      [bucket, limit],
    );
    return (result.rows[0]?.attempts ?? limit + 1) <= limit;
  }
  return {
    async consumeLogin(ipBucket: string, accountBucket: string) {
      // Stop before creating new account buckets when a source is already blocked.
      return (await consume(ipBucket, 20)) && (await consume(accountBucket, 5));
    },
    async findUser(email: string): Promise<AuthUser | undefined> {
      return (
        await pool.query<AuthUser>(
          'SELECT id,email,password_hash,role,is_active FROM lumora.users WHERE email=$1',
          [email],
        )
      ).rows[0];
    },
    async createSession(
      user: AuthUser,
      tokenHash: string,
      csrf: string,
      oldHash: string | null,
    ) {
      return transaction(async (client) => {
        const current = (
          await client.query<AuthUser>(
            'SELECT id,email,password_hash,role,is_active FROM lumora.users WHERE id=$1 FOR UPDATE',
            [user.id],
          )
        ).rows[0];
        if (!current?.is_active || current.password_hash !== user.password_hash)
          throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
        if (oldHash)
          await client.query(
            'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1 AND revoked_at IS NULL',
            [oldHash],
          );
        await client.query(
          "INSERT INTO lumora.admin_sessions(token_hash,user_id,csrf_token,expires_at) VALUES ($1,$2,$3,clock_timestamp()+interval '8 hours')",
          [tokenHash, user.id, csrf],
        );
        await audit(client, 'LOGIN_SUCCEEDED', user.id);
        return { id: current.id, role: current.role };
      });
    },
    async findSession(tokenHash: string): Promise<AdminSession | undefined> {
      return (
        await pool.query<AdminSession>(
          `
        SELECT s.token_hash,s.user_id,s.csrf_token,u.role FROM lumora.admin_sessions s
        JOIN lumora.users u ON u.id=s.user_id
        WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND u.is_active`,
          [tokenHash],
        )
      ).rows[0];
    },
    async logout(session: AdminSession) {
      await transaction(async (client) => {
        const result = await client.query(
          'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING user_id',
          [session.token_hash],
        );
        if (!result.rowCount)
          throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
        await audit(client, 'LOGOUT', session.user_id);
      });
    },
    async failedLogin() {
      await audit(pool, 'LOGIN_FAILED', null);
    },
    async bootstrapOwner(email: string, encoded: string) {
      await transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(190019)');
        if ((await client.query('SELECT 1 FROM lumora.users LIMIT 1')).rowCount)
          throw new Error('Already initialized');
        const id = randomUUID();
        await client.query(
          "INSERT INTO lumora.users(id,email,password_hash,role) VALUES ($1,$2,$3,'OWNER')",
          [id, email, encoded],
        );
        await audit(client, 'OWNER_BOOTSTRAPPED', id);
      });
    },
  };
}
