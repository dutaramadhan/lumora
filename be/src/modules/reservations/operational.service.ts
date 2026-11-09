import type { Pool } from 'pg';
import type { AdminSession } from '../auth/auth.types.js';
import type { SchedulingFixture } from '../inventory/allocation.repository.js';
import { object } from '../catalog/business-config.validation.js';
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
