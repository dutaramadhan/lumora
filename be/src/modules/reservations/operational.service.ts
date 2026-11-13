import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import type { SchedulingFixture } from '../inventory/allocation.repository.js';
import { object } from '../catalog/business-config.validation.js';
import { text } from '../payments/manual.validation.js';
import { normalizeWhatsapp } from './checkout.validation.js';
import { createOperationalRepository } from './operational.repository.js';
import {
  listFilter,
  monthFilter,
  detailFilter,
  readId,
} from './operational.validation.js';

export async function createOperationalService(
  pool: Pool,
  scheduling?: SchedulingFixture,
) {
  const repository = createOperationalRepository(pool, scheduling);
  await repository.checkSchema();
  return {
    customers: (session: AdminSession, query: unknown) => {
      const q = object(query, ['name', 'whatsapp', 'after']);
      return repository.customers(session, {
        name: q.name === undefined ? null : searchName(q.name),
        phone: q.whatsapp === undefined ? null : normalizeWhatsapp(q.whatsapp),
        after: q.after === undefined ? null : text(q.after, 1000),
      });
    },
    customerHistory: (session: AdminSession, id: string, query: unknown) => {
      const q = object(query, ['after']);
      return repository.customerHistory(
        session,
        readId(id),
        q.after === undefined ? null : text(q.after, 1000),
      );
    },
    list: (session: AdminSession, query: unknown) =>
      repository.list(session, listFilter(query)),
    detail: (session: AdminSession, id: string, query: unknown) =>
      repository.detail(session, readId(id), detailFilter(query)),
    calendar: (session: AdminSession, query: unknown) =>
      repository.calendar(session, monthFilter(query)),
    dashboard: (session: AdminSession, query: unknown) => {
      object(query, []);
      return repository.dashboard(session);
    },
  };
}
export type OperationalService = Awaited<
  ReturnType<typeof createOperationalService>
>;

function searchName(value: unknown) {
  const name = text(value, 150);
  if (Buffer.from(name).toString('utf8') !== name)
    throw new AuthError(400, 'INVALID_REQUEST');
  return name;
}
