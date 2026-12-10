import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compile } from 'svelte/compiler'
import { render } from 'svelte/server'

const source = await readFile(new URL('./PreparationBadge.svelte', import.meta.url), 'utf8')
const { js } = compile(source, { generate: 'server' })
const component = js.code.replace('svelte/internal/server', import.meta.resolve('svelte/internal/server'))
const { default: Badge } = await import('data:text/javascript;base64,' + Buffer.from(component).toString('base64'))
const states = ['idle', 'resolving', 'buffering', 'ready', 'failed']
for (const locale of ['en-us', 'zh-cn', 'zh-tw']) {
  test(`five distinct visible preparation labels: ${locale}`, async () => {
    const messages = JSON.parse(await readFile(new URL(`../../../../shared/i18n/langs/${locale}.json`, import.meta.url)))
    const labels = states.map((status) => messages[`player__preparation_${status}`])
    assert.equal(new Set(labels).size, 5)
    states.forEach((status, i) => {
      assert.ok(labels[i])
      const { body } = render(Badge, { props: { status, label: labels[i], compact: true } })
      assert.ok(body.includes(`data-preparation-status="${status}"`))
      assert.ok(body.includes(`>${labels[i]}</span>`))
    })
  })
}
