const DISABLED_FS_ERROR = 'Forbidden: remote fileSystemAction is disabled on web-server'

export const readRootDir = async (_refresh?: boolean): Promise<Koda.FileSystem.File[]> => {
  throw new Error(DISABLED_FS_ERROR)
}

export const readDir = async (
  _path: string,
  _fileFilter?: string[],
  _isDirOnly?: boolean
): Promise<Koda.FileSystem.File[]> => {
  throw new Error(DISABLED_FS_ERROR)
}

export const rename = async (_path: string, _newPath: string): Promise<void> => {
  throw new Error(DISABLED_FS_ERROR)
}

export const createDir = async (_path: string, _name: string): Promise<string> => {
  throw new Error(DISABLED_FS_ERROR)
}
