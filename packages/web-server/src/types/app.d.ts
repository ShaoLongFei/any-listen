import type { Cache } from '@koda/common/cache'
import type Koa from 'koa'

declare global {
  namespace Koda {
    type RequestContext<ResponseBodyT = unknown> = Koa.ParameterizedContext<
      Koa.DefaultState,
      {
        userIp: string
        now: number
      },
      ResponseBodyT
    >
    type Next = Koa.Next
  }

  interface Anylisten {
    dataPath: string
    config: Koda.Config
    publicStaticPaths: Cache<string>
  }

  var anylisten: Anylisten
}
