import { InstallmentRepository } from '../database/installment-repository'
import { GoogleDriveSnapshotService } from './google-drive-snapshot-service'
import type {
  InstallmentAdjustPaymentRequest,
  InstallmentAttentionSummary,
  InstallmentBootstrapRequest,
  InstallmentCreatePaymentRequest,
  InstallmentScheduleAppendRequest,
  InstallmentUnvoidRequest,
  InstallmentVoidRequest,
  InstallmentListRequest,
  InstallmentListResult,
  InstallmentPaymentWorkspace,
  InstallmentPaymentWorkspaceRequest,
  InstallmentRestoreStatusRequest,
  InstallmentHistoryRecord,
  InstallmentHistoryRequest,
  InstallmentLoanUpdateRequest,
  InstallmentLoanRestructureRequest,
  InstallmentWarrantyServiceRequest,
  InstallmentTransitionRequest
} from '../../shared/contracts'
import { AppError } from '../database/errors'
import { AuthService } from './auth-service'
import type { CrossBranchPaymentRelayService } from './cross-branch-payment-relay-service'
type InstallmentRepositoryLike = {
  branchIdForAccount(accountId: string): string | null
  branchIdForContract(contractId: string): string | null
  branchIdForPayment(paymentId: string): string | null
  relayInfoForPayment(paymentId: string): { eventId: string; collectingBranch: string } | undefined
  list(request: InstallmentListRequest): Promise<InstallmentListResult> | InstallmentListResult
  getAttentionSummary(
    branch?: string
  ): Promise<InstallmentAttentionSummary> | InstallmentAttentionSummary
  bootstrap(request: InstallmentBootstrapRequest): Promise<void> | void
  updateLoan(request: InstallmentLoanUpdateRequest): Promise<void> | void
  restructureLoan(
    request: InstallmentLoanRestructureRequest & { actorUserId: string }
  ): Promise<void> | void
  warrantyService(
    request: InstallmentWarrantyServiceRequest & { actorUserId: string }
  ): Promise<void> | void
  closeContract(request: InstallmentTransitionRequest): Promise<void> | void
  blacklistAccount(request: InstallmentTransitionRequest): Promise<void> | void
  restoreStatus(request: InstallmentRestoreStatusRequest): Promise<void> | void
  voidContracts(ids: readonly string[], actorUserId: string, reason: string): Promise<void> | void
  unvoidContracts(ids: readonly string[], actorUserId: string): Promise<void> | void
  voidPayments(ids: readonly string[], actorUserId: string, reason: string): Promise<void> | void
  getPaymentWorkspace(
    request: InstallmentPaymentWorkspaceRequest
  ): Promise<InstallmentPaymentWorkspace> | InstallmentPaymentWorkspace
  listHistory(
    request: InstallmentHistoryRequest
  ): Promise<InstallmentHistoryRecord[]> | InstallmentHistoryRecord[]
  createPayment(request: InstallmentCreatePaymentRequest): Promise<void> | void
  appendSchedule(
    request: InstallmentScheduleAppendRequest & { actorUserId: string }
  ): Promise<void> | void
  adjustPayment(request: InstallmentAdjustPaymentRequest): Promise<void> | void
}

export class InstallmentService {
  constructor(
    private readonly repository: InstallmentRepositoryLike,
    private readonly auth: AuthService,
    private readonly relay?: CrossBranchPaymentRelayService,
    private readonly snapshots?: GoogleDriveSnapshotService
  ) {}

  async list(request: InstallmentListRequest): Promise<InstallmentListResult> {
    if (this.auth.requireSession().role === 'ADMIN' && this.snapshots)
      return {
        rows: this.snapshots
          .readBranches(
            request.branch,
            (db, branch) => new InstallmentRepository(db).list({ ...request, branch }).rows
          )
          .flat()
      }
    return await this.repository.list({
      ...request,
      includeVoided: request.includeVoided
    })
  }

  async getAttentionSummary(branch?: string): Promise<InstallmentAttentionSummary> {
    const user = this.auth.requireSession()
    if (user.role === 'ADMIN' && this.snapshots) {
      const summaries = this.snapshots.readBranches(branch, (db, name) =>
        new InstallmentRepository(db).getAttentionSummary(name)
      )
      return {
        overdueCount: summaries.reduce((sum, row) => sum + row.overdueCount, 0),
        nearDueCount: summaries.reduce((sum, row) => sum + row.nearDueCount, 0),
        overdue: summaries
          .flatMap((row) => row.overdue)
          .sort((a, b) => a.nextDue.localeCompare(b.nextDue))
          .slice(0, 5),
        nearDue: summaries
          .flatMap((row) => row.nearDue)
          .sort((a, b) => a.nextDue.localeCompare(b.nextDue))
          .slice(0, 5)
      }
    }
    return await this.repository.getAttentionSummary(user.role === 'ADMIN' ? branch : user.branch)
  }

  async bootstrap(request: InstallmentBootstrapRequest): Promise<void> {
    const user = this.auth.requireCashierWorkspace()
    if (user.role === 'ADMIN')
      throw new AppError('FORBIDDEN', 'Administrators have read-only account access.')
    for (const account of request.accounts) {
      const branch = typeof account.branch === 'string' ? account.branch : ''
      this.auth.requireBranchName(branch)
      const existingBranch = this.repository.branchIdForAccount(String(account.id ?? ''))
      if (existingBranch !== null && existingBranch !== user.branchId)
        throw new AppError('FORBIDDEN', 'You cannot modify another branch account.')
    }
    await this.repository.bootstrap(request)
  }

  async updateLoan(request: InstallmentLoanUpdateRequest): Promise<void> {
    this.auth.requireOwnBranch(
      this.repository.branchIdForAccount(request.accountId),
      'You cannot modify another branch account.'
    )
    if (
      this.repository.branchIdForContract(request.contractId) !==
      this.repository.branchIdForAccount(request.accountId)
    )
      throw new AppError('NOT_FOUND', 'Installment contract was not found.')
    await this.repository.updateLoan(request)
  }

  async restructureLoan(request: InstallmentLoanRestructureRequest): Promise<void> {
    const user = this.auth.requireCashierWorkspace()
    this.auth.requireOwnBranch(
      this.repository.branchIdForAccount(request.accountId),
      'You cannot modify another branch account.'
    )
    if (this.repository.branchIdForContract(request.contractId) !== user.branchId)
      throw new AppError('NOT_FOUND', 'Installment contract was not found.')
    await this.repository.restructureLoan({ ...request, actorUserId: user.id })
  }

  async warrantyService(request: InstallmentWarrantyServiceRequest): Promise<void> {
    const user = this.auth.requireCashierWorkspace()
    this.auth.requireOwnBranch(
      this.repository.branchIdForAccount(request.accountId),
      'You cannot modify another branch account.'
    )
    if (this.repository.branchIdForContract(request.contractId) !== user.branchId)
      throw new AppError('NOT_FOUND', 'Installment contract was not found.')
    await this.repository.warrantyService({ ...request, actorUserId: user.id })
  }

  async closeContract(request: InstallmentTransitionRequest): Promise<void> {
    this.auth.requireOwnBranch(
      this.repository.branchIdForContract(request.contractId ?? ''),
      'You cannot close another branch account.'
    )
    await this.repository.closeContract(request)
  }

  async blacklistAccount(request: InstallmentTransitionRequest): Promise<void> {
    this.auth.requireOwnBranch(
      this.repository.branchIdForAccount(request.accountId),
      'You cannot blacklist another branch account.'
    )
    await this.repository.blacklistAccount(request)
  }
  async restoreStatus(request: InstallmentRestoreStatusRequest): Promise<void> {
    this.auth.requireOwnBranch(
      request.status === 'closed'
        ? this.repository.branchIdForContract(request.contractId ?? '')
        : this.repository.branchIdForAccount(request.accountId),
      'You cannot restore another branch account.'
    )
    await this.repository.restoreStatus(request)
  }
  async void(
    request: Pick<InstallmentVoidRequest, 'contractIds' | 'reason'>,
    actorUserId: string
  ): Promise<void> {
    for (const id of request.contractIds)
      this.auth.requireOwnBranch(
        this.repository.branchIdForContract(id),
        'You cannot void another branch account.'
      )
    await this.repository.voidContracts(request.contractIds, actorUserId, request.reason)
  }

  async unvoid(request: InstallmentUnvoidRequest, actorUserId: string): Promise<void> {
    void request
    void actorUserId
    this.auth.requireCashierWorkspace()
    throw new AppError('FORBIDDEN', 'Restoring installment contracts is unavailable in this app.')
  }

  async voidPayments(
    paymentIds: readonly string[],
    actorUserId: string,
    reason: string
  ): Promise<void> {
    const relayPayments = [
      ...new Set(paymentIds.filter((id) => this.repository.relayInfoForPayment(id)))
    ]
    for (const id of paymentIds)
      this.auth.requireOwnBranch(
        this.repository.branchIdForPayment(id),
        'You cannot void another branch payment.'
      )
    await this.repository.voidPayments(paymentIds, actorUserId, reason)
    for (const id of relayPayments) await this.relay?.publishOwnerUpdate(id, 'VOID', { reason })
  }

  async getPaymentWorkspace(
    request: InstallmentPaymentWorkspaceRequest
  ): Promise<InstallmentPaymentWorkspace> {
    if (this.auth.requireSession().role === 'ADMIN' && this.snapshots) {
      const workspace = this.snapshots
        .readBranches(undefined, (db, branch) => {
          const repository = new InstallmentRepository(db)
          const owner = db
            .prepare(
              'SELECT b.name FROM accounts a JOIN branches b ON b.id=a.branch_id WHERE a.id=?'
            )
            .get(request.accountId) as { name: string } | undefined
          return owner?.name === branch
            ? repository.getPaymentWorkspace(request, { ensureSchedules: false })
            : undefined
        })
        .find(Boolean)
      if (!workspace) throw new AppError('NOT_FOUND', 'Account was not found in branch snapshots.')
      return workspace
    }
    try {
      return await this.repository.getPaymentWorkspace(request)
    } catch (error) {
      const remote = await this.relay?.remoteWorkspace(request.accountId)
      if (remote) return remote
      throw error
    }
  }

  async listHistory(request: InstallmentHistoryRequest): Promise<InstallmentHistoryRecord[]> {
    if (this.auth.requireSession().role === 'ADMIN' && this.snapshots)
      return this.snapshots
        .readBranches(undefined, (db, branch) =>
          new InstallmentRepository(db).listHistory(request).filter((row) => row.branch === branch)
        )
        .flat()
    return await this.repository.listHistory(request)
  }

  async createPayment(request: InstallmentCreatePaymentRequest): Promise<void> {
    const penaltyOnly = request.amountCentavos === 0 && request.penaltyCentavos > 0
    if (!this.repository.branchIdForContract(request.contractId)) {
      if (penaltyOnly)
        throw new AppError(
          'FORBIDDEN',
          'Penalty-only payments must be recorded at the owner branch.'
        )
      if (!this.relay) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      await this.relay.createCollection(request)
      return
    }
    this.auth.requireOwnBranch(
      this.repository.branchIdForContract(request.contractId),
      'You cannot record another branch payment.'
    )
    await this.repository.createPayment(request)
  }

  async appendSchedule(request: InstallmentScheduleAppendRequest): Promise<void> {
    this.auth.requireOwnBranch(
      this.repository.branchIdForContract(request.contractId),
      'You cannot extend another branch schedule.'
    )
    await this.repository.appendSchedule({
      ...request,
      actorUserId: this.auth.requireSession().id
    })
  }

  async adjustPayment(request: InstallmentAdjustPaymentRequest): Promise<void> {
    this.auth.requireOwnBranch(
      this.repository.branchIdForContract(request.contractId),
      'You cannot adjust another branch payment.'
    )
    const relaySource = request.paymentId
      ? this.repository.relayInfoForPayment(request.paymentId)
      : undefined
    await this.repository.adjustPayment(request)
    if (relaySource && request.paymentId) {
      if (request.amountCentavos === 0)
        await this.relay?.publishOwnerUpdate(request.paymentId, 'VOID', { reason: request.reason })
      else
        await this.relay?.publishOwnerUpdate(request.paymentId, 'ADJUSTMENT', {
          contractId: request.contractId,
          paymentDate: request.paymentDate,
          amountCentavos: request.amountCentavos,
          penaltyCentavos: request.penaltyCentavos,
          paymentMethod: request.paymentMethod,
          referenceNumber: request.referenceNumber,
          remarks: request.remarks
        })
    }
  }
}
