import { isRentalQuantity } from '../../shared/rental-quantity.js';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { calendarDate, rentalPeriod } from '../../shared/rental-period.js';

function text(value: unknown, max: number, optional = false): string | null {
  if (optional && (value === undefined || value === null)) return null;
  if (
    typeof value !== 'string' ||
    value.length > max ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const normalized = value.trim();
  if (!normalized && !optional) throw new AuthError(400, 'INVALID_REQUEST');
  return normalized || null;
}
// Syntax normalization only, not proof of WhatsApp ownership or service region.
export function normalizeWhatsapp(value: unknown) {
  let number = text(value, 64)!.replace(/[ ()-]/g, '');
  if (/^0[1-9][0-9]+$/.test(number)) number = '+62' + number.slice(1);
  else if (/^62[0-9]+$/.test(number)) number = '+' + number;
  if (!/^\+[1-9][0-9]{1,14}$/.test(number))
    throw new AuthError(400, 'INVALID_REQUEST');
  return number;
}
function instant(value: unknown) {
  if (typeof value !== 'string') throw new AuthError(400, 'INVALID_REQUEST');
  const match =
    /^([1-9][0-9]{3}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (
    !match ||
    Number(match[2]) > 23 ||
    Number(match[3]) > 59 ||
    Number(match[4]) > 59
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  calendarDate(match[1]);
  const offset = match[6]!;
  if (
    offset !== 'Z' &&
    (Number(offset.slice(1, 3)) > 14 ||
      Number(offset.slice(4, 6)) > 59 ||
      (Number(offset.slice(1, 3)) === 14 && Number(offset.slice(4, 6)) !== 0))
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const normalized = new Date(
    `${match[1]}T${match[2]}:${match[3]}:${match[4]}${offset}`,
  ).toISOString();
  if (!/^[1-9][0-9]{3}-/.test(normalized))
    throw new AuthError(400, 'INVALID_REQUEST');
  return normalized.slice(0, 19) + '.' + (match[5] ?? '').padEnd(6, '0') + 'Z';
}
export function checkoutInput(value: unknown, allowPackage = false) {
  const input = object(value, [
    'product_slug',
    'rental_start',
    'rental_end',
    'quantity',
    'customer',
    'event',
    'fulfillment',
    'payment_choice',
    'accepted_terms_version',
    ...(allowPackage ? ['package'] : []),
  ]);
  if (input.product_slug !== 'standing-rotary-premium')
    throw new AuthError(400, 'INVALID_REQUEST');
  const period = rentalPeriod(input.rental_start, input.rental_end);
  if (!isRentalQuantity(input.quantity))
    throw new AuthError(400, 'INVALID_REQUEST');
  if (input.payment_choice !== 'DP' && input.payment_choice !== 'FULL')
    throw new AuthError(400, 'INVALID_REQUEST');
  const paymentChoice: 'DP' | 'FULL' = input.payment_choice;
  const customer = object(input.customer, ['full_name', 'whatsapp', 'email']);
  const email = text(customer.email, 254, true);
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new AuthError(400, 'INVALID_REQUEST');
  const event = object(input.event, ['date', 'notes']);
  const eventDate = calendarDate(event.date).text;
  const fulfillment = object(input.fulfillment, [
    'type',
    'region',
    'address',
    'preferred_time',
  ]);
  let delivery:
    | {
        type: 'DELIVERY';
        region: string;
        address: string;
        preferred_time: string;
      }
    | { type: 'PICKUP' };
  if (fulfillment.type === 'PICKUP') {
    if (Object.keys(fulfillment).some((key) => key !== 'type'))
      throw new AuthError(400, 'INVALID_REQUEST');
    delivery = { type: 'PICKUP' };
  } else if (fulfillment.type === 'DELIVERY') {
    const region = text(fulfillment.region, 40)!;
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(region))
      throw new AuthError(400, 'INVALID_REQUEST');
    delivery = {
      type: 'DELIVERY',
      region,
      address: text(fulfillment.address, 2000)!,
      preferred_time: instant(fulfillment.preferred_time),
    };
  } else throw new AuthError(400, 'INVALID_REQUEST');
  const selection =
    input.package === undefined
      ? null
      : object(input.package, ['id', 'revision_id']);
  return {
    product_slug: input.product_slug,
    rental_start: period.start,
    rental_end: period.end,
    quantity: input.quantity,
    customer: {
      full_name: text(customer.full_name, 150)!,
      whatsapp: normalizeWhatsapp(customer.whatsapp),
      email,
    },
    event: { date: eventDate, notes: text(event.notes, 2500, true) },
    fulfillment: delivery,
    payment_choice: paymentChoice,
    accepted_terms_version: uuid(input.accepted_terms_version).toLowerCase(),
    ...(selection && {
      package: {
        id: uuid(selection.id).toLowerCase(),
        revision_id: uuid(selection.revision_id).toLowerCase(),
      },
    }),
  };
}
export type CheckoutInput = ReturnType<typeof checkoutInput>;
