/**
 * ESLint flat configuration (ESLint 9).
 *
 * `eslint-config-next@15` still ships the legacy `.eslintrc` format (it relies
 * on `@rushstack/eslint-patch` for plugin resolution), so it is bridged into
 * flat config with `FlatCompat` rather than being reimplemented here.
 *
 * `prettier` runs last and is turned off for formatting rules, so `eslint` and
 * `prettier` can never disagree about the same line.
 */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import globals from 'globals';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

const config = [
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      '.cache/**',
      '.tmp-run/**',
      'out/**',
      'build/**',
      'dist/**',
      'coverage/**',
      'next-env.d.ts',
      // Prisma-generated client: machine-written, not ours to lint.
      'src/generated/**',
      // Local reference drop (upstream prototype), not part of this build.
      'wikimasters-clone/**',
    ],
  },

  ...compat.extends('next/core-web-vitals', 'next/typescript'),

  // Project-wide overrides.
  {
    rules: {
      // Enforce the import alias instead of deep relative paths.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../../*'],
              message: 'Use the "@/" path alias instead of traversing up from src/.',
            },
          ],
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'smart'],
    },
  },

  // Source: browser + server (Node) globals.
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },

  // Server-only code: no DOM needed, and Prisma must never be imported here.
  {
    files: ['src/lib/server/**/*.ts', 'src/lib/prisma.ts', 'prisma/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'next/image', 'lucide-react'],
              message: 'Server-only module must stay framework-agnostic.',
            },
          ],
        },
      ],
    },
  },

  // Client components.
  {
    files: ['src/**/*.tsx'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },

  // Config files run in Node and legitimately use `process`.
  {
    files: ['*.config.{js,mjs,ts}', 'prisma.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },

  // `eslint-config-prettier` must come after every other rule set so it can
  // disable the stylistic rules the configs above enabled.
  ...compat.extends('prettier'),
];

export default config;
