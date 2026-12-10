// Only loaded by the private test host, including its Node workers.
const { Socket } = require('node:net')
const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof first === 'object' ? first.host : args[1]
  if (typeof host === 'string' && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('Fixture blocked non-loopback socket')
  return connect.apply(this, args)
}
