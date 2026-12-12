import * as React from 'react'
import { format, parseISO } from 'date-fns'
import { CartesianGrid, Line, LineChart, XAxis } from 'recharts'

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig
} from '@/components/ui/chart'
import { cashOutflowCentavos, cashFlowByYear } from '@/../../shared/dashboard-calculations'
import type { PdfReportCharts } from '@/../../shared/contracts'
import { formatCentavos } from '@/lib/currency'
import { cn } from '@/lib/utils'

type Series =
  | 'cashReceiptsCentavos'
  | 'inHouseCollectionsCentavos'
  | 'financeDownpaymentsCentavos'
  | 'expensesCentavos'
type Period = 'month' | 'year'

const seriesInfo: Record<Series, { label: string; color: string }> = {
  cashReceiptsCentavos: { label: 'Cashier sales', color: 'var(--chart-1)' },
  inHouseCollectionsCentavos: { label: 'In-house collections', color: 'var(--chart-2)' },
  financeDownpaymentsCentavos: { label: 'Finance downpayments', color: 'var(--chart-3)' },
  expensesCentavos: { label: 'Expenses and drawings', color: 'var(--chart-4)' }
}

const chartConfig = seriesInfo satisfies ChartConfig
const chartSeries: Series[] = [
  'cashReceiptsCentavos',
  'inHouseCollectionsCentavos',
  'financeDownpaymentsCentavos',
  'expensesCentavos'
]

export function CashFlowChart({
  months,
  period,
  businessDate,
  compact = false
}: {
  months: PdfReportCharts['monthlyCashFlow']
  period: Period
  businessDate: string
  compact?: boolean
}): React.JSX.Element {
  const rows =
    period === 'month'
      ? months.filter((row) => row.month.startsWith(businessDate.slice(0, 4)))
      : cashFlowByYear(months)
  const data = rows.map((row) => ({ ...row, expensesCentavos: cashOutflowCentavos(row) }))
  const hasActivity = data.some((row) => chartSeries.some((key) => row[key] !== 0))

  if (!hasActivity) {
    return (
      <p
        className={cn(
          'flex items-center justify-center text-sm text-muted-foreground',
          compact ? 'h-28' : 'h-48'
        )}
      >
        No activity recorded for this period.
      </p>
    )
  }

  return (
    <ChartContainer
      config={chartConfig}
      className={cn('w-full aspect-auto', compact ? 'h-28' : 'h-48')}
    >
      <LineChart data={data} accessibilityLayer margin={{ left: 4, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis
          dataKey={period}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={12}
          interval={period === 'year' ? 0 : 'preserveStartEnd'}
          padding={{ left: 12, right: 12 }}
          tickFormatter={(value: string) =>
            period === 'month' ? format(parseISO(`${value}-01`), 'MMM') : value
          }
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const value = payload?.[0]?.payload?.[period]
                return typeof value === 'string'
                  ? period === 'month'
                    ? format(parseISO(`${value}-01`), 'MMMM yyyy')
                    : value
                  : ''
              }}
              formatter={(value, name) => (
                <span className="flex w-full justify-between gap-4">
                  <span>{name}</span>
                  <span className="font-mono tabular-nums">{formatCentavos(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {chartSeries.map((key) => (
          <Line
            key={key}
            dataKey={key}
            name={seriesInfo[key].label}
            type="monotone"
            stroke={`var(--color-${key})`}
            strokeWidth={key === 'cashReceiptsCentavos' ? 2.5 : 2}
            strokeDasharray={
              key === 'inHouseCollectionsCentavos'
                ? '5 3'
                : key === 'financeDownpaymentsCentavos'
                  ? '2 2'
                  : key === 'expensesCentavos'
                    ? '8 3'
                    : undefined
            }
            dot={{ r: 2 }}
            activeDot={{ r: 4 }}
          />
        ))}
      </LineChart>
    </ChartContainer>
  )
}
