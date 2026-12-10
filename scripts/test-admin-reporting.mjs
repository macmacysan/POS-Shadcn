import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, '.admin-reporting-test-build')
const work = mkdtempSync(join(tmpdir(), 'cashiers-drive-records-'))
const require = createRequire(import.meta.url)

let live
try {
  execFileSync(
    process.execPath,
    [
      resolve(root, 'node_modules/typescript/bin/tsc'),
      '--target',
      'ES2022',
      '--module',
      'commonjs',
      '--esModuleInterop',
      '--skipLibCheck',
      '--rootDir',
      resolve(root, 'src'),
      '--outDir',
      output,
      resolve(root, 'src/main/database/database.ts'),
      resolve(root, 'src/main/database/migrations.ts'),
      resolve(root, 'src/main/database/user-repository.ts'),
      resolve(root, 'src/main/database/installment-repository.ts'),
      resolve(root, 'src/main/services/auth-service.ts'),
      resolve(root, 'src/main/services/backup-service.ts'),
      resolve(root, 'src/main/services/google-drive-snapshot-service.ts'),
      ...['dashboard', 'daily-report', 'expense', 'installment', 'finance-account'].map((name) =>
        resolve(root, `src/main/services/${name}-service.ts`)
      )
    ],
    { stdio: 'inherit' }
  )
  const Database = require('better-sqlite3')
  const { runMigrations } = require(resolve(output, 'main/database/migrations.js'))
  const { UserRepository } = require(resolve(output, 'main/database/user-repository.js'))
  const { InstallmentRepository } = require(
    resolve(output, 'main/database/installment-repository.js')
  )
  const { AuthService } = require(resolve(output, 'main/services/auth-service.js'))
  const { BackupService } = require(resolve(output, 'main/services/backup-service.js'))
  const { GoogleDriveSnapshotService } = require(
    resolve(output, 'main/services/google-drive-snapshot-service.js')
  )
  const load = (name) => require(resolve(output, `main/${name}.js`))
  const { DailyReportRepository } = load('database/daily-report-repository')
  const { ExpenseRepository } = load('database/expense-repository')
  const { DashboardRepository } = load('database/dashboard-repository')
  const { DailyReportService } = load('services/daily-report-service')
  const { ExpenseService } = load('services/expense-service')
  const { DashboardService } = load('services/dashboard-service')
  const { InstallmentService } = load('services/installment-service')
  const branches = ['Goa', 'Tinambac', 'Tigaon', 'Lagonoy']
  process.env.CASHIERS_BACKUP_KEY = 'test-only-admin-key'
  const livePath = join(work, 'live.db')
  live = new Database(livePath)
  runMigrations(live)
  const users = new UserRepository(live)
  users.setCashierLoginBranch('Goa')
  users.createAccount({ username: 'admin', password: 'admin123', branch: 'Goa', role: 'ADMIN' })
  users.createAccount({
    username: 'cashier',
    password: 'cashier123',
    branch: 'Goa',
    role: 'CASHIER'
  })
  const auth = new AuthService(users)
  const remote = new Map()
  let downloads = 0
  let uploads = 0
  let failedBranch
  let corruptBranch
  let revision = '1'
  const date = '2026-12-01'
  for (const [index, branch] of branches.entries()) {
    const path = join(work, `${branch}-source.db`)
    const db = new Database(path)
    runMigrations(db)
    const fixtureUsers = new UserRepository(db)
    fixtureUsers.setCashierLoginBranch(branch)
    fixtureUsers.createAccount({
      username: 'fixture',
      password: 'cashier123',
      branch,
      role: 'CASHIER'
    })
    const cashier = fixtureUsers.authenticate({ username: 'fixture', password: 'cashier123' })
    const reports = new DailyReportRepository(db)
    const report = reports.resolveActive(
      { branchId: cashier.branchId, cashierUserId: cashier.id, businessDate: date },
      cashier.id
    )
    db.prepare(
      'UPDATE daily_reports SET opening_cash_centavos = ?, cash_remitted_centavos = ? WHERE id = ?'
    ).run((index + 1) * 100, (index + 1) * 100, report.id)
    const receiptTypeId = db
      .prepare('SELECT id FROM receipt_types WHERE is_active = 1 LIMIT 1')
      .get().id
    reports.updateSummary(
      {
        dailyReportId: report.id,
        openingCashCentavos: (index + 1) * 100,
        cashRemittedCentavos: (index + 1) * 100,
        receiptTotals: [{ receiptTypeId, quantity: 1, amountCentavos: (index + 1) * 500 }],
        deductions: [],
        cashCounts: []
      },
      cashier.id
    )
    const categoryId = db.prepare('SELECT id FROM income_categories LIMIT 1').get().id
    reports.createIncome(
      {
        dailyReportId: report.id,
        categoryId,
        transactionDate: '2026-11-30',
        particular: 'Fixture income',
        amountCentavos: (index + 1) * 1000
      },
      cashier.id
    )
    new ExpenseRepository(db).create(
      {
        reportId: report.id,
        type: 'Drawings',
        description: 'Fixture drawing',
        category: 'Other',
        receiptNo: '',
        vat: 'Non-VAT',
        amountCentavos: (index + 1) * 10
      },
      cashier.id
    )
    const accounts = new InstallmentRepository(db)
    for (const state of ['active', 'closed', 'blacklisted']) {
      const id = `${branch}-${state}`
      accounts.bootstrap({
        accounts: [
          {
            id,
            branch,
            firstName: branch,
            lastName: state,
            barangay: 'Barangay',
            cityMunicipality: branch,
            province: 'Camarines Sur',
            contacts: [],
            emails: [],
            createdAt: '2026-01-01T00:00:00.000Z'
          }
        ],
        loans: [
          {
            id: `${id}-contract`,
            customerId: id,
            dateReleased: '2026-01-01',
            paymentFrequency: 'Weekly',
            terms: '8',
            downPayment: 0,
            items: [{ id: `${id}-item`, name: 'Item', quantity: 1, price: 10000 }],
            createdAt: '2026-01-01T00:00:00.000Z'
          }
        ]
      })
      if (state === 'closed')
        db.prepare("UPDATE installment_contracts SET status = 'CLOSED' WHERE id = ?").run(
          `${id}-contract`
        )
      if (state === 'blacklisted')
        db.prepare("UPDATE accounts SET status = 'BLACKLISTED' WHERE id = ?").run(id)
    }
    const backup = await new BackupService(db, path).create(path, join(work, `backup-${branch}`))
    remote.set(branch, { data: readFileSync(backup.filePath), sha256: backup.sha256 })
    db.close()
  }
  const drive = {
    findDriveFile: async (_folder, name) => {
      const branch = branches.find((branch) => name.includes(branch.toLowerCase()))
      if (branch === failedBranch) throw new Error('offline')
      return {
        id: branch,
        version: revision,
        appProperties: { branch, sha256: remote.get(branch).sha256 }
      }
    },
    downloadDriveFile: async (file) => {
      downloads++
      return file.id === corruptBranch ? Buffer.from('corrupt') : remote.get(file.id).data
    },
    replaceDriveFile: async () => {
      uploads++
      throw new Error('Unexpected upload')
    }
  }
  const service = new GoogleDriveSnapshotService(
    live,
    livePath,
    join(work, 'cache'),
    new BackupService(live, livePath),
    drive,
    auth
  )
  await auth.login({ username: 'admin', password: 'admin123' })
  failedBranch = 'Lagonoy'
  assert.equal(
    (await service.refreshAll()).find((row) => row.branch === 'Lagonoy').state,
    'unavailable'
  )
  failedBranch = undefined
  const first = service.refreshAll()
  assert.equal(first, service.refreshAll(), 'duplicate refresh must share work')
  assert.ok((await first).every((row) => row.state === 'current' && row.lastSuccessfulRefresh))
  assert.equal(downloads, 4)
  assert.equal(uploads, 0)
  await service.refreshAll()
  assert.equal(downloads, 4, 'unchanged revisions do not download')
  const localCashier = users.authenticate({ username: 'cashier', password: 'cashier123' })
  const localReports = new DailyReportRepository(live)
  const localReport = localReports.resolveActive(
    { branchId: localCashier.branchId, cashierUserId: localCashier.id, businessDate: date },
    localCashier.id
  )
  live
    .prepare('UPDATE daily_reports SET cash_remitted_centavos = 99999999 WHERE id = ?')
    .run(localReport.id)
  new ExpenseRepository(live).create(
    {
      reportId: localReport.id,
      type: 'Drawings',
      description: 'Local duplicate branch data must be excluded',
      category: 'Other',
      receiptNo: '',
      vat: 'Non-VAT',
      amountCentavos: 99999999
    },
    localCashier.id
  )
  const dashboard = new DashboardService(new DashboardRepository(live), auth, service)
  const reports = new DailyReportService(new DailyReportRepository(live), auth, service)
  const expenses = new ExpenseService(
    new ExpenseRepository(live),
    auth,
    service,
    new ExpenseRepository(live, true)
  )
  const installments = new InstallmentService(
    new InstallmentRepository(live),
    auth,
    undefined,
    service
  )
  assert.equal(dashboard.getOverview({ businessDate: date, rangeDays: 7 }).cashierReportCount, 4)
  assert.equal(
    dashboard.getOverview({ businessDate: date, rangeDays: 7 }).remittedCashCentavos,
    1000
  )
  assert.equal(
    dashboard.getOverview({ businessDate: date, rangeDays: 7, branch: 'Goa' }).remittedCashCentavos,
    100
  )
  const summary = reports.getRangeSnapshot({ branch: 'All Branch', dateFrom: date, dateTo: date })
  assert.equal(summary.report.openingCashCentavos, 1000)
  assert.equal(
    summary.receiptTotals.reduce((sum, row) => sum + row.amountCentavos, 0),
    5000
  )
  assert.equal(
    dashboard
      .getOverview({ businessDate: date, rangeDays: 7 })
      .collectionTrend.find((row) => row.businessDate === date).salesCentavos,
    5000
  )
  assert.equal(
    dashboard.getPdfCharts({ businessDate: date }).currentMonthCashReceiptsCentavos > 0,
    true
  )
  assert.equal((await service.listRecords()).rows.length, 12)
  assert.equal((await service.listBlacklisted()).rows.length, 4)
  assert.equal(summary.otherIncomeCentavos, 10000)
  assert.equal(summary.expenseTotals.drawingsCentavos, 100)
  assert.equal(
    reports.listIncome({ dateFrom: date, dateTo: date }).rows.length,
    4,
    'business date filters independent of transaction date'
  )
  assert.equal(reports.listIncome({ dateFrom: '2026-11-30', dateTo: '2026-11-30' }).rows.length, 0)
  const expenseQuery = {
    pageIndex: 0,
    pageSize: 50,
    search: '',
    sorting: [],
    filters: {},
    dateFrom: date,
    dateTo: date
  }
  assert.equal(expenses.list(expenseQuery).totalRows, 4)
  for (const view of ['active', 'closed', 'blacklisted'])
    assert.equal(
      (await installments.list({ view, search: '', includeVoided: false })).rows.length,
      4
    )
  assert.equal(
    (await installments.getPaymentWorkspace({ accountId: 'Goa-active' })).account.branch,
    'Goa'
  )
  assert.throws(
    () => reports.resolveActive({ branchId: '', cashierUserId: '', businessDate: date }),
    /Administrators/
  )
  assert.throws(() => reports.createIncome({}), /Administrators/)
  assert.throws(() => expenses.create({}), /Administrators/)
  await assert.rejects(() => service.uploadActiveBranch(), /Administrators/)
  await assert.rejects(() => installments.bootstrap({ accounts: [], loans: [] }), /Administrators/)
  revision = '2'
  corruptBranch = 'Goa'
  failedBranch = 'Tinambac'
  const statuses = await service.refreshAll()
  assert.equal(statuses.find((row) => row.branch === 'Goa').state, 'stale')
  assert.equal(statuses.find((row) => row.branch === 'Tinambac').state, 'stale')
  assert.equal(
    dashboard.getOverview({ businessDate: date, rangeDays: 7 }).remittedCashCentavos,
    1000
  )
  assert.equal(expenses.list(expenseQuery).totalRows, 4)
  corruptBranch = undefined
  failedBranch = undefined
  assert.ok((await service.refreshAll()).every((row) => row.state === 'current'))
  await auth.login({ username: 'cashier', password: 'cashier123' })
  assert.throws(() => service.refreshAll(), /Only administrators/)
  assert.equal(
    dashboard.getOverview({ businessDate: date, rangeDays: 7, branch: 'Tinambac' }).scopeLabel,
    'Goa Branch'
  )
  assert.equal(uploads, 0)
  live.close()
  console.log('admin reporting four-branch tests passed')
} finally {
  if (live?.open) live.close()
  if (existsSync(output)) rmSync(output, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
}
