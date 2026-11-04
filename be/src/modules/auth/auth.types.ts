export type AdminRole = 'ADMIN' | 'OWNER';
export interface AuthUser {
  id: string;
  email: string;
  password_hash: string;
  role: AdminRole;
  is_active: boolean;
}
export interface AdminSession {
  user_id: string;
  role: AdminRole;
  csrf_token: string;
  token_hash: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    admin?: AdminSession;
  }
}

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'AuthError';
  }
}
