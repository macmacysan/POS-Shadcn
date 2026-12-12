import * as React from 'react'
import { format, parseISO } from 'date-fns'
import { ArrowUpRight, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DatePickerInput } from '@/components/ui/date-picker-input'
import { CashFlowChart } from './cash-flow-chart'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { cashFlowByYear, cashOutflowCentavos } from '@/../../shared/dashboard-calculations'
import { financeBranchValues, type DashboardWidgetData } from '@/../../shared/contracts'
import { formatCentavos } from '@/lib/currency'

function Metric({
  label,
  value,
  detail,
  compact = false
}: {
  label: string
  value: string
  detail?: string
  compact?: boolean
}): React.JSX.Element {
  if (compact) {
    return (
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="font-mono text-xs font-semibold tabular-nums">{value}</p>
        {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      </div>
    )
  }
  return (
    <Card size="sm">
      <CardContent className="grid gap-1">
        <CardDescription className="text-xs">{label}</CardDescription>
        <p className="font-mono text-sm font-semibold tabular-nums">{value}</p>
        {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      </CardContent>
    </Card>
  )
}

function SummaryRow({
  label,
  value,
  emphasize = false
}: {
  label: string
  value: string
  emphasize?: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={
          emphasize
            ? 'font-mono text-sm font-semibold tabular-nums'
            : 'font-mono text-xs tabular-nums'
        }
      >
        {value}
      </span>
    </div>
  )
}

export function DesktopDashboardWidget(): React.JSX.Element {
  const [data, setData] = React.useState<DashboardWidgetData>()
  const [error, setError] = React.useState<string>()
  const [loading, setLoading] = React.useState(false)
  const [lastUpdated, setLastUpdated] = React.useState<Date>()
  const [branch, setBranch] = React.useState<string>('ALL')
  const [businessDate, setBusinessDate] = React.useState(() => format(new Date(), 'yyyy-MM-dd'))
  const requestVersion = React.useRef(0)
  const load = React.useCallback(async (): Promise<void> => {
    const version = ++requestVersion.current
    setLoading(true)
    try {
      const result = await window.api.dashboard.getWidget({
        businessDate,
        branch: branch === 'ALL' ? undefined : (branch as (typeof financeBranchValues)[number]),
        rangeDays: 14
      })
      if (version !== requestVersion.current) return
      setData(result)
      setLastUpdated(new Date())
      setError(undefined)
    } catch {
      if (version === requestVersion.current) setError('Dashboard data could not be refreshed.')
    } finally {
      if (version === requestVersion.current) setLoading(false)
    }
  }, [branch, businessDate])
  React.useEffect(() => {
    void Promise.resolve().then(load)
    const timer = window.setInterval(() => void load(), 30_000)
    return () => {
      requestVersion.current += 1
      window.clearInterval(timer)
    }
  }, [load])

  const overview = data?.overview
  const rows = data?.charts.monthlyCashFlow ?? []
  const expectedCash = (overview?.physicalCashCentavos ?? 0) - (overview?.cashVarianceCentavos ?? 0)
  const yearRows = rows.filter((row) => row.month.startsWith(businessDate.slice(0, 4)))
  const monthRow = yearRows.find((row) => row.month === businessDate.slice(0, 7))
  const yearToDate = cashFlowByYear(rows).find((row) => row.year === businessDate.slice(0, 4))
  const isInitialLoading = loading && !data

  return (
    <main className="flex h-full min-h-0 flex-col gap-2 overflow-hidden bg-background p-3 text-foreground">
      <header className="window-drag-region flex shrink-0 flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-sm font-semibold">Admin dashboard</h1>
            <p className="truncate text-xs text-muted-foreground">
              {overview?.scopeLabel ?? (branch === 'ALL' ? 'All branches' : branch)} · live refresh
              every 30 seconds
            </p>
          </div>
          <div className="window-no-drag flex items-center">
            <Button
              aria-label="Refresh dashboard"
              size="icon-sm"
              variant="ghost"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={loading ? 'animate-spin' : undefined} />
            </Button>
          </div>
        </div>
        <div className="window-no-drag flex items-center gap-2">
          <DatePickerInput
            aria-label="Business date"
            className="min-w-0 flex-1"
            value={businessDate}
            required
            onValueChange={(value) => {
              setData(undefined)
              setBusinessDate(value || format(new Date(), 'yyyy-MM-dd'))
            }}
          />
          <Select
            value={branch}
            onValueChange={(value) => {
              if (value) {
                setData(undefined)
                setBranch(value)
              }
            }}
          >
            <SelectTrigger aria-label="Filter by branch" size="sm" className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All branches</SelectItem>
              {financeBranchValues.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </header>

      {error ? (
        <p role="status" className="shrink-0 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <section
        className="window-no-drag min-h-0 flex-1 space-y-2 overflow-y-auto pr-1"
        aria-label="Daily, monthly and yearly company summary"
      >
        {isInitialLoading ? (
          <div className="grid gap-2 p-1">
            <Skeleton className="h-16" />
            <Skeleton className="h-20" />
            <Skeleton className="h-40" />
          </div>
        ) : (
          <>
            <Card size="sm">
              <CardHeader className="pb-1">
                <CardTitle>Daily · {format(parseISO(businessDate), 'MMM d, yyyy')}</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-3 gap-x-2 gap-y-2">
                <Metric
                  label="Cashier sales"
                  value={formatCentavos(overview?.salesCentavos ?? 0)}
                  compact
                />
                <Metric
                  label="In-house collections"
                  value={formatCentavos(overview?.inHouseCollectionsCentavos ?? 0)}
                  compact
                />
                <Metric
                  label="Finance downpayments"
                  value={formatCentavos(overview?.financeCollectionsCentavos ?? 0)}
                  compact
                />
                <Metric
                  label="Cash variance"
                  value={formatCentavos(overview?.cashVarianceCentavos ?? 0)}
                  compact
                />
                <Metric
                  label="Reports reconciled"
                  value={`${overview?.reconciledReportCount ?? 0} of ${overview?.cashierReportCount ?? 0}`}
                  compact
                />
                <Metric
                  label="Overdue balance"
                  value={formatCentavos(overview?.overdueBalanceCentavos ?? 0)}
                  compact
                />
              </CardContent>
            </Card>
            <div className="grid gap-2">
              <Card size="sm">
                <CardHeader className="pb-1">
                  <CardTitle>Monthly cash flow</CardTitle>
                  <CardDescription>
                    {format(parseISO(`${businessDate.slice(0, 7)}-01`), 'MMM yyyy')} sales{' '}
                    {formatCentavos(monthRow?.cashReceiptsCentavos ?? 0)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <CashFlowChart months={rows} period="month" businessDate={businessDate} compact />
                </CardContent>
              </Card>
              <Card size="sm">
                <CardHeader className="pb-1">
                  <CardTitle>Yearly cash flow</CardTitle>
                  <CardDescription>
                    {businessDate.slice(0, 4)} YTD sales{' '}
                    {formatCentavos(yearToDate?.cashReceiptsCentavos ?? 0)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <CashFlowChart months={rows} period="year" businessDate={businessDate} compact />
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-2">
              <Card size="sm">
                <CardHeader className="pb-1">
                  <CardTitle>This month</CardTitle>
                  <CardDescription>
                    {format(parseISO(`${businessDate.slice(0, 7)}-01`), 'MMMM yyyy')}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-1">
                  <SummaryRow
                    label="Cashier sales"
                    value={formatCentavos(monthRow?.cashReceiptsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="In-house collections"
                    value={formatCentavos(monthRow?.inHouseCollectionsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="Finance downpayments"
                    value={formatCentavos(monthRow?.financeDownpaymentsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="Expenses and drawings"
                    value={formatCentavos(monthRow ? cashOutflowCentavos(monthRow) : 0)}
                  />
                </CardContent>
              </Card>
              <Card size="sm">
                <CardHeader className="pb-1">
                  <CardTitle>Year to date</CardTitle>
                  <CardDescription>
                    Through {format(parseISO(businessDate), 'MMM d, yyyy')}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-1">
                  <SummaryRow
                    label="Cashier sales"
                    value={formatCentavos(yearToDate?.cashReceiptsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="In-house collections"
                    value={formatCentavos(yearToDate?.inHouseCollectionsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="Finance downpayments"
                    value={formatCentavos(yearToDate?.financeDownpaymentsCentavos ?? 0)}
                  />
                  <SummaryRow
                    label="Expenses and drawings"
                    value={formatCentavos(yearToDate ? cashOutflowCentavos(yearToDate) : 0)}
                  />
                  <SummaryRow
                    label="Operating result"
                    value={formatCentavos(yearToDate?.operatingResultCentavos ?? 0)}
                    emphasize
                  />
                </CardContent>
              </Card>
            </div>
            <section
              aria-label="Account and reconciliation details"
              className="grid grid-cols-2 gap-2"
            >
              <Metric
                label="Active in-house accounts"
                value={String(data?.inHouseActiveAccountCount ?? 0)}
              />
              <Metric label="Finance accounts" value={String(data?.financeAccountCount ?? 0)} />
              <Metric
                label="Finance balance"
                value={formatCentavos(data?.financeBalanceCentavos ?? 0)}
              />
              <Metric
                label="Expected cash"
                value={formatCentavos(expectedCash)}
                detail={`Remitted ${formatCentavos(overview?.remittedCashCentavos ?? 0)}`}
              />
            </section>
            <Button
              variant="outline"
              size="sm"
              className="window-no-drag w-full"
              onClick={() => void window.windowControls?.openWorkspace('dashboard')}
            >
              Open dashboard <ArrowUpRight data-icon="inline-end" />
            </Button>
          </>
        )}
      </section>

      <footer className="shrink-0 text-[11px] text-muted-foreground">
        <p>
          {lastUpdated
            ? `Dashboard refreshed ${format(lastUpdated, 'h:mm:ss a')}`
            : 'Waiting for dashboard data'}
        </p>
        {data?.sourceStale ? (
          <div className="flex items-center gap-2">
            <Badge variant="amber">Stale source</Badge>
            <span>
              Using last available data
              {data.sourceCheckedAt
                ? ` · checked ${format(new Date(data.sourceCheckedAt), 'h:mm a')}`
                : ''}
            </span>
          </div>
        ) : data?.sourceCheckedAt ? (
          <p>Branch data checked {format(new Date(data.sourceCheckedAt), 'h:mm a')}</p>
        ) : null}
      </footer>
    </main>
  )
}
