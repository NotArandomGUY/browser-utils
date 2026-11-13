import { defineProperties } from '@ext/global/object'
import Callback from '@ext/lib/callback'
import { Feature } from '@ext/lib/feature'
import Hook, { CallContext, HookResult } from '@ext/lib/intercept/hook'
import Logger from '@ext/lib/logger'

const { insertBefore } = Node.prototype

const logger = new Logger('YTCORE-POLYMER')

export interface YTPolymerController<Tag extends string = string> {
  is: Tag
  hostElement?: YTPolymerElement<Tag>
  isAttached?: boolean

  connectedCallback?(): void
  disconnectedCallback?(): void
}

export interface YTPolymerElement<Tag extends string = string> extends HTMLElement {
  is: Tag
  polymerController?: YTPolymerController<Tag>

  [ElementMovingSymbol]?: boolean
}

const ElementMovingSymbol = Symbol()

export const YTPolymerCreateCallback = new Callback<[controller: YTPolymerController]>()
export const YTPolymerConnectCallback = new Callback<[element: YTPolymerElement]>()
export const YTPolymerDisconnectCallback = new Callback<[element: YTPolymerElement]>()

let PolymerFakeBaseClass: (new () => YTPolymerController) | undefined
let PolymerFakeBaseClassWithoutHtml: (new () => YTPolymerController) | undefined

const lifecycleCallbackPlaceholder = (): void => { }

const defineController = (ctor: new () => YTPolymerController) => new Proxy(ctor, {
  construct(target, argArray, newTarget) {
    return onControllerCreate(Reflect.construct(target, argArray, newTarget))
  },
  apply(target, thisArg, argArray) {
    const returnValue = Reflect.apply(target, thisArg, argArray)
    onControllerCreate(returnValue || thisArg)
    return returnValue
  }
})

const onControllerCreate = <T extends YTPolymerController | undefined>(controller: T): T => {
  if (typeof controller?.is === 'string') {
    try {
      YTPolymerCreateCallback.invoke(controller)
    } catch (error) {
      logger.warn('polymer create callback error:', error)
    }
  }

  return controller
}

const onElementConnected = ({ origin, self }: CallContext<YTPolymerElement, unknown[], void>): HookResult => {
  // Ignore callbacks during move
  if (ElementMovingSymbol in self) {
    delete self[ElementMovingSymbol]
    return HookResult.EXECUTION_CONTINUE
  }

  if (typeof self.is === 'string') {
    try {
      YTPolymerConnectCallback.invoke(self)
    } catch (error) {
      logger.warn('polymer connect callback error:', error)
    }

    // In case callback exists in controller but not registered to element
    const controller = self.polymerController
    if (origin === lifecycleCallbackPlaceholder && controller?.isAttached === false) controller.connectedCallback?.()
  }

  return HookResult.EXECUTION_PASSTHROUGH
}

const onElementDisconnected = ({ origin, self }: CallContext<YTPolymerElement, unknown[], void>): HookResult => {
  // Ignore callbacks during move
  if (ElementMovingSymbol in self) return HookResult.EXECUTION_CONTINUE

  if (typeof self.is === 'string') {
    try {
      YTPolymerDisconnectCallback.invoke(self)
    } catch (error) {
      logger.warn('polymer disconnect callback error:', error)
    }

    // In case callback exists in controller but not registered to element
    const controller = self.polymerController
    if (origin === lifecycleCallbackPlaceholder && controller?.isAttached === true) controller.disconnectedCallback?.()
  }

  return HookResult.EXECUTION_PASSTHROUGH
}

const markMovingElement = (node: Node): void => {
  const element = node as YTPolymerElement
  if (typeof element.is === 'string' && 'connectedCallback' in element) {
    (node as unknown as YTPolymerElement)[ElementMovingSymbol] = true
  }

  let current = node.firstChild
  while (current != null) {
    markMovingElement(current)
    current = current.nextSibling
  }
}

export const ytpolymerMoveBefore = <T extends YTPolymerElement>(parent: Node, node: T, child: Node | null): T => {
  if (node.isConnected) {
    // Silent move
    markMovingElement(node)
    return insertBefore.call(parent, node, child) as T
  } else {
    // Normal insertion
    return parent.insertBefore(node, child)
  }
}

export default class YTCorePolymerModule extends Feature {
  public constructor() {
    super('polymer')
  }

  protected activate(): boolean {
    defineProperties(window, {
      PolymerFakeBaseClass: {
        configurable: true,
        get() {
          return PolymerFakeBaseClass
        },
        set(ctor: typeof PolymerFakeBaseClass) {
          if (typeof ctor === 'function') PolymerFakeBaseClass = defineController(ctor)
        }
      },
      PolymerFakeBaseClassWithoutHtml: {
        configurable: true,
        get() {
          return PolymerFakeBaseClassWithoutHtml
        },
        set(ctor: typeof PolymerFakeBaseClassWithoutHtml) {
          if (typeof ctor === 'function') PolymerFakeBaseClassWithoutHtml = defineController(ctor)
        }
      }
    })

    customElements.define = new Hook(customElements.define).install(({ args }) => {
      const prototype = args[1]?.prototype as Record<string, (this: YTPolymerElement, ...args: unknown[]) => void>
      if (prototype == null) return HookResult.EXECUTION_PASSTHROUGH

      let { connectedCallback, disconnectedCallback } = prototype

      if (typeof connectedCallback !== 'function') connectedCallback = lifecycleCallbackPlaceholder
      prototype.connectedCallback = new Hook(connectedCallback).install(onElementConnected).call

      if (typeof disconnectedCallback !== 'function') disconnectedCallback = lifecycleCallbackPlaceholder
      prototype.disconnectedCallback = new Hook(disconnectedCallback).install(onElementDisconnected).call

      return HookResult.EXECUTION_PASSTHROUGH
    }).call

    return true
  }

  protected deactivate(): boolean {
    return false
  }
}