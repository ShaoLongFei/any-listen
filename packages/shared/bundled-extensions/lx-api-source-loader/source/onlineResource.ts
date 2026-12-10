import { getMusicUrl, getMusicUrlByScriptId, listScripts } from './isolate'
import { command, configuration, musicUtils, registerResourceAction } from './shared/hostAPI'
let scriptsReadyPromise: Promise<void> = Promise.resolve()
export const setScriptsReady = (ready: Promise<void>) => { scriptsReadyPromise = ready }

export const enumerate = async () => {
  await scriptsReadyPromise
  const [enabled = []] = await configuration.getConfigs(['enabledScripts'])
  return listScripts().filter(script => enabled.includes(script.id) && script.sources)
}

export const resolve = async (id: string, musicInfo: AnyListen_API.MusicInfoOnline, quality = '128k') => {
  const script = (await enumerate()).find(script => script.id === id)
  if (!script) throw new Error('Script disabled or not found')
  if (!script.sources?.[musicInfo.meta.source]?.includes(quality)) throw new Error('Unsupported script quality')
  const url = await getMusicUrlByScriptId(id, musicInfo, quality)
  return { url, quality }
}

export const initOnlineResource = async () => {
  await command.registerCommand('enumerate', enumerate)
  await command.registerCommand('ready', async () => { await scriptsReadyPromise })
  await command.registerCommand('resolve', resolve)
  registerResourceAction({ async musicUrl(params) {
    const quality = params.quality || '128k'
    const url = await getMusicUrl(params.musicInfo, quality)
    return { quality, url: await musicUtils.createProxyUrl(url, {}, (await configuration.getConfigs(['enabledCache']))[0]) }
  } })
}
