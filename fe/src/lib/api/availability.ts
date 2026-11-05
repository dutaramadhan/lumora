import { createApiClient } from './client';
export interface AvailabilityRequest {
  start: string;
  end: string;
  quantity: 1 | 2;
}
export interface AvailabilityResult {
  start: string;
  end: string;
  requested_quantity: 1 | 2;
  available_quantity: number;
  can_fulfill: boolean;
  is_provisional: true;
}
export function decodeAvailability(
  value: unknown,
  expected: AvailabilityRequest,
): AvailabilityResult {
  if (
    !value ||
    typeof value !== 'object' ||
    !('data' in value) ||
    !value.data ||
    typeof value.data !== 'object'
  )
    throw new TypeError('Invalid availability');
  const data = value.data as Record<string, unknown>;
  const count = data.available_quantity;
  if (
    data.start !== expected.start ||
    data.end !== expected.end ||
    data.requested_quantity !== expected.quantity ||
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > 2 ||
    data.can_fulfill !== count >= expected.quantity ||
    data.is_provisional !== true
  )
    throw new TypeError('Invalid availability');
  return {
    start: expected.start,
    end: expected.end,
    requested_quantity: expected.quantity,
    available_quantity: count,
    can_fulfill: data.can_fulfill as boolean,
    is_provisional: true,
  };
}
export function createAvailabilityClient(fetcher: typeof fetch = fetch) {
  const api = createApiClient(fetcher);
  return {
    check(request: AvailabilityRequest, signal?: AbortSignal) {
      const query = new URLSearchParams({
        start: request.start,
        end: request.end,
        quantity: String(request.quantity),
      });
      return api.get(
        `/api/availability?${query}`,
        (value) => decodeAvailability(value, request),
        signal,
      );
    },
  };
}
