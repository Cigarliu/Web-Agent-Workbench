import { transaction } from './host.js'
const products = {
  ...Object.fromEntries(
    ['room', 'beat', 'photo', 'prism', 'cafe'].map((key) => [key, () => import('../play/' + key + '.js')]),
  ),
  warehouse: () => import('./warehouse.js'),
  theatre: () => import('./theatre.js'),
  press: () => import('./press.js'),
}
self.onmessage = async ({ data: { id, app, workspace, request } }) => {
  try {
    if (!Object.hasOwn(products, app) || !/^[\w-]{1,64}$/.test(workspace)) throw Error('未知工作区')
    const { product } = await products[app]()
    const result = await transaction(product, workspace, request)
    self.postMessage({ id, result })
  } catch {
    self.postMessage({ id, error: '演示服务不可用，请检查浏览器存储。' })
  }
}
