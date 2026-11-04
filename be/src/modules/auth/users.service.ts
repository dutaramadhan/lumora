import type { Pool } from 'pg';
import { AuthError, type AdminRole } from './auth.types.js';
import { normalizeEmail } from './auth.service.js';
import { hashPassword } from './password.js';
import { createUserRepository } from './users.repository.js';

export interface ManagedUser {
  id: string;
  email: string;
  role: AdminRole;
  is_active: boolean;
  version: number;
}
export interface UserChange {
  email?: string;
  role?: AdminRole;
  is_active?: boolean;
  password?: string;
  version?: number;
}
function parseChange(value: unknown, creating: boolean): UserChange {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AuthError(400, 'INVALID_REQUEST');
  const body = value as Record<string, unknown>;
  const allowed = creating
    ? ['email', 'role', 'password']
    : ['email', 'role', 'is_active', 'password', 'version'];
  if (Object.keys(body).some((key) => !allowed.includes(key)))
    throw new AuthError(400, 'INVALID_REQUEST');
  const result: UserChange = {};
  if ('email' in body || creating) result.email = normalizeEmail(body.email);
  if ('role' in body || creating) {
    if (body.role !== 'ADMIN' && body.role !== 'OWNER')
      throw new AuthError(400, 'INVALID_REQUEST');
    result.role = body.role;
  }
  if ('is_active' in body) {
    if (typeof body.is_active !== 'boolean')
      throw new AuthError(400, 'INVALID_REQUEST');
    result.is_active = body.is_active;
  }
  if ('password' in body || creating) {
    if (
      typeof body.password !== 'string' ||
      body.password.length < 15 ||
      body.password.length > 128 ||
      /[\r\n]/.test(body.password)
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    result.password = body.password;
  }
  if (!creating) {
    if (
      !Number.isSafeInteger(body.version) ||
      Number(body.version) < 1 ||
      Number(body.version) >= 2147483647 ||
      Object.keys(body).length < 2
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    result.version = body.version as number;
  }
  return result;
}

export function createUserService(pool: Pool) {
  const repository = createUserRepository(pool);
  return {
    list: repository.list,
    async create(
      session: Parameters<typeof repository.create>[0],
      value: unknown,
    ) {
      const change = parseChange(value, true);
      return repository.create(
        session,
        change,
        await hashPassword(change.password!),
      );
    },
    async update(
      session: Parameters<typeof repository.update>[0],
      id: string,
      value: unknown,
    ) {
      const change = parseChange(value, false);
      const encoded = change.password
        ? await hashPassword(change.password)
        : null;
      return repository.update(session, id, change, encoded);
    },
    recoverOwner: repository.recoverOwner,
  };
}
export type UserService = ReturnType<typeof createUserService>;
