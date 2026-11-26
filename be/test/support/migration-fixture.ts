import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { migrationsDirectory } from '../../scripts/migration-runner.js';

export async function migrationsThrough(test: TestContext, target: string) {
  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const targetIndex = files.indexOf(target);
  assert.notEqual(
    targetIndex,
    -1,
    `Migration fixture target is missing: ${target}`,
  );

  const directory = await mkdtemp(join(tmpdir(), 'lumora-migration-fixture-'));
  test.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of files.slice(0, targetIndex + 1)) {
    await copyFile(join(migrationsDirectory, file), join(directory, file));
  }
  return directory;
}
