/** Development plumbing only: Express remains the authority for /api. */
export function developmentRewrites(env = process.env) {
  if (env.NODE_ENV !== 'development' || !env.LUMORA_DEV_API_ORIGIN) return [];
  try {
    const url = new URL(env.LUMORA_DEV_API_ORIGIN);
    if (
      url.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error();
    return [{ source: '/api/:path*', destination: `${url.origin}/api/:path*` }];
  } catch {
    throw new Error(
      'Invalid LUMORA_DEV_API_ORIGIN: use a loopback HTTP origin',
    );
  }
}
