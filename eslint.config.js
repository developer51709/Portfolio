import js from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import prettier from 'eslint-plugin-prettier';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';

export default [
  {
    ignores: [
      'dist/**',
      'dist-server/**',
      'node_modules/**',
      'artifacts/**',
      'public/**',
      '.vscode/**',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 2020, sourceType: 'module' },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      prettier,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...tseslint.configs.recommended.rules,
      // TypeScript already reports undefined identifiers, and it understands
      // type-only names that no-undef mistakes for globals.
      'no-undef': 'off',
      // The hooks plugin's recommended set now includes React Compiler rules
      // (set-state-in-effect, refs, purity...); keep the two rules this repo has
      // always enforced and adopt the compiler rules separately.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Since 0.5 this rule flags helper exports in modules that also export a
      // component; fast refresh reloads those modules instead of preserving state.
      'react-refresh/only-export-components': 'off',
      'prettier/prettier': 'error',
    },
  },
  prettierConfig,
];
