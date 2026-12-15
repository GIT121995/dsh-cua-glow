/**
 * Give DSH Computer Use operations a visible desktop presence: a glowing target-window
 * border and a virtual pointer that follows pointer gestures.
 *
 * The bundle is self-contained. Event names and the animator protocol follow
 * @deepseek-ai/dsh-cua-animations 0.3.0-rc.2 (MIT, see LICENSE.upstream).
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Animator, animatorExecutable } from './animator.js'

/** Loader identity of the local plugin. */
export const name = 'cua-glow'
/** The Host service that owns the animator process. */
export const inject = ['subprocess']

const DEFAULT_TIMEOUT_MS = 10_000

/** Validate the optional timeout handled by the loader row. */
function resolveTimeout(config) {
  const value = config?.timeoutMs
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  if (!Number.isInteger(value) || value < 1 || value > 2 ** 31 - 1) {
    throw new TypeError('cua-glow: timeoutMs must be a positive integer no greater than 2147483647')
  }
  return value
}

/**
 * Track Computer Use operations and drive the native animator.
 * @param {import('@deepseek-ai/cordis').Context} ctx Owning plugin context.
 * @param {{ timeoutMs?: number } | undefined} config Optional row configuration.
 */
export function apply(ctx, config) {
  const timeoutMs = resolveTimeout(config)
  const executable = animatorExecutable(fileURLToPath(new URL('.', import.meta.url)), process.platform, process.arch)
  if (!existsSync(executable)) {
    ctx.logger.warn(`cua-glow: native animator not found at ${executable}; the effect is inactive`)
    return
  }

  const failed = (error) => { ctx.logger.warn(error) }
  const animator = new Animator(ctx.subprocess, executable, timeoutMs, failed)
  let reducedMotion = false

  ctx.inject(['cuaAnimationPreference'], (scope) => {
    const preference = scope.cuaAnimationPreference
    const applyMode = (next) => {
      if (next === reducedMotion) return
      reducedMotion = next
      if (animator.running) animator.request({ method: 'configure', reducedMotion }).catch(failed)
    }
    const follow = () => { applyMode(preference.blocked.get()) }
    scope.effect(() => preference.register())
    scope.effect(() => preference.onChange(follow))
    scope.effect(() => () => { applyMode(false) })
    follow()
  })

  const send = (message) => {
    if (!animator.running && reducedMotion) {
      animator.request({ method: 'configure', reducedMotion: true }).catch(failed)
    }
    return animator.request(message)
  }

  ctx.effect(() => () => animator.dispose(), 'cua-glow.animator')

  ctx.on('cua/operation-prepare', ({ sessionId, windowId, input }) => {
    if (input === undefined) return
    if (input.type === 'pointer') {
      // A pointer is drawn inside one window, so input naming no window cannot be shown.
      if (windowId === undefined) return
      return send({
        method: 'point',
        owner: sessionId,
        window: windowId,
        pointer: { x: input.x, y: input.y, gesture: input.gesture },
        timeoutMs,
      })
    }
    // The animator draws pointer input; key and text input remain invisible.
  })

  ctx.on('cua/operation-submit', ({ sessionId, finished }) => {
    // Window "0" is the animator's whole-desktop anchor. The pointer still uses the
    // operation's target window; only the border spans the entire screen.
    void finished.then(() => send({ method: 'settle', owner: sessionId, window: '0' })).catch(failed)
  })

  const clear = (owner) => {
    if (animator.running) animator.request({ method: 'clear', owner }).catch(failed)
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') clear(session.id)
  })
  ctx.on('agent/disposed', ({ agent }) => { clear(agent.id) })
}
