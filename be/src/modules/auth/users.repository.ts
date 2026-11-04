import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminRole, type AdminSession } from './auth.types.js';
import type { ManagedUser, UserChange } from './users.service.js';
const fields = 'id,email,role,is_active,version';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function createUserRepository(pool: Pool) {
  async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Every access writer (including recovery/bootstrap) uses this lock first.
      await client.query('SELECT pg_advisory_xact_lock(190019)');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
      )
        throw new AuthError(409, 'EMAIL_ALREADY_EXISTS');
      throw error;
    } finally {
      client.release();
    }
  }
  async function authorize(client: PoolClient, session: AdminSession) {
    // Recheck after serialization: a stale middleware decision cannot mutate users.
    const result = await client.query<{ role: AdminRole }>(
      `
      SELECT u.role FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id
      WHERE s.token_hash=$1 AND s.user_id=$2 AND s.revoked_at IS NULL
        AND s.expires_at>clock_timestamp() AND u.is_active FOR UPDATE OF u`,
      [session.token_hash, session.user_id],
    );
    if (!result.rows[0]) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (result.rows[0].role !== 'OWNER')
      throw new AuthError(403, 'ACCESS_DENIED');
  }
  async function audit(
    client: PoolClient,
    actor: string | null,
    target: string,
    action: string,
    change: Record<string, unknown> | null = null,
  ) {
    await client.query(
      `INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id,access_change)
      VALUES ($1,$2,$3,'USER',$4,$5)`,
      [randomUUID(), actor, action, target, change],
    );
  }
  async function revoke(client: PoolClient, id: string) {
    await client.query(
      'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL',
      [id],
    );
  }
  return {
    async list(session: AdminSession, page: number, pageSize: number) {
      return transaction(async (client) => {
        await authorize(client, session);
        const items = (
          await client.query<ManagedUser>(
            `SELECT ${fields} FROM lumora.users ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2`,
            [pageSize, (page - 1) * pageSize],
          )
        ).rows;
        const count = await client.query<{ total: string }>(
          'SELECT count(*) AS total FROM lumora.users',
        );
        return { items, total: Number(count.rows[0]?.total ?? 0) };
      });
    },
    async create(session: AdminSession, change: UserChange, encoded: string) {
      return transaction(async (client) => {
        await authorize(client, session);
        const id = randomUUID();
        const user = (
          await client.query<ManagedUser>(
            `INSERT INTO lumora.users(id,email,password_hash,role)
          VALUES ($1,$2,$3,$4) RETURNING ${fields}`,
            [id, change.email, encoded, change.role],
          )
        ).rows[0]!;
        await audit(client, session.user_id, id, 'USER_CREATED', {
          role: user.role,
          is_active: user.is_active,
        });
        return user;
      });
    },
    async update(
      session: AdminSession,
      id: string,
      change: UserChange,
      encoded: string | null,
    ) {
      if (!uuid.test(id)) throw new AuthError(400, 'INVALID_REQUEST');
      return transaction(async (client) => {
        await authorize(client, session);
        const current = (
          await client.query<ManagedUser>(
            `SELECT ${fields} FROM lumora.users WHERE id=$1 FOR UPDATE`,
            [id],
          )
        ).rows[0];
        if (!current) throw new AuthError(404, 'NOT_FOUND');
        if (current.version !== change.version)
          throw new AuthError(409, 'USER_VERSION_CONFLICT');
        const role = change.role ?? current.role;
        const active = change.is_active ?? current.is_active;
        if (
          current.role === 'OWNER' &&
          current.is_active &&
          (role !== 'OWNER' || !active)
        ) {
          const remaining = await client.query(
            "SELECT 1 FROM lumora.users WHERE id<>$1 AND role='OWNER' AND is_active LIMIT 1",
            [id],
          );
          if (!remaining.rowCount)
            throw new AuthError(409, 'LAST_ACTIVE_OWNER');
        }
        const user = (
          await client.query<ManagedUser>(
            `UPDATE lumora.users SET email=$2,role=$3,is_active=$4,
          password_hash=COALESCE($5,password_hash),version=version+1 WHERE id=$1 RETURNING ${fields}`,
            [id, change.email ?? current.email, role, active, encoded],
          )
        ).rows[0]!;
        // Email, password, role or status edits invalidate all existing browser sessions.
        await revoke(client, id);
        await audit(client, session.user_id, id, 'USER_UPDATED', {
          previous_role: current.role,
          role,
          previous_active: current.is_active,
          is_active: active,
          email_changed: user.email !== current.email,
          password_changed: encoded !== null,
        });
        if (encoded)
          await audit(client, session.user_id, id, 'USER_PASSWORD_RESET');
        return user;
      });
    },
    async recoverOwner(id: string, encoded: string) {
      if (!uuid.test(id)) throw new Error('Invalid owner identifier');
      await transaction(async (client) => {
        const user = (
          await client.query<ManagedUser>(
            `SELECT ${fields} FROM lumora.users WHERE id=$1 FOR UPDATE`,
            [id],
          )
        ).rows[0];
        // Explicit, existing Owner only. Never promote/create an arbitrary account.
        if (!user || user.role !== 'OWNER') throw new Error('Owner required');
        await client.query(
          'UPDATE lumora.users SET password_hash=$2,is_active=true,version=version+1 WHERE id=$1',
          [id, encoded],
        );
        await revoke(client, id);
        await audit(client, null, id, 'OWNER_RECOVERED_BY_OPERATOR', {
          previous_active: user.is_active,
          is_active: true,
          password_changed: true,
        });
      });
    },
  };
}
