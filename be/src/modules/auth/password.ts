import { argon2id, hash, verify } from 'argon2';

export function validNewPassword(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    password.length <= 128 &&
    !/[\r\n]/.test(password)
  );
}

export function hashPassword(password: string): Promise<string> {
  if (!validNewPassword(password)) throw new Error('Invalid new password');
  return hash(password, {
    type: argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(
  encoded: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(encoded, password);
  } catch {
    return false;
  }
}
