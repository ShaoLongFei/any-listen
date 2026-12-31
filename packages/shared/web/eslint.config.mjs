import { jsBrowser, typescript, typescriptParser } from '@koda/eslint/eslint.config.mjs'

/** @type {import('eslint').Linter.Config[]} */
export default [
  jsBrowser,
  typescript,
  {
    languageOptions: {
      parserOptions: {
        parser: typescriptParser,
      },
    },
  },
]
