import type { workerDBServiceTypes } from '../modules/worker/dbService'
import type { workerExtensionServiceTypes } from '../modules/worker/extensionService'
import type { workerUtilServiceTypes, ExposedWorkerUtilService } from '../modules/worker/utilService'

declare global {
  namespace Koda {
    type WorkerDBServiceListTypes = workerDBServiceTypes
    type WorkerUtilServiceTypes = workerUtilServiceTypes
    type WorkerUtilServiceExposedTypes = ExposedWorkerUtilService
    type WorkerExtensionServiceTypes = workerExtensionServiceTypes
  }
}
