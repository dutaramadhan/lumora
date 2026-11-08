import { ConfigurationError } from '../../config/environment.js';
export const sandboxMethods = [
  'bca_va',
  'bni_va',
  'bri_va',
  'permata_va',
  'echannel',
] as const;
export interface MidtransSandboxConfig {
  serverKey: string;
  merchantId: string;
  methods: string[];
}
export function loadMidtransSandboxConfig(
  env: NodeJS.ProcessEnv,
): MidtransSandboxConfig | null {
  if (!env.MIDTRANS_SERVER_KEY && !env.MIDTRANS_MERCHANT_ID) return null;
  const errors: string[] = [];
  if ((env.MIDTRANS_ENVIRONMENT ?? 'sandbox') !== 'sandbox')
    errors.push('MIDTRANS_ENVIRONMENT');
  const serverKey = env.MIDTRANS_SERVER_KEY ?? '',
    merchantId = env.MIDTRANS_MERCHANT_ID ?? '';
  if (
    !serverKey.startsWith('SB-Mid-server-') ||
    !/^[\x21-\x39\x3b-\x7e]{20,256}$/.test(serverKey)
  )
    errors.push('MIDTRANS_SERVER_KEY');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(merchantId))
    errors.push('MIDTRANS_MERCHANT_ID');
  const methods = (env.MIDTRANS_SANDBOX_PAYMENTS ?? 'bca_va').split(',');
  if (
    !methods.length ||
    new Set(methods).size !== methods.length ||
    methods.some(
      (method) => !sandboxMethods.some((allowed) => allowed === method),
    )
  )
    errors.push('MIDTRANS_SANDBOX_PAYMENTS');
  if (errors.length) throw new ConfigurationError(errors);
  return { serverKey, merchantId, methods };
}
