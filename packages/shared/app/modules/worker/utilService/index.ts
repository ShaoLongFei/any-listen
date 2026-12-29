import { exposeWorker } from '../utils/worker'
import * as common from './common'

void exposeWorker<ExposedWorkerUtilService>({
  ...common,
}).then(({ remote }) => {
  remote.inited()
})

export type workerUtilSeriveTypes = typeof common

export interface ExposedWorkerUtilService {
  inited: () => void
  logger: AnyListen.Logger
  getSettings: <T extends keyof AnyListen.AppSetting>(key: T) => Promise<AnyListen.AppSetting[T]>
}
