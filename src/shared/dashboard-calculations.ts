import type { PdfReportCharts } from './contracts/dashboard'

type Month = PdfReportCharts['monthlyCashFlow'][number]

export type YearCashFlow = Omit<Month, 'month'> & { year: string }

export function cashOutflowCentavos(
  row: Pick<Month, 'expenseCentavos' | 'drawingsCentavos'>
): number {
  return row.expenseCentavos + row.drawingsCentavos
}

export function cashFlowByYear(months: Month[]): YearCashFlow[] {
  const years = new Map<string, YearCashFlow>()
  for (const month of months) {
    const year = month.month.slice(0, 4)
    const previous = years.get(year) ?? {
      year,
      cashReceiptsCentavos: 0,
      expenseCentavos: 0,
      drawingsCentavos: 0,
      operatingResultCentavos: 0,
      inHouseCollectionsCentavos: 0,
      financeDownpaymentsCentavos: 0
    }
    years.set(year, {
      year,
      cashReceiptsCentavos: previous.cashReceiptsCentavos + month.cashReceiptsCentavos,
      expenseCentavos: previous.expenseCentavos + month.expenseCentavos,
      drawingsCentavos: previous.drawingsCentavos + month.drawingsCentavos,
      operatingResultCentavos: previous.operatingResultCentavos + month.operatingResultCentavos,
      inHouseCollectionsCentavos:
        previous.inHouseCollectionsCentavos + month.inHouseCollectionsCentavos,
      financeDownpaymentsCentavos:
        previous.financeDownpaymentsCentavos + month.financeDownpaymentsCentavos
    })
  }
  return [...years.values()].sort((a, b) => a.year.localeCompare(b.year))
}
