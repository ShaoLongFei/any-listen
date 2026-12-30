import { migrateCommonSetting } from '@any-listen/host-core/modules'

export const migrateSetting = (
  setting: Partial<AnyListen.AppSetting> | Record<string, unknown>
): Partial<AnyListen.AppSetting> => {
  return migrateCommonSetting({ ...setting }, {
    migrateHostVersion(next) {
      next['extension.ghMirrorHosts'] = global.anylisten.config['extension.ghMirrorHosts'].join('\n')
      if (global.anylisten.config.httpProxy) {
        const [host, port] = global.anylisten.config.httpProxy.split(':')
        next['network.proxy.enable'] = true
        next['network.proxy.host'] = host
        next['network.proxy.port'] = port || '80'
      } else {
        next['network.proxy.enable'] = false
        next['network.proxy.host'] = ''
        next['network.proxy.port'] = ''
      }
    },
  }) as Partial<AnyListen.AppSetting>
}
