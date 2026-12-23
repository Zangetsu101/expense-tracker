const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const testFiles = ['src/test/**', 'src/**/*.test.{ts,tsx}', 'src/**/*.type-test.ts'];
const importZones = [
  {
    target: 'src/lib',
    from: ['src/features', 'src/components', 'src/app'],
    message: 'src/lib must not import from features, components or routes.',
  },
  {
    target: 'src/components',
    from: ['src/features', 'src/app'],
    message: 'src/components must not import from features or routes.',
  },
];

module.exports = defineConfig([
  expoConfig,
  {
    rules: {
      'no-nested-ternary': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json', './tsconfig.node-tests.json'],
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        // The Node test runner waits for test(). It fails a test that ends before its subtests.
        { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: 'test' }] },
      ],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'import/no-restricted-paths': ['error', { zones: importZones }],
      // This rule is slow, so only CI runs it. It ignores type-only imports.
      'import/no-cycle': process.env.CI ? 'error' : 'off',
      // import/no-restricted-paths does not check these types.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSImportType[source.value=/^(@\\u002F|\\.)/]',
          message: 'Use `import type`, so that lint can check the direction of the import.',
        },
      ],
    },
  },
  {
    files: ['index.js', 'src/**/*.{ts,tsx}'],
    ignores: testFiles,
    rules: {
      // These options replace the options above, so they repeat the zones.
      'import/no-restricted-paths': [
        'error',
        {
          zones: [
            ...importZones,
            {
              target: '.',
              from: testFiles,
              message: 'Production code must not import test code.',
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ['.expo/**', '.private/**', '.scratch/**', '.agents/**', 'dist/**', 'web-build/**'],
  },
]);
