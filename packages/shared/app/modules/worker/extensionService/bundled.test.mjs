import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import * as api from './bundled.ts'
const root=fileURLToPath(new URL('../../../../bundled-extensions/', import.meta.url))
import {readFile} from 'node:fs/promises'
const lock=JSON.parse(await readFile(new URL('../../../../scripts/sourceCatalog/manifest.json',import.meta.url),'utf8'))
const scripts=fileURLToPath(new URL('./internalExtension/extensions/lxSource/scripts/',import.meta.url))
test('prepare all 17 verified sources; reject mismatched lock before installation',async()=>{
  assert.equal(typeof api.verifiedSources,'function')
  const loaded=await api.verifiedSources(scripts,lock.sources)
  assert.equal(loaded.length,17)
  assert.deepEqual(loaded.map(s=>s.id),lock.sources.map(s=>s.id))
  await assert.rejects(api.verifiedSources(scripts,[{...lock.sources[0],sha256:'bad'}]),/integrity/)
})
test('fresh profile processes both pinned local archives, existing state skips them', async()=>{
  assert.equal(typeof api.seedBundled,'function')
  const ids=[]
  await api.seedBundled(root,new Set(),async(pin,bytes)=>{assert.ok(bytes.length>1000);ids.push(pin.id)})
  assert.deepEqual(ids,['online-metadata','lx-api-source-loader'])
  await api.seedBundled(root,new Set(ids),async()=>assert.fail('existing profile overwritten'))
})
