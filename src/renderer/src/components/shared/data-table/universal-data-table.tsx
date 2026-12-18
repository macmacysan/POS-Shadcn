import React, { type MouseEvent, type ReactNode } from 'react'
import { flexRender, type Column, type Table as TanStackTable } from '@tanstack/react-table'
import { ChevronLeft, ChevronRight, ChevronsUpDown, ArrowDown, ArrowUp } from 'lucide-react'

import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle
} from '@/components/ui/empty'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type UniversalDataTableProps<TData extends object> = {
  table: TanStackTable<TData>
  recordCount: number
  isLoading?: boolean
  error?: ReactNode | string
  onRetry?: () => void
  emptyMessage?: ReactNode | string
  selectedRowId?: string
  onRowClick?: (row: TData) => void
  onRowDoubleClick?: (row: TData) => void
  onRowContextMenu?: (row: TData, event: MouseEvent<HTMLTableRowElement>) => void
  getRowClassName?: (row: TData) => string | undefined
  renderExpandedRow?: (row: TData) => ReactNode
  showPagination?: boolean
  className?: string
  layout?: 'auto' | 'fixed'
  footerContent?: ReactNode
}

type ColumnMeta = {
  headerTitle?: string
  headerClassName?: string
  cellClassName?: string
  autoSize?: boolean
}

const paginationSizes = [25, 50, 100]

function getColumnMeta<TData>(column: Column<TData, unknown>): ColumnMeta {
  return (column.columnDef.meta ?? {}) as ColumnMeta
}

function getNarrowColumnClassName(id: string): string | undefined {
  return id === 'branch' ? 'px-0 text-center' : undefined
}

function getColumnLabel<TData>(column: Column<TData, unknown>): string {
  const meta = getColumnMeta(column)
  if (meta.headerTitle) return meta.headerTitle
  if (typeof column.columnDef.header === 'string') return column.columnDef.header
  return column.id.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase())
}

function TableColumnHeader<TData>({
  column,
  table,
  isLoading
}: {
  column: Column<TData, unknown>
  table: TanStackTable<TData>
  isLoading: boolean
}): React.JSX.Element {
  if (column.id === 'actions') return <span className="sr-only">Actions</span>

  const isSorted = column.getIsSorted()
  const label = getColumnLabel(column)
  if (!column.getCanSort()) return <>{label}</>
  const isRightAligned = getColumnMeta(column).headerClassName?.split(/\s+/).includes('text-right')

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(
        'group/header h-7 px-2 text-xs font-normal shadow-none hover:shadow-none',
        isRightAligned ? 'w-full flex-row-reverse justify-start px-0' : '-ml-2'
      )}
      onClick={() => column.toggleSorting(isSorted === 'asc')}
      disabled={isLoading || table.getRowModel().rows.length === 0}
      aria-label={`Sort ${label}`}
    >
      {label}
      {isSorted === 'asc' ? (
        <ArrowUp data-icon="inline-end" aria-hidden="true" />
      ) : isSorted === 'desc' ? (
        <ArrowDown data-icon="inline-end" aria-hidden="true" />
      ) : (
        <ChevronsUpDown
          data-icon="inline-end"
          aria-hidden="true"
          className="opacity-0 group-hover/header:opacity-100 group-focus-visible/header:opacity-100"
        />
      )}
    </Button>
  )
}

export function UniversalDataTable<TData extends object>({
  table,
  recordCount,
  isLoading = false,
  error,
  onRetry,
  emptyMessage,
  selectedRowId,
  onRowClick,
  onRowDoubleClick,
  onRowContextMenu,
  getRowClassName,
  renderExpandedRow,
  showPagination = true,
  className,
  layout = 'fixed',
  footerContent
}: UniversalDataTableProps<TData>): React.JSX.Element {
  if (error) {
    return (
      <Empty className={cn('min-h-52 border-0', className)} role="alert">
        <EmptyHeader>
          <EmptyTitle>Unable to load this table</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
        </EmptyHeader>
        {onRetry && (
          <EmptyContent>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </EmptyContent>
        )}
      </Empty>
    )
  }

  const rows = table.getRowModel().rows
  const fixedWidth = table
    .getVisibleLeafColumns()
    .filter((column) => !getColumnMeta(column).autoSize)
    .reduce((total, column) => total + column.getSize(), 0)
  const pagination = table.getState().pagination
  const pageSize = pagination?.pageSize ?? 50
  const pageIndex = pagination?.pageIndex ?? 0
  const from = recordCount === 0 ? 0 : pageIndex * pageSize + 1
  const to = Math.min((pageIndex + 1) * pageSize, recordCount)
  const pageInfo = `Showing ${from.toLocaleString('en-PH')}-${to.toLocaleString('en-PH')} of ${recordCount.toLocaleString('en-PH')}`

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 basis-0 flex-col', className)}>
      <div className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col [&>[data-slot=table-container]]:h-0 [&>[data-slot=table-container]]:min-h-0 [&>[data-slot=table-container]]:flex-1 [&>[data-slot=table-container]]:overflow-auto">
        <Table
          className="w-full text-xs"
          style={{ tableLayout: layout, minWidth: fixedWidth || undefined }}
        >
          <TableHeader className="sticky top-0 z-10 border-b bg-workspace-subtle">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                {headerGroup.headers.map((header) => {
                  const meta = getColumnMeta(header.column)
                  return (
                    <TableHead
                      key={header.id}
                      colSpan={header.colSpan}
                      className={cn(
                        'h-7 px-3 text-xs font-medium text-muted-foreground',
                        meta.headerClassName,
                        getNarrowColumnClassName(header.column.id)
                      )}
                      style={meta.autoSize ? undefined : { width: header.getSize() }}
                    >
                      {header.isPlaceholder ? null : (
                        <TableColumnHeader
                          column={header.column}
                          table={table}
                          isLoading={isLoading}
                        />
                      )}
                    </TableHead>
                  )
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {isLoading && rows.length === 0 ? (
              Array.from({ length: 8 }, (_, index) => (
                <TableRow key={`loading-${index}`}>
                  {table.getVisibleLeafColumns().map((column) => (
                    <TableCell
                      key={column.id}
                      className={cn('h-7 px-3 py-1', getNarrowColumnClassName(column.id))}
                    >
                      <Skeleton className="h-3 w-full" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : rows.length > 0 ? (
              rows.map((row) => (
                <React.Fragment key={row.id}>
                  <TableRow
                    data-state={(row.getIsSelected() || row.id === selectedRowId) && 'selected'}
                    className={cn(
                      'group/row border-border/40',
                      onRowClick || onRowDoubleClick ? 'h-9' : 'h-7',
                      (row.original as { status?: string }).status === 'VOIDED' &&
                        'text-destructive',
                      getRowClassName?.(row.original),
                      (onRowClick || onRowDoubleClick) && 'cursor-pointer'
                    )}
                    onClick={() => onRowClick?.(row.original)}
                    onDoubleClick={() => onRowDoubleClick?.(row.original)}
                    onContextMenu={(event) => onRowContextMenu?.(row.original, event)}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const meta = getColumnMeta(cell.column)
                      return (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            cn('px-3 py-1', onRowClick || onRowDoubleClick ? 'h-9' : 'h-7'),
                            getNarrowColumnClassName(cell.column.id),
                            meta.cellClassName
                          )}
                          style={meta.autoSize ? undefined : { width: cell.column.getSize() }}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      )
                    })}
                  </TableRow>
                  {renderExpandedRow?.(row.original)}
                </React.Fragment>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={table.getVisibleLeafColumns().length}
                  className="h-40 text-center text-muted-foreground"
                >
                  {emptyMessage ?? 'No results found.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {footerContent && <TableFooter>{footerContent}</TableFooter>}
        </Table>
      </div>
      {showPagination && (
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-t bg-workspace px-3 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>Rows</span>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger size="sm" className="w-16">
                <SelectValue />
              </SelectTrigger>
              <SelectContent side="top">
                <SelectGroup>
                  {paginationSizes.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="mr-1 text-muted-foreground">{pageInfo}</span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              aria-label="Go to previous page"
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              aria-label="Go to next page"
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
