import type { PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
// Shared internal gate: caller owns authorization and the Product/reservation/unit
// transaction. Expected money never substitutes for an actual held liability.
export async function requireHandoffDeposit(
  client: PoolClient,
  id: string,
  occurredAt?: string,
) {
  const row = (
    await client.query<{
      expected: string;
      held: string;
      claim_id: string | null;
    }>(
      `SELECT r.deposit_expected::text expected,coalesce(d.held,0)::text held,d.claim_id FROM lumora.reservations r LEFT JOIN lumora.deposit_totals d ON d.reservation_id=r.id WHERE r.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, 'NOT_FOUND');
  if (row.claim_id !== null || BigInt(row.held) < BigInt(row.expected))
    throw new AuthError(409, 'DEPOSIT_REQUIRED');
  if (occurredAt) {
    const at = (
      await client.query<{ held: string }>(
        `SELECT coalesce(sum(CASE WHEN m.movement_type='COLLECTED' THEN m.amount ELSE -m.amount END),0)::text held FROM lumora.deposit_movements m JOIN lumora.deposits d ON d.id=m.deposit_id WHERE d.reservation_id=$1 AND m.occurred_at<=$2::timestamptz`,
        [id, occurredAt],
      )
    ).rows[0]!;
    if (BigInt(at.held) < BigInt(row.expected))
      throw new AuthError(409, 'DEPOSIT_REQUIRED');
  }
  return { expected_amount: row.expected, held_amount: row.held };
}
