import fs from 'node:fs'
import path from 'node:path'

import { STORE_NAMES } from '@any-listen/common/constants'
import AsyncFS from '@any-listen/nodejs/AsyncFS'

import { getCurrentAccountScope, isDefaultAccountScope } from '../../common/accountScope'

interface ScopePlayTimeState {
  time: number
  asyncFS: AsyncFS
  inited: boolean
  initPromise: Promise<void> | null
}

const MAX_SCOPES = 64
let dataPath = ''
const states = new Map<string, ScopePlayTimeState>()

export const initPlayTimeStore = (_dataPath: string) => {
  dataPath = _dataPath
}

const getScopeDir = (scope: string) => {
  if (!dataPath) throw new Error('Data path is not set')
  return isDefaultAccountScope(scope) ? dataPath : path.join(dataPath, 'accounts', scope)
}

const getState = (scope: string): ScopePlayTimeState => {
  let state = states.get(scope)
  if (state) {
    states.delete(scope)
    states.set(scope, state)
    return state
  }
  const dir = getScopeDir(scope)
  fs.mkdirSync(dir, { recursive: true })
  state = {
    time: 0,
    asyncFS: new AsyncFS(path.join(dir, STORE_NAMES.PLAY_TIME), { safeWrite: false }),
    inited: false,
    initPromise: null,
  }
  states.set(scope, state)
  while (states.size > MAX_SCOPES) {
    const oldest = states.keys().next().value
    if (!oldest) break
    states.delete(oldest)
  }
  return state
}

const handleInit = async (state: ScopePlayTimeState) => {
  const data = await state.asyncFS.readFile()
  if (data) {
    const parsed = parseInt(data.toString())
    state.time = Number.isNaN(parsed) ? 0 : parsed
  }
}

const init = async (scope: string): Promise<ScopePlayTimeState> => {
  const state = getState(scope)
  if (state.inited) return state
  if (!state.initPromise) {
    state.initPromise = handleInit(state)
      .then(() => {
        state.inited = true
      })
      .finally(() => {
        state.initPromise = null
      })
  }
  await state.initPromise
  return state
}

export const getPlayTime = async () => {
  const scope = getCurrentAccountScope()
  const state = await init(scope)
  return state.time
}

export const savePlayTime = async (_time: number) => {
  const scope = getCurrentAccountScope()
  const state = await init(scope)
  state.time = _time
  state.asyncFS.writeFile(state.time.toString())
}
