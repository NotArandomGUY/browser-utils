import { fetch } from '@ext/global/network'
import { Feature } from '@ext/lib/feature'
import Logger from '@ext/lib/logger'
import { WebpackRuntime, __webpack_runtime_list__, createWebpackRuntimeFromScript, interruptWebpackRuntime } from '@ext/lib/wprt'

const logger = new Logger('VIU-WEBPACK')

const onLoadExportNameCallbackMap: { [name: string]: (obj: object) => void } = {}
const onLoadPropNameCallbackMap: { [name: string]: (obj: object) => void } = {}

function onWebpackRuntimeLoaded(runtimeList: WebpackRuntime[]): void {
  const runtime = runtimeList[0]
  if (runtime == null) throw new Error('runtime is null')

  window['__webpack_runtime_list__'] = __webpack_runtime_list__

  runtime.onModuleLoadedCallback = (module) => {
    const { exports } = module
    if (exports == null || typeof exports !== 'object') return

    for (const exportName in exports) {
      if (onLoadExportNameCallbackMap[exportName] != null) return onLoadExportNameCallbackMap[exportName](exports)

      const value = (<any>exports)[exportName]
      if (value == null || typeof value !== 'object') continue

      for (const propName in value) {
        if (onLoadPropNameCallbackMap[propName] != null) return onLoadPropNameCallbackMap[propName](value)
      }
    }
  }
}

async function loadWebpackRuntime(url: string): Promise<void> {
  let script: string | undefined
  let lastError: unknown

  for (let attempts = 3; attempts > 0; --attempts) {
    try {
      const response = await fetch(url, { method: 'GET' })
      script = await response.text()
      break
    } catch (error) {
      lastError = error
    }
  }

  if (script == null) throw lastError

  createWebpackRuntimeFromScript(script)
  onWebpackRuntimeLoaded(__webpack_runtime_list__)
}

export function loadWebpackObjectByExportName<T extends object>(name: string, callback: (obj: T) => void): void {
  onLoadExportNameCallbackMap[name] = <(obj: object) => void>callback
}

export function loadWebpackObjectByPropName<T extends object>(name: string, callback: (obj: T) => void): void {
  onLoadPropNameCallbackMap[name] = <(obj: object) => void>callback
}

export default class ViuWebpackModule extends Feature {
  protected activate(): boolean {
    interruptWebpackRuntime(chunkLoadingGlobal => !['bitmovin_player', 'jwplayer'].includes(chunkLoadingGlobal.slice(12)))

    window.addEventListener('load', () => {
      const webpackChunk = document.querySelector<HTMLScriptElement>('script[src*="chunks/webpack"]')
      if (webpackChunk == null) return

      const webpackUrl = webpackChunk.src
      logger.info('initialize webpack runtime with loader:', webpackUrl)

      webpackChunk.src = ''
      webpackChunk.remove()

      loadWebpackRuntime(webpackUrl).catch(error => {
        logger.warn('failed to load runtime', error)
      })
    })

    return true
  }

  protected deactivate(): boolean {
    return false
  }
}