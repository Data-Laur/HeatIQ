import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

// Linting catches real bugs (e.g. missing hook dependencies -> stale data),
// not just style. CI runs `npm run lint` and fails on errors.
export default [
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // ESLint core doesn't understand JSX usage of variables; this keeps
      // "unused var" from firing on components only used in JSX.
      // Capitalised names are components, used as <Icon /> in JSX, which core
      // ESLint doesn't count as a use. Applies to parameters too ({ Icon }).
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^[A-Z_]' }],
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true, allowExportNames: ['useDataset', 'useViewMode', 'VIEW_MODES', 'useTheme', 'useUnits'] }],
    },
  },
]
