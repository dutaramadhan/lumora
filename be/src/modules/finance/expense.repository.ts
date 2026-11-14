import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { createAdminReservationRepository } from '../reservations/admin-reservation.repository.js';
import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  utc,
} from '../reservations/operational.validation.js';
import type { expenseInput } from './expense.validation.js';
const columns =
  'id,category,amount::text,spent_at,description,evidence_id,created_by,created_at';
function dto(row: Record<string, unknown>) {
  return {
    id: row.id,
    category: row.category,
    amount: row.amount,
    spent_at: utc(row.spent_at as string),
    description: row.description,
    evidence_id: row.evidence_id,
    created_by: row.created_by,
    created_at: utc(row.created_at as string),
  };
}

export async function createExpenseRepository(pool: Pool) {
  const schema = await pool.query(
    "SELECT to_regclass('lumora.expenses') IS NOT NULL ready",
  );
  if (!schema.rows[0]?.ready)
    throw new Error('Expense schema migration is required');
  const authority = createAdminReservationRepository(pool);
  async function transaction<T>(
    session: AdminSession,
    write: boolean,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize actor-scoped writes before checking for key replay.
      if (write)
        await client.query(
          'SELECT id FROM lumora.users WHERE id=$1 FOR UPDATE',
          [session.user_id],
        );
      await authority.authorize(client, session);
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
  return {
    list(
      session: AdminSession,
      filter: {
        category: string | null;
        start: string | null;
        end: string | null;
      },
      token: string | null,
    ) {
      const scope = cursorScope('expenses', filter);
      const after = decodeCursor(token, scope);
      return transaction(session, false, async (c) => {
        const { rows } = await c.query(
          `SELECT ${columns} FROM lumora.expenses
         WHERE ($1::text IS NULL OR category=$1)
         AND ($2::date IS NULL OR spent_at>=($2::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
         AND ($3::date IS NULL OR spent_at<($3::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
         AND ($4::timestamptz IS NULL OR (spent_at,id)<($4::timestamptz,$5::uuid))
         ORDER BY spent_at DESC,id DESC LIMIT 26`,
          [
            filter.category,
            filter.start,
            filter.end,
            after?.at ?? null,
            after?.id ?? null,
          ],
        );
        const last = rows[24];
        return {
          items: rows.slice(0, 25).map(dto),
          next_cursor:
            rows.length > 25
              ? encodeCursor({ id: last.id, created_at: last.spent_at }, scope)
              : null,
        };
      });
    },
    create(
      session: AdminSession,
      input: ReturnType<typeof expenseInput>,
      key: string,
      digest: string,
    ) {
      return transaction(session, true, async (c) => {
        const old = (
          await c.query(
            `SELECT ${columns},request_digest FROM lumora.expenses WHERE created_by=$1 AND key_digest=$2`,
            [session.user_id, key],
          )
        ).rows[0];
        if (old) {
          if (old.request_digest !== digest)
            throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
          return dto(old);
        }
        if (
          !(
            await c.query('SELECT $1::timestamptz<=clock_timestamp() valid', [
              input.spent_at,
            ])
          ).rows[0].valid
        )
          throw new AuthError(400, 'INVALID_REQUEST');
        if (
          input.evidence_id &&
          !(
            await c.query(
              "SELECT id FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
              [input.evidence_id],
            )
          ).rowCount
        )
          throw new AuthError(400, 'INVALID_EVIDENCE');
        const id = randomUUID();
        const row = (
          await c.query(
            `INSERT INTO lumora.expenses(id,category,amount,spent_at,description,evidence_id,created_by,key_digest,request_digest)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,
            [
              id,
              input.category,
              input.amount,
              input.spent_at,
              input.description,
              input.evidence_id,
              session.user_id,
              key,
              digest,
            ],
          )
        ).rows[0];
        await c.query(
          "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,'EXPENSE_RECORDED','EXPENSE',$3)",
          [randomUUID(), session.user_id, id],
        );
        return dto(row);
      });
    },
  };
}
