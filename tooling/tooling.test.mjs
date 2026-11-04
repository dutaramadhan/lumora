import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/** @param {string} executable @param {string[]} args */
function runTool(executable, args) {
  const result = spawnSync(process.execPath, [executable, ...args], {
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  return result;
}

test('ESLint accepts typed code and rejects explicit any', () => {
  const args = ['--stdin', '--stdin-filename', 'be/lint-probe.ts'];
  /** @type {[string, number][]} */
  const cases = [
    ['export const quantity: number = 2;\n', 0],
    ['export const quantity: any = 2;\n', 1],
  ];
  for (const [input, expected] of cases) {
    const result = spawnSync(
      process.execPath,
      ['node_modules/eslint/bin/eslint.js', ...args],
      { input, encoding: 'utf8' },
    );
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    if (expected === 1) assert.match(result.stdout, /no-explicit-any/);
  }
});

test('shared strict compiler rejects an unsafe nullable assignment', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lumora-typecheck-'));
  try {
    const source = join(directory, 'probe.ts');
    const config = join(directory, 'tsconfig.json');
    writeFileSync(
      config,
      JSON.stringify({
        extends: join(process.cwd(), 'tsconfig.base.json'),
        compilerOptions: { types: [] },
        files: [source],
      }),
    );
    writeFileSync(source, 'export const quantity: number = 2;\n');
    const valid = runTool('node_modules/typescript/bin/tsc', ['-p', config]);
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);
    writeFileSync(source, 'export const quantity: number = null;\n');
    const invalid = runTool('node_modules/typescript/bin/tsc', ['-p', config]);
    assert.equal(invalid.status, 2, invalid.stdout + invalid.stderr);
    assert.match(invalid.stdout, /TS2322/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('formatter rejects malformed spacing and accepts canonical output', () => {
  /** @type {[string, number][]} */
  const cases = [
    ["const unit = 'ROTARY-001';\n", 0],
    ['const unit= "ROTARY-001"\n', 1],
  ];
  for (const [input, expected] of cases) {
    const result = spawnSync(
      process.execPath,
      [
        'node_modules/prettier/bin/prettier.cjs',
        '--check',
        '--stdin-filepath',
        'be/format-probe.ts',
      ],
      { input, encoding: 'utf8' },
    );
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
  }
});
