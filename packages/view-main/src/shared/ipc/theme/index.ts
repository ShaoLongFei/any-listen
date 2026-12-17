import { ipc } from '../ipc'

/** 获取主题配置（固定 B1 唱片月刊） */
export const getThemeSetting = async () => {
  return ipc.getThemeSetting()
}
