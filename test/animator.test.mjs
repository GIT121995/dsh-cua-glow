import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import test from 'node:test'
import { Animator, animatorExecutable } from '../animator.js'

function createHarness() {
  const messages = []
  const stdout = new EventEmitter()
  stdout.setEncoding = function () { return this }
  const stderr = new EventEmitter()
  const stdin = new EventEmitter()
  stdin.write = (line) => {
    messages.push(JSON.parse(line))
    return true
  }
  stdin.destroy = () => { stdin.destroyed = true }
  let terminated = false
  let finishDone
  let finishExit
  const done = new Promise((resolveDone) => { finishDone = resolveDone })
  const exit = new Promise((resolveExit) => { finishExit = resolveExit })
  const handle = {
    stdin,
    stdout,
    stderr,
    done,
    waitForExit: () => exit,
    terminate() {
      if (terminated) return
      terminated = true
      finishDone({ exitCode: 0, signal: null })
      finishExit()
    },
  }
  let spawns = 0
  return {
    messages,
    stdout,
    stderr,
    subprocess: {
      spawn(options) {
        spawns += 1
        assert.deepEqual(options.argv, ['C:\\fake\\dsh-cua-animator.exe'])
        return handle
      },
    },
    reply(id, error) {
      stdout.emit('data', `${JSON.stringify(error === undefined ? { id } : { id, error })}\n`)
    },
    isTerminated: () => terminated,
    spawns: () => spawns,
  }
}

test('animatorExecutable names the built Windows binary', () => {
  assert.equal(
    animatorExecutable('C:\\plugin', 'win32', 'x64'),
    resolve('C:\\plugin', 'native', 'bin', 'win32-x64', 'dsh-cua-animator.exe'),
  )
  assert.equal(
    animatorExecutable('/plugin', 'darwin', 'arm64'),
    resolve('/plugin', 'native', 'bin', 'darwin-arm64', 'dsh-cua-animator'),
  )
})

test('point waits for the animator reply and disposes its child', async () => {
  const harness = createHarness()
  const errors = []
  const animator = new Animator(harness.subprocess, 'C:\\fake\\dsh-cua-animator.exe', 100, error => errors.push(error))
  const pending = animator.request({
    method: 'point', owner: 'session-a', window: 'window-a',
    pointer: { x: 10, y: 20, gesture: { kind: 'move' } }, timeoutMs: 500,
  })

  assert.equal(harness.spawns(), 1)
  assert.equal(harness.messages.length, 1)
  assert.deepEqual(harness.messages[0].pointer, { x: 10, y: 20, gesture: { kind: 'move' } })
  assert.equal(animator.running, true)

  harness.reply(harness.messages[0].id)
  await pending
  assert.equal(errors.length, 0)

  await animator.dispose()
  assert.equal(animator.running, false)
  assert.equal(harness.isTerminated(), true)
})

test('concurrent replies resolve their matching requests and surface errors', async () => {
  const harness = createHarness()
  const errors = []
  const animator = new Animator(harness.subprocess, 'C:\\fake\\dsh-cua-animator.exe', 100, error => errors.push(error))
  const first = animator.request({ method: 'settle', owner: 'one', window: 'w1' })
  const second = animator.request({ method: 'settle', owner: 'two', window: 'w2' })

  assert.equal(harness.messages.length, 2)
  harness.reply(harness.messages[1].id)
  await second
  harness.reply(harness.messages[0].id, 'bad pointer')
  await assert.rejects(first, /bad pointer/)
  assert.equal(errors.length, 0)
  await animator.dispose()
})

test('a malformed reply stops the animator and rejects outstanding requests', async () => {
  const harness = createHarness()
  const errors = []
  const animator = new Animator(harness.subprocess, 'C:\\fake\\dsh-cua-animator.exe', 100, error => errors.push(error))
  const pending = animator.request({ method: 'clear', owner: 'session-a' })

  harness.stdout.emit('data', 'not-json\n')
  await assert.rejects(pending, /animator exited/i)
  assert.equal(animator.running, false)
  assert.equal(harness.isTerminated(), true)
  assert.equal(errors.length, 0)
  await animator.dispose()
})

test('dispose stops the process and rejects later instructions', async () => {
  const harness = createHarness()
  const animator = new Animator(harness.subprocess, 'C:\\fake\\dsh-cua-animator.exe', 100, () => {})
  const pending = animator.request({ method: 'settle', owner: 'session-a', window: 'window-a' })
  const rejection = assert.rejects(pending, /animator exited/i)
  await animator.dispose()
  await rejection
  await assert.rejects(animator.request({ method: 'clear', owner: 'session-a' }))
})

test('native warnings are forwarded once', async () => {
  const harness = createHarness()
  const errors = []
  const animator = new Animator(harness.subprocess, 'C:\\fake\\dsh-cua-animator.exe', 100, error => errors.push(error))
  const pending = animator.request({ method: 'clear', owner: 'session-a' })

  harness.stderr.emit('data', Buffer.from('NATIVE_TRACKING_HOOK: denied\nNATIVE_TRACKING_HOOK: denied\n'))
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /NATIVE_TRACKING_HOOK/)
  harness.reply(harness.messages[0].id)
  await pending
  await animator.dispose()
})
