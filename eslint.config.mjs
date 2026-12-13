import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // The WhatsApp worker is a separate process (DECISIONS D-018): app
  // code talks to it over its HTTP API, never through imports.
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/worker/**'],
              message:
                'App code must not import the worker. Use its HTTP API via the messaging adapter (WORKER_URL).',
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Vendored minified opus-recorder encoder worker (served statically).
    'public/opus/**',
  ]),
]);

export default eslintConfig;
