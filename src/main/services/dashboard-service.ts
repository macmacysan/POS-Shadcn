import { adminDashboard, adminPdfCharts } from './admin-reporting'
import { GoogleDriveSnapshotService } from './google-drive-snapshot-service'
import type {
  DashboardGetRequest,
  DashboardOverview,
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

  getPdfCharts(request: Omit<DashboardGetRequest, 'rangeDays'>): PdfReportCharts {
    const user = this.auth.requireSession()
    if (user.role === 'ADMIN' && this.snapshots)
      return adminPdfCharts(this.snapshots, request.businessDate, request.branch)
    const branch = (user.role === 'ADMIN' ? request.branch : user.branch) ?? null
    return this.repository.getPdfCharts(request.businessDate, { branch, label: '' })
  }
}
