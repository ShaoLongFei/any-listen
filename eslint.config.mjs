import config from '@koda/eslint/eslint.config.mjs'

/** @type {import('eslint').Linter.Config[]} */
export default [
  ...config,
  {
    ignores: ['build'],
  },
]
