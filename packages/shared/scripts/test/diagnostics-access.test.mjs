import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const web = './packages/web-server/src/app/renderer/winMain'
const desktop = './packages/desktop/src/renderer/winMain'
const { outputFiles } = await build({
  absWorkingDir: root, stdin: { resolveDir: root, contents: `
    export { createExposeDiagnostics as web } from '${web}/rendererEvent/diagnostics'
    export { createExposeDiagnostics as desktop } from '${desktop}/rendererEvent/diagnostics'
    export { createClientDiagnostics as webClient } from '${web}/preload/diagnostics'
    export { createClientDiagnostics as desktopClient } from '${desktop}/preload/diagnostics'
  ` }, bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'electron-window', setup(b) {
    b.onResolve({ filter: /^\.\.\/main$/ }, () => ({ path: 'window', namespace: 'fixture' }))
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const getWebContents = () => globalThis.mainContents' }))
  } }],
})
const handlers = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

test('web diagnostics require password-protected main-window IPC; no writes exposed', async () => {
  const server = handlers.web(), main = { winType: 'main', keyInfo: { clientId: 'fixture' } }
  globalThis.anylisten = { config: { password: '' } }
  await assert.rejects(server.getSourceDiagnostics(main), /Forbidden/)
  globalThis.anylisten.config.password = 'fixture'
  await assert.rejects(server.getSourceDiagnostics({winType:'main'}), /Forbidden/)
  await assert.rejects(server.getSourceDiagnostics({...main, winType:'desktopLyric'}), /Forbidden/)
  const client = handlers.webClient({remote:{ getSourceDiagnostics: () => server.getSourceDiagnostics(main) }})
  assert.deepEqual(Object.keys(client), ['getSourceDiagnostics'])
  assert.equal((await client.getSourceDiagnostics()).cache.requests, 0)
  delete globalThis.anylisten
})

test('desktop diagnostics accept only the main window main frame', async () => {
  const server = handlers.desktop(), main = globalThis.mainContents = {mainFrame:{}}
  await assert.rejects(server.getSourceDiagnostics({ sender: {}, senderFrame: main.mainFrame }), /Forbidden/)
  await assert.rejects(server.getSourceDiagnostics({ sender: main, senderFrame: {} }), /Forbidden/)
  const client = handlers.desktopClient({getSourceDiagnostics: () => server.getSourceDiagnostics({sender:main,senderFrame:main.mainFrame})})
  assert.deepEqual(Object.keys(client), ['getSourceDiagnostics'])
  assert.equal((await client.getSourceDiagnostics()).cache.requests, 0)
  delete globalThis.mainContents
})

test('public HTTP router has no diagnostics endpoint', async (t) => {
  const require = createRequire(new URL('../../../web-server/package.json', import.meta.url))
  const Koa = require('koa'), Router = require('@koa/router')
  const router = new Router({ prefix: '/api' })
  const { outputFiles } = await build({
    absWorkingDir: root, stdin: { resolveDir: root, contents: `
      export { registerIpcRouter } from './packages/web-server/src/modules/ipc/index'
      export { registerProxyRouter } from './packages/web-server/src/modules/proxyServer'
    ` }, bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{name:'unused-services', setup(b) {
      b.onResolve({filter:/^(?:@\/shared\/data|\.\/(?:ipc\/)?auth|@any-listen\/app\/modules\/(?:logs|proxyServer))$/}, args => ({path:args.path, namespace:'fixture'}))
      b.onLoad({filter:/.*/, namespace:'fixture'}, () => ({ contents:'export const getLoginPassword = null, getServerId = null, authCode = null, authConnect = null, logs = null, proxyRequest = null, proxyRequestByUrl = null, getProxyUrlKey = null' }))
    }}],
  })
  const routes = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
  routes.registerIpcRouter(router); routes.registerProxyRouter(router)
  const app = new Koa(); app.use(router.routes()); const server = app.listen(0,'127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve))); await once(server,'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  assert.equal((await fetch(origin+'/api/ipc/hello')).status,200)
  for (const path of ['/api/diagnostics','/api/ipc/getSourceDiagnostics']) {
    for (const method of ['GET','POST']) assert.equal((await fetch(origin+path,{method})).status,404)
  }
})
