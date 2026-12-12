import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const Module = require('node:module')
const root = mkdtempSync(join(tmpdir(), 'cashiers-startup-'))
const settingsPath = join(root, 'startup-settings.json')
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
let loginItemEnabled = false
let registrationWorks = true
let registeredPath
let registeredArgs
let encryptionAvailable = true
let allowLogin = true
let loginCount = 0
let logoutCount = 0
const admin = { id: 'admin-1', role: 'ADMIN' }
const electron = {
  app: {
    isPackaged: false,
    getAppPath: () => 'D:\\Cashiers Report Dev',
    getLoginItemSettings: ({ path, args }) => ({
      openAtLogin:
        registrationWorks &&
        loginItemEnabled &&
        path === registeredPath &&
        args.join('|') === registeredArgs.join('|')
    }),
    setLoginItemSettings: ({ openAtLogin, path, args }) => {
      if (!registrationWorks) return
      loginItemEnabled = openAtLogin
      registeredPath = path
      registeredArgs = args
    }
  },
  safeStorage: {
    isEncryptionAvailable: () => encryptionAvailable,
    encryptString: (value) => Buffer.from(`sealed:${value}`),
    decryptString: (value) => {
      const text = value.toString()
      if (!text.startsWith('sealed:')) throw new Error('Invalid ciphertext')
      return text.slice(7)
    }
  }
}
const auth = {
  requireAdmin: () => admin,
  confirmCurrentAdminCredentials: ({ username, password }) => {
    if (username !== 'admin' || password !== 'secret') throw new Error('Invalid credentials')
  },
  login: async ({ username, password }) => {
    loginCount += 1
    if (!allowLogin || username !== 'admin' || password !== 'secret')
      throw new Error('Login failed')
    return admin
  },
  logout: async () => {
    logoutCount += 1
  }
}

try {
  const bundle = await build({
    entryPoints: [resolve('src/main/services/startup-settings-service.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron']
  })
  const originalLoad = Module._load
  Module._load = function (request, parent, isMain) {
    return request === 'electron' ? electron : originalLoad.call(this, request, parent, isMain)
  }
  const loaded = new Module(join(root, 'startup-service.cjs'))
  loaded.filename = join(root, 'startup-service.cjs')
  loaded.paths = Module._nodeModulePaths(process.cwd())
  try {
    loaded._compile(bundle.outputFiles[0].text, loaded.filename)
  } finally {
    Module._load = originalLoad
  }
  const { StartupSettingsService } = loaded.exports
  const service = new StartupSettingsService(auth, settingsPath)
  assert.equal(service.get().supported, true)
  const forbidden = new StartupSettingsService(
    {
      ...auth,
      requireAdmin: () => {
        throw new Error('Admin required')
      }
    },
    settingsPath
  )
  assert.throws(() => forbidden.get())
  assert.deepEqual(service.get(), {
    supported: true,
    launchAtLogin: false,
    autoLogin: false,
    showDashboard: false
  })
  assert.throws(() =>
    service.set({
      launchAtLogin: true,
      autoLogin: true,
      showDashboard: true,
      credentials: { username: 'admin', password: 'wrong' }
    })
  )
  assert.equal(loginItemEnabled, false)
  encryptionAvailable = false
  assert.throws(() =>
    service.set({
      launchAtLogin: true,
      autoLogin: true,
      showDashboard: true,
      credentials: { username: 'admin', password: 'secret' }
    })
  )
  encryptionAvailable = true
  const unavailablePath = new StartupSettingsService(auth, join(root, 'missing', 'settings.json'))
  assert.throws(() =>
    unavailablePath.set({
      launchAtLogin: true,
      autoLogin: true,
      showDashboard: true,
      credentials: { username: 'admin', password: 'secret' }
    })
  )
  assert.equal(loginItemEnabled, false)

  registrationWorks = false
  assert.throws(
    () => service.set({ launchAtLogin: true, autoLogin: false, showDashboard: false }),
    /Windows did not register the app/
  )
  assert.equal(loginItemEnabled, false)
  registrationWorks = true

  const enabled = service.set({
    launchAtLogin: true,
    autoLogin: true,
    showDashboard: true,
    credentials: { username: 'admin', password: 'secret' }
  })
  assert.equal(enabled.autoLogin, true)
  assert.equal(enabled.showDashboard, true)
  assert.equal(registeredPath, process.execPath)
  assert.deepEqual(registeredArgs, ['D:\\Cashiers Report Dev', '--dashboard-windows-startup'])
  const stored = readFileSync(settingsPath, 'utf8')
  assert.equal(stored.includes('secret'), false)
  assert.equal(stored.includes('admin'), false)
  assert.throws(() => service.set({ launchAtLogin: true, autoLogin: false, showDashboard: true }))

  assert.equal(await service.tryAutoLogin(), null)
  process.argv.push('--dashboard-windows-startup')
  assert.deepEqual(await service.tryAutoLogin(), { user: admin, showDashboard: true })
  assert.equal(loginCount, 1)

  service.disableAutoLogin()
  assert.equal(service.get().autoLogin, false)
  service.set({
    launchAtLogin: true,
    autoLogin: true,
    showDashboard: true,
    credentials: { username: 'admin', password: 'secret' }
  })

  allowLogin = false
  assert.equal(await service.tryAutoLogin(), null)
  assert.equal(logoutCount, 1)
  assert.equal(service.get().autoLogin, false)
  assert.equal(service.get().launchAtLogin, true)

  service.set({ launchAtLogin: false, autoLogin: false, showDashboard: false })
  assert.equal(loginItemEnabled, false)
  assert.equal(service.get().showDashboard, false)
  console.log('Windows startup settings: passed')
} finally {
  const argument = process.argv.indexOf('--dashboard-windows-startup')
  if (argument >= 0) process.argv.splice(argument, 1)
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform)
  for (const file of readdirSync(root)) unlinkSync(join(root, file))
  rmdirSync(root)
}
