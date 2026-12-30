import { API_PREFIX } from '@any-listen/common/constants'
import { joinPath, sep } from '@any-listen/nodejs'

import { PUBLIC_RESOURCE_PATH as _PUBLIC_RESOURCE_PATH } from '../shared/constants'

import { sendFileStream } from './shared/stream-file'

const maxAge = 60 * 86400
const PUBLIC_RESOURCE_PATH = `${_PUBLIC_RESOURCE_PATH}/`

const resolveDefaultPublicDir = () => {
  const baseDir = typeof __dirname === 'string' ? __dirname : process.cwd()
  const isDev = typeof import.meta.env !== 'undefined' && Boolean(import.meta.env.DEV)
  let dir = joinPath(baseDir, isDev ? 'public' : '../public')
  if (!dir.endsWith(sep)) dir += sep
  return dir
}

const defaultPublicDir = resolveDefaultPublicDir()

export const createStaticFileMiddleware = (options?: { publicDir?: string }) => {
  const resolvedPublicDir = options?.publicDir
    ? options.publicDir.endsWith(sep)
      ? options.publicDir
      : `${options.publicDir}${sep}`
    : defaultPublicDir

  return async (ctx: AnyListen.RequestContext, next: AnyListen.Next): Promise<unknown> => {
    if (ctx.method == 'HEAD' || ctx.method == 'GET') {
      if (ctx.path.startsWith(PUBLIC_RESOURCE_PATH)) {
        const fileName = ctx.path.substring(PUBLIC_RESOURCE_PATH.length)
        const rawPath = global.anylisten.publicStaticPaths.get(fileName)
        if (rawPath) {
          return sendFileStream(ctx, rawPath, {
            hidden: false,
            maxAge,
            immutable: true,
            public: true,
          })
        }
      } else if (!ctx.path.startsWith(API_PREFIX)) {
        let reqPath = ctx.path
        if (reqPath.endsWith('/')) reqPath += 'index.html'
        const filePath = joinPath(resolvedPublicDir, reqPath)
        if (filePath.startsWith(resolvedPublicDir)) {
          if (reqPath === '/sw.js' || reqPath.endsWith('/sw.js')) {
            return sendFileStream(ctx, filePath, {
              noCache: true,
              root: resolvedPublicDir,
              contentType: 'application/javascript; charset=utf-8',
            })
          }
          if (reqPath.endsWith('.webmanifest')) {
            return sendFileStream(ctx, filePath, {
              noCache: true,
              root: resolvedPublicDir,
              contentType: 'application/manifest+json; charset=utf-8',
            })
          }
          return sendFileStream(
            ctx,
            filePath,
            reqPath.endsWith('.html')
              ? { noCache: true, root: resolvedPublicDir }
              : {
                  maxAge,
                  immutable: true,
                  public: true,
                  root: resolvedPublicDir,
                }
          )
        }
      }
    }
    return next()
  }
}

export default createStaticFileMiddleware()
