import { adminDashboard, adminPdfCharts, adminWidgetAccountSummary } from './admin-reporting'
import { GoogleDriveSnapshotService } from './google-drive-snapshot-service'
import type {
  DashboardGetRequest,
  DashboardOverview,
  DashboardWidgetData,
  PdfReportCharts
} from '../../shared/contracts'
import { DashboardRepository } from '../database/dashboard-repository'
import { AuthService } from './auth-service'

export class DashboardService {
  constructor(
    private readonly repository: DashboardRepository,
    private readonly auth: AuthService,
    private readonly snapshots?: GoogleDriveSnapshotService
  ) {}

  getOverview(request: DashboardGetRequest): DashboardOverview {
    const user = this.auth.requireSession()
    if (user.role === 'ADMIN' && this.snapshots)
      return adminDashboard(this.snapshots, request.businessDate, request.rangeDays, request.branch)
    const branch = (user.role === 'ADMIN' ? request.branch : user.branch) ?? null
    return this.repository.getOverview(request.businessDate, request.rangeDays, {
      branch,
      label: branch ? `${branch} Branch` : 'All branches'
    })
  }

  getWidgetOverview(request: DashboardGetRequest): DashboardWidgetData {
    this.auth.requireAdmin()
    const branch = request.branch ?? undefined
    const overview = this.getOverview(request)
    const charts = this.getPdfCharts({
      businessDate: request.businessDate,
      branch: request.branch,
      historyYears: 5
    })
    const accountSummary = this.snapshots
      ? adminWidgetAccountSummary(this.snapshots, branch)
      : this.repository.getWidgetAccountSummary({ branch: branch ?? null, label: '' })
    const sourceStatuses = this.snapshots
      ?.status()
      .filter((status) => !branch || status.branch === branch)
    const sourceCheckTimes = sourceStatuses
      ?.map((status) => status.lastSuccessfulRefresh)
      .filter((value): value is string => value !== null)
      .sort()
    return {
      overview,
      charts,
      ...accountSummary,
      sourceCheckedAt: sourceCheckTimes?.[0] ?? null,
      sourceStale: sourceStatuses?.some((status) => status.state !== 'current') ?? false
    }
  }

  getPdfCharts(request: Omit<DashboardGetRequest, 'rangeDays'>): PdfReportCharts {
    const user = this.auth.requireSession()
    if (user.role === 'ADMIN' && this.snapshots)
      return adminPdfCharts(
        this.snapshots,
        request.businessDate,
        request.branch,
        request.historyYears
      )
    const branch = (user.role === 'ADMIN' ? request.branch : user.branch) ?? null
    return this.repository.getPdfCharts(
      request.businessDate,
      { branch, label: '' },
      request.historyYears
    )
  }
}
