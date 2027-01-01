import { initResources as defaultInitResources } from '@koda/app/modules/resources'
import { initSourceScores as defaultInitSourceScores } from '@koda/app/modules/resources/sourceScoreStore'
import { initRoamEngine as defaultInitRoamEngine } from '@koda/app/modules/roam'

import type { HostAdapter } from '../../adapter'

export interface ResourcesModuleDeps {
  initResources?: typeof defaultInitResources
  initSourceScores?: typeof defaultInitSourceScores
  initRoamEngine?: typeof defaultInitRoamEngine
}

export const createResourcesModule = (host: HostAdapter, deps: ResourcesModuleDeps = {}) => {
  const initResourcesFn = deps.initResources ?? defaultInitResources
  const initSourceScoresFn = deps.initSourceScores ?? defaultInitSourceScores
  const initRoamEngineFn = deps.initRoamEngine ?? defaultInitRoamEngine

  const initResources = async () => {
    const dataPath = host.getDataPath()
    const db = host.workers.dbService
    const hasScoreDb = typeof db?.cacheSourceScoreLoadAll === 'function'
    const hasRoamGraphDb = typeof db?.cacheRoamGraphLoadAll === 'function'

    void initSourceScoresFn(
      dataPath,
      hasScoreDb
        ? {
            loadAll: () => db.cacheSourceScoreLoadAll(),
            upsert: (row) => db.cacheSourceScoreUpsert(row),
            replaceAll: (rows) => db.cacheSourceScoreReplaceAll(rows),
          }
        : undefined
    )
    void initRoamEngineFn(
      dataPath,
      {
        getSeedSnapshot: () => host.workers.dbService.getRoamSeedSnapshot(),
        saveProfile: (profile) => host.workers.dbService.saveRoamProfile(profile),
      },
      hasRoamGraphDb
        ? {
            loadAll: (now) => db.cacheRoamGraphLoadAll(now),
            upsert: (row) => db.cacheRoamGraphUpsert(row),
            pruneExpired: (now) => db.cacheRoamGraphPruneExpired(now),
          }
        : undefined
    )
    initResourcesFn(host.workers.extensionService)
  }

  return {
    initResources,
  }
}
