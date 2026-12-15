/**
 * Manages the native animator process used by DSH computer-use operations.
 *
 * Adapted from @deepseek-ai/dsh-cua-animations 0.3.0-rc.2 (MIT). The adaptation keeps
 * the same line-delimited JSON protocol and process supervision, but avoids Host-only
 * package imports so it can live in a self-contained local bundle.
 */
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'

const KNOWN_WARNINGS = new Set([
  'NATIVE_TRACKING_SYMBOLS', 'NATIVE_TRACKING_SUBSCRIBE', 'NATIVE_TRACKING_SELECT', 'NATIVE_TRACKING_HOOK',
  'NATIVE_BORDER', 'NATIVE_BORDER_WINDOW', 'NATIVE_FEEDBACK_CAPTURE', 'NATIVE_FEEDBACK_POINTER',
  'NATIVE_FEEDBACK_BORDER', 'NATIVE_FEEDBACK_INPUT', 'CUA border',
])

/** Create an Error carrying a short diagnostic code without depending on the Host error package. */
function failure(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

/**
 * Locate the animator executable built into this bundle.
 * @param {string} packageRoot Directory of the plugin package.
 * @param {NodeJS.Platform} platform Host platform.
 * @param {string} arch Host CPU architecture.
 * @returns {string} Absolute path to the animator executable.
 */
export function animatorExecutable(packageRoot, platform, arch) {
  return resolve(packageRoot, 'native', 'bin', `${platform}-${arch}`,
    platform === 'win32' ? 'dsh-cua-animator.exe' : 'dsh-cua-animator')
}

/** Forward each known native warning once per process and retain a bounded stderr tail for exit diagnostics. */
function observeDiagnostics(stderr, report) {
  const unseen = new Set(KNOWN_WARNINGS)
  const tailBytes = 65_536
  const maxLine = 256
  let tail = Buffer.alloc(0)
  let partial = ''

  stderr.on('error', report).on('data', (chunk) => {
    const drop = Math.max(0, tail.length + chunk.length - tailBytes)
    tail = Buffer.concat([tail.subarray(drop), chunk.subarray(-tailBytes)])
    const text = partial + chunk.toString('utf8')
    const complete = text.lastIndexOf('\n') + 1
    partial = text.slice(complete, complete + maxLine + 1)
    for (const line of text.slice(0, complete).split('\n')) {
      const separator = line.indexOf(': ')
      if (separator < 0 || line.length > maxLine || !unseen.delete(line.slice(0, separator))) continue
      report(failure(line.trimEnd(), 'CUA_GLOW_NATIVE_DIAGNOSTIC'))
    }
  })

  return () => tail.toString('utf8')
}

/** Strictly validate one reply from the animator. */
function parseReply(line) {
  let value
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isInteger(value.id)) return null
  if (value.error !== undefined && typeof value.error !== 'string') return null
  if (Object.keys(value).some(key => key !== 'id' && key !== 'error')) return null
  return value
}

/**
 * One animator child process. Instructions are one JSON object per line on standard input;
 * the process replies with {"id"} or {"id","error"}. The process is started lazily.
 */
export class Animator {
  /**
   * @param {{ spawn: (options: object) => any }} subprocess Managed subprocess service.
   * @param {string} executable Native animator executable.
   * @param {number} graceMs Grace period granted when terminating the process.
   * @param {(error: unknown) => void} report Receives diagnostics and unexpected failures.
   */
  constructor(subprocess, executable, graceMs, report) {
    this.subprocess = subprocess
    this.executable = executable
    this.graceMs = graceMs
    this.report = report
    this.current = undefined
    this.stops = new Set()
    this.lifetime = new AbortController()
    this.sequence = 0
  }

  /** Whether an animator process is currently running. */
  get running() {
    return this.current !== undefined
  }

  /**
   * Send one instruction, starting the animator when none is running.
   * @param {object} message Protocol instruction without its sequence id.
   * @returns {Promise<void>} Completion when the animator replies.
   */
  async request(message) {
    this.lifetime.signal.throwIfAborted()
    const running = this.current ??= this.start()
    const id = ++this.sequence
    const reply = Promise.withResolvers()
    running.pending.set(id, reply)
    running.stdin.write(`${JSON.stringify({ id, ...message })}\n`)

    if (message.method !== 'point') return reply.promise
    const overdue = setTimeout(() => { void this.stop(running) }, 2 * message.timeoutMs)
    return reply.promise.finally(() => { clearTimeout(overdue) })
  }

  /** Start and wire one animator child process. */
  start() {
    const handle = this.subprocess.spawn({
      argv: [this.executable],
      cwd: dirname(this.executable),
      graceMs: this.graceMs,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    })
    assert(handle.stdin && handle.stdout && handle.stderr, 'The animator requires piped standard streams')

    const stderrTail = observeDiagnostics(handle.stderr, this.report)
    const pending = new Map()
    const gone = () => {
      if (this.current === running) this.current = undefined
      for (const reply of pending.values()) reply.reject(failure('The animator exited.', 'CUA_GLOW_ANIMATOR_EXITED'))
      pending.clear()
    }
    const exited = handle.done.then((outcome) => {
      if (!running.stopping && (outcome.exitCode !== 0 || outcome.signal !== null)) {
        this.report(failure(
          `The animator exited (${String(outcome.exitCode)}, ${String(outcome.signal)}): ${stderrTail()}`,
          'CUA_GLOW_ANIMATOR_EXITED',
        ))
      }
    }, this.report).finally(gone)

    const running = { handle, stdin: handle.stdin, pending, exited }
    handle.stdin.on('error', () => {})

    const answered = (line) => {
      const reply = parseReply(line)
      if (!reply) {
        void this.stop(running)
        return
      }
      const waiting = pending.get(reply.id)
      if (!waiting) return
      pending.delete(reply.id)
      if (reply.error === undefined) waiting.resolve()
      else waiting.reject(failure(reply.error, 'CUA_GLOW_ANIMATOR_FAILED'))
    }

    let partial = ''
    handle.stdout.setEncoding('utf8').on('data', (chunk) => {
      const text = partial + chunk
      const complete = text.lastIndexOf('\n') + 1
      partial = text.slice(complete)
      text.slice(0, complete).split('\n').slice(0, -1).forEach(answered)
    })

    return running
  }

  /** Reject pending instructions, end input, terminate the process and wait for its exit. */
  stop(running) {
    if (running.stopping) return running.stopping
    const stopping = (async () => {
      this.current = undefined
      for (const reply of running.pending.values()) {
        reply.reject(failure('The animator exited.', 'CUA_GLOW_ANIMATOR_EXITED'))
      }
      running.pending.clear()
      running.stdin.destroy()
      running.handle.terminate()
      await running.exited
      await running.handle.waitForExit()
    })().catch(this.report).finally(() => { this.stops.delete(stopping) })
    running.stopping = stopping
    this.stops.add(stopping)
    return stopping
  }

  /** Reject further instructions and stop the animator. */
  async dispose() {
    this.lifetime.abort()
    if (this.current) void this.stop(this.current)
    await Promise.all(this.stops)
  }
}
