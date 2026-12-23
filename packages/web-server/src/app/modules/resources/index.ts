import { initResources as initResourcesModule } from '@any-listen/app/modules/resources'
import { initSourceScores } from '@any-listen/app/modules/resources/sourceScoreStore'
import { initRoamEngine } from '@any-listen/app/modules/roam'

import { appState } from '@/app/app'
import { workers } from '@/app/worker'

export const initResources = async () => {
  void initSourceScores(appState.dataPath)
  void initRoamEngine(appState.dataPath, {
    getSeedSnapshot: () => workers.dbService.getRoamSeedSnapshot(),
    saveProfile: (profile) => workers.dbService.saveRoamProfile(profile),
  })
  initResourcesModule(workers.extensionService)
}
