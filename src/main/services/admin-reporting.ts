import type {
  DashboardWidgetData,
  DashboardOverview,
  DailyReportRangeSnapshotResponse,
  PdfReportCharts,
  DailyReportRangeSnapshotRequest
} from '../../shared/contracts'
import { DashboardRepository } from '../database/dashboard-repository'
import { DailyReportRepository, combineReportSnapshots } from '../database/daily-report-repository'
import { GoogleDriveSnapshotService } from './google-drive-snapshot-service'

export function sumFields<T extends object>(
  rows: T[],
  fields: readonly (keyof T)[],
  initial: T
): T {
  const result = { ...initial }
  for (const field of fields) {
    result[field] = rows.reduce((total, row) => total + Number(row[field]), 0) as T[keyof T]
  }
  return result
}
function series<T extends object>(rows: T[], key: keyof T, fields: readonly (keyof T)[]): T[] {
  const groups = new Map<T[keyof T], T[]>()
  for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row])
  return [...groups.values()].map((group) => sumFields(group, fields, group[0]))
}
export function adminDashboard(
  snapshots: GoogleDriveSnapshotService,
  date: string,
  range: 7 | 14 | 30,
  branch?: string
): DashboardOverview {
  const rows = snapshots.readBranches(branch, (db, name) =>
    new DashboardRepository(db).getOverview(date, range, { branch: name, label: '' })
  )
  const empty: DashboardOverview = {
    businessDate: date,
    scopeLabel: branch ? `${branch} Branch` : 'All branches',
    cashierReportCount: 0,
    reconciledReportCount: 0,
    salesCentavos: 0,
    physicalCashCentavos: 0,
    remittedCashCentavos: 0,
    cashVarianceCentavos: 0,
    inHouseCollectionsCentavos: 0,
    financeCollectionsCentavos: 0,
    collectionTrend: [],
    reportCalendar: null,
    overdueCount: 0,
    overdueBalanceCentavos: 0,
    overdueAccounts: []
  }
  return {
    ...sumFields(
      rows,
      [
        'cashierReportCount',
        'reconciledReportCount',
        'salesCentavos',
        'physicalCashCentavos',
        'remittedCashCentavos',
        'cashVarianceCentavos',
        'inHouseCollectionsCentavos',
        'financeCollectionsCentavos',
        'overdueCount',
        'overdueBalanceCentavos'
      ],
      empty
    ),
    collectionTrend: series(
      rows.flatMap((row) => row.collectionTrend),
      'businessDate',
      ['salesCentavos', 'inHouseCollectionsCentavos', 'financeCollectionsCentavos']
    ),
    overdueAccounts: rows.flatMap((row) => row.overdueAccounts),
    reportCalendar: branch ? (rows[0]?.reportCalendar ?? null) : null
  }
}
export function adminPdfCharts(
  snapshots: GoogleDriveSnapshotService,
  date: string,
  branch?: string,
  historyYears?: 5
): PdfReportCharts {
  const rows = snapshots.readBranches(branch, (db, name) =>
    new DashboardRepository(db).getPdfCharts(date, { branch: name, label: '' }, historyYears)
  )
  return {
    ...sumFields(
      rows,
      [
        'currentMonthCashReceiptsCentavos',
        'currentMonthExpenseCentavos',
        'currentMonthDrawingsCentavos',
        'currentMonthOperatingResultCentavos',
        'overdueAccountCount',
        'overdueOutstandingCentavos'
      ],
      {
        weeklyCashReceipts: [],
        monthlyCashFlow: [],
        currentMonthCashReceiptsCentavos: 0,
        currentMonthExpenseCentavos: 0,
        currentMonthDrawingsCentavos: 0,
        currentMonthOperatingResultCentavos: 0,
        overdueAccountCount: 0,
        overdueOutstandingCentavos: 0
      } as PdfReportCharts
    ),
    weeklyCashReceipts: series(
      rows.flatMap((row) => row.weeklyCashReceipts),
      'businessDate',
      ['cashReceiptsCentavos']
    ),
    monthlyCashFlow: series(
      rows.flatMap((row) => row.monthlyCashFlow),
      'month',
      [
        'cashReceiptsCentavos',
        'expenseCentavos',
        'drawingsCentavos',
        'operatingResultCentavos',
        'inHouseCollectionsCentavos',
        'financeDownpaymentsCentavos'
      ]
    )
  }
}

export function adminWidgetAccountSummary(
  snapshots: GoogleDriveSnapshotService,
  branch?: string
): Pick<
  DashboardWidgetData,
  'inHouseActiveAccountCount' | 'financeAccountCount' | 'financeBalanceCentavos'
> {
  const rows = snapshots.readBranches(branch, (db, name) =>
    new DashboardRepository(db).getWidgetAccountSummary({ branch: name, label: '' })
  )
  return rows.reduce(
    (summary, row) => ({
      inHouseActiveAccountCount: summary.inHouseActiveAccountCount + row.inHouseActiveAccountCount,
      financeAccountCount: summary.financeAccountCount + row.financeAccountCount,
      financeBalanceCentavos: summary.financeBalanceCentavos + row.financeBalanceCentavos
    }),
    { inHouseActiveAccountCount: 0, financeAccountCount: 0, financeBalanceCentavos: 0 }
  )
}

export function adminReportRange(
  snapshots: GoogleDriveSnapshotService,
  request: DailyReportRangeSnapshotRequest
): DailyReportRangeSnapshotResponse {
  const rows = snapshots
    .readBranches(request.branch, (db, branch) => {
      const repository = new DailyReportRepository(db)
      const branchId = repository.branchIdForName(branch)!
      const exists = db
        .prepare(
          'SELECT 1 FROM daily_reports WHERE branch_id = ? AND business_date BETWEEN ? AND ?'
        )
        .get(branchId, request.dateFrom, request.dateTo)
      return exists
        ? repository.rangeSnapshot(branchId, request.dateFrom, request.dateTo, true)
        : undefined
    })
    .filter((row) => row !== undefined)
  const expenseTotals = sumFields(
    rows.map((row) => row.expenseTotals),
    ['companyExpensesCentavos', 'drawingsCentavos', 'purchasesCentavos', 'receivablesCentavos'],
    {
      companyExpensesCentavos: 0,
      drawingsCentavos: 0,
      purchasesCentavos: 0,
      receivablesCentavos: 0
    }
  )
  const combined = combineReportSnapshots(rows, expenseTotals)
  // Each branch contributes its ending finance balance; dates within a branch use the last balance.
  combined.financeBalanceCentavos = rows.reduce(
    (total, row) => total + row.financeBalanceCentavos,
    0
  )
  combined.financeBalanceDetails = rows.flatMap((row) => row.financeBalanceDetails)
  return combined
}
