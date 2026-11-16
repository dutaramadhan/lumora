/** Build-time same-origin routing for an externally hosted Express service. */
export function hostedRewrites(env = process.env) {
  if (env.NODE_ENV !== 'production' || !env.LUMORA_API_ORIGIN) return [];

  try {
    const upstream = new URL(env.LUMORA_API_ORIGIN);
    if (
      upstream.protocol !== 'https:' ||
      upstream.username ||
      upstream.password ||
      upstream.pathname !== '/' ||
      upstream.search ||
      upstream.hash
    )
      throw new Error();
    return [
      {
        source: '/api/:path*',
        destination: `${upstream.origin}/api/:path*`,
      },
    ];
  } catch {
    throw new Error('Invalid LUMORA_API_ORIGIN: use an HTTPS origin');
  }
}
