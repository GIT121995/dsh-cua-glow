import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = path => readFileSync(join(root, path), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('bundle manifest exposes the Host entry, locales, icon, and patch', () => {
  assert.equal(pkg.name, '@local/dsh-cua-glow')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(statSync(join(root, 'icon.svg')).size < 256 * 1024)

  for (const locale of ['en', 'zh']) {
    const meta = JSON.parse(read(`locale/${locale}.json`)).meta
    assert.ok(meta.title.length > 0)
    assert.ok(meta.description.length > 20)
  }
})

test('bundle patch takes over from the inert built-in animation row', () => {
  const patch = read('cordis.patch.yml')
  assert.match(patch, /- id: cua-animations\n  disabled: true/)
  assert.match(patch, /- insert:\n\s+- id: cua-glow\n\s+name: '@local\/dsh-cua-glow'/)
  assert.match(patch, /inject: \[cuaEnabled\]/)
})

test('operation completion lights the whole-desktop anchor rather than a target window', () => {
  assert.match(read('index.js'), /cua\/operation-submit[\s\S]*window: '0'/)
  assert.match(read('native/windows/animator/Win32.cs'), /GetDesktopWindow\(\)/)
  assert.match(read('native/windows/animator/WindowFeedback.cs'), /IsDesktopWindow\(h\) \|\|/)
})

test('the full-screen border includes its animated sparkle band', () => {
  const shader = read('native/window-border/BorderColor.h')
  assert.match(shader, /border_sparkles/)
  assert.match(shader, /i < 24/)
  assert.match(shader, /border_clip\(seconds \/ \.4f\)/)
  assert.doesNotMatch(shader, /seconds - 58/)
  assert.match(read('native/windows/animator/WindowBorder.cs'), /withSparkles/)
  assert.match(read('native/windows/animator/WindowBorder.cs'), /entering \? 16 : 33/)
})

test('the Windows x64 animator, its dependencies, config, and build record exist', () => {
  const bin = join(root, 'native', 'bin', `${process.platform}-${process.arch}`)
  const exe = join(bin, process.platform === 'win32' ? 'dsh-cua-animator.exe' : 'dsh-cua-animator')
  assert.ok(existsSync(exe), `missing ${exe}`)
  assert.ok(statSync(exe).size > 100_000)

  if (process.platform === 'win32' && process.arch === 'x64') {
    for (const name of [
      'dsh-cua-animator.exe.config',
      'System.Text.Json.dll',
      'System.Memory.dll',
      'System.Runtime.CompilerServices.Unsafe.dll',
      'Vortice.Direct3D12.dll',
      'Vortice.D3DCompiler.dll',
      'Vortice.DXGI.dll',
      'SharpGen.Runtime.dll',
      'SharpGen.Runtime.COM.dll',
    ]) {
      assert.ok(existsSync(join(bin, name)), `missing runtime file ${name}`)
    }

    const record = JSON.parse(read('native/bin/win32-x64/dsh-cua-animator.json'))
    assert.equal(record.platform, 'win32-x64')
    assert.equal(record.sha256, createHash('sha256').update(readFileSync(exe)).digest('hex'))

    const config = read('native/bin/win32-x64/dsh-cua-animator.exe.config')
    for (const target of ['System.Memory', 'System.Runtime.CompilerServices.Unsafe', 'System.Numerics.Vectors']) {
      assert.match(config, new RegExp(`name="${target.replaceAll('.', '\\.')}"`))
    }
    assert.match(config, /<supportedRuntime version="v4\.0" sku="\.NETFramework,Version=v4\.8"/)
  }
})

test('the runtime JavaScript only imports Node built-ins and its own modules', () => {
  for (const file of ['index.js', 'animator.js']) {
    const imports = [...read(file).matchAll(/from ['"]([^'"]+)['"]/g)].map(match => match[1])
    assert.ok(imports.length > 0)
    for (const specifier of imports) {
      assert.ok(
        specifier.startsWith('node:') || specifier.startsWith('./'),
        `${file} imports a non-bundled package: ${specifier}`,
      )
    }
  }
})
