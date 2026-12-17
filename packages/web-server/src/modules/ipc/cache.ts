import { createCache } from '@any-listen/common/cache'

const cache = createCache({
  ttl: 1000 * 60 * 60 * 24 * 7,
})

export default cache
