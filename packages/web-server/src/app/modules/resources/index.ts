import { initResources as initResourcesModule } from '@any-listen/app/modules/resources'
import { initSourceScores } from '@any-listen/app/modules/resources/sourceScoreStore'

import { appState } from '@/app/app'
import { workers } from '@/app/worker'

export const initResources = async () => {
  void initSourceScores(appState.dataPath)
  initResourcesModule(workers.extensionService)
}
