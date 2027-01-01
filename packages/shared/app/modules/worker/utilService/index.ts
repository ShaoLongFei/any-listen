import { exposeWorker } from '../utils/worker'
import * as common from './common'

void exposeWorker<ExposedWorkerUtilService>({
  ...common,
}).then(({ remote }) => {
  remote.inited()
})

export type workerUtilServiceTypes = typeof common

export interface ExposedWorkerUtilService {
  inited: () => void
  logger: Koda.Logger
  getSettings: <T extends keyof Koda.AppSetting>(key: T) => Promise<Koda.AppSetting[T]>
}
