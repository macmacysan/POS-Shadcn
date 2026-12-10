import { _electron as electron } from 'playwright'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
const env = { ...process.env, GOOGLE_SERVICE_ACCOUNT_JSON: '{}', CASHIERS_BACKUP_KEY: 'test-only-admin-key' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [resolve('.admin-ui-main.cjs')], env, timeout: 60000 })
try {
 const page = await app.firstWindow()
 await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setSize(1300, 670) })
 await page.getByLabel('Username', { exact: true }).fill('admin')
 await page.getByLabel('Password', { exact: true }).fill('admin123')
 await page.getByRole('button', { name: 'Sign in', exact: true }).click()
 await page.getByRole('button', { name: 'Refresh all branches', exact: true }).waitFor({ timeout: 60000 })
 console.log('Admin workspace opened')
 console.log('Dashboard reports:', await page.evaluate(async () => (await window.api.dashboard.get({ businessDate: '2026-12-01', rangeDays: 7 })).cashierReportCount))
 await page.screenshot({ path: '.admin-dashboard.png' })
 await page.getByText('Cashier reports', { exact: true }).first().click()
 await page.getByLabel('Business date from').fill('2026-12-01')
 await page.getByLabel('Business date to').fill('2026-12-01')
 await page.getByText('Fixture drawing', { exact: true }).first().waitFor()
 await page.screenshot({ path: '.admin-report.png' })
 console.log('Add Entry count:', await page.getByRole('button', { name: /Add Entry/ }).count())
 console.log('Branch headings:', await page.getByRole('columnheader', { name: 'Branch' }).count())
 await page.getByRole('button', { name: 'Refresh all branches', exact: true }).click()
 await page.getByRole('button', { name: 'Refresh all branches', exact: true }).waitFor()
 console.log('Refresh completed')
 await page.getByText('Income', { exact: true }).first().click()
 await page.getByText('Fixture income', { exact: true }).first().waitFor()
 console.log('Income branches:', await page.getByRole('columnheader', { name: 'Branch' }).count())
 await page.screenshot({ path: '.admin-income-1300.png' })
 await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 670))
 await page.screenshot({ path: '.admin-income-1024.png' })
 console.log('Page horizontal overflow:', await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
 for (const label of ['Active', 'Closed', 'Blacklisted']) {
   await page.getByText(label, { exact: true }).first().click()
   await page.waitForTimeout(500)
   console.log(label, await page.locator('tbody tr').count(), 'rows')
   await page.screenshot({ path: `.admin-${label.toLowerCase()}.png` })
 }
 await page.evaluate(() => document.documentElement.classList.add('dark'))
 await page.screenshot({ path: '.admin-dark.png' })

 writeFileSync('.admin-ui-text.txt', await page.locator('body').innerText())
} finally { await app.close() }
