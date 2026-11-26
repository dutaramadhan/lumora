import express from 'express';
import { createBackend } from './src/backend.js';
import { ConfigurationError } from './src/config/environment.js';

if (process.env.LUMORA_LOCAL_SANDBOX !== undefined)
  throw new ConfigurationError(['LUMORA_LOCAL_SANDBOX']);

const app = express();
const { health } = await createBackend(process.env, app).catch(
  (error: unknown) => {
    if (error instanceof ConfigurationError) throw error;
    throw new Error('Backend startup failed');
  },
);
health.markReady();

export default app;
