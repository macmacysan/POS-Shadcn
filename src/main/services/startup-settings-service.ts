import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { AuthenticatedUser, LoginRequest, StartupSettings } from '../../shared/contracts'
import { loginRequestSchema } from '../../shared/contracts'
import { AppError } from '../database/errors'
import { AuthService } from './auth-service'

const STARTUP_ARGUMENT = '--dashboard-windows-startup'

function startupArguments(): string[] {
  return app.isPackaged ? [STARTUP_ARGUMENT] : [app.getAppPath(), STARTUP_ARGUMENT]
}

type StoredSettings = { credential?: string; showDashboard: boolean }

export class StartupSettingsService {
  constructor(
    private readonly auth: AuthService,
    private readonly path: string
  ) {}

  static launchedByWindows(): boolean {
    return process.platform === 'win32' && process.argv.includes(STARTUP_ARGUMENT)
  }

  private supported(): boolean {
    return process.platform === 'win32'
  }

  private loginItemEnabled(): boolean {
    return this.supported()
      ? app.getLoginItemSettings({ path: process.execPath, args: startupArguments() }).openAtLogin
      : false
  }

  private readStored(): StoredSettings {
    try {
      const value = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<StoredSettings>
      return {
        credential: typeof value.credential === 'string' ? value.credential : undefined,
        showDashboard: value.showDashboard === true
      }
    } catch {
      return { showDashboard: false }
    }
  }

  private writeStored(settings: StoredSettings): void {
    const temporary = `${this.path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600 })
      renameSync(temporary, this.path)
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary)
    }
  }

  get(): StartupSettings {
    this.auth.requireAdmin()
    const stored = this.readStored()
    const launchAtLogin = this.loginItemEnabled()
    return {
      supported: this.supported(),
      launchAtLogin,
      autoLogin: launchAtLogin && Boolean(stored.credential),
      showDashboard: launchAtLogin && Boolean(stored.credential) && stored.showDashboard
    }
  }

  set(request: {
    launchAtLogin: boolean
    autoLogin: boolean
    showDashboard: boolean
    credentials?: LoginRequest
  }): StartupSettings {
    this.auth.requireAdmin()
    if (!this.supported())
      throw new AppError('FORBIDDEN', 'Windows startup is available in the installed app.')
    if (request.autoLogin && !request.launchAtLogin)
      throw new AppError('VALIDATION_ERROR', 'Enable Windows startup before automatic sign-in.')
    if (request.showDashboard && !request.autoLogin)
      throw new AppError(
        'VALIDATION_ERROR',
        'Enable automatic sign-in before showing the dashboard.'
      )

    const previous = this.readStored()
    let credential = request.autoLogin ? previous.credential : undefined
    if (request.autoLogin && request.credentials) {
      this.auth.confirmCurrentAdminCredentials(request.credentials)
      if (!safeStorage.isEncryptionAvailable())
        throw new AppError('FORBIDDEN', 'Windows protected storage is unavailable.')
      credential = safeStorage.encryptString(JSON.stringify(request.credentials)).toString('base64')
    }
    if (request.autoLogin && !credential)
      throw new AppError('VALIDATION_ERROR', 'Enter your administrator username and password.')

    const previouslyEnabled = this.loginItemEnabled()
    if (request.launchAtLogin !== previouslyEnabled) {
      try {
        app.setLoginItemSettings({
          openAtLogin: request.launchAtLogin,
          path: process.execPath,
          args: startupArguments()
        })
      } catch {
        throw new AppError('FORBIDDEN', 'Windows could not register this app at sign-in.')
      }
    }
    if (this.loginItemEnabled() !== request.launchAtLogin) {
      this.restoreLoginItem(previouslyEnabled)
      throw new AppError(
        'FORBIDDEN',
        'Windows did not register the app with the requested startup command.'
      )
    }
    try {
      this.writeStored({ credential, showDashboard: request.showDashboard })
    } catch {
      this.restoreLoginItem(previouslyEnabled)
      throw new AppError('DATABASE_ERROR', 'Startup settings could not be saved to local storage.')
    }
    return this.get()
  }

  private restoreLoginItem(openAtLogin: boolean): void {
    try {
      app.setLoginItemSettings({
        openAtLogin,
        path: process.execPath,
        args: startupArguments()
      })
    } catch {
      // Keep the original settings error when Windows also rejects rollback.
    }
  }

  disableAutoLogin(): void {
    const previous = this.readStored()
    if (previous.credential) this.writeStored({ showDashboard: false })
  }

  async tryAutoLogin(): Promise<{ user: AuthenticatedUser; showDashboard: boolean } | null> {
    if (!StartupSettingsService.launchedByWindows() || !this.loginItemEnabled()) return null
    const stored = this.readStored()
    if (!stored.credential) return null
    try {
      const credentials = loginRequestSchema.parse(
        JSON.parse(safeStorage.decryptString(Buffer.from(stored.credential, 'base64')))
      )
      const user = await this.auth.login(credentials)
      if (user.role !== 'ADMIN') throw new Error('Saved account is not an administrator.')
      return { user, showDashboard: stored.showDashboard }
    } catch {
      await this.auth.logout()
      try {
        this.disableAutoLogin()
      } catch {
        // A storage error must still fall back to the normal sign-in screen.
      }
      return null
    }
  }
}
