import { initResources as defaultInitResources } from '@any-listen/app/modules/resources'
import { initTrackSourcePreferences as defaultInitTrackSourcePreferences } from '@any-listen/app/modules/resources/candidateSources'
import { initSourceScores as defaultInitSourceScores } from '@any-listen/app/modules/resources/sourceScoreStore'
import { initRoamEngine as defaultInitRoamEngine } from '@any-listen/app/modules/roam'

import type { HostAdapter } from '../../adapter'

export interface ResourcesModuleDeps {
  initResources?: typeof defaultInitResources
  initSourceScores?: typeof defaultInitSourceScores
  initTrackSourcePreferences?: typeof defaultInitTrackSourcePreferences
  initRoamEngine?: typeof defaultInitRoamEngine
}

export const createResourcesModule = (host: HostAdapter, deps: ResourcesModuleDeps = {}) => {
  const initResourcesFn = deps.initResources ?? defaultInitResources
  const initSourceScoresFn = deps.initSourceScores ?? defaultInitSourceScores
  const initTrackSourcePreferencesFn = deps.initTrackSourcePreferences ?? defaultInitTrackSourcePreferences
  const initRoamEngineFn = deps.initRoamEngine ?? defaultInitRoamEngine

  const initResources = async () => {
    const dataPath = host.getDataPath()
    void initSourceScoresFn(dataPath)
    void initTrackSourcePreferencesFn(dataPath)
    void initRoamEngineFn(dataPath, {
      getSeedSnapshot: () => host.workers.dbService.getRoamSeedSnapshot(),
      saveProfile: (profile) => host.workers.dbService.saveRoamProfile(profile),
    })
    initResourcesFn(host.workers.extensionService)
  }

  return {
    initResources,
  }
}
