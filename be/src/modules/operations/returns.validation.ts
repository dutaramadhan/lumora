import { AuthError } from '../auth/auth.types.js';
import {
  money,
  object,
  uuid,
  version,
} from '../catalog/business-config.validation.js';
import { instant } from '../payments/manual.validation.js';
import { text } from './fulfillment.validation.js';

const proofFields = ['version', 'evidence_id'];
function proof(row: Record<string, unknown>) {
  return {
    version: version(row.version),
    evidence_id: uuid(row.evidence_id).toLowerCase(),
  };
}

export const returnActions = [
  'receive',
  'inspect',
  'review-damage',
  'close-repair',
] as const;
export type ReturnAction = (typeof returnActions)[number];
export function returnCommand(
  action: ReturnAction | 'complete',
  value: unknown,
) {
  switch (action) {
    case 'complete': {
      const row = object(value, ['version', 'confirmed_complete']);
      if (row.confirmed_complete !== true)
        throw new AuthError(400, 'INVALID_REQUEST');
      return { action, version: version(row.version) } as const;
    }
    case 'receive': {
      const row = object(value, [
        ...proofFields,
        'reason',
        'receiver',
        'occurred_at',
      ]);
      return {
        action,
        ...proof(row),
        reason: text(row.reason, 500),
        receiver: text(row.receiver, 150),
        occurred_at: instant(row.occurred_at),
      } as const;
    }
    case 'inspect': {
      const row = object(value, [
        ...proofFields,
        'notes',
        'condition',
        'occurred_at',
        'damage',
      ]);
      const condition = row.condition;
      if (
        condition !== 'GOOD' &&
        condition !== 'MINOR_DAMAGE' &&
        condition !== 'DAMAGED'
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      if (condition === 'GOOD' && row.damage !== undefined)
        throw new AuthError(400, 'INVALID_REQUEST');
      const damage =
        condition === 'GOOD'
          ? null
          : object(row.damage, ['description', 'estimated_cost']);
      return {
        action,
        ...proof(row),
        condition,
        notes: text(row.notes, 2500),
        occurred_at: instant(row.occurred_at),
        damage: damage && {
          description: text(damage.description, 2500),
          estimated_cost: money(damage.estimated_cost),
        },
      } as const;
    }
    case 'review-damage': {
      const row = object(value, [
        ...proofFields,
        'reason',
        'final_cost',
        'confirmed_assessment',
      ]);
      if (row.confirmed_assessment !== true)
        throw new AuthError(400, 'INVALID_REQUEST');
      return {
        action,
        ...proof(row),
        reason: text(row.reason, 500),
        final_cost: money(row.final_cost),
      } as const;
    }
    case 'close-repair': {
      const row = object(value, [
        ...proofFields,
        'reason',
        'occurred_at',
        'confirmed_serviceable',
      ]);
      if (row.confirmed_serviceable !== true)
        throw new AuthError(400, 'INVALID_REQUEST');
      return {
        action,
        ...proof(row),
        reason: text(row.reason, 500),
        occurred_at: instant(row.occurred_at),
      } as const;
    }
  }
}
export type ReturnCommand = ReturnType<typeof returnCommand>;
