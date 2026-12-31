import { type workerDBSeriveTypes } from '@koda/app/modules/worker/dbService'

declare global {
  // interface WorkerDBSeriveTypes {
  //   list: typeof list
  // }
  namespace Koda {
    type WorkerDBSeriveListTypes = workerDBSeriveTypes
  }
}
