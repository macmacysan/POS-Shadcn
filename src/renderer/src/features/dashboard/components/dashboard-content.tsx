import * as React from 'react'
import { format, parseISO } from 'date-fns'
import { ArrowUpRight, CircleAlert, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DatePickerInput } from '@/components/ui/date-picker-input'
import { CashFlowChart } from './cash-flow-chart'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { formatCentavos } from '@/lib/currency'
import { cn } from '@/lib/utils'
import { cashFlowByYear } from '@/../../shared/dashboard-calculations'
import type { DashboardOverview, LoginBranch, PdfReportCharts } from '@/../../shared/contracts'

type Props = {
  selectedBranch: LoginBranch
  onOpenCashierReports: () => void
  onOpenInHouse: () => void
  onOpenFinance: () => void
  onOpenPaymentWorkspace: (accountId: string) => void
}

const money = formatCentavos
const today = (): string => format(new Date(), 'yyyy-MM-dd')

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return 'Dashboard data could not be loaded.'
}

function Metric({
  label,
  value,
  detail,
  actionLabel,
  onOpen,
  tone = 'default'
}: {
  label: string
  value: string
  detail: string
  actionLabel?: string
  onOpen?: () => void
  tone?: 'default' | 'warning' | 'destructive'
}): React.JSX.Element {
  const valueClass =
    tone === 'destructive'
      ? 'text-destructive'
      : tone === 'warning'
        ? 'text-warning-foreground'
        : 'text-foreground'
  return (
    <div className="group relative min-w-0 border-l border-border pl-3">
      <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-1 font-mono text-lg font-semibold tracking-tight tabular-nums',
          valueClass
        )}
      >
        {value}
      </p>
      <p className="mt-1 truncate text-xs text-muted-foreground">{detail}</p>
      {onOpen && actionLabel && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-0 top-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                  aria-label={actionLabel}
                  onClick={onOpen}
                >
                  <ArrowUpRight />
                </Button>
              }
            />
            <TooltipContent>{actionLabel}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  )
}

function DashboardLoading(): React.JSX.Element {
  return (
    <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-11 w-64" />
        <Skeleton className="h-8 w-64" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(19rem,.9fr)_minmax(0,1.4fr)]">
        <Skeleton className="h-38" />
        <Skeleton className="h-38" />
      </div>
    </main>
  )
}

export function DashboardContent({
  selectedBranch,
  onOpenCashierReports,
  onOpenInHouse,
  onOpenFinance
}: Props): React.JSX.Element {
  const [businessDate, setBusinessDate] = React.useState(today)
  const [overview, setOverview] = React.useState<DashboardOverview>()
  const [charts, setCharts] = React.useState<PdfReportCharts>()
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState<string>()
  const requestVersionRef = React.useRef(0)
  const load = React.useCallback(
    async (preserveOverview = false): Promise<void> => {
      const requestVersion = ++requestVersionRef.current
      setIsLoading(true)
      setError(undefined)
      if (!preserveOverview) {
        setOverview(undefined)
        setCharts(undefined)
      }
      try {
        const branch = selectedBranch === 'All Branch' ? undefined : selectedBranch
        const [nextOverview, nextCharts] = await Promise.all([
          window.api.dashboard.get({ businessDate, branch, rangeDays: 14 }),
          window.api.dashboard.getPdfCharts({ businessDate, branch, historyYears: 5 })
        ])
        if (requestVersion === requestVersionRef.current) {
          setOverview(nextOverview)
          setCharts(nextCharts)
        }
      } catch (caught) {
        if (requestVersion === requestVersionRef.current) setError(errorMessage(caught))
      } finally {
        if (requestVersion === requestVersionRef.current) setIsLoading(false)
      }
    },
    [businessDate, selectedBranch]
  )
  React.useEffect(() => {
    void Promise.resolve().then(() => load())
  }, [load])
  if (isLoading && !overview) return <DashboardLoading />
  if (error && !overview)
    return (
      <main className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Card size="sm" className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Dashboard unavailable</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      </main>
    )

  const variance = overview?.cashVarianceCentavos ?? 0
  const physicalCash = overview?.physicalCashCentavos ?? 0
  const expectedCash = physicalCash - variance
  const pendingReports = Math.max(
    0,
    (overview?.cashierReportCount ?? 0) - (overview?.reconciledReportCount ?? 0)
  )
  const needsCashReview = variance !== 0 || pendingReports > 0
  const monthlyCashFlow = charts?.monthlyCashFlow ?? []
  const currentMonth = monthlyCashFlow.find((row) => row.month === businessDate.slice(0, 7))
  const currentYear = cashFlowByYear(monthlyCashFlow).find(
    (row) => row.year === businessDate.slice(0, 4)
  )
  return (
    <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden bg-workspace p-4">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            {overview?.scopeLabel ?? `${selectedBranch} Branch`} · {businessDate}
          </p>
          <h1 className="mt-0.5 text-lg font-semibold tracking-tight">Cash position</h1>
        </div>
        <div className="flex items-center gap-2">
          <DatePickerInput
            aria-label="Business date"
            className="w-36"
            value={businessDate}
            onValueChange={setBusinessDate}
          />
          <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={isLoading}>
            <RefreshCw
              data-icon="inline-start"
              className={isLoading ? 'animate-spin' : undefined}
            />
            Refresh
          </Button>
        </div>
      </header>
      {error && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span className="flex items-center gap-2">
            <CircleAlert aria-hidden className="size-4" />
            {error}
          </span>
          <Button variant="ghost" size="xs" onClick={() => void load(true)}>
            Retry
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        <section className="grid gap-4 lg:grid-cols-[minmax(19rem,.9fr)_minmax(0,1.4fr)]">
          <Card className={cn(needsCashReview ? 'border-destructive/40' : 'border-success/30')}>
            <CardHeader className="gap-1 px-5 py-4">
              <CardDescription>Physical cash counted</CardDescription>
              <CardTitle className="font-mono text-lg leading-none tracking-tight tabular-nums">
                {money(physicalCash)}
              </CardTitle>
              <div className="mt-3 grid grid-cols-3 gap-3 border-t pt-3 text-xs">
                <div>
                  <p className="text-muted-foreground">Expected</p>
                  <p className="mt-1 font-mono font-medium tabular-nums">{money(expectedCash)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Remitted</p>
                  <p className="mt-1 font-mono font-medium tabular-nums">
                    {money(overview?.remittedCashCentavos ?? 0)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Variance</p>
                  <p
                    className={cn(
                      'mt-1 font-mono font-medium tabular-nums',
                      variance === 0 ? 'text-success-foreground' : 'text-destructive'
                    )}
                  >
                    {money(variance)}
                  </p>
                </div>
              </div>
              {needsCashReview && (
                <Button className="mt-4 self-start" size="sm" onClick={onOpenCashierReports}>
                  Review cashier reports
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
              )}
            </CardHeader>
          </Card>
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-3">
            <Metric
              label="Cashier sales"
              value={money(overview?.salesCentavos ?? 0)}
              detail={`${overview?.cashierReportCount ?? 0} report${overview?.cashierReportCount === 1 ? '' : 's'} today`}
              actionLabel="Open cashier reports"
              onOpen={onOpenCashierReports}
            />
            <Metric
              label="Reports counted"
              value={`${overview?.reconciledReportCount ?? 0}/${overview?.cashierReportCount ?? 0}`}
              detail={
                pendingReports
                  ? `${pendingReports} cash count${pendingReports === 1 ? '' : 's'} pending`
                  : 'All cash counts complete'
              }
              tone={pendingReports ? 'warning' : 'default'}
              actionLabel="Open cashier reports"
              onOpen={onOpenCashierReports}
            />
            <Metric
              label="In-house"
              value={money(overview?.inHouseCollectionsCentavos ?? 0)}
              detail={`${overview?.overdueCount ?? 0} accounts overdue`}
              actionLabel="Open in-house accounts"
              onOpen={onOpenInHouse}
            />
            <Metric
              label="Finance"
              value={money(overview?.financeCollectionsCentavos ?? 0)}
              detail="Downpayments received"
              actionLabel="Open finance accounts"
              onOpen={onOpenFinance}
            />
            <Metric
              label="Overdue balance"
              value={money(overview?.overdueBalanceCentavos ?? 0)}
              detail="Active in-house receivables"
              tone={(overview?.overdueCount ?? 0) > 0 ? 'destructive' : 'default'}
              actionLabel="Open in-house accounts"
              onOpen={onOpenInHouse}
            />
          </div>
        </section>
        <section aria-label="Cash flow charts" className="grid gap-4 lg:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Monthly cash flow</CardTitle>
              <CardDescription>
                {format(parseISO(`${businessDate.slice(0, 7)}-01`), 'MMMM yyyy')} sales{' '}
                {money(currentMonth?.cashReceiptsCentavos ?? 0)}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CashFlowChart months={monthlyCashFlow} period="month" businessDate={businessDate} />
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Yearly cash flow</CardTitle>
              <CardDescription>
                {businessDate.slice(0, 4)} YTD sales {money(currentYear?.cashReceiptsCentavos ?? 0)}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CashFlowChart months={monthlyCashFlow} period="year" businessDate={businessDate} />
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  )
}
