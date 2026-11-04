import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import nextPlugin from '@next/eslint-plugin-next';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    '**/.next/**',
    '**/dist/**',
    '**/dist-migrations/**',
    '**/out/**',
    '**/build/**',
    '**/coverage/**',
    'planning-output/**',
    'fe/next-env.d.ts',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['fe/**/*.{js,jsx,mjs,ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['fe/**/*.{js,jsx,ts,tsx}'],
    plugins: { '@next/next': nextPlugin },
    settings: { next: { rootDir: 'fe/' } },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
    },
  },
  {
    files: [
      '*.mjs',
      'tooling/**/*.mjs',
      'be/**/*.{js,mjs,cjs,ts,mts,cts}',
      'fe/*.mjs',
      'fe/test/**/*.{ts,mjs}',
    ],
    languageOptions: { globals: globals.node },
  },
);
