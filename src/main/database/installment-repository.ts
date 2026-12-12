import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { paymentMethodNameSchema } from '../../shared/contracts'

import type {
  GoogleSyncBranch,
  InstallmentAdjustPaymentRequest,
  InstallmentAccountRecord,
  InstallmentAttentionSummary,
  InstallmentAccountStatus,
  InstallmentBootstrapRequest,
  InstallmentCreatePaymentRequest,
  InstallmentScheduleAppendRequest,
  InstallmentListRequest,
  InstallmentPaymentWorkspace,
  InstallmentPaymentWorkspaceRequest,
  InstallmentRestoreStatusRequest,
  InstallmentHistoryRecord,
  InstallmentHistoryRequest,
  InstallmentLoanUpdateRequest,
  InstallmentLoanRestructureRequest,
  InstallmentWarrantyServiceRequest,
  InstallmentTransitionRequest,
  PaymentMethodName
} from '../../shared/contracts'
import { AppError } from './errors'
import { recordGcashDrawing } from './gcash-drawings'
import { buildInHouseSchedule } from '../services/in-house-schedule'
import { InstallmentRulesRepository } from './installment-rules-repository'
import {
  calculateEndDate,
  calculateInstallment,
  roundToWholePesoCentavos
} from '../../shared/installment-calculations'
import type { InstallmentFrequency } from '../../shared/contracts'

type ContractRow = {
  account_id: string
  account_number: string
  branch_name: string
  last_name: string
  first_name: string
  middle_name?: string
  suffix?: string
  street_subdivision?: string
  landmark_remarks?: string
  latitude?: number
  longitude?: number
  barangay: string
  city_municipality: string
  province: string
  occupation?: string
  civil_status?: string
  agent?: string
  referred_by?: string
  account_status: 'ACTIVE' | 'BLACKLISTED'
  blacklisted_at?: string
  blacklist_reason?: string
  close_reason?: string
  account_created_at: string
  account_updated_at: string
  contract_id: string
  contract_status: InstallmentAccountRecord['contractStatus']
  contract_previous_status?: InstallmentAccountRecord['contractStatus']
  contract_date: string
  date_released: string
  start_date: string
  end_date?: string
  first_due_date: string
  next_due_date?: string
  payment_frequency: string
  terms: string
  principal_centavos: number
  interest_centavos: number
  down_payment_centavos: number
  down_payment_applied_centavos: number
  down_payment_reference_number?: string
  down_payment_method: PaymentMethodName
  fees_centavos: number
  installment_amount_centavos: number
  total_payable_centavos: number
  remarks?: string
  contract_created_at: string
  contract_updated_at: string
  total_paid_centavos: number
  last_payment_date?: string
}

type ScheduleRow = {
  id: string
  installment_number: number
  due_date: string
  due_amount_centavos: number
  paid_amount_centavos: number
  penalty_centavos: number
  last_applied_date?: string
  status: 'DUE' | 'PARTIALLY_PAID' | 'PAID' | 'WAIVED'
  is_restructured: number
  is_service: number
  is_adjusted: number
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function optionalString(value: unknown): string | undefined {
  const result = stringValue(value)
  return result || undefined
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0
}

function centavos(value: unknown): number {
  return Math.max(0, Math.round(numberValue(value) * 100))
}

function dateValue(value: unknown, fallback: string): string {
  const result = stringValue(value, fallback)
  return result.length >= 10 ? result.slice(0, 10) : fallback
}

function daysFromToday(date: string): number {
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime()
  const due = new Date(`${date}T00:00:00Z`).getTime()
  return Math.round((due - today) / 86_400_000)
}

function branchId(branch: string): string {
  return `branch-${branch.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

function branchCode(branch: string): string {
  return branch.slice(0, 3).toUpperCase()
}

function toMeta(row: ContractRow): InstallmentAccountRecord['meta'] {
  const nextDue = row.next_due_date ?? row.first_due_date
  const totalPaid = row.total_paid_centavos / 100 + row.down_payment_applied_centavos / 100
  const totalPayable = row.total_payable_centavos / 100
  const outstanding = Math.max(0, totalPayable - totalPaid)
  let status: InstallmentAccountRecord['meta']['status'] = 'active'

  if (row.account_status === 'BLACKLISTED') status = 'blacklisted'
  else if (row.contract_status === 'CLOSED') status = 'closed'
  else if (totalPayable > 0 && outstanding === 0) status = 'fully-paid'
  else if (nextDue) {
    const days = daysFromToday(nextDue)
    if (days < 0) status = 'overdue'
    else if (days === 0) status = 'due-today'
    else if (days <= 7) status = 'due-soon'
  }

  return {
    status,
    nextDue: nextDue || undefined,
    outstandingBalance: outstanding,
    paymentFrequency: row.payment_frequency,
    lastPayment: row.last_payment_date,
    terms: row.terms,
    installmentAmount: row.installment_amount_centavos / 100,
    dateReleased: row.date_released,
    startDate: row.start_date,
    endDate: row.end_date,
    grandTotal: row.principal_centavos / 100,
    principal: row.principal_centavos / 100,
    interest: row.interest_centavos / 100,
    totalInterest: row.interest_centavos / 100,
    downPayment: row.down_payment_centavos / 100,
    requiredFee: row.fees_centavos / 100,
    totalPaid
  }
}

export class InstallmentRepository {
  private readonly rules: InstallmentRulesRepository
  constructor(private readonly db: Database.Database) {
    this.rules = new InstallmentRulesRepository(db)
  }

  branchIdForAccount(accountId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT COALESCE(
            (SELECT c.branch_id FROM installment_contracts c WHERE c.account_id = a.id AND c.status != 'VOIDED' ORDER BY c.created_at DESC LIMIT 1),
            a.branch_id
          ) AS branch_id
           FROM accounts a WHERE a.id = ?`
      )
      .get(accountId) as { branch_id: string } | undefined
    return row?.branch_id ?? null
  }

  branchIdForContract(contractId: string): string | null {
    const row = this.db
      .prepare('SELECT branch_id FROM installment_contracts WHERE id = ?')
      .get(contractId) as { branch_id: string } | undefined
    return row?.branch_id ?? null
  }

  branchIdForPayment(paymentId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT c.branch_id FROM in_house_payments p JOIN installment_contracts c ON c.id = p.contract_id WHERE p.id = ?`
      )
      .get(paymentId) as { branch_id: string } | undefined
    return row?.branch_id ?? null
  }

  relayInfoForPayment(
    paymentId: string
  ): { eventId: string; collectingBranch: string } | undefined {
    return this.db
      .prepare(
        `WITH RECURSIVE ancestors AS (
           SELECT id, replaces_payment_id, submission_id, collection_branch_id
             FROM in_house_payments WHERE id = ?
           UNION ALL
           SELECT p.id, p.replaces_payment_id, p.submission_id, p.collection_branch_id
             FROM in_house_payments p JOIN ancestors a ON a.replaces_payment_id = p.id
         )
         SELECT root.submission_id AS eventId, b.name AS collectingBranch
           FROM ancestors root JOIN branches b ON b.id = root.collection_branch_id
          WHERE root.replaces_payment_id IS NULL
          LIMIT 1`
      )
      .get(paymentId) as { eventId: string; collectingBranch: string } | undefined
  }

  list(request: InstallmentListRequest): { rows: InstallmentAccountRecord[] } {
    const recordsView = request.view === 'records'
    const where = [
      recordsView
        ? "(c.status IS NULL OR c.status != 'VOIDED')"
        : request.includeVoided
          ? '1 = 1'
          : "c.status != 'VOIDED'"
    ]
    const params: Record<string, string> = {}
    if (request.view === 'active') {
      where.push("c.status = 'ACTIVE'", "a.status = 'ACTIVE'")
    } else if (request.view === 'closed') where.push("c.status = 'CLOSED'")
    else if (request.view === 'blacklisted') where.push("a.status = 'BLACKLISTED'")
    if (request.branch) {
      where.push('ab.name = @branch')
      params.branch = request.branch
    }
    if (request.search) {
      where.push(
        '(a.account_number LIKE @search OR a.first_name LIKE @search OR a.last_name LIKE @search)'
      )
      params.search = `%${request.search}%`
    }

    const rows = this.db
      .prepare(
        `SELECT a.id AS account_id, a.account_number, COALESCE(b.name, ab.name) AS branch_name,
                a.last_name, a.first_name, a.middle_name, a.suffix, a.street_subdivision, a.landmark_remarks,
                a.latitude, a.longitude, a.barangay, a.city_municipality, a.province, a.occupation, a.civil_status, a.agent,
                a.referred_by, a.status AS account_status, a.blacklisted_at,
                a.blacklist_reason, a.created_at AS account_created_at,
                a.updated_at AS account_updated_at, c.id AS contract_id,
                 c.status AS contract_status, c.previous_status AS contract_previous_status, c.close_reason, c.contract_date, c.date_released,
                c.start_date, c.end_date, c.first_due_date,
                (SELECT MIN(s.due_date) FROM in_house_schedules s
                  WHERE s.contract_id = c.id AND s.status NOT IN ('PAID', 'WAIVED') AND s.is_restructured = 0 AND s.is_service = 0) AS next_due_date,
                COALESCE(NULLIF(c.schedule_frequency, ''), c.payment_frequency) AS payment_frequency, c.terms,
                c.principal_centavos, c.interest_centavos, c.down_payment_centavos, c.down_payment_applied_centavos,
                c.down_payment_reference_number, c.down_payment_method,
                c.fees_centavos, c.installment_amount_centavos, c.total_payable_centavos,
                c.remarks, c.created_at AS contract_created_at,
                c.updated_at AS contract_updated_at,
                COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN COALESCE(pa.allocated_amount_centavos, p.amount_centavos) ELSE 0 END), 0)
                  AS total_paid_centavos,
                MAX(CASE WHEN p.status = 'POSTED' THEN p.payment_date END) AS last_payment_date
           FROM accounts a
           ${recordsView ? 'LEFT JOIN' : 'JOIN'} installment_contracts c ON c.account_id = a.id
           LEFT JOIN branches b ON b.id = c.branch_id
           JOIN branches ab ON ab.id = a.branch_id
           LEFT JOIN in_house_payments p ON p.contract_id = c.id
           LEFT JOIN installment_payment_allocations pa ON pa.payment_id = p.id
          WHERE ${where.join(' AND ')}
          GROUP BY a.id, c.id
          ORDER BY a.last_name COLLATE NOCASE, a.first_name COLLATE NOCASE, c.contract_date DESC`
      )
      .all(params) as ContractRow[]

    return { rows: rows.map((row) => this.toRecord(row, request.view)) }
  }

  getAttentionSummary(branch?: string): InstallmentAttentionSummary {
    const rows = this.db
      .prepare(
        `WITH payment_totals AS (
           SELECT p.contract_id,
                  SUM(CASE WHEN p.status = 'POSTED'
                    THEN COALESCE(pa.allocated_amount_centavos, p.amount_centavos)
                    ELSE 0 END) AS total_paid_centavos
             FROM in_house_payments p
             LEFT JOIN installment_payment_allocations pa ON pa.payment_id = p.id
            GROUP BY p.contract_id
         ), next_due AS (
           SELECT contract_id, MIN(due_date) AS next_due_date
             FROM in_house_schedules
            WHERE status NOT IN ('PAID', 'WAIVED') AND is_restructured = 0 AND is_service = 0
            GROUP BY contract_id
         ), active_attention AS (
           SELECT a.id AS account_id,
                  a.last_name,
                  a.first_name,
                  a.middle_name,
                  a.suffix,
                  COALESCE(nd.next_due_date, c.first_due_date) AS next_due_date,
                  MAX(0, c.total_payable_centavos - c.down_payment_applied_centavos
                    - COALESCE(pt.total_paid_centavos, 0)) AS outstanding_centavos
             FROM accounts a
             JOIN installment_contracts c ON c.account_id = a.id
             JOIN branches ab ON ab.id = a.branch_id
             LEFT JOIN next_due nd ON nd.contract_id = c.id
             LEFT JOIN payment_totals pt ON pt.contract_id = c.id
            WHERE c.status = 'ACTIVE'
              AND a.status = 'ACTIVE'
              AND COALESCE(nd.next_due_date, c.first_due_date) <= date('now', '+7 day')
              ${branch ? 'AND ab.name = @branch' : ''}
         )
         SELECT account_id, last_name, first_name, middle_name, suffix, next_due_date
           FROM active_attention
          WHERE outstanding_centavos > 0
          ORDER BY next_due_date, last_name COLLATE NOCASE, first_name COLLATE NOCASE`
      )
      .all(branch ? { branch } : {}) as Array<{
      account_id: string
      last_name: string
      first_name: string
      middle_name?: string
      suffix?: string
      next_due_date: string
    }>

    const attention = rows.map((row) => ({
      accountId: row.account_id,
      accountName: [
        row.last_name.trim() ? `${row.last_name.trim()},` : '',
        row.first_name.trim(),
        row.middle_name?.trim(),
        row.suffix?.trim()
      ]
        .filter(Boolean)
        .join(' '),
      nextDue: row.next_due_date,
      daysFromToday: daysFromToday(row.next_due_date)
    }))
    const overdue = attention.filter((item) => item.daysFromToday < 0)
    const nearDue = attention.filter((item) => item.daysFromToday >= 0)
    return {
      overdueCount: overdue.length,
      nearDueCount: nearDue.length,
      overdue: overdue.slice(0, 5),
      nearDue: nearDue.slice(0, 5)
    }
  }

  bootstrap(request: InstallmentBootstrapRequest): void {
    const now = new Date().toISOString()
    const activeRules = this.rules.getActive()
    const bootstrap = this.db.transaction(() => {
      const insertBranch = this.db.prepare(
        `INSERT OR IGNORE INTO branches (id, code, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      const findBranch = this.db.prepare(
        'SELECT id FROM branches WHERE name = ? COLLATE NOCASE LIMIT 1'
      )
      const insertAccount = this.db.prepare(
        `INSERT OR IGNORE INTO accounts
          (id, branch_id, account_number, display_name, last_name, first_name, middle_name, suffix,
           street_subdivision, latitude, longitude, landmark_remarks, barangay, city_municipality, province, occupation, civil_status, agent,
           referred_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const updateAccount = this.db.prepare(
        `UPDATE accounts SET branch_id = ?, display_name = ?, last_name = ?, first_name = ?, middle_name = ?,
          suffix = ?, street_subdivision = ?, latitude = ?, longitude = ?, landmark_remarks = ?, barangay = ?, city_municipality = ?, province = ?,
          occupation = ?, civil_status = ?, agent = ?, referred_by = ?, updated_at = ? WHERE id = ?`
      )
      const insertContact = this.db.prepare(
        `INSERT OR IGNORE INTO account_contacts
          (id, account_id, contact_type, contact_kind, contact_value, is_primary, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const deleteContacts = this.db.prepare('DELETE FROM account_contacts WHERE account_id = ?')
      const insertContract = this.db.prepare(
        `INSERT OR IGNORE INTO installment_contracts
          (id, account_id, branch_id, installment_type_id, contract_number, contract_date,
            date_released, start_date, first_due_date, payment_frequency, schedule_frequency, terms,
           principal_centavos, interest_centavos, down_payment_centavos, down_payment_method, down_payment_reference_number, fees_centavos,
            installment_amount_centavos, financed_amount_centavos, total_payable_centavos,
            configuration_version_id, end_date, interest_rate_bps, required_down_payment_rate_bps,
            daily_required_fee_factor, payment_amount_centavos, required_fee_centavos,
            remarks, created_at, updated_at)
          VALUES (?, ?, ?, 'installment-type-in-house', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const insertItem = this.db.prepare(
        `INSERT OR IGNORE INTO installment_items
          (id, contract_id, description, quantity, unit_price_centavos, item_total_centavos, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )

      const loansByCustomer = new Map<string, Record<string, unknown>[]>()
      for (const loan of request.loans) {
        const customerId = stringValue(loan.customerId)
        if (!customerId) continue
        loansByCustomer.set(customerId, [...(loansByCustomer.get(customerId) ?? []), loan])
      }

      for (const account of request.accounts) {
        const id = stringValue(account.id)
        const branch = stringValue(account.branch, 'Lagonoy')
        if (!id) continue
        const accountCreatedAt = stringValue(account.createdAt, now)
        insertBranch.run(branchId(branch), branchCode(branch), branch, accountCreatedAt, now)
        const persistedBranch = findBranch.get(branch) as { id: string } | undefined
        if (!persistedBranch)
          throw new AppError('DATABASE_ERROR', 'Account branch could not be created.')
        const firstName = stringValue(account.firstName)
        const lastName = stringValue(account.lastName)
        const displayName = `${lastName}, ${firstName}`.replace(/^,\s*/, '')
        const values = [
          id,
          persistedBranch.id,
          id,
          displayName,
          lastName,
          firstName,
          optionalString(account.middleName) ?? null,
          optionalString(account.suffix) ?? null,
          optionalString(account.streetSubdivision) ?? null,
          typeof account.latitude === 'number' ? account.latitude : null,
          typeof account.longitude === 'number' ? account.longitude : null,
          optionalString(account.landmarkRemarks) ?? null,
          stringValue(account.barangay),
          stringValue(account.cityMunicipality),
          stringValue(account.province),
          optionalString(account.occupation) ?? null,
          optionalString(account.civilStatus) ?? null,
          optionalString(account.agent) ?? null,
          optionalString(account.referredBy) ?? null,
          accountCreatedAt,
          now
        ]
        insertAccount.run(...values)
        updateAccount.run(values[1], ...values.slice(3, 19), now, id)
        deleteContacts.run(id)

        const contacts = Array.isArray(account.contacts) ? account.contacts : []
        for (const contact of contacts) {
          const value = stringValue((contact as Record<string, unknown>).value)
          if (!value) continue
          const kind = stringValue((contact as Record<string, unknown>).kind, 'mobile')
          insertContact.run(
            stringValue((contact as Record<string, unknown>).id, randomUUID()),
            id,
            'PHONE',
            kind,
            value,
            (contact as Record<string, unknown>).isPrimary ? 1 : 0,
            accountCreatedAt,
            now
          )
        }
        const emails = Array.isArray(account.emails) ? account.emails : []
        for (const email of emails) {
          const value = stringValue((email as Record<string, unknown>).value)
          if (!value) continue
          insertContact.run(
            stringValue((email as Record<string, unknown>).id, randomUUID()),
            id,
            'EMAIL',
            'email',
            value,
            (email as Record<string, unknown>).isPrimary ? 1 : 0,
            accountCreatedAt,
            now
          )
        }

        const loans = loansByCustomer.get(id) ?? []
        const sourceLoans = loans
        for (const loan of sourceLoans) {
          const loanId = stringValue(loan.id, randomUUID())
          if (this.db.prepare('SELECT 1 FROM installment_contracts WHERE id = ?').get(loanId))
            continue
          const rawFrequency = stringValue(loan.paymentFrequency, 'Monthly')
          const paymentFrequency = rawFrequency === 'Semi-monthly' ? 'Semi' : rawFrequency
          const frequency = (
            ['Daily', 'Weekly', 'Semi', 'Monthly'].includes(paymentFrequency)
              ? paymentFrequency
              : 'Monthly'
          ) as InstallmentFrequency
          const terms = stringValue(loan.terms, '1')
          const termCount = Number.parseInt(terms, 10)
          const items = Array.isArray(loan.items) ? loan.items : []
          const itemInputs = items.map((item) => {
            const itemRecord = item as Record<string, unknown>
            return {
              quantity: Math.max(1, Math.round(numberValue(itemRecord.quantity))),
              unitPriceCentavos: centavos(itemRecord.price)
            }
          })
          const released = dateValue(loan.dateReleased, accountCreatedAt.slice(0, 10))
          const downPayment = centavos(loan.downPayment)
          const calculated = calculateInstallment(
            {
              releaseDate: released,
              frequency,
              terms: termCount,
              items: itemInputs,
              actualDownPaymentCentavos: downPayment
            },
            activeRules
          )
          if (
            !calculated.startDate ||
            !calculated.endDate ||
            !calculated.totalInstallmentCentavos ||
            !calculated.paymentAmountCentavos ||
            calculated.requiredFeeCentavos === null
          )
            throw new AppError(
              'VALIDATION_ERROR',
              'Installment rules do not support the selected frequency and number of payments.'
            )
          const startDate = calculated.startDate
          const firstDueDate = startDate
          const legacyPaymentFrequency =
            paymentFrequency === 'Daily' || paymentFrequency === 'Semi'
              ? 'Monthly'
              : paymentFrequency
          const grandTotal = calculated.grandTotalCentavos
          const totalInstallment = calculated.totalInstallmentCentavos
          const scheduleTotal =
            frequency === 'Monthly' ? Math.max(0, totalInstallment - downPayment) : totalInstallment
          insertContract.run(
            loanId,
            id,
            persistedBranch.id,
            loanId,
            released,
            released,
            startDate,
            firstDueDate,
            legacyPaymentFrequency,
            paymentFrequency,
            terms,
            grandTotal,
            calculated.interestCentavos,
            downPayment,
            paymentMethodNameSchema.safeParse(loan.paymentMethod).data ?? 'Cash',
            optionalString(loan.downPaymentReferenceNumber) ?? null,
            calculated.requiredFeeCentavos,
            calculated.paymentAmountCentavos,
            scheduleTotal,
            totalInstallment,
            activeRules.id,
            calculated.endDate,
            calculated.interestRateBps,
            activeRules.requiredDownPaymentRateBps,
            calculated.dailyRequiredFeeFactor,
            calculated.paymentAmountCentavos,
            calculated.requiredFeeCentavos,
            optionalString(loan.remarks) ?? null,
            stringValue(loan.createdAt, accountCreatedAt),
            now
          )
          this.db
            .prepare(
              'UPDATE installment_contracts SET down_payment_applied_centavos = ? WHERE id = ?'
            )
            .run(frequency === 'Monthly' ? downPayment : 0, loanId)
          for (const item of items) {
            const itemRecord = item as Record<string, unknown>
            const quantity = Math.max(1, Math.round(numberValue(itemRecord.quantity)))
            const price = centavos(itemRecord.price)
            insertItem.run(
              stringValue(itemRecord.id, randomUUID()),
              loanId,
              stringValue(itemRecord.name, 'Item'),
              quantity,
              price,
              quantity * price,
              now,
              now
            )
          }
          this.ensureSchedules(loanId, firstDueDate, paymentFrequency, terms, scheduleTotal)
          if (frequency !== 'Monthly')
            this.recordAdvancedPayment(
              loanId,
              released,
              downPayment,
              now,
              paymentMethodNameSchema.safeParse(loan.paymentMethod).data ?? 'Cash',
              optionalString(loan.downPaymentReferenceNumber)
            )
          if (stringValue(loan.paymentMethod, 'Cash') === 'GCash' && request.actorUserId) {
            const fullName = [
              firstName,
              optionalString(account.middleName),
              lastName,
              optionalString(account.suffix)
            ]
              .filter(Boolean)
              .join(' ')
            recordGcashDrawing(this.db, {
              branchId: persistedBranch.id,
              businessDate: released,
              amountCentavos: downPayment,
              actorUserId: request.actorUserId,
              reference: `in-house-downpayment:${loanId}`,
              description: `GCash-${fullName}`,
              receiptNo: optionalString(loan.downPaymentReferenceNumber)
            })
          }
        }
      }
    })
    bootstrap()
  }

  updateLoan(request: InstallmentLoanUpdateRequest): void {
    const now = new Date().toISOString()
    const update = this.db.transaction(() => {
      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, c.down_payment_method, c.branch_id,
                         a.first_name, a.middle_name, a.last_name, a.suffix
                    FROM installment_contracts c JOIN accounts a ON a.id = c.account_id
                   WHERE c.id = ? AND c.account_id = ?`
        )
        .get(request.contractId, request.accountId) as
        | {
            id: string
            status: string
            down_payment_method: PaymentMethodName
            branch_id: string
            first_name: string
            middle_name?: string
            last_name: string
            suffix?: string
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Only active installment contracts can be updated.')
      const payment = this.db
        .prepare(
          "SELECT 1 FROM in_house_payments WHERE contract_id = ? AND status = 'POSTED' LIMIT 1"
        )
        .get(contract.id)
      if (payment) throw new AppError('CONFLICT', 'A loan with posted payments cannot be updated.')

      const items = this.db
        .prepare(
          'SELECT quantity, unit_price_centavos AS unitPriceCentavos FROM installment_items WHERE contract_id = ?'
        )
        .all(contract.id) as Array<{ quantity: number; unitPriceCentavos: number }>
      const calculated = calculateInstallment(
        {
          releaseDate: request.dateReleased,
          frequency: request.paymentFrequency,
          terms: request.terms,
          items,
          actualDownPaymentCentavos: request.downPaymentCentavos
        },
        this.rules.getActive()
      )
      if (
        !calculated.startDate ||
        !calculated.endDate ||
        !calculated.totalInstallmentCentavos ||
        !calculated.paymentAmountCentavos ||
        calculated.requiredFeeCentavos === null
      )
        throw new AppError(
          'VALIDATION_ERROR',
          'Installment rules do not support the selected frequency and number of payments.'
        )

      const scheduleTotal =
        request.paymentFrequency === 'Monthly'
          ? Math.max(0, calculated.totalInstallmentCentavos - request.downPaymentCentavos)
          : calculated.totalInstallmentCentavos
      const legacyFrequency =
        request.paymentFrequency === 'Daily' || request.paymentFrequency === 'Semi'
          ? 'Monthly'
          : request.paymentFrequency
      const rules = this.rules.getActive()
      this.db
        .prepare(
          `UPDATE installment_contracts
              SET contract_date = ?, date_released = ?, start_date = ?, first_due_date = ?,
                  payment_frequency = ?, schedule_frequency = ?, terms = ?, principal_centavos = ?,
                  interest_centavos = ?, down_payment_centavos = ?, down_payment_applied_centavos = ?, down_payment_reference_number = ?, fees_centavos = ?,
                  installment_amount_centavos = ?, financed_amount_centavos = ?, total_payable_centavos = ?,
                  configuration_version_id = ?, end_date = ?, interest_rate_bps = ?,
                  required_down_payment_rate_bps = ?, daily_required_fee_factor = ?,
                  payment_amount_centavos = ?, required_fee_centavos = ?, remarks = ?, updated_at = ?
            WHERE id = ?`
        )
        .run(
          request.dateReleased,
          request.dateReleased,
          calculated.startDate,
          calculated.startDate,
          legacyFrequency,
          request.paymentFrequency,
          String(request.terms),
          calculated.grandTotalCentavos,
          calculated.interestCentavos,
          request.downPaymentCentavos,
          request.paymentFrequency === 'Monthly' ? request.downPaymentCentavos : 0,
          request.downPaymentReferenceNumber ?? null,
          calculated.requiredFeeCentavos,
          calculated.paymentAmountCentavos,
          scheduleTotal,
          calculated.totalInstallmentCentavos,
          rules.id,
          calculated.endDate,
          calculated.interestRateBps,
          rules.requiredDownPaymentRateBps,
          calculated.dailyRequiredFeeFactor,
          calculated.paymentAmountCentavos,
          calculated.requiredFeeCentavos,
          optionalString(request.remarks) ?? null,
          now,
          contract.id
        )
      this.db.prepare('DELETE FROM in_house_schedules WHERE contract_id = ?').run(contract.id)
      this.ensureSchedules(
        contract.id,
        calculated.startDate,
        request.paymentFrequency,
        String(request.terms),
        scheduleTotal
      )
      if (request.paymentFrequency !== 'Monthly')
        this.recordAdvancedPayment(
          contract.id,
          request.dateReleased,
          request.downPaymentCentavos,
          now,
          contract.down_payment_method,
          request.downPaymentReferenceNumber
        )
      if (contract.down_payment_method === 'GCash' && request.actorUserId) {
        recordGcashDrawing(this.db, {
          branchId: contract.branch_id,
          businessDate: request.dateReleased,
          amountCentavos: request.downPaymentCentavos,
          actorUserId: request.actorUserId,
          reference: `in-house-downpayment:${contract.id}`,
          description: `GCash-${[contract.first_name, contract.middle_name, contract.last_name, contract.suffix].filter(Boolean).join(' ')}`,
          receiptNo: request.downPaymentReferenceNumber
        })
      }
    })
    update()
  }

  restructureLoan(request: InstallmentLoanRestructureRequest & { actorUserId: string }): void {
    const now = new Date().toISOString()
    const restructure = this.db.transaction(() => {
      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, c.total_payable_centavos, c.down_payment_applied_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN COALESCE(pa.allocated_amount_centavos, p.amount_centavos) ELSE 0 END), 0) AS paid_centavos
             FROM installment_contracts c
             LEFT JOIN in_house_payments p ON p.contract_id = c.id
             LEFT JOIN installment_payment_allocations pa ON pa.payment_id = p.id
            WHERE c.id = ? AND c.account_id = ?
            GROUP BY c.id`
        )
        .get(request.contractId, request.accountId) as
        | {
            id: string
            status: string
            total_payable_centavos: number
            down_payment_applied_centavos: number
            paid_centavos: number
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Only active installment contracts can be restructured.')
      if (contract.paid_centavos <= 0)
        throw new AppError('CONFLICT', 'Use Update Client Loan before any payment is posted.')
      if (request.firstDueDate < now.slice(0, 10))
        throw new AppError('VALIDATION_ERROR', 'The new first due date cannot be in the past.')
      const outstanding = Math.max(
        0,
        contract.total_payable_centavos -
          contract.down_payment_applied_centavos -
          contract.paid_centavos
      )
      if (!outstanding) throw new AppError('CONFLICT', 'A fully paid loan cannot be restructured.')
      const endDate = calculateEndDate(
        request.firstDueDate,
        request.paymentFrequency,
        request.terms
      )
      if (!endDate) throw new AppError('VALIDATION_ERROR', 'The new schedule is invalid.')
      const restructureId = randomUUID()
      this.db
        .prepare(
          `INSERT INTO installment_restructures
            (id, contract_id, first_due_date, payment_frequency, terms, outstanding_balance_centavos, reason, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          restructureId,
          contract.id,
          request.firstDueDate,
          request.paymentFrequency,
          request.terms,
          outstanding,
          request.reason,
          request.actorUserId,
          now
        )
      this.db
        .prepare(
          `UPDATE in_house_schedules SET is_restructured = 1, restructure_id = ?, updated_at = ?
            WHERE contract_id = ? AND is_restructured = 0 AND status NOT IN ('PAID', 'WAIVED')`
        )
        .run(restructureId, now, contract.id)
      const legacyFrequency =
        request.paymentFrequency === 'Daily' || request.paymentFrequency === 'Semi'
          ? 'Monthly'
          : request.paymentFrequency
      const paymentAmount = roundToWholePesoCentavos(outstanding / request.terms)
      this.db
        .prepare(
          `UPDATE installment_contracts
              SET start_date = ?, first_due_date = ?, end_date = ?, payment_frequency = ?, schedule_frequency = ?,
                  terms = ?, installment_amount_centavos = ?, payment_amount_centavos = ?, updated_at = ?
            WHERE id = ?`
        )
        .run(
          request.firstDueDate,
          request.firstDueDate,
          endDate,
          legacyFrequency,
          request.paymentFrequency,
          String(request.terms),
          paymentAmount,
          paymentAmount,
          now,
          contract.id
        )
      const maxNumber = this.db
        .prepare(
          'SELECT COALESCE(MAX(installment_number), 0) AS value FROM in_house_schedules WHERE contract_id = ?'
        )
        .get(contract.id) as { value: number }
      const schedules = buildInHouseSchedule(
        request.firstDueDate,
        request.paymentFrequency === 'Semi' ? 'Semi-monthly' : request.paymentFrequency,
        String(request.terms),
        outstanding
      )
      const insert = this.db.prepare(
        `INSERT INTO in_house_schedules
          (id, contract_id, installment_number, due_date, due_amount_centavos, restructure_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const [index, schedule] of schedules.entries())
        insert.run(
          randomUUID(),
          contract.id,
          maxNumber.value + index + 1,
          schedule.dueDate,
          schedule.dueAmountCentavos,
          restructureId,
          now,
          now
        )
      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
           VALUES (?, ?, ?, 'LOAN_RESTRUCTURED', 'Loan repayment schedule restructured', ?, ?)`
        )
        .run(randomUUID(), contract.id, request.actorUserId, outstanding, now)
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, reason, created_at)
           VALUES (?, ?, 'LOAN_RESTRUCTURED', 'installment_contract', ?, ?, ?)`
        )
        .run(randomUUID(), request.actorUserId, contract.id, request.reason, now)
    })
    restructure()
  }

  warrantyService(request: InstallmentWarrantyServiceRequest & { actorUserId: string }): void {
    const now = new Date().toISOString()
    this.db.transaction(() => {
      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, a.status AS account_status,
                  COALESCE(NULLIF(c.schedule_frequency, ''), c.payment_frequency) AS payment_frequency
             FROM installment_contracts c
             JOIN accounts a ON a.id = c.account_id
            WHERE c.id = ? AND c.account_id = ?`
        )
        .get(request.contractId, request.accountId) as
        | {
            id: string
            status: string
            account_status: string
            payment_frequency: InstallmentFrequency
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE' || contract.account_status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Warranty service is only available for active accounts.')

      const schedule = this.db
        .prepare(
          `SELECT s.id, s.status, s.due_amount_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                    AS paid_amount_centavos
             FROM in_house_schedules s
             LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
             LEFT JOIN in_house_payments p ON p.id = pa.payment_id
            WHERE s.contract_id = ? AND s.status NOT IN ('PAID', 'WAIVED')
              AND s.is_restructured = 0 AND s.is_service = 0
            GROUP BY s.id
           HAVING paid_amount_centavos < s.due_amount_centavos
            ORDER BY s.due_date, s.installment_number
            LIMIT 1`
        )
        .get(contract.id) as
        | { id: string; status: string; due_amount_centavos: number; paid_amount_centavos: number }
        | undefined
      if (!schedule)
        throw new AppError('CONFLICT', 'No unpaid installment is available for warranty service.')
      const deferredAmount = schedule.due_amount_centavos - schedule.paid_amount_centavos
      if (deferredAmount <= 0)
        throw new AppError('CONFLICT', 'The selected installment has no remaining balance.')

      const lastSchedule = this.db
        .prepare(
          `SELECT due_date, installment_number
             FROM in_house_schedules
            WHERE contract_id = ? AND is_restructured = 0
            ORDER BY due_date DESC, installment_number DESC
            LIMIT 1`
        )
        .get(contract.id) as { due_date: string; installment_number: number } | undefined
      const nextDueDate =
        lastSchedule && calculateEndDate(lastSchedule.due_date, contract.payment_frequency, 2)
      if (!lastSchedule || !nextDueDate)
        throw new AppError(
          'VALIDATION_ERROR',
          'The replacement schedule date could not be calculated.'
        )

      this.db
        .prepare('UPDATE in_house_schedules SET is_service = 1, updated_at = ? WHERE id = ?')
        .run(now, schedule.id)
      this.db
        .prepare(
          `INSERT INTO in_house_schedules
            (id, contract_id, installment_number, due_date, due_amount_centavos, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          randomUUID(),
          contract.id,
          lastSchedule.installment_number + 1,
          nextDueDate,
          deferredAmount,
          now,
          now
        )
      this.writeAudit(
        request.actorUserId,
        'in_house_schedule',
        schedule.id,
        'Warranty service deferral',
        schedule.status,
        'SERVICE',
        now
      )
      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
           VALUES (?, ?, ?, 'WARRANTY_SERVICE', 'Installment deferred for warranty service', ?, ?)`
        )
        .run(randomUUID(), contract.id, request.actorUserId, deferredAmount, now)
    })()
  }

  closeContract(request: InstallmentTransitionRequest): void {
    const now = new Date().toISOString()
    const transition = this.db.transaction(() => {
      const contract = this.db
        .prepare(
          `SELECT c.id, c.account_id, c.status, c.total_payable_centavos,
                  c.first_due_date, c.payment_frequency, c.terms
             FROM installment_contracts c
            WHERE c.account_id = ? AND (? IS NULL OR c.id = ?)
            GROUP BY c.id
            ORDER BY c.created_at DESC
            LIMIT 1`
        )
        .get(request.accountId, request.contractId ?? null, request.contractId ?? null) as
        | {
            id: string
            account_id: string
            status: string
            total_payable_centavos: number
            first_due_date: string
            payment_frequency: string
            terms: string
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Only active contracts can be closed.')

      this.ensureSchedules(
        contract.id,
        contract.first_due_date,
        contract.payment_frequency,
        contract.terms,
        contract.total_payable_centavos
      )
      const schedules = this.db
        .prepare(
          `SELECT s.installment_number, s.due_amount_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                    AS paid_amount_centavos
             FROM in_house_schedules s
             LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
             LEFT JOIN in_house_payments p ON p.id = pa.payment_id
            WHERE s.contract_id = ? AND s.status != 'WAIVED'
              AND s.is_restructured = 0 AND s.is_service = 0
            GROUP BY s.id
            ORDER BY s.installment_number`
        )
        .all(contract.id) as Array<{
          installment_number: number
          due_amount_centavos: number
          paid_amount_centavos: number
        }>
      const unpaidSchedules = schedules.filter(
        (schedule) => schedule.paid_amount_centavos < schedule.due_amount_centavos
      )
      const lastScheduleNumber = schedules.at(-1)?.installment_number
      const hasOnlyFinalPartialBalance =
        unpaidSchedules.length === 1 &&
        unpaidSchedules[0].installment_number === lastScheduleNumber &&
        unpaidSchedules[0].paid_amount_centavos > 0
      if (unpaidSchedules.length > 0 && !hasOnlyFinalPartialBalance)
        throw new AppError(
          'CONFLICT',
          'An account can only be closed when all installments except the final installment are fully paid, and the final installment has a partial payment.'
        )

      this.db
        .prepare(
          `UPDATE installment_contracts
              SET status = 'CLOSED', closed_at = ?, closed_by_user_id = ?, close_reason = ?, updated_at = ?
            WHERE id = ?`
        )
        .run(now, request.actorUserId, request.remarks, now, contract.id)
      this.writeAudit(
        request.actorUserId,
        'installment_contract',
        contract.id,
        request.remarks,
        'ACTIVE',
        'CLOSED',
        now
      )
      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, created_at)
           VALUES (?, ?, ?, 'STATUS_CHANGE', 'Contract closed', ?)`
        )
        .run(randomUUID(), contract.id, request.actorUserId, now)
    })
    transition()
  }

  blacklistAccount(request: InstallmentTransitionRequest): void {
    const now = new Date().toISOString()
    const transition = this.db.transaction(() => {
      const account = this.db
        .prepare('SELECT status FROM accounts WHERE id = ?')
        .get(request.accountId) as { status: string } | undefined
      if (!account) throw new AppError('NOT_FOUND', 'Account was not found.')
      if (account.status === 'BLACKLISTED')
        throw new AppError('CONFLICT', 'Account is already blacklisted.')
      this.db
        .prepare(
          `UPDATE accounts
              SET status = 'BLACKLISTED', blacklisted_at = ?, blacklisted_by_user_id = ?,
                  blacklist_reason = ?, updated_at = ?
            WHERE id = ?`
        )
        .run(now, request.actorUserId, request.remarks, now, request.accountId)
      this.writeAudit(
        request.actorUserId,
        'account',
        request.accountId,
        request.remarks,
        'ACTIVE',
        'BLACKLISTED',
        now
      )
    })
    transition()
  }

  restoreStatus(request: InstallmentRestoreStatusRequest): void {
    const now = new Date().toISOString()
    const restore = this.db.transaction(() => {
      if (request.status === 'closed') {
        const contract = this.db
          .prepare('SELECT status FROM installment_contracts WHERE id = ? AND account_id = ?')
          .get(request.contractId, request.accountId) as { status: string } | undefined
        if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
        if (contract.status !== 'CLOSED')
          throw new AppError('CONFLICT', 'Only closed contracts can be restored.')
        this.db
          .prepare(
            `UPDATE installment_contracts
                SET status = 'ACTIVE', closed_at = NULL, closed_by_user_id = NULL,
                    close_reason = NULL, updated_at = ?
              WHERE id = ?`
          )
          .run(now, request.contractId)
        this.writeAudit(
          request.actorUserId,
          'installment_contract',
          request.contractId ?? '',
          request.remarks,
          'CLOSED',
          'ACTIVE',
          now
        )
        this.db
          .prepare(
            `INSERT INTO installment_activity_history
              (id, contract_id, actor_user_id, action, activity, created_at)
             VALUES (?, ?, ?, 'STATUS_CHANGE', 'Contract restored to active', ?)`
          )
          .run(randomUUID(), request.contractId, request.actorUserId, now)
        return
      }

      const account = this.db
        .prepare('SELECT status FROM accounts WHERE id = ?')
        .get(request.accountId) as { status: string } | undefined
      if (!account) throw new AppError('NOT_FOUND', 'Account was not found.')
      if (account.status !== 'BLACKLISTED')
        throw new AppError('CONFLICT', 'Only blacklisted accounts can be restored.')
      this.db
        .prepare(
          `UPDATE accounts
              SET status = 'ACTIVE', blacklisted_at = NULL, blacklisted_by_user_id = NULL,
                  blacklist_reason = NULL, updated_at = ?
            WHERE id = ?`
        )
        .run(now, request.accountId)
      this.writeAudit(
        request.actorUserId,
        'account',
        request.accountId,
        request.remarks,
        'BLACKLISTED',
        'ACTIVE',
        now
      )
    })
    restore()
  }

  voidContracts(contractIds: readonly string[], actorUserId: string, reason: string): void {
    const now = new Date().toISOString()
    const remove = this.db.transaction(() => {
      const findContract = this.db.prepare('SELECT status FROM installment_contracts WHERE id = ?')
      const findPostedPayments = this.db.prepare(
        `SELECT id FROM in_house_payments WHERE contract_id = ? AND status = 'POSTED'`
      )
      const voidContract = this.db.prepare(
        `UPDATE installment_contracts
            SET previous_status = status, status = 'VOIDED', closed_at = ?, closed_by_user_id = ?,
                close_reason = ?, updated_at = ?
          WHERE id = ?`
      )
      const voidPaymentsForContract = this.db.prepare(
        `UPDATE in_house_payments
            SET status = 'VOIDED', voided_at = ?, voided_by_user_id = ?,
                void_reason = ?, updated_at = ?
          WHERE contract_id = ? AND status = 'POSTED'`
      )
      for (const contractId of contractIds) {
        const contract = findContract.get(contractId) as { status: string } | undefined
        if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
        if (contract.status === 'VOIDED')
          throw new AppError('CONFLICT', 'Installment contract was already deleted.')
        const payments = findPostedPayments.all(contractId) as Array<{ id: string }>
        voidContract.run(now, actorUserId, reason, now, contractId)
        voidPaymentsForContract.run(now, actorUserId, reason, now, contractId)
        this.writeAudit(
          actorUserId,
          'installment_contract',
          contractId,
          reason,
          contract.status,
          'VOIDED',
          now
        )
        for (const payment of payments)
          this.writeAudit(
            actorUserId,
            'in_house_payment',
            payment.id,
            reason,
            'POSTED',
            'VOIDED',
            now
          )
      }
    })
    remove()
  }
  unvoidContracts(contractIds: readonly string[], actorUserId: string): void {
    const now = new Date().toISOString()
    const restore = this.db.transaction(() => {
      for (const contractId of contractIds) {
        const contract = this.db
          .prepare('SELECT status, previous_status FROM installment_contracts WHERE id = ?')
          .get(contractId) as { status: string; previous_status: string | null } | undefined
        if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
        if (contract.status !== 'VOIDED' || !contract.previous_status)
          throw new AppError('CONFLICT', 'Installment contract cannot be unvoided.')
        this.db
          .prepare(
            'UPDATE installment_contracts SET status = previous_status, previous_status = NULL, updated_at = ? WHERE id = ?'
          )
          .run(now, contractId)
        this.writeAudit(
          actorUserId,
          'installment_contract',
          contractId,
          'Unvoided by administrator',
          'VOIDED',
          contract.previous_status,
          now
        )
      }
    })
    restore()
  }
  voidPayments(paymentIds: readonly string[], actorUserId: string, reason: string): void {
    const now = new Date().toISOString()
    this.db.transaction(() => {
      const placeholders = paymentIds.map(() => '?').join(', ')
      const payments = this.db
        .prepare(
          `SELECT id, contract_id, amount_centavos, status
             FROM in_house_payments
            WHERE id IN (${placeholders})`
        )
        .all(...paymentIds) as Array<{
        id: string
        contract_id: string
        amount_centavos: number
        status: string
      }>
      if (payments.length !== paymentIds.length)
        throw new AppError('NOT_FOUND', 'One or more payments were not found.')
      if (payments.some((payment) => payment.status !== 'POSTED'))
        throw new AppError('CONFLICT', 'One or more payments were already voided.')

      const schedules = this.db
        .prepare(
          `SELECT DISTINCT pa.schedule_id
             FROM installment_payment_allocations pa
            WHERE pa.payment_id IN (${placeholders})`
        )
        .all(...paymentIds) as Array<{ schedule_id: string }>
      this.db
        .prepare(
          `UPDATE in_house_payments
              SET status = 'VOIDED', voided_at = ?, voided_by_user_id = ?,
                  void_reason = ?, updated_at = ?
            WHERE id IN (${placeholders}) AND status = 'POSTED'`
        )
        .run(now, actorUserId, reason, now, ...paymentIds)
      const updateSchedule = this.db.prepare(
        `UPDATE in_house_schedules SET status = ?, updated_at = ? WHERE id = ?`
      )
      const paidForSchedule = this.db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0) AS paid_amount_centavos,
                s.due_amount_centavos
           FROM in_house_schedules s
           LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
           LEFT JOIN in_house_payments p ON p.id = pa.payment_id
          WHERE s.id = ?
          GROUP BY s.id`
      )
      for (const { schedule_id: scheduleId } of schedules) {
        const state = paidForSchedule.get(scheduleId) as {
          paid_amount_centavos: number
          due_amount_centavos: number
        }
        const status =
          state.paid_amount_centavos <= 0
            ? 'DUE'
            : state.paid_amount_centavos >= state.due_amount_centavos
              ? 'PAID'
              : 'PARTIALLY_PAID'
        updateSchedule.run(status, now, scheduleId)
      }
      const insertHistory = this.db.prepare(
        `INSERT INTO installment_activity_history
          (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
         VALUES (?, ?, ?, 'PAYMENT_VOIDED', 'In-house payment voided', ?, ?)`
      )
      for (const payment of payments)
        insertHistory.run(
          randomUUID(),
          payment.contract_id,
          actorUserId,
          payment.amount_centavos,
          now
        )
    })()
  }

  getPaymentWorkspace(
    request: InstallmentPaymentWorkspaceRequest,
    options: { ensureSchedules?: boolean; contractId?: string } = {}
  ): InstallmentPaymentWorkspace {
    const records = this.list({ view: 'records', search: '' }).rows.filter(
      (record) => record.account.id === request.accountId
    )
    const targetContractId =
      options.contractId ??
      (request.initialPaymentId
        ? (
            this.db
              .prepare(
                "SELECT contract_id FROM in_house_payments WHERE id = ? AND status = 'POSTED'"
              )
              .get(request.initialPaymentId) as { contract_id: string } | undefined
          )?.contract_id
        : undefined)
    const record =
      records.find((item) => item.contractId === targetContractId) ??
      records.find((item) => item.contractStatus === 'ACTIVE') ??
      records[0]
    if (!record) throw new AppError('NOT_FOUND', 'Installment account was not found.')

    const contract = this.db
      .prepare(
        `SELECT contract_number, first_due_date, down_payment_centavos, down_payment_applied_centavos,
                COALESCE(NULLIF(schedule_frequency, ''), payment_frequency) AS payment_frequency,
                terms, total_payable_centavos
           FROM installment_contracts WHERE id = ? AND account_id = ?`
      )
      .get(record.contractId, request.accountId) as
      | {
          contract_number: string
          first_due_date: string
          payment_frequency: string
          terms: string
          total_payable_centavos: number
          down_payment_centavos: number
          down_payment_applied_centavos: number
        }
      | undefined
    if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')

    if (options.ensureSchedules !== false)
      this.ensureSchedules(
        record.contractId,
        contract.first_due_date,
        contract.payment_frequency,
        contract.terms,
        contract.total_payable_centavos
      )

    const schedules = this.db
      .prepare(
        `SELECT s.id, s.installment_number, s.due_date, s.due_amount_centavos, s.status, s.is_restructured, s.is_service,
                COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                  AS paid_amount_centavos,
                COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.penalty_centavos ELSE 0 END), 0)
                  AS penalty_centavos,
                MAX(CASE WHEN p.status = 'POSTED' THEN p.payment_date END) AS last_applied_date,
                MAX(CASE
                      WHEN p.replaces_payment_id IS NOT NULL
                        OR (p.status = 'VOIDED' AND p.void_reason IS NOT NULL)
                      THEN 1
                      ELSE 0
                    END) AS is_adjusted
           FROM in_house_schedules s
           LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
           LEFT JOIN in_house_payments p ON p.id = pa.payment_id
          WHERE s.contract_id = ?
          GROUP BY s.id
          ORDER BY s.installment_number`
      )
      .all(record.contractId) as ScheduleRow[]
    if (!schedules.length && options.ensureSchedules === false)
      schedules.push(
        ...buildInHouseSchedule(
          contract.first_due_date,
          contract.payment_frequency,
          contract.terms,
          contract.total_payable_centavos
        ).map((schedule) => ({
          id: `${record.contractId}-schedule-${schedule.installmentNumber}`,
          installment_number: schedule.installmentNumber,
          due_date: schedule.dueDate,
          due_amount_centavos: schedule.dueAmountCentavos,
          paid_amount_centavos: 0,
          penalty_centavos: 0,
          status: 'DUE' as const,
          is_restructured: 0,
          is_service: 0,
          is_adjusted: 0
        }))
      )
    const hasReceivedByName = (
      this.db.prepare('PRAGMA table_info(in_house_payments)').all() as Array<{ name: string }>
    ).some((column) => column.name === 'received_by_name')
    const payments = this.db
      .prepare(
        `WITH RECURSIVE payment_ancestors AS (
           SELECT p.id AS payment_id, p.id AS ancestor_id, p.replaces_payment_id
             FROM in_house_payments p
            WHERE p.contract_id = ? AND p.status = 'POSTED'
           UNION ALL
           SELECT ancestors.payment_id, parent.id, parent.replaces_payment_id
             FROM payment_ancestors ancestors
             JOIN in_house_payments parent ON parent.id = ancestors.replaces_payment_id
         ), payment_roots AS (
           SELECT payment_id, ancestor_id AS root_id
             FROM payment_ancestors
            WHERE replaces_payment_id IS NULL
         ), payment_rows AS (
           SELECT p.*, roots.root_id,
                  ROW_NUMBER() OVER (
                    PARTITION BY roots.root_id
                    ORDER BY p.payment_date DESC, p.created_at DESC, p.id DESC
                  ) AS row_number
             FROM in_house_payments p
             JOIN payment_roots roots ON roots.payment_id = p.id
         )
          SELECT latest.id, latest.submission_id AS source_submission_id,
                latest.payment_date, latest.payment_method,
                (SELECT SUM(family.amount_centavos)
                   FROM payment_rows family WHERE family.root_id = latest.root_id) AS amount_centavos,
                (SELECT SUM(family.penalty_centavos)
                   FROM payment_rows family WHERE family.root_id = latest.root_id) AS penalty_centavos,
                 latest.reference_number, latest.remarks, latest.status, latest.created_at,
                ${hasReceivedByName ? 'COALESCE(updated_user.display_name, latest.received_by_name)' : 'updated_user.display_name'} AS updated_by_name,
                replaced_payment.void_reason AS adjustment_reason,
                latest.replaces_payment_id IS NOT NULL AS is_adjustment,
                COALESCE((SELECT SUM(pa.allocated_amount_centavos)
                   FROM installment_payment_allocations pa
                   JOIN payment_rows family ON family.id = pa.payment_id
                  WHERE family.root_id = latest.root_id), 0) AS allocated_amount_centavos,
                (SELECT GROUP_CONCAT(family.id)
                   FROM payment_rows family WHERE family.root_id = latest.root_id) AS payment_ids,
                (SELECT GROUP_CONCAT(DISTINCT pa.schedule_id)
                   FROM installment_payment_allocations pa
                   JOIN payment_rows family ON family.id = pa.payment_id
                  WHERE family.root_id = latest.root_id) AS schedule_ids
           FROM payment_rows latest
           LEFT JOIN users updated_user
             ON updated_user.id = COALESCE(latest.voided_by_user_id, latest.received_by_user_id)
           LEFT JOIN in_house_payments replaced_payment ON replaced_payment.id = latest.replaces_payment_id
          WHERE latest.row_number = 1
          ORDER BY latest.payment_date ASC, latest.created_at ASC`
      )
      .all(record.contractId) as Array<{
      id: string
      source_submission_id?: string
      payment_date: string
      payment_method: PaymentMethodName
      amount_centavos: number
      penalty_centavos: number
      allocated_amount_centavos: number
      reference_number?: string
      remarks?: string
      status: 'POSTED' | 'VOIDED'
      is_adjustment: number
      created_at: string
      updated_by_name?: string
      adjustment_reason?: string
      payment_ids?: string
      schedule_ids?: string
    }>
    const recordedPaidCentavos = schedules.reduce(
      (total, item) => total + item.paid_amount_centavos,
      0
    )
    const downPaymentCentavos = contract.down_payment_applied_centavos
    const totalPaidCentavos = recordedPaidCentavos + downPaymentCentavos
    let runningBalanceCentavos = Math.max(0, contract.total_payable_centavos - downPaymentCentavos)
    const workspaceSchedules = schedules.map((item) => {
      const scheduleRemainingCentavos = Math.max(
        0,
        item.due_amount_centavos - item.paid_amount_centavos
      )
      runningBalanceCentavos = Math.max(0, runningBalanceCentavos - item.paid_amount_centavos)

      return {
        id: item.id,
        installmentNumber: item.installment_number,
        dueDate: item.due_date,
        remainingDueCentavos: scheduleRemainingCentavos,
        lastAppliedDate: item.last_applied_date || undefined,
        dueAmountCentavos: item.due_amount_centavos,
        paidAmountCentavos: item.paid_amount_centavos,
        balanceCentavos: runningBalanceCentavos,
        penaltyCentavos: item.penalty_centavos,
        scheduleRemainingCentavos,
        status: item.status,
        isRestructured: Boolean(item.is_restructured),
        isService: Boolean(item.is_service),
        isAdjusted: Boolean(item.is_adjusted)
      }
    })
    const next = workspaceSchedules.find(
      (item) =>
        item.status !== 'PAID' &&
        item.status !== 'WAIVED' &&
        !item.isRestructured &&
        !item.isService &&
        item.scheduleRemainingCentavos > 0
    )

    return {
      account: record.account,
      loan: record.loan,
      accountStatus: record.accountStatus,
      contractId: record.contractId,
      contractNumber: contract.contract_number,
      contractStatus: record.contractStatus,
      paymentFrequency: record.loan.paymentFrequency,
      installmentAmountCentavos: Math.round((record.meta.installmentAmount ?? 0) * 100),
      totalPayableCentavos: contract.total_payable_centavos,
      totalPaidCentavos,
      outstandingBalanceCentavos: Math.max(0, contract.total_payable_centavos - totalPaidCentavos),
      downPayment:
        contract.payment_frequency === 'Monthly' && contract.down_payment_centavos > 0
          ? {
              paymentDate: record.loan.dateReleased,
              amountCentavos: contract.down_payment_centavos
            }
          : undefined,
      nextDue: next
        ? {
            dueDate: next.dueDate,
            amountCentavos: next.scheduleRemainingCentavos,
            installmentNumber: next.installmentNumber
          }
        : undefined,
      schedules: workspaceSchedules.map((schedule) => ({
        id: schedule.id,
        installmentNumber: schedule.installmentNumber,
        dueDate: schedule.dueDate,
        remainingDueCentavos: schedule.scheduleRemainingCentavos,
        lastAppliedDate: schedule.lastAppliedDate,
        dueAmountCentavos: schedule.dueAmountCentavos,
        paidAmountCentavos: schedule.paidAmountCentavos,
        balanceCentavos: schedule.balanceCentavos,
        penaltyCentavos: schedule.penaltyCentavos,
        status: schedule.status,
        isService: schedule.isService,
        isRestructured: schedule.isRestructured,
        isAdjusted: schedule.isAdjusted
      })),
      payments: payments.map((payment) => ({
        id: payment.id,
        sourceSubmissionId: payment.source_submission_id,
        paymentDate: payment.payment_date,
        paymentMethod: payment.payment_method,
        amountCentavos: payment.amount_centavos,
        penaltyCentavos: payment.penalty_centavos,
        allocatedAmountCentavos: payment.allocated_amount_centavos,
        referenceNumber: payment.reference_number || undefined,
        remarks: payment.remarks || undefined,
        status: payment.status,
        isAdjustment: Boolean(payment.is_adjustment),
        createdAt: payment.created_at,
        updatedByName: payment.updated_by_name,
        adjustReason: payment.adjustment_reason || undefined,
        paymentIds: payment.payment_ids ? payment.payment_ids.split(',') : [payment.id],
        scheduleIds: payment.schedule_ids ? payment.schedule_ids.split(',') : []
      }))
    }
  }

  listHistory(request: InstallmentHistoryRequest): InstallmentHistoryRecord[] {
    const where = [
      request.dateFrom ? 'substr(events.occurred_at, 1, 10) >= @dateFrom' : undefined,
      request.dateTo ? 'substr(events.occurred_at, 1, 10) <= @dateTo' : undefined
    ].filter(Boolean)
    return this.db
      .prepare(
        `WITH contract_balances AS (
           SELECT c.id AS contract_id,
                  MAX(0, c.total_payable_centavos
                    - c.down_payment_applied_centavos
                    - COALESCE(SUM(CASE WHEN p.status = 'POSTED'
                        THEN COALESCE(pa.allocated_amount_centavos, p.amount_centavos) ELSE 0 END), 0)
                  ) AS balance_centavos
             FROM installment_contracts c
             LEFT JOIN in_house_payments p ON p.contract_id = c.id
             LEFT JOIN installment_payment_allocations pa ON pa.payment_id = p.id
            GROUP BY c.id
         ), events AS (
           SELECT c.id || ':created' AS id, c.created_at AS occurred_at, 'new' AS action,
                  'in-house' AS source, 'Installment record added' AS activity,
                  c.total_payable_centavos AS amount_centavos, c.contract_number AS reference_number,
                  cb.balance_centavos, NULL AS penalty_centavos, a.id AS account_id, a.account_number,
                  a.display_name AS account_name, b.name AS branch
             FROM installment_contracts c
             JOIN contract_balances cb ON cb.contract_id = c.id
             JOIN accounts a ON a.id = c.account_id
             JOIN branches b ON b.id = c.branch_id
            WHERE c.status != 'VOIDED'
           UNION ALL
           SELECT p.id, p.payment_date || 'T00:00:00',
                  CASE WHEN p.status = 'VOIDED' THEN 'deleted'
                       WHEN p.replaces_payment_id IS NOT NULL THEN 'edited' ELSE 'new' END,
                  'in-house',
                  CASE WHEN p.status = 'VOIDED' THEN 'Active payment deleted'
                       WHEN p.replaces_payment_id IS NOT NULL THEN 'Active payment edited'
                       ELSE 'Active payment added' END,
                  p.amount_centavos, p.reference_number, cb.balance_centavos, p.penalty_centavos, a.id, a.account_number,
                  a.display_name, b.name
             FROM in_house_payments p
             JOIN installment_contracts c ON c.id = p.contract_id
             JOIN contract_balances cb ON cb.contract_id = c.id
             JOIN accounts a ON a.id = c.account_id
             JOIN branches b ON b.id = c.branch_id
            WHERE c.status != 'VOIDED'
           UNION ALL
           SELECT c.id || ':closed', c.closed_at, 'edited', 'in-house',
                  'Installment record closed', c.total_payable_centavos, c.contract_number, cb.balance_centavos, NULL,
                  a.id, a.account_number, a.display_name, b.name
             FROM installment_contracts c
             JOIN contract_balances cb ON cb.contract_id = c.id
             JOIN accounts a ON a.id = c.account_id
             JOIN branches b ON b.id = c.branch_id
            WHERE c.closed_at IS NOT NULL AND c.status != 'VOIDED'
           UNION ALL
           SELECT a.id || ':blacklisted', a.blacklisted_at, 'edited', 'in-house',
                  'Installment record blacklisted', NULL, a.account_number, cb.balance_centavos, NULL,
                  a.id, a.account_number, a.display_name, b.name
             FROM accounts a
             JOIN installment_contracts c ON c.account_id = a.id
             JOIN contract_balances cb ON cb.contract_id = c.id
            JOIN branches b ON b.id = c.branch_id
            WHERE a.blacklisted_at IS NOT NULL AND c.status != 'VOIDED'
           UNION ALL
           SELECT r.id, r.created_at, 'edited', 'in-house',
                  'Loan repayment schedule restructured', r.outstanding_balance_centavos,
                  c.contract_number, cb.balance_centavos, NULL, a.id, a.account_number, a.display_name, b.name
           FROM installment_restructures r
            JOIN installment_contracts c ON c.id = r.contract_id
            JOIN contract_balances cb ON cb.contract_id = c.id
            JOIN accounts a ON a.id = c.account_id
            JOIN branches b ON b.id = c.branch_id
           WHERE c.status != 'VOIDED'
          UNION ALL
           SELECT h.id, h.created_at, 'edited', 'in-house', h.activity, h.amount_centavos,
                  c.contract_number, cb.balance_centavos, NULL, a.id, a.account_number, a.display_name, b.name
             FROM installment_activity_history h
             JOIN installment_contracts c ON c.id = h.contract_id
             JOIN contract_balances cb ON cb.contract_id = c.id
             JOIN accounts a ON a.id = c.account_id
             JOIN branches b ON b.id = c.branch_id
            WHERE h.action = 'WARRANTY_SERVICE' AND c.status != 'VOIDED'
          UNION ALL
           SELECT f.id || ':created', f.created_at, 'new', 'finance',
                  'Finance account added', f.grand_total_centavos, COALESCE(f.or_number, f.provider), f.balance_centavos, NULL,
                  f.id, f.id, trim(f.first_name || ' ' || f.last_name), f.branch
             FROM finance_accounts f
            WHERE f.status != 'VOIDED'
           UNION ALL
           SELECT f.id || ':updated', f.updated_at, 'edited', 'finance',
                  'Finance account edited', f.grand_total_centavos, COALESCE(f.or_number, f.provider), f.balance_centavos, NULL,
                  f.id, f.id, trim(f.first_name || ' ' || f.last_name), f.branch
             FROM finance_accounts f
            WHERE f.status != 'VOIDED' AND f.updated_at <> f.created_at
         )
         SELECT events.id, events.occurred_at AS occurredAt, events.action, events.source,
                 events.activity, events.amount_centavos AS amountCentavos,
                 events.balance_centavos AS balanceCentavos,
                 events.penalty_centavos AS penaltyCentavos,
                events.reference_number AS referenceNumber, events.account_id AS accountId,
                events.account_number AS accountNumber, events.account_name AS accountName,
                events.branch
           FROM events
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY events.occurred_at DESC, events.id DESC`
      )
      .all(request) as InstallmentHistoryRecord[]
  }

  createPayment(request: InstallmentCreatePaymentRequest): void {
    const penaltyOnly = request.amountCentavos === 0 && request.penaltyCentavos > 0
    const now = new Date().toISOString()
    const postPayment = this.db.transaction(() => {
      const existingPayment = this.db
        .prepare(
          `SELECT id FROM in_house_payments
            WHERE contract_id = ? AND submission_id = ?`
        )
        .get(request.contractId, request.submissionId) as { id: string } | undefined
      if (existingPayment) return

      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, c.total_payable_centavos, c.branch_id, a.status AS account_status,
                  a.first_name, a.middle_name, a.last_name, a.suffix
             FROM installment_contracts c
             JOIN accounts a ON a.id = c.account_id
            WHERE c.id = ? AND c.account_id = ?`
        )
        .get(request.contractId, request.accountId) as
        | {
            id: string
            status: string
            total_payable_centavos: number
            branch_id: string
            account_status: InstallmentAccountStatus
            first_name: string
            middle_name?: string
            last_name: string
            suffix?: string
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE' && !(penaltyOnly && contract.status === 'CLOSED'))
        throw new AppError('CONFLICT', 'Payments can only be posted to an active contract.')
      if (contract.account_status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Payments cannot be posted to a blacklisted account.')

      const schedules = this.db
        .prepare(
          `SELECT s.id, s.due_amount_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                    AS paid_amount_centavos
             FROM in_house_schedules s
             LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
             LEFT JOIN in_house_payments p ON p.id = pa.payment_id
            WHERE s.contract_id = ? AND s.status != 'WAIVED' AND s.is_restructured = 0 AND s.is_service = 0
            GROUP BY s.id
            ORDER BY s.due_date, s.installment_number`
        )
        .all(contract.id) as Array<{
        id: string
        due_amount_centavos: number
        paid_amount_centavos: number
      }>
      const targetSchedule = request.scheduleId
        ? schedules.find((schedule) => schedule.id === request.scheduleId)
        : undefined
      if (request.scheduleId && !targetSchedule)
        throw new AppError('NOT_FOUND', 'The selected installment is not available for payment.')
      if (penaltyOnly && (!targetSchedule || targetSchedule.paid_amount_centavos < targetSchedule.due_amount_centavos))
        throw new AppError('CONFLICT', 'A penalty-only payment must reference a fully paid installment.')
      const targetIndex = targetSchedule
        ? schedules.findIndex((schedule) => schedule.id === targetSchedule.id)
        : 0
      const allocationSchedules = targetSchedule ? schedules.slice(targetIndex) : schedules
      const paymentId = randomUUID()
      this.db
        .prepare(
          `INSERT INTO in_house_payments
            (id, contract_id, submission_id, payment_date, amount_centavos, payment_method, penalty_centavos, reference_number, remarks, received_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          paymentId,
          contract.id,
          request.submissionId,
          request.paymentDate,
          request.amountCentavos,
          request.paymentMethod,
          request.penaltyCentavos,
          request.referenceNumber || null,
          request.remarks || null,
          request.actorUserId,
          now,
          now
        )
      if (request.paymentMethod === 'GCash')
        recordGcashDrawing(this.db, {
          branchId: contract.branch_id,
          businessDate: request.paymentDate,
          amountCentavos: request.amountCentavos + request.penaltyCentavos,
          actorUserId: request.actorUserId,
          reference: `in-house:${paymentId}`,
          description: `GCash-${[contract.first_name, contract.middle_name, contract.last_name, contract.suffix].filter(Boolean).join(' ')}`,
          receiptNo: request.referenceNumber
        })

      let remaining = request.amountCentavos
      const insertAllocation = this.db.prepare(
        `INSERT INTO installment_payment_allocations
          (id, payment_id, schedule_id, allocated_amount_centavos, penalty_centavos, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      const updateSchedule = this.db.prepare(
        `UPDATE in_house_schedules SET status = ?, updated_at = ? WHERE id = ?`
      )
      let penaltyAssigned = false
      if (penaltyOnly && targetSchedule) {
        insertAllocation.run(randomUUID(), paymentId, targetSchedule.id, 0, request.penaltyCentavos, now)
        penaltyAssigned = true
      }
      for (const schedule of allocationSchedules) {
        if (remaining <= 0) break
        const balance = Math.max(0, schedule.due_amount_centavos - schedule.paid_amount_centavos)
        if (balance <= 0) continue
        const allocation = Math.min(balance, remaining)
        insertAllocation.run(
          randomUUID(),
          paymentId,
          schedule.id,
          allocation,
          penaltyAssigned ? 0 : request.penaltyCentavos,
          now
        )
        penaltyAssigned = true
        const settled = schedule.paid_amount_centavos + allocation
        updateSchedule.run(
          settled >= schedule.due_amount_centavos ? 'PAID' : 'PARTIALLY_PAID',
          now,
          schedule.id
        )
        remaining -= allocation
      }
      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
           VALUES (?, ?, ?, 'PAYMENT_POSTED', ?, ?, ?)`
        )
        .run(
          randomUUID(),
          contract.id,
          request.actorUserId,
          penaltyOnly ? 'Penalty payment posted' : 'In-house payment posted',
          request.amountCentavos + request.penaltyCentavos,
          now
        )
    })
    postPayment()
  }

  appendSchedule(request: InstallmentScheduleAppendRequest & { actorUserId: string }): void {
    const now = new Date().toISOString()
    this.db.transaction(() => {
      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, c.total_payable_centavos, c.installment_amount_centavos,
                  c.schedule_frequency, c.payment_frequency, c.terms, c.end_date,
                  a.status AS account_status
             FROM installment_contracts c
             JOIN accounts a ON a.id = c.account_id
            WHERE c.id = ? AND c.account_id = ?`
        )
        .get(request.contractId, request.accountId) as
        | {
            id: string
            status: string
            total_payable_centavos: number
            installment_amount_centavos: number
            schedule_frequency?: string
            payment_frequency: string
            terms: string
            end_date?: string
            account_status: InstallmentAccountStatus
          }
        | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE' || contract.account_status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Only active accounts can have schedule rows added.')

      const schedules = this.db
        .prepare(
          `SELECT s.id, s.installment_number, s.due_date, s.due_amount_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                    AS paid_amount_centavos
             FROM in_house_schedules s
             LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
             LEFT JOIN in_house_payments p ON p.id = pa.payment_id
            WHERE s.contract_id = ? AND s.is_service = 0 AND s.is_restructured = 0
            GROUP BY s.id
            ORDER BY s.installment_number`
        )
        .all(contract.id) as Array<{
        installment_number: number
        due_date: string
        due_amount_centavos: number
        paid_amount_centavos: number
      }>
      if (
        !schedules.length ||
        schedules.some((schedule) => schedule.paid_amount_centavos < schedule.due_amount_centavos)
      )
        throw new AppError('CONFLICT', 'All existing schedule rows must be fully paid first.')

      const frequency = contract.schedule_frequency || contract.payment_frequency
      if (!['Daily', 'Weekly', 'Semi', 'Monthly'].includes(frequency))
        throw new AppError('VALIDATION_ERROR', 'The contract payment frequency is invalid.')
      const last = this.db
        .prepare(
          `SELECT installment_number, due_date
             FROM in_house_schedules
            WHERE contract_id = ?
            ORDER BY installment_number DESC
            LIMIT 1`
        )
        .get(contract.id) as { installment_number: number; due_date: string }
      const nextDueDate = calculateEndDate(last.due_date, frequency as InstallmentFrequency, 2)
      const amount = contract.installment_amount_centavos
      if (
        !nextDueDate ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        !Number.isSafeInteger(contract.total_payable_centavos + amount)
      )
        throw new AppError('VALIDATION_ERROR', 'The next payment schedule could not be calculated.')

      const nextNumber = last.installment_number + 1
      this.db
        .prepare(
          `INSERT INTO in_house_schedules
            (id, contract_id, installment_number, due_date, due_amount_centavos, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(randomUUID(), contract.id, nextNumber, nextDueDate, amount, now, now)
      this.db
        .prepare(
          `UPDATE installment_contracts
              SET total_payable_centavos = total_payable_centavos + ?, terms = ?, end_date = ?, updated_at = ?
            WHERE id = ?`
        )
        .run(amount, String(nextNumber), nextDueDate, now, contract.id)
      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
           VALUES (?, ?, ?, 'SCHEDULE_EXTENDED', 'Payment schedule row added', ?, ?)`
        )
        .run(randomUUID(), contract.id, request.actorUserId, amount, now)
    })()
  }

  applyRelayedPayment(event: {
    eventId: string
    ownerBranch: GoogleSyncBranch
    collectingBranch: GoogleSyncBranch
    accountId: string
    contractId: string
    scheduleNumber?: number
    cashierName?: string
    paymentDate: string
    amountCentavos: number
    penaltyCentavos: number
    paymentMethod: PaymentMethodName
    referenceNumber?: string
    remarks?: string
  }): {
    state: 'APPLIED' | 'REVIEW'
    paymentId?: string
    message?: string
    receivedNow: boolean
    accountName: string
    contractNumber: string
    scheduledDueDate?: string
  } {
    const apply = this.db.transaction(() => {
      const previous = this.db
        .prepare(
          'SELECT state, payment_id, message FROM cross_branch_relay_received WHERE event_id = ?'
        )
        .get(event.eventId) as
        { state: 'APPLIED' | 'REVIEW'; payment_id?: string; message?: string } | undefined
      if (previous)
        return {
          state: previous.state,
          paymentId: previous.payment_id,
          message: previous.message ?? undefined,
          receivedNow: false,
          accountName: event.accountId,
          contractNumber: event.contractId
        }

      const owner = this.db
        .prepare('SELECT id FROM branches WHERE name = ? COLLATE NOCASE')
        .get(event.ownerBranch) as { id: string } | undefined
      const collector = this.db
        .prepare('SELECT id FROM branches WHERE name = ? COLLATE NOCASE')
        .get(event.collectingBranch) as { id: string } | undefined
      const contract = this.db
        .prepare(
          `SELECT c.id, c.contract_number, c.status, c.branch_id, c.account_id,
                  a.status AS account_status, a.first_name, a.middle_name, a.last_name, a.suffix
                    FROM installment_contracts c JOIN accounts a ON a.id = c.account_id
                   WHERE c.id = ?`
        )
        .get(event.contractId) as
        | {
            id: string
            contract_number: string
            status: string
            branch_id: string
            account_id: string
            account_status: string
            first_name: string
            middle_name?: string
            last_name: string
            suffix?: string
          }
        | undefined
      let state: 'APPLIED' | 'REVIEW' = 'REVIEW'
      let message = 'Contract or branch identity could not be verified.'
      let paymentId: string | undefined
      let accountName = event.accountId
      let contractNumber = event.contractId
      let scheduledDueDate: string | undefined
      const now = new Date().toISOString()
      if (
        owner &&
        collector &&
        contract &&
        contract.branch_id === owner.id &&
        contract.account_id === event.accountId &&
        contract.status === 'ACTIVE' &&
        contract.account_status === 'ACTIVE'
      ) {
        accountName = [
          contract.first_name,
          contract.middle_name,
          contract.last_name,
          contract.suffix
        ]
          .filter(Boolean)
          .join(' ')
        contractNumber = contract.contract_number
        const schedules = this.db
          .prepare(
            `SELECT s.id, s.installment_number, s.due_date, s.due_amount_centavos,
                           COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0) AS paid_amount_centavos
                      FROM in_house_schedules s
                      LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
                      LEFT JOIN in_house_payments p ON p.id = pa.payment_id
                     WHERE s.contract_id = ? AND s.status != 'WAIVED' AND s.is_restructured = 0 AND s.is_service = 0
                     GROUP BY s.id ORDER BY s.due_date, s.installment_number`
          )
          .all(contract.id) as Array<{
          id: string
          installment_number: number
          due_date: string
          due_amount_centavos: number
          paid_amount_centavos: number
        }>
        paymentId = randomUUID()
        this.db
          .prepare(
            `INSERT INTO in_house_payments
          (id, contract_id, submission_id, payment_date, amount_centavos, payment_method, penalty_centavos,
           reference_number, remarks, collection_branch_id, received_by_name, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            paymentId,
            contract.id,
            event.eventId,
            event.paymentDate,
            event.amountCentavos,
            event.paymentMethod,
            event.penaltyCentavos,
            event.referenceNumber || null,
            event.remarks || null,
            collector.id,
            event.cashierName || null,
            now,
            now
          )
        const selectedScheduleIndex = event.scheduleNumber
          ? schedules.findIndex((schedule) => schedule.installment_number === event.scheduleNumber)
          : 0
        scheduledDueDate = schedules[selectedScheduleIndex]?.due_date
        let remaining = event.amountCentavos
        let penaltyAssigned = false
        const insert = this.db.prepare(`INSERT INTO installment_payment_allocations
          (id, payment_id, schedule_id, allocated_amount_centavos, penalty_centavos, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`)
        for (const schedule of schedules.slice(Math.max(0, selectedScheduleIndex))) {
          if (remaining <= 0) break
          const allocation = Math.min(
            remaining,
            Math.max(0, schedule.due_amount_centavos - schedule.paid_amount_centavos)
          )
          if (!allocation) continue
          insert.run(
            randomUUID(),
            paymentId,
            schedule.id,
            allocation,
            penaltyAssigned ? 0 : event.penaltyCentavos,
            now
          )
          penaltyAssigned = true
          remaining -= allocation
          this.db
            .prepare('UPDATE in_house_schedules SET status = ?, updated_at = ? WHERE id = ?')
            .run(
              schedule.paid_amount_centavos + allocation >= schedule.due_amount_centavos
                ? 'PAID'
                : 'PARTIALLY_PAID',
              now,
              schedule.id
            )
        }
        state = remaining > 0 ? 'REVIEW' : 'APPLIED'
        message = remaining > 0 ? 'Payment exceeds the current outstanding schedules.' : ''
        this.db
          .prepare(
            `INSERT INTO installment_activity_history
          (id, contract_id, action, activity, amount_centavos, created_at)
          VALUES (?, ?, 'PAYMENT_POSTED', 'Cross-branch payment received', ?, ?)`
          )
          .run(randomUUID(), contract.id, event.amountCentavos, now)
      }
      this.db
        .prepare(
          `INSERT INTO cross_branch_relay_received
        (event_id, payload_json, state, payment_id, message, received_at, acknowledged_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(event.eventId, JSON.stringify(event), state, paymentId, message || null, now, now)
      return {
        state,
        paymentId,
        message: message || undefined,
        receivedNow: true,
        accountName,
        contractNumber,
        scheduledDueDate
      }
    })
    return apply()
  }

  adjustPayment(request: InstallmentAdjustPaymentRequest): void {
    const now = new Date().toISOString()
    const adjust = this.db.transaction(() => {
      if (!request.paymentId) {
        const existingPayment = this.db
          .prepare(
            `SELECT id FROM in_house_payments
              WHERE contract_id = ? AND submission_id = ?`
          )
          .get(request.contractId, request.submissionId) as { id: string } | undefined
        if (existingPayment) return
      }

      const contract = this.db
        .prepare(
          `SELECT c.id, c.status, a.status AS account_status
             FROM installment_contracts c
             JOIN accounts a ON a.id = c.account_id
            WHERE c.id = ? AND c.account_id = ?`
        )
        .get(request.contractId, request.accountId) as
        { id: string; status: string; account_status: InstallmentAccountStatus } | undefined
      if (!contract) throw new AppError('NOT_FOUND', 'Installment contract was not found.')
      if (contract.status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Payments can only be adjusted on an active contract.')
      if (contract.account_status !== 'ACTIVE')
        throw new AppError('CONFLICT', 'Payments cannot be adjusted on a blacklisted account.')

      const selectedSchedule = this.db
        .prepare(
          `SELECT id, due_amount_centavos
             FROM in_house_schedules
            WHERE id = ? AND contract_id = ? AND status != 'WAIVED' AND is_restructured = 0 AND is_service = 0`
        )
        .get(request.scheduleId, contract.id) as
        { id: string; due_amount_centavos: number } | undefined
      if (!selectedSchedule)
        throw new AppError('NOT_FOUND', 'The selected installment is not available for adjustment.')

      const paymentFamilyRoot = request.paymentId
        ? (this.db
            .prepare(
              `WITH RECURSIVE ancestors AS (
                 SELECT id, replaces_payment_id
                   FROM in_house_payments
                  WHERE id = ? AND contract_id = ?
                 UNION ALL
                 SELECT p.id, p.replaces_payment_id
                   FROM in_house_payments p
                   JOIN ancestors a ON a.replaces_payment_id = p.id
               )
               SELECT id FROM ancestors WHERE replaces_payment_id IS NULL LIMIT 1`
            )
            .get(request.paymentId, contract.id) as { id: string } | undefined)
        : undefined
      const sourcePayments = paymentFamilyRoot
        ? (this.db
            .prepare(
              `WITH RECURSIVE payment_family AS (
                 SELECT id FROM in_house_payments WHERE id = ?
                 UNION ALL
                 SELECT p.id
                   FROM in_house_payments p
                   JOIN payment_family family ON p.replaces_payment_id = family.id
               )
               SELECT p.id
                 FROM in_house_payments p
                 JOIN payment_family family ON family.id = p.id
                WHERE p.status = 'POSTED'`
            )
            .all(paymentFamilyRoot.id) as Array<{ id: string }>)
        : (this.db
            .prepare(
              `SELECT DISTINCT p.id
                 FROM in_house_payments p
                 JOIN installment_payment_allocations pa ON pa.payment_id = p.id
                WHERE p.contract_id = ? AND pa.schedule_id = ? AND p.status = 'POSTED'
                ORDER BY p.created_at`
            )
            .all(contract.id, selectedSchedule.id) as Array<{ id: string }>)
      if (sourcePayments.length === 0)
        throw new AppError('CONFLICT', 'This installment has no posted payment to adjust.')

      const sourcePaymentIds = sourcePayments.map((payment) => payment.id)
      const placeholders = sourcePaymentIds.map(() => '?').join(', ')
      const collectionBranch = this.db
        .prepare(
          `SELECT collection_branch_id FROM in_house_payments WHERE id IN (${placeholders})
            AND collection_branch_id IS NOT NULL LIMIT 1`
        )
        .get(...sourcePaymentIds) as { collection_branch_id: string } | undefined
      const sourceAllocations = this.db
        .prepare(
          `SELECT p.id AS payment_id, p.payment_date, p.reference_number,
                  pa.schedule_id, pa.allocated_amount_centavos, pa.penalty_centavos
             FROM in_house_payments p
             JOIN installment_payment_allocations pa ON pa.payment_id = p.id
            WHERE p.id IN (${placeholders})
            ORDER BY p.created_at, pa.created_at`
        )
        .all(...sourcePaymentIds) as Array<{
        payment_id: string
        payment_date: string
        reference_number?: string
        schedule_id: string
        allocated_amount_centavos: number
        penalty_centavos: number
      }>
      this.db
        .prepare(
          `UPDATE in_house_payments
              SET status = 'VOIDED', voided_at = ?, voided_by_user_id = ?, void_reason = ?, updated_at = ?
            WHERE id IN (${placeholders}) AND status = 'POSTED'`
        )
        .run(now, request.actorUserId, request.reason, now, ...sourcePaymentIds)

      const insertPayment = this.db.prepare(
        `INSERT INTO in_house_payments
          (id, contract_id, submission_id, payment_date, amount_centavos, payment_method, penalty_centavos, reference_number, remarks,
            received_by_user_id, replaces_payment_id, collection_branch_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const insertAllocation = this.db.prepare(
        `INSERT INTO installment_payment_allocations
          (id, payment_id, schedule_id, allocated_amount_centavos, penalty_centavos, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      const affectedScheduleIds = new Set(sourceAllocations.map((item) => item.schedule_id))
      const paidForSchedule = this.db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN p.id IS NOT NULL THEN pa.allocated_amount_centavos ELSE 0 END), 0) AS paid_amount_centavos,
                s.due_amount_centavos
           FROM in_house_schedules s
           LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
           LEFT JOIN in_house_payments p ON p.id = pa.payment_id AND p.status = 'POSTED'
          WHERE s.id = ?
          GROUP BY s.id`
      )

      const schedules = this.db
        .prepare(
          `SELECT s.id, s.due_amount_centavos,
                  COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                    AS paid_amount_centavos
             FROM in_house_schedules s
             LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
             LEFT JOIN in_house_payments p ON p.id = pa.payment_id
            WHERE s.contract_id = ? AND s.status != 'WAIVED' AND s.is_restructured = 0 AND s.is_service = 0
            GROUP BY s.id
            ORDER BY s.due_date, s.installment_number`
        )
        .all(contract.id) as Array<{
        id: string
        due_amount_centavos: number
        paid_amount_centavos: number
      }>
      const targetIndex = schedules.findIndex((schedule) => schedule.id === selectedSchedule.id)
      if (request.amountCentavos > 0) {
        const paymentId = randomUUID()
        insertPayment.run(
          paymentId,
          contract.id,
          request.submissionId,
          request.paymentDate,
          request.amountCentavos,
          request.paymentMethod,
          request.penaltyCentavos,
          request.referenceNumber || null,
          request.remarks || null,
          request.actorUserId,
          request.paymentId || sourcePaymentIds[0],
          collectionBranch?.collection_branch_id ?? null,
          now,
          now
        )

        let remaining = request.amountCentavos
        let penaltyAssigned = false
        for (const schedule of schedules.slice(targetIndex)) {
          if (remaining <= 0) break
          const allocation = Math.min(
            remaining,
            Math.max(0, schedule.due_amount_centavos - schedule.paid_amount_centavos)
          )
          if (allocation <= 0) continue
          insertAllocation.run(
            randomUUID(),
            paymentId,
            schedule.id,
            allocation,
            penaltyAssigned ? 0 : request.penaltyCentavos,
            now
          )
          affectedScheduleIds.add(schedule.id)
          penaltyAssigned = true
          remaining -= allocation
        }
      }

      const updateSchedule = this.db.prepare(
        `UPDATE in_house_schedules SET status = ?, updated_at = ? WHERE id = ?`
      )
      for (const scheduleId of affectedScheduleIds) {
        const paymentState = paidForSchedule.get(scheduleId) as {
          paid_amount_centavos: number
          due_amount_centavos: number
        }
        const status =
          paymentState.paid_amount_centavos <= 0
            ? 'DUE'
            : paymentState.paid_amount_centavos >= paymentState.due_amount_centavos
              ? 'PAID'
              : 'PARTIALLY_PAID'
        updateSchedule.run(status, now, scheduleId)
      }

      this.db
        .prepare(
          `INSERT INTO installment_activity_history
            (id, contract_id, actor_user_id, action, activity, amount_centavos, created_at)
           VALUES (?, ?, ?, 'PAYMENT_ADJUSTED', 'Payment voided and reposted', ?, ?)`
        )
        .run(randomUUID(), contract.id, request.actorUserId, request.amountCentavos, now)
    })
    adjust()
  }

  private ensureSchedules(
    contractId: string,
    firstDueDate: string,
    paymentFrequency: string,
    terms: string,
    totalPayableCentavos: number
  ): void {
    const existing = this.db
      .prepare('SELECT COUNT(*) AS count FROM in_house_schedules WHERE contract_id = ?')
      .get(contractId) as { count: number }
    if (existing.count > 0) return
    const schedules = buildInHouseSchedule(
      firstDueDate,
      paymentFrequency,
      terms,
      totalPayableCentavos
    )
    if (!schedules.length) return
    const now = new Date().toISOString()
    const insert = this.db.prepare(
      `INSERT INTO in_house_schedules
        (id, contract_id, installment_number, due_date, due_amount_centavos, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    for (const schedule of schedules) {
      insert.run(
        randomUUID(),
        contractId,
        schedule.installmentNumber,
        schedule.dueDate,
        schedule.dueAmountCentavos,
        now,
        now
      )
    }
  }

  /** Records the initial non-monthly advance against the earliest unpaid schedule rows. */
  private recordAdvancedPayment(
    contractId: string,
    paymentDate: string,
    amountCentavos: number,
    now: string,
    paymentMethod: PaymentMethodName = 'Cash',
    referenceNumber?: string
  ): void {
    if (amountCentavos <= 0) return
    const schedules = this.db
      .prepare(
        `SELECT s.id, s.due_amount_centavos,
                COALESCE(SUM(CASE WHEN p.status = 'POSTED' THEN pa.allocated_amount_centavos ELSE 0 END), 0)
                  AS paid_amount_centavos
           FROM in_house_schedules s
           LEFT JOIN installment_payment_allocations pa ON pa.schedule_id = s.id
           LEFT JOIN in_house_payments p ON p.id = pa.payment_id
          WHERE s.contract_id = ? AND s.status != 'WAIVED' AND s.is_restructured = 0 AND s.is_service = 0
          GROUP BY s.id
          ORDER BY s.due_date, s.installment_number`
      )
      .all(contractId) as Array<{
      id: string
      due_amount_centavos: number
      paid_amount_centavos: number
    }>
    if (!schedules.length)
      throw new AppError(
        'DATABASE_ERROR',
        'Payment schedule could not be created for the advance payment.'
      )

    const paymentId = randomUUID()
    this.db
      .prepare(
        `INSERT INTO in_house_payments
          (id, contract_id, submission_id, payment_date, amount_centavos, payment_method, penalty_centavos, reference_number, remarks, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'Advanced payment', ?, ?)`
      )
      .run(
        paymentId,
        contractId,
        `advanced-payment:${contractId}`,
        paymentDate,
        amountCentavos,
        paymentMethod,
        referenceNumber || null,
        now,
        now
      )

    const insertAllocation = this.db.prepare(
      `INSERT INTO installment_payment_allocations
        (id, payment_id, schedule_id, allocated_amount_centavos, penalty_centavos, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`
    )
    const updateSchedule = this.db.prepare(
      `UPDATE in_house_schedules SET status = ?, updated_at = ? WHERE id = ?`
    )
    let remaining = amountCentavos
    for (const schedule of schedules) {
      if (remaining <= 0) break
      const balance = Math.max(0, schedule.due_amount_centavos - schedule.paid_amount_centavos)
      if (!balance) continue
      const allocation = Math.min(balance, remaining)
      insertAllocation.run(randomUUID(), paymentId, schedule.id, allocation, now)
      updateSchedule.run(
        schedule.paid_amount_centavos + allocation >= schedule.due_amount_centavos
          ? 'PAID'
          : 'PARTIALLY_PAID',
        now,
        schedule.id
      )
      remaining -= allocation
    }
  }

  private writeAudit(
    actorUserId: string,
    entityType: string,
    entityId: string,
    reason: string,
    oldStatus: string,
    newStatus: string,
    now: string
  ): void {
    const auditId = randomUUID()
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, reason, created_at)
         VALUES (?, ?, 'STATUS_CHANGE', ?, ?, ?, ?)`
      )
      .run(auditId, actorUserId, entityType, entityId, reason, now)
    this.db
      .prepare(
        `INSERT INTO audit_log_changes
          (id, audit_log_id, column_name, old_value, new_value)
         VALUES (?, ?, 'status', ?, ?)`
      )
      .run(randomUUID(), auditId, oldStatus, newStatus)
  }

  private toRecord(
    row: ContractRow,
    view: InstallmentListRequest['view']
  ): InstallmentAccountRecord {
    const contacts = this.db
      .prepare(
        `SELECT id, contact_kind, contact_value, is_primary
           FROM account_contacts WHERE account_id = ? AND contact_type = 'PHONE'
          ORDER BY is_primary DESC, id`
      )
      .all(row.account_id) as Array<{
      id: string
      contact_kind?: string
      contact_value: string
      is_primary: number
    }>
    const emails = this.db
      .prepare(
        `SELECT id, contact_value, is_primary
           FROM account_contacts WHERE account_id = ? AND contact_type = 'EMAIL'
          ORDER BY is_primary DESC, id`
      )
      .all(row.account_id) as Array<{ id: string; contact_value: string; is_primary: number }>
    const items = row.contract_id
      ? (this.db
          .prepare(
            `SELECT id, description, quantity, unit_price_centavos
               FROM installment_items WHERE contract_id = ? ORDER BY id`
          )
          .all(row.contract_id) as Array<{
          id: string
          description: string
          quantity: number
          unit_price_centavos: number
        }>)
      : []

    const account: InstallmentAccountRecord['account'] = {
      id: row.account_id,
      branch: row.branch_name,
      lastName: row.last_name,
      firstName: row.first_name,
      middleName: row.middle_name,
      suffix: row.suffix,
      streetSubdivision: row.street_subdivision,
      landmarkRemarks: row.landmark_remarks,
      latitude: row.latitude ?? undefined,
      longitude: row.longitude ?? undefined,
      barangay: row.barangay,
      cityMunicipality: row.city_municipality,
      province: row.province,
      occupation: row.occupation,
      civilStatus: row.civil_status,
      agent: row.agent,
      referredBy: row.referred_by,
      contacts: contacts.map((contact) => ({
        id: contact.id,
        kind: contact.contact_kind === 'telephone' ? 'telephone' : 'mobile',
        value: contact.contact_value,
        isPrimary: Boolean(contact.is_primary)
      })),
      emails: emails.map((email) => ({
        id: email.id,
        value: email.contact_value,
        isPrimary: Boolean(email.is_primary)
      })),
      createdAt: row.account_created_at,
      updatedAt: row.account_updated_at
    }
    const hasContract = Boolean(row.contract_id)
    const loan: InstallmentAccountRecord['loan'] = {
      id: row.contract_id ?? '',
      customerId: row.account_id,
      dateReleased: row.date_released ?? '',
      startDate: row.start_date ?? '',
      firstDueDate: row.first_due_date ?? '',
      paymentFrequency: row.payment_frequency ?? '',
      terms: row.terms ?? '',
      principal: (row.principal_centavos ?? 0) / 100,
      interest: (row.interest_centavos ?? 0) / 100,
      downPayment: (row.down_payment_centavos ?? 0) / 100,
      downPaymentReferenceNumber: row.down_payment_reference_number ?? undefined,
      paymentMethod: row.down_payment_method ?? 'Cash',
      fees: (row.fees_centavos ?? 0) / 100,
      installmentAmount: (row.installment_amount_centavos ?? 0) / 100,
      grandTotal: (row.principal_centavos ?? 0) / 100,
      items: items.map((item) => ({
        id: item.id,
        name: item.description,
        quantity: item.quantity,
        price: item.unit_price_centavos / 100
      })),
      remarks: row.remarks,
      createdAt: row.contract_created_at ?? row.account_created_at,
      updatedAt: row.contract_updated_at ?? row.account_updated_at
    }
    return {
      account,
      loan,
      accountStatus: row.account_status,
      contractStatus: hasContract ? row.contract_status : 'DRAFT',
      contractId: row.contract_id ?? '',
      statusRemarks:
        view === 'blacklisted'
          ? row.blacklist_reason
          : view === 'closed'
            ? row.close_reason
            : undefined,
      meta: hasContract
        ? toMeta(row)
        : {
            status: row.account_status === 'BLACKLISTED' ? 'blacklisted' : 'active',
            outstandingBalance: 0,
            totalPaid: 0
          }
    }
  }
}
