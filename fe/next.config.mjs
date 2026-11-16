import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { developmentRewrites } from './dev-api.mjs';
import { hostedRewrites } from './hosted-api.mjs';

const workspaceRoot = path.resolve(
  fileURLToPath(new URL('../', import.meta.url)),
);

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  headers: async () =>
    ['/booking/:path*', '/admin/:path*'].map((source) => ({
      source,
      headers: [
        { key: 'Cache-Control', value: 'private, no-store' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    })),
  rewrites: async () => [...developmentRewrites(), ...hostedRewrites()],
};

export default config;
