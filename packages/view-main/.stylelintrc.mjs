import config from '@koda/eslint/stylelintrc.mjs'

export default {
  ...config,
  extends: [...config.extends, 'stylelint-config-html/svelte'],
}
