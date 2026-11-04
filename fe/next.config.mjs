import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { developmentRewrites } from './dev-api.mjs';

const workspaceRoot = path.resolve(
  fileURLToPath(new URL('../', import.meta.url)),
);

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  rewrites: async () => developmentRewrites(),
};

export default config;
