import { app, shell, BrowserWindow, Menu, Tray, nativeImage, screen } from 'electron'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'

import { openDatabase } from './database/database'
import { ExpenseRepository } from './database/expense-repository'
import { ReportRepository } from './database/report-repository'
import { registerExpenseIpc } from './ipc/expenses'
import { registerReportIpc } from './ipc/reports'
import { ExpenseService } from './services/expense-service'
import { ReportService } from './services/report-service'
import { InstallmentService } from './services/installment-service'
import { registerInstallmentIpc } from './ipc/installments'
import { FinanceAccountService } from './services/finance-account-service'
import { registerFinanceAccountIpc } from './ipc/finance-accounts'
import { UserRepository } from './database/user-repository'
import { AuthService } from './services/auth-service'
import { StartupSettingsService } from './services/startup-settings-service'
import { registerStartupIpc } from './ipc/startup'
import { registerAuthIpc } from './ipc/auth'
import { LoginPreviewService } from './services/login-preview-service'
import { DashboardRepository } from './database/dashboard-repository'
import { DashboardService } from './services/dashboard-service'
import { registerDashboardIpc } from './ipc/dashboard'
import { DailyReportRepository } from './database/daily-report-repository'
import { DailyReportService } from './services/daily-report-service'
import { registerDailyReportIpc } from './ipc/daily-reports'
import { CatalogOptionRepository } from './database/catalog-option-repository'
import { CatalogOptionService } from './services/catalog-option-service'
import { registerCatalogOptionIpc } from './ipc/catalog-options'
import { registerWindowIpc, showWindowMenu } from './ipc/window'
import { registerGeocodingIpc } from './ipc/geocoding'
import { registerPdfExportIpc } from './ipc/pdf-export'
import { registerGoogleSyncIpc } from './ipc/google-sync'
import { registerBackupIpc } from './ipc/backups'
import { registerProductCatalogIpc } from './ipc/product-catalog'
import { registerEntryHistoryIpc } from './ipc/entry-history'
import { AuditRepository } from './database/audit-repository'
import { EntryHistoryService } from './services/entry-history-service'
import { InstallmentRulesRepository } from './database/installment-rules-repository'
import { InstallmentRulesService } from './services/installment-rules-service'
import { registerInstallmentRulesIpc } from './ipc/installment-rules'
import { GeocodingService } from './services/geocoding-service'
import { TelegramSettingsService } from './services/telegram-settings-service'
import { registerUserProfilesIpc } from './ipc/user-profiles'
import { registerUpdaterIpc } from './ipc/updater'
import { UserProfilesService } from './services/user-profiles-service'
import { AccountSpreadsheetService } from './services/account-spreadsheet-service'
import { FinanceAccountRepository } from './database/finance-account-repository'
import { ProductCatalogRepository } from './database/product-catalog-repository'
import { GoogleSheetsClient } from './services/google-sheets-client'
import { googleSheetSources } from './config/google-sheets'
import { GoogleSheetSyncService } from './services/google-sheet-sync-service'
import { CrossBranchPaymentRelayService } from './services/cross-branch-payment-relay-service'
import { GoogleDriveSnapshotService } from './services/google-drive-snapshot-service'
import { ProductCatalogService } from './services/product-catalog-service'
import { BackupService } from './services/backup-service'
import { installPortableDatabase } from './services/portable-database-install'
import { OnlineBackupRevisionService } from './services/online-backup-revision-service'
import { InstallmentRepository } from './database/installment-repository'
import {
  authIpcChannels,
  googleSyncIpcChannels,
  type CrossBranchPaymentReceipt,
  type GoogleSyncProgress,
  windowIpcChannels
} from '../shared/contracts'

let database: ReturnType<typeof openDatabase> | undefined
let accountSpreadsheet: AccountSpreadsheetService | undefined
let googleSheets: GoogleSheetsClient | undefined
let initialRecoveryRequired = false
let mainWindow: BrowserWindow | undefined
let dashboardWidget: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let adminSignedIn = false
let adminDashboardSyncTimer: NodeJS.Timeout | undefined
let widgetBoundsSaveTimer: NodeJS.Timeout | undefined
let showAfterStartup = false

const previousUserDataPath = app.getPath('userData')
const stableUserDataPath = join(app.getPath('appData'), 'cashiers-report')
app.setPath('userData', stableUserDataPath)

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      showAfterStartup = true
      return
    }
    showMainWindow()
  })
}

type WidgetBounds = { x: number; y: number; width: number; height: number }

function dashboardWidgetBoundsPath(): string {
  return join(app.getPath('userData'), 'desktop-dashboard-widget.json')
}

function readDashboardWidgetBounds(): WidgetBounds | undefined {
  try {
    const saved = JSON.parse(
      readFileSync(dashboardWidgetBoundsPath(), 'utf8')
    ) as Partial<WidgetBounds>
    if (![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return undefined
    const display = screen.getDisplayMatching(saved as WidgetBounds)
    const area = display.workArea
    const width = Math.min(area.width, Math.max(340, saved.width!))
    const height = Math.min(area.height, Math.max(360, saved.height!))
    return {
      x: Math.min(Math.max(saved.x!, area.x), area.x + area.width - width),
      y: Math.min(Math.max(saved.y!, area.y), area.y + area.height - height),
      width,
      height
    }
  } catch {
    return undefined
  }
}

function saveDashboardWidgetBounds(): void {
  if (!dashboardWidget || dashboardWidget.isDestroyed()) return
  if (widgetBoundsSaveTimer) clearTimeout(widgetBoundsSaveTimer)
  widgetBoundsSaveTimer = undefined
  try {
    writeFileSync(dashboardWidgetBoundsPath(), JSON.stringify(dashboardWidget.getBounds()))
  } catch {
    console.warn('Could not save dashboard widget position.')
  }
}

function scheduleDashboardWidgetBoundsSave(): void {
  if (widgetBoundsSaveTimer) clearTimeout(widgetBoundsSaveTimer)
  widgetBoundsSaveTimer = setTimeout(saveDashboardWidgetBounds, 500)
  widgetBoundsSaveTimer.unref()
}

function startAdminDashboardSync(googleSync: GoogleDriveSnapshotService): void {
  if (adminDashboardSyncTimer) clearInterval(adminDashboardSyncTimer)
  adminDashboardSyncTimer = setInterval(() => {
    void googleSync.refreshAll().catch(() => undefined)
  }, 60_000)
  adminDashboardSyncTimer.unref()
}

function stopAdminDashboardSync(): void {
  if (adminDashboardSyncTimer) clearInterval(adminDashboardSyncTimer)
  adminDashboardSyncTimer = undefined
}

function createDashboardWidget(): void {
  if (process.platform !== 'win32' || (dashboardWidget && !dashboardWidget.isDestroyed())) return
  const savedBounds = readDashboardWidgetBounds()
  const workArea = screen.getPrimaryDisplay().workArea
  dashboardWidget = new BrowserWindow({
    title: 'Cashiers Report Dashboard',
    frame: false,
    skipTaskbar: true,
    width: savedBounds?.width ?? 420,
    height: savedBounds?.height ?? 700,
    x: savedBounds?.x ?? Math.max(workArea.x, workArea.x + workArea.width - 380),
    y: savedBounds?.y ?? workArea.y + 24,
    minWidth: 360,
    minHeight: 560,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  dashboardWidget.setSkipTaskbar(true)
  dashboardWidget.on('close', (event) => {
    saveDashboardWidgetBounds()
    if (!quitting) {
      event.preventDefault()
      dashboardWidget?.hide()
    }
  })
  dashboardWidget.on('move', scheduleDashboardWidgetBoundsSave)
  dashboardWidget.on('resize', scheduleDashboardWidgetBoundsSave)
  dashboardWidget.on('closed', () => {
    dashboardWidget = undefined
  })
  if (is.dev && process.env['ELECTRON_RENDERER_URL'])
    void dashboardWidget.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#desktop-widget`)
  else
    void dashboardWidget.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: 'desktop-widget'
    })
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.maximize()
  mainWindow.show()
  mainWindow.focus()
}

function createBackgroundTray(): void {
  if (process.platform !== 'win32' || tray) return
  tray = new Tray(nativeImage.createFromPath(icon))
  tray.setToolTip('Cashiers Report')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Cashiers Report', click: showMainWindow },
      {
        label: 'Show dashboard widget',
        click: () => {
          if (!adminSignedIn) return
          createDashboardWidget()
          dashboardWidget?.show()
          dashboardWidget?.setSkipTaskbar(true)
        }
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('double-click', showMainWindow)
}

function sendGoogleSyncProgress(progress: GoogleSyncProgress): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(googleSyncIpcChannels.progress, progress)
  }
}

function sendCrossBranchPaymentReceipt(receipt: CrossBranchPaymentReceipt): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed())
      window.webContents.send(googleSyncIpcChannels.paymentReceived, receipt)
  }
}

function copyDatabaseWithWal(sourcePath: string, targetPath: string): void {
  copyFileSync(sourcePath, targetPath)
  for (const suffix of ['-wal', '-shm']) {
    const sourceSidecar = `${sourcePath}${suffix}`
    if (existsSync(sourceSidecar)) copyFileSync(sourceSidecar, `${targetPath}${suffix}`)
  }
}

function installInitialDatabase(
  stagedPath: string,
  databasePath: string,
  preserveCurrent = false
): void {
  database?.close()
  database = undefined
  const datedPath = `${databasePath}.${preserveCurrent ? 'recovery' : 'uninitialized'}-${new Date().toISOString().replace(/[:.]/g, '-')}`
  if (existsSync(databasePath)) renameSync(databasePath, datedPath)
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${databasePath}${suffix}`
    if (existsSync(sidecar)) {
      if (preserveCurrent) renameSync(sidecar, `${datedPath}${suffix}`)
      else unlinkSync(sidecar)
    }
  }
  renameSync(stagedPath, databasePath)
}

function createWindow(showOnReady = true): BrowserWindow {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1300,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    frame: process.platform !== 'win32',
    transparent: process.platform === 'win32',
    backgroundColor: process.platform === 'win32' ? '#00000000' : undefined,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  if (process.platform === 'win32') {
    mainWindow.on('close', (event) => {
      if (!quitting) {
        event.preventDefault()
        mainWindow.hide()
      }
    })
  }

  mainWindow.on('ready-to-show', () => {
    if (showOnReady) {
      mainWindow.maximize()
      mainWindow.show()
    }
  })
  mainWindow.on('maximize', () => {
    mainWindow.webContents.send(windowIpcChannels.maximizedChanged, true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send(windowIpcChannels.maximizedChanged, false)
  })
  if (process.platform === 'win32') {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.alt && input.key === ' ') {
        event.preventDefault()
        showWindowMenu(mainWindow)
      }
    })
  }

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev) {
    mainWindow.webContents.on('console-message', (event) => {
      const output = `[Renderer] ${event.sourceId}:${event.lineNumber} ${event.message}`
      if (event.level === 'error') console.error(output)
      else console.info(output)
    })
  }

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return mainWindow
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return

  // Match the installed shortcut's appId in electron-builder.yml.
  electronApp.setAppUserModelId('com.electron.app')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  try {
    mkdirSync(stableUserDataPath, { recursive: true })

    const databasePath = join(stableUserDataPath, 'cashiers-report.db')
    const initialRecoveryPath = join(stableUserDataPath, 'initial-recovery.json')
    const legacyDatabasePaths = [
      join(stableUserDataPath, 'cashiers-report.sqlite'),
      join(previousUserDataPath, 'cashiers-report.db'),
      join(previousUserDataPath, 'cashiers-report.sqlite')
    ]
    const legacyDatabasePath = legacyDatabasePaths.find(
      (candidate) => candidate !== databasePath && existsSync(candidate)
    )
    if (!existsSync(databasePath) && legacyDatabasePath) {
      copyDatabaseWithWal(legacyDatabasePath, databasePath)
    }
    if (!existsSync(databasePath) && !legacyDatabasePath)
      writeFileSync(initialRecoveryPath, JSON.stringify({ required: true }))
    initialRecoveryRequired = existsSync(initialRecoveryPath)
    database = openDatabase(databasePath)
    const userRepository = new UserRepository(database)
    const authService = new AuthService(userRepository)
    const startupSettings = new StartupSettingsService(
      authService,
      join(stableUserDataPath, 'startup-settings.json')
    )
    googleSheets = new GoogleSheetsClient()
    accountSpreadsheet = new AccountSpreadsheetService(userRepository, googleSheets)
    const backupService = new BackupService(database, databasePath, googleSheets)
    const legacyGoogleSync = new GoogleSheetSyncService(
      database,
      googleSheets,
      authService,
      sendGoogleSyncProgress
    )
    const installmentRepository = new InstallmentRepository(database)
    const crossBranchRelay = new CrossBranchPaymentRelayService(
      database,
      googleSheets,
      authService,
      installmentRepository,
      async () => (await legacyGoogleSync.listRecords()).rows,
      (branch, contractId) => legacyGoogleSync.getCachedInstallmentWorkspace(branch, contractId),
      sendCrossBranchPaymentReceipt
    )
    const crossBranchRelayTimer = setInterval(() => {
      void crossBranchRelay.sync().catch(() => undefined)
    }, 60_000)
    crossBranchRelayTimer.unref()
    const googleSync = new GoogleDriveSnapshotService(
      database,
      databasePath,
      join(stableUserDataPath, 'drive-snapshots'),
      new BackupService(database, databasePath),
      googleSheets,
      authService,
      sendGoogleSyncProgress,
      legacyGoogleSync
    )
    const onlineBackupRevisions = new OnlineBackupRevisionService(
      database,
      databasePath,
      join(stableUserDataPath, 'online-backup-revisions'),
      new BackupService(database, databasePath),
      googleSheets
    )
    registerGoogleSyncIpc(googleSync)
    registerBackupIpc(
      backupService,
      onlineBackupRevisions,
      authService,
      (stagedPath) => {
        installInitialDatabase(stagedPath, databasePath, true)
        app.relaunch()
        app.quit()
      },
      (stagedPath) => {
        installPortableDatabase(
          backupService,
          stagedPath,
          databasePath,
          () => {
            database?.close()
            database = undefined
          },
          () => app.relaunch(),
          () => app.quit()
        )
      }
    )
    registerCatalogOptionIpc(
      new CatalogOptionService(new CatalogOptionRepository(database), authService)
    )
    registerProductCatalogIpc(
      new ProductCatalogService(new ProductCatalogRepository(database), googleSheets)
    )
    registerInstallmentRulesIpc(
      new InstallmentRulesService(new InstallmentRulesRepository(database), authService)
    )
    registerExpenseIpc(
      new ExpenseService(
        new ExpenseRepository(database),
        authService,
        googleSync,
        new ExpenseRepository(database, true)
      ),
      () => googleSync.queueActiveBranchUpload()
    )
    registerReportIpc(
      new ReportService(new ReportRepository(database), authService, googleSync),
      () => googleSync.queueActiveBranchUpload()
    )
    registerDailyReportIpc(
      new DailyReportService(new DailyReportRepository(database), authService, googleSync),
      () => googleSync.queueActiveBranchUpload()
    )
    registerDashboardIpc(
      new DashboardService(new DashboardRepository(database), authService, googleSync)
    )
    registerInstallmentIpc(
      new InstallmentService(installmentRepository, authService, crossBranchRelay, googleSync),
      authService,
      () => googleSync.queueActiveBranchUpload()
    )
    registerFinanceAccountIpc(
      new FinanceAccountService(new FinanceAccountRepository(database), authService, googleSync),
      authService,
      () => googleSync.queueActiveBranchUpload()
    )
    registerGeocodingIpc(new GeocodingService())
    const telegramSettings = new TelegramSettingsService(
      googleSheets,
      googleSheetSources.credentials
    )
    registerUserProfilesIpc(new UserProfilesService(userRepository, authService))
    const onAuthenticated = async (
      user: ReturnType<AuthService['requireSession']>,
      showWidget = true
    ): Promise<void> => {
      if (user.role === 'ADMIN') {
        adminSignedIn = true
        if (showWidget) createDashboardWidget()
        await googleSync.refreshAll()
        startAdminDashboardSync(googleSync)
        return
      }
      void crossBranchRelay.sync().catch(() => undefined)
      if (initialRecoveryRequired) return
      onlineBackupRevisions.queueDailyRevision(
        user.branch as 'Goa' | 'Tinambac' | 'Tigaon' | 'Lagonoy'
      )
      const branches = ['Goa', 'Tinambac', 'Tigaon', 'Lagonoy'] as const
      await Promise.all(
        branches.map((branch) =>
          branch === user.branch
            ? googleSync.uploadActiveBranch().catch(() => undefined)
            : googleSync.syncBranch(branch).catch(() => undefined)
        )
      )
    }
    const closeAdminSession = (): void => {
      adminSignedIn = false
      stopAdminDashboardSync()
      saveDashboardWidgetBounds()
      dashboardWidget?.destroy()
      dashboardWidget = undefined
    }
    const onLogout = (): void => {
      if (authService.currentSession()?.role === 'ADMIN') startupSettings.disableAutoLogin()
      closeAdminSession()
    }
    registerAuthIpc(
      authService,
      onAuthenticated,
      async () => {
        await accountSpreadsheet?.sync()
      },
      new LoginPreviewService(
        userRepository,
        new DailyReportRepository(database),
        new InstallmentRepository(database)
      ),
      {
        required: () => initialRecoveryRequired,
        restore: async (branch) => {
          const stagedPath = await googleSync.prepareInitialRestore(branch)
          if (stagedPath) installInitialDatabase(stagedPath, databasePath)
          else authService.setCashierLoginBranch(branch)
          unlinkSync(initialRecoveryPath)
          initialRecoveryRequired = false
          app.relaunch()
          app.quit()
        }
      },
      onLogout
    )
    registerStartupIpc(startupSettings)
    registerPdfExportIpc(telegramSettings)
    registerEntryHistoryIpc(
      new EntryHistoryService(
        new AuditRepository(database),
        new ExpenseRepository(database),
        new DailyReportRepository(database),
        authService,
        googleSync
      )
    )
    registerWindowIpc((workspace) => {
      showMainWindow()
      mainWindow?.webContents.send(windowIpcChannels.workspaceRequested, workspace)
    })
    const accountSyncCount = await accountSpreadsheet?.sync()
    let dashboardOnly = false
    const automatic = await startupSettings.tryAutoLogin()
    if (automatic) {
      try {
        await onAuthenticated(automatic.user, automatic.showDashboard)
        dashboardOnly = automatic.showDashboard
      } catch {
        await authService.logout()
        closeAdminSession()
      }
    }
    mainWindow = createWindow(!dashboardOnly || showAfterStartup)
    createBackgroundTray()
    registerUpdaterIpc()
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow?.webContents.send(authIpcChannels.accountSyncCompleted, accountSyncCount ?? -1)
    })

    app.on('activate', function () {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no windows open.
      showMainWindow()
    })
  } catch (error) {
    console.error('Application initialization failed.', error)
    app.quit()
  }
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    app.quit()
  }
})

app.on('before-quit', () => {
  quitting = true
  saveDashboardWidgetBounds()
  stopAdminDashboardSync()
  tray?.destroy()
  tray = undefined
  database?.close()
  database = undefined
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
