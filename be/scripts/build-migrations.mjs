import { cp, readdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const backend = resolve(fileURLToPath(new URL('../', import.meta.url)));
const output = resolve(backend, 'dist-migrations');
// Remove only this fixed build output within be/, never a caller-supplied path.
if (dirname(output) !== backend || basename(output) !== 'dist-migrations')
  throw new Error('Invalid migration build output');
await rm(output, { recursive: true, force: true });
const result = spawnSync(
  process.execPath,
  [
    require.resolve('typescript/bin/tsc'),
    '--project',
    'tsconfig.migrations.json',
  ],
  { cwd: backend, stdio: 'inherit' },
);
if (result.error || result.status !== 0) process.exit(1);
const source = resolve(backend, 'migrations');
const files = (await readdir(source, { withFileTypes: true })).filter(
  (file) => file.isFile() && file.name.endsWith('.sql'),
);
if (!files.length) throw new Error('Migration SQL artifact is required');
for (const file of files)
  await cp(
    resolve(source, file.name),
    resolve(output, 'migrations', file.name),
  );
