import * as React from 'react'
import { ArrowLeft, CalendarDays, Lock, Plus, Printer, ReceiptText, Wrench } from 'lucide-react'
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef
} from '@tanstack/react-table'
import { format } from 'date-fns'

import { UniversalDataTable } from '@/components/shared/data-table/universal-data-table'
import { AccountBranchBadge } from '@/features/in-house-accounts/components/account-badges'
import { RowActions } from '@/components/shared/data-table/row-actions'
import { DestructiveAlertDialog } from '@/components/shared/destructive-alert-dialog'
import { VoidEntryDialog } from '@/components/shared/void-entry-dialog'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { DatePickerInput } from '@/components/ui/date-picker-input'
import { AmountInputGroup } from '@/components/ui/amount-input-group'
import { Badge, type BadgeProps } from '@/components/ui/reui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatPhilippinePeso } from '@/lib/currency'
import { branchNames, formatAccountName } from '@/lib/in-house-accounts'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/hooks/use-notifications'
import { TaskSheet } from '@/components/shared/task-sheet/task-sheet'
import { createPaymentSchedulePdfHtml } from '@/features/in-house-payments/lib/payment-schedule-pdf'
import type {
  InHousePaymentRecord,
  PaymentMethodName,
  InHouseScheduleRecord,
  InstallmentPaymentWorkspace
} from '../../../../../shared/contracts'
import { paymentMethodNames } from '../../../../../shared/contracts'

type Props = {
  readonly accountId: string
  readonly userId: string
  readonly initialTab?: 'schedule' | 'ledger'
  readonly initialPaymentId?: string
  readonly openRecordPayment?: boolean
  readonly backLabel: string
  readonly onBack: () => void
  readonly ownBranch?: string
}

function toCentavos(value: string): number | undefined {
  const normalized = value.replace(/[^\d.]/g, '')
  if (!normalized || !/^\d+(?:\.\d{0,2})?$/.test(normalized)) return undefined
  const [whole, fraction = ''] = normalized.split('.')
  const centavos = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(centavos) ? centavos : undefined
}

function centsInput(value: number): string {
  return (value / 100).toFixed(2)
}

function formatDate(value: string): string {
  return format(new Date(`${value}T00:00:00`), 'MMM d, yyyy')
}

function statusVariant(
  status:
    | InHouseScheduleRecord['status']
    | InHousePaymentRecord['status']
    | 'UPCOMING'
    | 'OVERDUE'
    | 'SERVICE'
    | 'PENDING'
): NonNullable<BadgeProps['variant']> {
  if (status === 'PAID' || status === 'POSTED') return 'success-light' as const
  if (status === 'PARTIALLY_PAID' || status === 'DUE' || status === 'PENDING')
    return 'warning-light' as const
  if (status === 'OVERDUE' || status === 'VOIDED') return 'destructive-light' as const
  if (status === 'SERVICE') return 'info-light' as const
  if (status === 'WAIVED') return 'secondary' as const
  return 'outline' as const
}

function scheduleStatusLabel(
  row: InHouseScheduleRecord
): InHouseScheduleRecord['status'] | 'UPCOMING' | 'OVERDUE' | 'SERVICE' {
  if (row.isService) return 'SERVICE'
  if (row.status !== 'DUE') return row.status
  const today = format(new Date(), 'yyyy-MM-dd')
  if (row.dueDate < today) return 'OVERDUE'
  return row.dueDate === today ? 'DUE' : 'UPCOMING'
}

function scheduleStatusText(status: ReturnType<typeof scheduleStatusLabel>): string {
  return {
    PAID: 'Paid',
    PARTIALLY_PAID: 'Partial',
    PENDING: 'PENDING',
    UPCOMING: 'Upcoming',
    DUE: 'Due',
    OVERDUE: 'Overdue',
    SERVICE: 'Service',
    WAIVED: 'Waived'
  }[status]
}

function scheduleValueClass(row: InHouseScheduleRecord, className?: string): string {
  return cn((row.paidAmountCentavos === 0 || row.isService) && 'text-muted-foreground', className)
}

function PaymentDateField({
  value,
  onChange
}: {
  readonly value: string
  readonly onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <Field>
      <FieldLabel htmlFor="payment-date">Payment date</FieldLabel>
      <DatePickerInput
        id="payment-date"
        value={value}
        onValueChange={onChange}
        aria-label="Payment date"
      />
    </Field>
  )
}

function scheduleColumns(
  schedules: readonly InHouseScheduleRecord[],
  firstUpcomingScheduleId: string | undefined
): ColumnDef<InHouseScheduleRecord>[] {
  return [
    {
      id: 'installment',
      accessorKey: 'installmentNumber',
      header: '#',
      size: 64,
      cell: ({ row }) => (
        <span className={scheduleValueClass(row.original, 'font-light')}>
          #{row.original.installmentNumber}
        </span>
      )
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: 'Status',
      size: 128,
      cell: ({ row }) => {
        const isLocked =
          scheduleStatusLabel(row.original) === 'UPCOMING' &&
          row.original.id !== firstUpcomingScheduleId
        return (
          <div className="flex items-center gap-1">
            <Badge variant={statusVariant(scheduleStatusLabel(row.original))}>
              {scheduleStatusText(scheduleStatusLabel(row.original))}
            </Badge>
            {isLocked && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      tabIndex={0}
                      className="inline-flex text-muted-foreground"
                      aria-label="Payment locked"
                    />
                  }
                >
                  <Lock className="size-3" aria-hidden="true" />
                </TooltipTrigger>
                <TooltipContent>Pay the preceding installment first.</TooltipContent>
              </Tooltip>
            )}
          </div>
        )
      }
    },
    {
      id: 'dueDate',
      accessorKey: 'dueDate',
      header: 'Due date',
      size: 112,
      cell: ({ row }) => (
        <span className={scheduleValueClass(row.original)}>{formatDate(row.original.dueDate)}</span>
      )
    },
    {
      id: 'lastApplied',
      accessorKey: 'lastAppliedDate',
      header: 'Payment date',
      size: 132,
      meta: { headerClassName: 'text-left', cellClassName: 'text-left' },
      cell: ({ row }) => {
        const paymentDate = row.original.lastAppliedDate
        if (!paymentDate) return <span className="text-muted-foreground">—</span>

        const previous = schedules[row.index - 1]
        const next = schedules[row.index + 1]
        const isContinuation = previous?.lastAppliedDate === paymentDate
        const isAdvance =
          paymentDate < row.original.dueDate ||
          (!isContinuation && next?.lastAppliedDate === paymentDate && paymentDate < next.dueDate)

        return (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span>{isContinuation ? `↳ ${formatDate(paymentDate)}` : formatDate(paymentDate)}</span>
            {!isContinuation && isAdvance && (
              <Badge variant="warning-light" size="sm">
                ADVANCE
              </Badge>
            )}
          </div>
        )
      }
    },
    {
      id: 'paid',
      accessorKey: 'paidAmountCentavos',
      header: 'Allocated',
      size: 130,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right tabular-nums' },
      cell: ({ row }) =>
        row.original.paidAmountCentavos === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span>{formatPhilippinePeso(row.original.paidAmountCentavos / 100)}</span>
        )
    },
    {
      id: 'remaining',
      accessorKey: 'remainingDueCentavos',
      header: 'Remaining',
      size: 130,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right tabular-nums' },
      cell: ({ row }) => (
        <span className={cn(row.original.remainingDueCentavos === 0 && 'text-muted-foreground')}>
          {formatPhilippinePeso(row.original.remainingDueCentavos / 100)}
        </span>
      )
    },
    {
      id: 'balance',
      accessorKey: 'balanceCentavos',
      header: 'Loan balance',
      size: 140,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right font-medium tabular-nums' },
      cell: ({ row }) => (
        <span className="text-foreground">
          {formatPhilippinePeso(row.original.balanceCentavos / 100)}
        </span>
      )
    },
    {
      id: 'penalty',
      accessorKey: 'penaltyCentavos',
      header: 'Penalty',
      size: 130,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right tabular-nums' },
      cell: ({ row }) => (
        <span
          className={cn(
            row.original.penaltyCentavos === 0 ? 'text-foreground' : 'text-warning-foreground'
          )}
        >
          {formatPhilippinePeso(row.original.penaltyCentavos / 100)}
        </span>
      )
    }
  ]
}

function formatScheduleCoverage(
  scheduleIds: readonly string[],
  scheduleNumbers: ReadonlyMap<string, number>
): string {
  const numbers = scheduleIds
    .map((id) => scheduleNumbers.get(id))
    .filter((number): number is number => number !== undefined)
    .sort((left, right) => left - right)
  const [first, ...remaining] = [...new Set(numbers)]
  if (first === undefined) return '—'

  const ranges: string[] = []
  let start = first
  let end = start
  for (const number of remaining) {
    if (number === end + 1) end = number
    else {
      ranges.push(start === end ? `#${start}` : `#${start}–#${end}`)
      start = number
      end = number
    }
  }
  ranges.push(start === end ? `#${start}` : `#${start}–#${end}`)
  return ranges.join(', ')
}

type LedgerEntry = InHousePaymentRecord & { isDownPayment?: boolean }

function paymentColumns(
  schedules: readonly InHouseScheduleRecord[],
  onVoid: ((payment: InHousePaymentRecord) => void) | undefined
): ColumnDef<LedgerEntry>[] {
  const scheduleNumbers = new Map(
    schedules.map((schedule) => [schedule.id, schedule.installmentNumber])
  )
  const scheduleDates = new Map(schedules.map((schedule) => [schedule.id, schedule.dueDate]))
  return [
    {
      id: 'paymentNumber',
      header: 'Payment no.',
      size: 90,
      meta: { cellClassName: 'text-muted-foreground tabular-nums' },
      cell: ({ row }) => (row.original.isDownPayment ? '—' : row.index + 1)
    },
    {
      id: 'paymentDate',
      accessorKey: 'paymentDate',
      header: 'Payment date',
      size: 110,
      cell: ({ row }) => formatDate(row.original.paymentDate)
    },
    {
      id: 'scheduledDate',
      header: 'Scheduled due',
      size: 110,
      cell: ({ row }) => {
        const dueDate = row.original.scheduleIds
          .map((id) => scheduleDates.get(id))
          .filter((date): date is string => Boolean(date))
          .sort()[0]
        return dueDate ? formatDate(dueDate) : '—'
      }
    },
    {
      id: 'covers',
      header: 'Covers',
      size: 65,
      meta: { cellClassName: 'text-muted-foreground tabular-nums' },
      cell: ({ row }) =>
        row.original.isDownPayment
          ? 'Down payment'
          : formatScheduleCoverage(row.original.scheduleIds, scheduleNumbers)
    },
    {
      id: 'reference',
      accessorKey: 'referenceNumber',
      header: 'OR',
      size: 80,
      meta: { cellClassName: 'truncate text-muted-foreground' },
      cell: ({ row }) => row.original.referenceNumber || '—'
    },
    {
      id: 'amount',
      accessorKey: 'amountCentavos',
      header: 'Amount received',
      size: 170,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right font-medium tabular-nums' },
      cell: ({ row }) => formatPhilippinePeso(row.original.amountCentavos / 100)
    },
    {
      id: 'penalty',
      accessorKey: 'penaltyCentavos',
      header: 'Penalty',
      size: 100,
      meta: { headerClassName: 'text-right', cellClassName: 'text-right tabular-nums' },
      cell: ({ row }) => (
        <span
          className={cn(
            row.original.penaltyCentavos === 0 ? 'text-foreground' : 'text-warning-foreground'
          )}
        >
          {formatPhilippinePeso(row.original.penaltyCentavos / 100)}
        </span>
      )
    },
    {
      id: 'remarks',
      accessorKey: 'remarks',
      header: 'Remarks',
      size: 160,
      meta: { cellClassName: 'truncate text-muted-foreground' },
      cell: ({ row }) => row.original.remarks || '—'
    },
    {
      id: 'updatedBy',
      accessorKey: 'updatedByName',
      header: 'Updated by',
      size: 160,
      meta: { cellClassName: 'text-muted-foreground' },
      cell: ({ row }) => row.original.updatedByName || '—'
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: 'Status',
      size: 128,
      cell: ({ row }) => (
        <Badge
          variant={row.original.isDownPayment ? 'info-light' : statusVariant(row.original.status)}
        >
          {row.original.isDownPayment ? 'Downpayment' : row.original.status}
        </Badge>
      )
    },
    {
      id: 'actions',
      header: 'Actions',
      size: 56,
      cell: ({ row }) =>
        onVoid &&
        !row.original.isDownPayment && (
          <RowActions
            label="Payment actions"
            className="size-6"
            actions={[
              {
                id: 'void',
                label: 'Void entry',
                destructive: true,
                onSelect: () => onVoid(row.original)
              }
            ]}
          />
        )
    }
  ]
}

export function InstallmentPaymentWorkspace({
  accountId,
  userId,
  initialTab = 'schedule',
  initialPaymentId,
  openRecordPayment = false,
  backLabel,
  onBack,
  ownBranch
}: Props): React.JSX.Element {
  const [workspace, setWorkspace] = React.useState<InstallmentPaymentWorkspace>()
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState<string>()
  const [isNotFound, setIsNotFound] = React.useState(false)
  const [isPaymentOpen, setIsPaymentOpen] = React.useState(false)
  const [paymentMode, setPaymentMode] = React.useState<'record' | 'penalty-only' | 'adjust'>('record')
  const [selectedSchedule, setSelectedSchedule] = React.useState<InHouseScheduleRecord>()
  const [selectedScheduleId, setSelectedScheduleId] = React.useState<string>()
  const [selectedPaymentId, setSelectedPaymentId] = React.useState<string>()
  const [paymentToVoid, setPaymentToVoid] = React.useState<InHousePaymentRecord>()
  const [isWarrantyServiceOpen, setIsWarrantyServiceOpen] = React.useState(false)
  const [isWarrantyServiceSaving, setIsWarrantyServiceSaving] = React.useState(false)
  const [isAppendingSchedule, setIsAppendingSchedule] = React.useState(false)
  const [schedulePreview, setSchedulePreview] = React.useState<{ pdfBase64: string }>()
  const [isPreparingSchedulePreview, setIsPreparingSchedulePreview] = React.useState(false)
  const [scheduleVerticalAdjustmentInches, setScheduleVerticalAdjustmentInches] = React.useState(0)
  const [activeTab, setActiveTab] = React.useState(initialTab)
  const [amount, setAmount] = React.useState('')
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethodName>('Cash')
  const [paymentMethods, setPaymentMethods] = React.useState<string[]>([...paymentMethodNames])
  const [penalty, setPenalty] = React.useState('0.00')
  const [paymentDate, setPaymentDate] = React.useState(() => format(new Date(), 'yyyy-MM-dd'))
  const [referenceNumber, setReferenceNumber] = React.useState('')
  const [remarks, setRemarks] = React.useState('')
  const [formError, setFormError] = React.useState<string>()
  const [isSaving, setIsSaving] = React.useState(false)
  React.useEffect(() => {
    void window.api.catalogOptions
      .list({ paymentContext: 'INSTALLMENT', activeOnly: true })
      .then(({ rows }) => setPaymentMethods(rows.map((row) => row.value)))
      .catch(() => undefined)
  }, [])
  const { notify } = useNotifications()
  const loadRequestId = React.useRef(0)
  const isSubmittingRef = React.useRef(false)
  const submissionIdRef = React.useRef<string | undefined>(undefined)
  const openedInitialPaymentRef = React.useRef<string | undefined>(undefined)
  const openedRecordPaymentRef = React.useRef<string | undefined>(undefined)
  const canRecordPayment =
    Boolean(ownBranch) &&
    workspace?.contractStatus === 'ACTIVE' &&
    workspace.accountStatus === 'ACTIVE' &&
    (workspace.account.branch !== ownBranch || workspace.outstandingBalanceCentavos > 0)
  const canAppendSchedule =
    Boolean(ownBranch) &&
    workspace?.contractStatus === 'ACTIVE' &&
    workspace.accountStatus === 'ACTIVE' &&
    workspace.account.branch === ownBranch &&
    Boolean(workspace.schedules.some((schedule) => !schedule.isService && !schedule.isRestructured)) &&
    workspace.schedules
      .filter((schedule) => !schedule.isService && !schedule.isRestructured)
      .every((schedule) => schedule.status === 'PAID')
  const canAdjustPayment =
    workspace?.account.branch === ownBranch &&
    workspace?.contractStatus === 'ACTIVE' &&
    workspace.accountStatus === 'ACTIVE'
  const penaltySchedule = React.useMemo(
    () =>
      workspace?.schedules
        .filter(
          (schedule) =>
            !schedule.isService &&
            schedule.status === 'PAID' &&
            schedule.paidAmountCentavos >= schedule.dueAmountCentavos
        )
        .at(-1),
    [workspace?.schedules]
  )
  const canRecordPenalty =
    Boolean(workspace) &&
    workspace?.account.branch === ownBranch &&
    workspace?.accountStatus === 'ACTIVE' &&
    (workspace?.contractStatus === 'ACTIVE' || workspace?.contractStatus === 'CLOSED') &&
    Boolean(penaltySchedule)
  const warrantySchedule = React.useMemo(
    () =>
      workspace?.schedules.find(
        (schedule) =>
          !schedule.isService &&
          schedule.status !== 'PAID' &&
          schedule.status !== 'WAIVED' &&
          schedule.remainingDueCentavos > 0
      ),
    [workspace?.schedules]
  )
  const canUseWarrantyService = canAdjustPayment && Boolean(warrantySchedule)
  const firstUpcomingScheduleId = React.useMemo(
    () => workspace?.schedules.find((schedule) => scheduleStatusLabel(schedule) === 'UPCOMING')?.id,
    [workspace?.schedules]
  )

  const load = React.useCallback(async (): Promise<void> => {
    const requestId = ++loadRequestId.current
    setIsLoading(true)
    setError(undefined)
    setIsNotFound(false)
    setWorkspace(undefined)
    if (!accountId) {
      setIsNotFound(true)
      setIsLoading(false)
      return
    }
    try {
      const nextWorkspace = await window.api.installments.getPaymentWorkspace({
        accountId,
        initialPaymentId
      })
      if (requestId === loadRequestId.current) setWorkspace(nextWorkspace)
    } catch (caught) {
      if (requestId !== loadRequestId.current) return
      const message = 'Payment workspace could not be loaded.'
      if (caught instanceof Error && /not found/i.test(caught.message)) setIsNotFound(true)
      else {
        setError(message)
        notify({ type: 'error', title: 'Could not open payment workspace.', description: message })
      }
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false)
    }
  }, [accountId, initialPaymentId, notify])

  React.useEffect(() => {
    void load()
  }, [load])

  React.useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  const scheduleTable = useReactTable({
    data: workspace?.schedules ?? [],
    columns: React.useMemo(
      () => scheduleColumns(workspace?.schedules ?? [], firstUpcomingScheduleId),
      [firstUpcomingScheduleId, workspace?.schedules]
    ),
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 25 } },
    getRowId: (row) => row.id
  })
  const paymentTable = useReactTable({
    data: React.useMemo<LedgerEntry[]>(() => {
      if (!workspace) return []
      if (!workspace.downPayment) return workspace.payments
      return [
        {
          id: 'down-payment',
          paymentDate: workspace.downPayment.paymentDate,
          amountCentavos: workspace.downPayment.amountCentavos,
          paymentMethod: 'Cash',
          penaltyCentavos: 0,
          allocatedAmountCentavos: 0,
          status: 'POSTED',
          isAdjustment: false,
          isDownPayment: true,
          createdAt: workspace.downPayment.paymentDate,
          paymentIds: [],
          scheduleIds: []
        },
        ...workspace.payments
      ]
    }, [workspace]),
    columns: React.useMemo(
      () =>
        paymentColumns(workspace?.schedules ?? [], canAdjustPayment ? setPaymentToVoid : undefined),
      [canAdjustPayment, workspace?.schedules]
    ),
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 25 } },
    getRowId: (row) => row.id
  })
  const openPayment = React.useCallback(
    (schedule?: InHouseScheduleRecord): void => {
      if (!workspace) return
      setPaymentMode('record')
      setSelectedSchedule(schedule)
      setSelectedPaymentId(undefined)
      setAmount(
        centsInput(
          schedule
            ? Math.max(0, schedule.dueAmountCentavos - schedule.paidAmountCentavos)
            : (workspace.nextDue?.amountCentavos ?? workspace.installmentAmountCentavos)
        )
      )
      setPenalty('0.00')
      setPaymentMethod('Cash')
      setPaymentDate(format(new Date(), 'yyyy-MM-dd'))
      setReferenceNumber('')
      setRemarks('')
      setFormError(undefined)
      submissionIdRef.current = crypto.randomUUID()
      setIsPaymentOpen(true)
    },
    [workspace]
  )

  const openAdjustment = (
    schedule: InHouseScheduleRecord,
    payment?: InHousePaymentRecord
  ): void => {
    if (!workspace || schedule.paidAmountCentavos <= 0) return
    setPaymentMode('adjust')
    setSelectedSchedule(schedule)
    setSelectedPaymentId(payment?.id)
    setAmount(centsInput(payment?.amountCentavos ?? schedule.paidAmountCentavos))
    setPenalty(centsInput(payment?.penaltyCentavos ?? schedule.penaltyCentavos))
    setPaymentDate(payment?.paymentDate ?? format(new Date(), 'yyyy-MM-dd'))
    setReferenceNumber(payment?.referenceNumber ?? '')
    setRemarks('')
    setFormError(undefined)
    submissionIdRef.current = crypto.randomUUID()
    setIsPaymentOpen(true)
  }

  const openPenaltyPayment = (): void => {
    if (!workspace || !penaltySchedule || !canRecordPenalty) return
    setPaymentMode('penalty-only')
    setSelectedSchedule(penaltySchedule)
    setSelectedPaymentId(undefined)
    setAmount('0.00')
    setPenalty('0.00')
    setPaymentMethod('Cash')
    setPaymentDate(format(new Date(), 'yyyy-MM-dd'))
    setReferenceNumber('')
    setRemarks(`Penalty only for installment #${penaltySchedule.installmentNumber}`)
    setFormError(undefined)
    submissionIdRef.current = crypto.randomUUID()
    setIsPaymentOpen(true)
  }

  React.useEffect(() => {
    if (!workspace || !initialPaymentId || openedInitialPaymentRef.current === initialPaymentId)
      return
    const payment = workspace.payments.find((item) => item.id === initialPaymentId)
    const schedule = payment?.scheduleIds
      .map((scheduleId) => workspace.schedules.find((item) => item.id === scheduleId))
      .find((item): item is InHouseScheduleRecord => Boolean(item && item.paidAmountCentavos > 0))
    if (!payment || !schedule) return
    openedInitialPaymentRef.current = initialPaymentId
    setActiveTab('ledger')
    openAdjustment(schedule, payment)
  }, [initialPaymentId, workspace])

  React.useEffect(() => {
    if (!openRecordPayment || !canRecordPayment || openedRecordPaymentRef.current === accountId)
      return
    openedRecordPaymentRef.current = accountId
    setActiveTab('schedule')
    openPayment()
  }, [accountId, canRecordPayment, openPayment, openRecordPayment])
  const submitPayment = async (): Promise<void> => {
    if (!workspace || isSubmittingRef.current) return
    const amountCentavos = toCentavos(amount)
    const penaltyCentavos = toCentavos(penalty)
    if (
      amountCentavos === undefined ||
      (paymentMode === 'record' && amountCentavos <= 0) ||
      (paymentMode === 'penalty-only' && amountCentavos !== 0)
    ) {
      setFormError('Enter a valid payment amount.')
      return
    }
    if (
      penaltyCentavos === undefined ||
      (paymentMode === 'penalty-only' && penaltyCentavos <= 0)
    ) {
      setFormError('Enter a valid penalty amount.')
      return
    }
    if (!paymentDate) {
      setFormError('Payment date is required.')
      return
    }
    isSubmittingRef.current = true
    setIsSaving(true)
    setFormError(undefined)
    try {
      if (paymentMode === 'adjust') {
        if (!selectedSchedule) throw new Error('Select an installment to adjust.')
        if (!remarks.trim()) {
          setFormError('Enter adjustment remarks.')
          return
        }
        await window.api.installments.adjustPayment({
          accountId,
          contractId: workspace.contractId,
          paymentId: selectedPaymentId,
          scheduleId: selectedSchedule.id,
          submissionId: submissionIdRef.current ?? crypto.randomUUID(),
          paymentDate,
          amountCentavos,
          paymentMethod,
          penaltyCentavos,
          referenceNumber: referenceNumber.trim() || undefined,
          remarks: remarks.trim() || undefined,
          reason: remarks.trim(),
          actorUserId: userId
        })
      } else {
        await window.api.installments.createPayment({
          accountId,
          contractId: workspace.contractId,
          scheduleId: selectedSchedule?.id,
          submissionId: submissionIdRef.current ?? crypto.randomUUID(),
          paymentDate,
          amountCentavos,
          paymentMethod,
          penaltyCentavos,
          referenceNumber: referenceNumber.trim() || undefined,
          remarks: remarks.trim() || undefined,
          actorUserId: userId
        })
      }
      setIsPaymentOpen(false)
      await load()
      window.dispatchEvent(new Event('installments:changed'))
      notify({
        type: 'success',
        title:
          paymentMode === 'adjust'
            ? 'Payment adjustment posted.'
            : workspace.account.branch === ownBranch
              ? 'Payment posted.'
              : `Payment recorded at this branch. ${workspace.account.branch} will apply it after sync.`
      })
    } catch {
      const message =
        paymentMode === 'adjust'
          ? 'Payment adjustment could not be posted.'
          : 'Payment could not be posted.'
      setFormError(message)
      notify({ type: 'error', title: 'Payment action failed.', description: message })
    } finally {
      isSubmittingRef.current = false
      setIsSaving(false)
    }
  }

  const voidPayment = (reason: string): void => {
    const payment = paymentToVoid
    if (!payment) return
    setPaymentToVoid(undefined)
    void (async () => {
      try {
        await window.api.installments.voidPayments({ paymentIds: payment.paymentIds, reason })
        setSelectedPaymentId(undefined)
        await load()
        window.dispatchEvent(new Event('installments:changed'))
        notify({ type: 'success', title: 'Payment voided.' })
      } catch {
        notify({ type: 'error', title: 'Payment could not be voided.' })
      }
    })()
  }

  const applyWarrantyService = async (): Promise<void> => {
    if (!workspace || !warrantySchedule || isWarrantyServiceSaving) return
    setIsWarrantyServiceSaving(true)
    try {
      await window.api.installments.warrantyService({ accountId, contractId: workspace.contractId })
      setIsWarrantyServiceOpen(false)
      await load()
      window.dispatchEvent(new Event('installments:changed'))
      notify({ type: 'success', title: 'Installment deferred for warranty service.' })
    } catch (error) {
      notify({
        type: 'error',
        title: error instanceof Error ? error.message : 'Warranty service could not be applied.'
      })
    } finally {
      setIsWarrantyServiceSaving(false)
    }
  }

  const appendSchedule = async (): Promise<void> => {
    if (!workspace || !canAppendSchedule || isAppendingSchedule) return
    setIsAppendingSchedule(true)
    try {
      await window.api.installments.appendSchedule({
        accountId,
        contractId: workspace.contractId
      })
      await load()
      window.dispatchEvent(new Event('installments:changed'))
      notify({ type: 'success', title: 'Payment schedule row added.' })
    } catch {
      notify({ type: 'error', title: 'Payment schedule row could not be added.' })
    } finally {
      setIsAppendingSchedule(false)
    }
  }

  const openWarrantyService = (): void => {
    setIsWarrantyServiceOpen(true)
  }

  const openSchedulePreview = async (
    verticalAdjustmentInches = scheduleVerticalAdjustmentInches
  ): Promise<void> => {
    if (!workspace || isPreparingSchedulePreview) return
    setIsPreparingSchedulePreview(true)
    try {
      const fileName = `Payment Schedule - ${workspace.contractNumber}.pdf`
      const { pdfBase64 } = await window.api.pdfExport.preview({
        html: createPaymentSchedulePdfHtml(workspace, verticalAdjustmentInches),
        fileName,
        paperSize: 'INDEX_CARD_8X5'
      })
      setSchedulePreview({ pdfBase64 })
    } catch {
      notify({ type: 'error', title: 'Payment schedule could not be prepared.' })
    } finally {
      setIsPreparingSchedulePreview(false)
    }
  }

  const adjustSchedulePreviewVertically = (deltaInches: number): void => {
    const nextAdjustment = Math.max(
      -0.1,
      Math.min(0.16, Number((scheduleVerticalAdjustmentInches + deltaInches).toFixed(2)))
    )
    setScheduleVerticalAdjustmentInches(nextAdjustment)
    void openSchedulePreview(nextAdjustment)
  }

  if (error) {
    return (
      <Dialog open onOpenChange={(open) => !open && onBack()}>
        <DialogContent className="flex h-[min(90vh,58rem)] w-[min(96vw,90rem)] max-w-none items-center justify-center sm:max-w-none">
          <DialogTitle className="sr-only">Unable to open payment workspace</DialogTitle>
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Unable to open payment workspace</EmptyTitle>
              <EmptyDescription>{error}</EmptyDescription>
            </EmptyHeader>
            <Button type="button" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
          </Empty>
        </DialogContent>
      </Dialog>
    )
  }

  if (isNotFound) {
    return (
      <Dialog open onOpenChange={(open) => !open && onBack()}>
        <DialogContent className="flex h-[min(90vh,58rem)] w-[min(96vw,90rem)] max-w-none items-center justify-center sm:max-w-none">
          <DialogTitle className="sr-only">Installment account not found</DialogTitle>
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Installment account not found</EmptyTitle>
              <EmptyDescription>
                This payment workspace requires a valid in-house installment account.
              </EmptyDescription>
            </EmptyHeader>
            <Button type="button" variant="outline" onClick={onBack}>
              <ArrowLeft data-icon="inline-start" />
              {backLabel}
            </Button>
          </Empty>
        </DialogContent>
      </Dialog>
    )
  }

  const branch = branchNames.find((name) => name === workspace?.account.branch)
  const amountDue = selectedSchedule
    ? Math.max(0, selectedSchedule.dueAmountCentavos - selectedSchedule.paidAmountCentavos)
    : workspace?.nextDue?.amountCentavos

  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogContent className="flex h-[min(90vh,58rem)] w-[min(96vw,90rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogTitle className="sr-only">Installment payment workspace</DialogTitle>
        <div className="flex min-h-0 min-w-0 flex-1">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b px-4 py-3 pr-12">
              <div className="flex min-w-0 items-start gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">In-house installment payment</p>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <h1 className="max-w-[32rem] truncate text-base font-semibold tracking-tight" />
                      }
                    >
                      {workspace ? formatAccountName(workspace.account) : 'Loading account…'}
                    </TooltipTrigger>
                    <TooltipContent>
                      {workspace ? formatAccountName(workspace.account) : 'Loading account'}
                    </TooltipContent>
                  </Tooltip>
                  {workspace && (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {workspace.contractNumber}
                      {branch ? <AccountBranchBadge branch={branch} /> : workspace.account.branch}
                    </p>
                  )}
                </div>
              </div>
            </header>

            {workspace && (
              <section
                className="grid shrink-0 gap-x-6 border-b bg-muted/20 px-4 py-2 md:grid-cols-2"
                aria-label="Account payment summary"
              >
                {[
                  ['Outstanding balance', formatPhilippinePeso(workspace.outstandingBalanceCentavos / 100)],
                  ['Total paid', formatPhilippinePeso(workspace.totalPaidCentavos / 100)],
                  ['Next due', workspace.nextDue ? formatDate(workspace.nextDue.dueDate) : '\u2014'],
                  ['Due now', workspace.nextDue ? formatPhilippinePeso(workspace.nextDue.amountCentavos / 100) : 'Paid in full']
                ].map(([label, value]) => (
                  <div key={label} className="flex min-w-0 items-baseline justify-between gap-3 py-1">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="text-right text-sm font-medium tabular-nums">{value}</p>
                  </div>
                ))}
              </section>
            )}

            <Tabs
              value={activeTab}
              onValueChange={(value) => setActiveTab(value as typeof activeTab)}
              className="min-h-0 flex-1 gap-0"
            >
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1">
                <TabsList variant="line" aria-label="Payment workspace views">
                  <TabsTrigger value="schedule">
                    <CalendarDays data-icon="inline-start" />
                    Payment schedule
                  </TabsTrigger>
                  <TabsTrigger value="ledger">
                    <ReceiptText data-icon="inline-start" />
                    Ledger
                  </TabsTrigger>
                </TabsList>
                <div className="flex items-center gap-2">
                  {activeTab === 'schedule' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canAppendSchedule || isAppendingSchedule}
                      onClick={() => void appendSchedule()}
                    >
                      <Plus data-icon="inline-start" />
                      {isAppendingSchedule ? 'Adding…' : 'Add schedule row'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!workspace || isPreparingSchedulePreview}
                    onClick={() => {
                      setScheduleVerticalAdjustmentInches(0)
                      void openSchedulePreview(0)
                    }}
                  >
                    <Printer data-icon="inline-start" />
                    {isPreparingSchedulePreview ? 'Preparing…' : 'Print schedule'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canUseWarrantyService || isWarrantyServiceSaving}
                    onClick={openWarrantyService}
                  >
                    <Wrench data-icon="inline-start" />
                    Warranty Service
                  </Button>
                  {activeTab === 'ledger' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canRecordPenalty}
                      onClick={openPenaltyPayment}
                    >
                      <Plus data-icon="inline-start" />
                      Add payment row
                    </Button>
                  )}
                  {workspace && (
                    <span className="text-xs text-muted-foreground">{workspace.paymentFrequency}</span>
                  )}
                </div>
              </div>
              <TabsContent value="schedule" className="flex min-h-0 flex-1">
                <UniversalDataTable
                  layout="auto"
                  table={scheduleTable}
                  recordCount={workspace?.schedules.length ?? 0}
                  isLoading={isLoading}
                  emptyMessage="No payment schedule is available for this contract."
                  showPagination={false}
                  selectedRowId={selectedScheduleId}
                  onRowClick={(schedule) => {
                    if (schedule.status === 'WAIVED' || schedule.isService) return
                    setSelectedScheduleId(schedule.id)
                    const payment = workspace?.payments.find((item) =>
                      item.scheduleIds.includes(schedule.id)
                    )
                    if (payment && schedule.status === 'PAID') {
                      setActiveTab('ledger')
                      openAdjustment(schedule, payment)
                      return
                    }
                    if (
                      scheduleStatusLabel(schedule) === 'UPCOMING' &&
                      schedule.id !== firstUpcomingScheduleId
                    )
                      return
                    if (schedule.balanceCentavos <= 0) return
                    if (!canRecordPayment) return
                    openPayment(schedule)
                  }}
                  getRowClassName={(schedule) =>
                    cn(
                      schedule.id === firstUpcomingScheduleId && 'bg-primary/5 font-medium',
                      scheduleStatusLabel(schedule) === 'UPCOMING' &&
                        schedule.id !== firstUpcomingScheduleId &&
                        'text-muted-foreground cursor-not-allowed!',
                      schedule.isService && 'text-muted-foreground cursor-not-allowed!'
                    )
                  }
                />
              </TabsContent>
              <TabsContent value="ledger" className="flex min-h-0 flex-1">
                <UniversalDataTable
                  layout="auto"
                  table={paymentTable}
                  recordCount={paymentTable.getRowCount()}
                  isLoading={isLoading}
                  emptyMessage="No payments have been recorded for this contract."
                  showPagination={false}
                  selectedRowId={selectedPaymentId}
                  onRowClick={(payment) => {
                    if (
                      payment.isDownPayment ||
                      payment.status !== 'POSTED' ||
                      !canAdjustPayment
                    )
                      return
                    const schedule = payment.scheduleIds
                      .map((scheduleId) =>
                        workspace?.schedules.find((item) => item.id === scheduleId)
                      )
                      .find((item): item is InHouseScheduleRecord => Boolean(item))
                    if (schedule) openAdjustment(schedule, payment)
                  }}
                />
              </TabsContent>
            </Tabs>
          </section>
          {isPaymentOpen && workspace && (
            <TaskSheet
              open
              onOpenChange={setIsPaymentOpen}
              title={
                paymentMode === 'adjust'
                  ? 'Payment adjustment'
                  : paymentMode === 'penalty-only'
                    ? 'Add penalty payment row'
                  : workspace.account.branch !== ownBranch
                    ? 'Cross-branch payment'
                    : 'Record payment'
              }
              description={
                <span>
                  Installment #
                  {selectedSchedule?.installmentNumber ?? workspace.nextDue?.installmentNumber ?? '—'}
                  {amountDue !== undefined && (
                    <>
                      {' · '}Amount due{' '}
                      {formatPhilippinePeso(amountDue / 100)}
                    </>
                  )}
                </span>
              }
              bodyClassName="p-4"
              footer={
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsPaymentOpen(false)}
                    disabled={isSaving}
                  >
                    Cancel
                  </Button>
                  <Button type="button" onClick={() => void submitPayment()} disabled={isSaving}>
                    {isSaving
                      ? paymentMode === 'adjust'
                        ? 'Adjusting…'
                        : 'Posting…'
                      : paymentMode === 'adjust'
                        ? 'Void & repost'
                        : paymentMode === 'penalty-only'
                          ? 'Post penalty'
                        : 'Post Payment'}
                  </Button>
                </>
              }
            >
              <div className="flex flex-col gap-5 py-1">
                  <FieldGroup>
                    <Field data-invalid={Boolean(formError)}>
                      <FieldLabel htmlFor="payment-amount">Amount received</FieldLabel>
                      <AmountInputGroup
                        id="payment-amount"
                        name="payment-amount"
                        value={amount}
                        onValueChange={setAmount}
                        disabled={paymentMode === 'penalty-only'}
                        inputClassName="text-foreground"
                        ariaInvalid={Boolean(formError)}
                        autoFocus
                        description={
                          paymentMode === 'adjust'
                            ? 'Use 0.00 to void this installment payment without a replacement amount.'
                            : paymentMode === 'penalty-only'
                              ? 'Penalty only. No amount will be applied to the installment balance.'
                            : workspace.account.branch !== ownBranch
                              ? `The owner branch (${workspace.account.branch}) allocates this payment against its current schedule after sync.`
                              : 'Any amount above this installment is applied to following installments.'
                        }
                      />
                    </Field>
                    <Field
                      className={
                        Number(penalty.replaceAll(',', '')) > 0
                          ? undefined
                          : 'text-muted-foreground'
                      }
                    >
                      <FieldLabel htmlFor="payment-penalty">Penalty</FieldLabel>
                      <AmountInputGroup
                        id="payment-penalty"
                        name="payment-penalty"
                        value={penalty}
                        onValueChange={setPenalty}
                        placeholder="0.00"
                        inputClassName={
                          Number(penalty.replaceAll(',', '')) > 0 ? 'text-destructive' : undefined
                        }
                        description="Displayed separately and excluded from balances."
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="payment-method">Payment method</FieldLabel>
                      <Select
                        value={paymentMethod}
                        onValueChange={(value) => setPaymentMethod(value as PaymentMethodName)}
                      >
                        <SelectTrigger id="payment-method">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {paymentMethods.map((method) => (
                            <SelectItem key={method} value={method}>
                              {method}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <PaymentDateField value={paymentDate} onChange={setPaymentDate} />
                    <Field>
                      <FieldLabel htmlFor="payment-reference">OR / reference number</FieldLabel>
                      <Input
                        id="payment-reference"
                        value={referenceNumber}
                        onChange={(event) => setReferenceNumber(event.target.value)}
                        placeholder="Optional"
                        maxLength={100}
                      />
                    </Field>
                    <Field
                      data-invalid={
                        paymentMode === 'adjust' && Boolean(formError && !remarks.trim())
                      }
                    >
                      <FieldLabel htmlFor="payment-remarks">Remarks</FieldLabel>
                      <Textarea
                        id="payment-remarks"
                        value={remarks}
                        onChange={(event) => setRemarks(event.target.value)}
                        placeholder={paymentMode === 'adjust' ? 'Required' : 'Optional'}
                        maxLength={1000}
                        aria-invalid={
                          paymentMode === 'adjust' && Boolean(formError && !remarks.trim())
                        }
                      />
                      {paymentMode === 'adjust' && (
                        <FieldDescription>
                          The original payment remains in the ledger as voided.
                        </FieldDescription>
                      )}
                    </Field>
                    {formError && <FieldError>{formError}</FieldError>}
                  </FieldGroup>
              </div>
            </TaskSheet>
          )}
        </div>
        <VoidEntryDialog
          open={Boolean(paymentToVoid)}
          label="payment"
          onOpenChange={(open) => !open && setPaymentToVoid(undefined)}
          onConfirm={voidPayment}
        />
        <DestructiveAlertDialog
          open={isWarrantyServiceOpen}
          onOpenChange={(open) =>
            !open && !isWarrantyServiceSaving && setIsWarrantyServiceOpen(false)
          }
          title="Apply warranty service?"
          description={
            warrantySchedule
              ? `Installment #${warrantySchedule.installmentNumber} (${formatDate(warrantySchedule.dueDate)}) will be marked Service. Its remaining ${formatPhilippinePeso(warrantySchedule.remainingDueCentavos / 100)} will be added as a new final schedule date.`
              : 'No unpaid installment is available for warranty service.'
          }
          actionLabel={isWarrantyServiceSaving ? 'Applying…' : 'Apply service'}
          actionDisabled={isWarrantyServiceSaving}
          confirmationWord="yes"
          icon={<Wrench />}
          onConfirm={() => void applyWarrantyService()}
        />
        <Dialog
          open={Boolean(schedulePreview)}
          onOpenChange={(open) => !open && setSchedulePreview(undefined)}
        >
          <DialogContent className="flex h-[min(90vh,58rem)] w-[min(96vw,88rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
            <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
              <DialogTitle>Print payment schedule</DialogTitle>
              <DialogDescription>
                Review the 8 × 5 inch card, then use the viewer&apos;s print control.
              </DialogDescription>
            </DialogHeader>
            {schedulePreview && (
              <iframe
                title="Client payment schedule print preview"
                src={`data:application/pdf;base64,${schedulePreview.pdfBase64}`}
                className="min-h-0 flex-1 bg-muted/30"
              />
            )}
            <DialogFooter className="border-t px-5 py-3">
              <div className="mr-auto flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  Vertical alignment:{' '}
                  {scheduleVerticalAdjustmentInches === 0
                    ? 'Default'
                    : `${scheduleVerticalAdjustmentInches > 0 ? 'Down' : 'Up'} ${Math.abs(scheduleVerticalAdjustmentInches).toFixed(2)} in`}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPreparingSchedulePreview || scheduleVerticalAdjustmentInches <= -0.1}
                  onClick={() => adjustSchedulePreviewVertically(-0.02)}
                >
                  Move up
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPreparingSchedulePreview || scheduleVerticalAdjustmentInches >= 0.16}
                  onClick={() => adjustSchedulePreviewVertically(0.02)}
                >
                  Move down
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isPreparingSchedulePreview || scheduleVerticalAdjustmentInches === 0}
                  onClick={() => {
                    setScheduleVerticalAdjustmentInches(0)
                    void openSchedulePreview(0)
                  }}
                >
                  Reset
                </Button>
              </div>
              <Button type="button" variant="outline" onClick={() => setSchedulePreview(undefined)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}
