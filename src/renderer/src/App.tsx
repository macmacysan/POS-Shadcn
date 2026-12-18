import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { ChristmasReindeer } from '@/components/layout/christmas-reindeer'
import { AdminBranchRefresh } from '@/components/layout/admin-branch-refresh'
import { Copy, Minus, Snowflake, Square, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { LoginForm } from '@/features/authentication'
import { CashierReportsContent } from '@/features/cashier-report'
import { InHouseActiveAccountsContent, InHouseAccountsContent } from '@/features/in-house-accounts'
import { FinanceAccountsContent } from '@/features/finance-accounts'
import { CalendarWorkspace } from '@/features/calendar'
import { AccountRecordsWorkspace } from '@/features/in-house-accounts/components/account-records-workspace'
import { InstallmentPaymentWorkspace } from '@/features/in-house-payments'
import { CrossBranchPaymentReceivedDialog } from '@/features/in-house-payments/components/cross-branch-payment-received-dialog'
import { DashboardContent } from '@/features/dashboard'
import { DesktopDashboardWidget } from '@/features/dashboard/components/desktop-dashboard-widget'
import { InstallmentOverviewContent } from '@/features/installment-overview'
import { SidebarLeft } from '@/components/layout/sidebar-left'
import { NotificationCenter } from '@/components/layout/notification-center'
import { UpdateNotifications } from '@/components/layout/update-notifications'
import { InstallmentAttentionAlertDialog } from '@/components/shared/installment-attention-alert-dialog'
import { ReportAttentionAlertDialog } from '@/components/shared/report-attention-alert-dialog'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { ActiveReportProvider } from '@/contexts/active-report-context'
import { NotificationProvider } from '@/contexts/notification-context'
import { useNotifications } from '@/hooks/use-notifications'
import { Toaster } from '@/components/ui/sonner'
import type {
  AuthenticatedUser,
  AppWorkspace,
  CrossBranchPaymentReceipt,
  GoogleSyncProgress,
  InstallmentAttentionSummary,
  LoginBranch
} from '@/../../shared/contracts'
import { PESO_SIGN_HIDDEN_STORAGE_KEY, setPesoSignHidden } from '@/lib/currency'
import { loadThemeFonts } from '@/lib/load-theme-fonts'

const REINDEER_DATE_KEY = 'cashiers-report-reindeer-last-roll'
const REINDEER_DAILY_CHANCE = 0.1
const THEME_STORAGE_KEY = 'cashiers-report-theme'
const BRANCH_DOWNLOAD_NOTIFICATION_ID = 'branch-download-failures'

type ChristmasCaretPosition = {
  left: number
  top: number
  height: number
}

function getChristmasCaretPosition(target: HTMLElement): ChristmasCaretPosition | null {
  const computed = window.getComputedStyle(target)
  const lineHeight =
    Number.parseFloat(computed.lineHeight) || Number.parseFloat(computed.fontSize) || 16

  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const caretIndex = target.selectionStart
    if (caretIndex === null) return null

    const rect = target.getBoundingClientRect()
    const mirror = document.createElement('div')
    mirror.style.position = 'fixed'
    mirror.style.left = `${rect.left}px`
    mirror.style.top = `${rect.top}px`
    mirror.style.width = `${target.clientWidth}px`
    mirror.style.height = `${target.clientHeight}px`
    mirror.style.boxSizing = computed.boxSizing
    mirror.style.padding = computed.padding
    mirror.style.border = computed.border
    mirror.style.font = computed.font
    mirror.style.letterSpacing = computed.letterSpacing
    mirror.style.wordSpacing = computed.wordSpacing
    mirror.style.textAlign = computed.textAlign
    mirror.style.textIndent = computed.textIndent
    mirror.style.textTransform = computed.textTransform
    mirror.style.whiteSpace = target instanceof HTMLTextAreaElement ? 'pre-wrap' : 'pre'
    mirror.style.overflowWrap = target instanceof HTMLTextAreaElement ? 'break-word' : 'normal'
    mirror.style.overflow = 'hidden'
    mirror.style.visibility = 'hidden'

    const value = target.value
    mirror.append(document.createTextNode(value.slice(0, caretIndex)))
    const marker = document.createElement('span')
    marker.textContent = '\u200b'
    mirror.append(marker, document.createTextNode(value.slice(caretIndex) || '.'))
    document.body.append(mirror)
    mirror.scrollLeft = target.scrollLeft
    mirror.scrollTop = target.scrollTop
    const markerRect = marker.getBoundingClientRect()
    const position = { left: markerRect.left, top: markerRect.top, height: lineHeight }
    mirror.remove()
    return position
  }

  const selection = window.getSelection()
  if (!selection?.isCollapsed || !selection.focusNode || !target.contains(selection.focusNode)) {
    return null
  }
  const range = document.createRange()
  range.setStart(selection.focusNode, selection.focusOffset)
  range.collapse(true)
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) {
    const targetRect = target.getBoundingClientRect()
    return {
      left: targetRect.left + (Number.parseFloat(computed.paddingLeft) || 0),
      top: targetRect.top + (Number.parseFloat(computed.paddingTop) || 0),
      height: lineHeight
    }
  }
  return { left: rect.left, top: rect.top, height: rect.height || lineHeight }
}

function ChristmasTextCursor(): React.JSX.Element | null {
  const [position, setPosition] = useState<ChristmasCaretPosition | null>(null)

  useEffect(() => {
    let activeTarget: HTMLElement | null = null
    const update = (target: EventTarget | null = document.activeElement): void => {
      if (activeTarget) activeTarget.removeAttribute('data-christmas-caret-hidden')
      activeTarget = null
      if (
        !document.documentElement.hasAttribute('data-december-season') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        setPosition(null)
        return
      }
      if (!(target instanceof HTMLElement)) return
      const isTextInput =
        target instanceof HTMLInputElement &&
        !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(
          target.type
        )
      if (!isTextInput && !(target instanceof HTMLTextAreaElement) && !target.isContentEditable) {
        setPosition(null)
        return
      }
      const caretPosition = getChristmasCaretPosition(target)
      if (!caretPosition) {
        setPosition(null)
        return
      }
      activeTarget = target
      target.setAttribute('data-christmas-caret-hidden', '')
      setPosition(caretPosition)
    }
    const onFocus = (event: FocusEvent): void => update(event.target)
    const onFocusOut = (): void => {
      if (activeTarget) activeTarget.removeAttribute('data-christmas-caret-hidden')
      activeTarget = null
      setPosition(null)
      window.setTimeout(() => update(), 0)
    }
    const onSelectionChange = (): void => update()

    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onFocusOut)
    document.addEventListener('input', onSelectionChange)
    document.addEventListener('keyup', onSelectionChange)
    document.addEventListener('click', onSelectionChange)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('scroll', onSelectionChange, true)
    window.addEventListener('resize', onSelectionChange)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('input', onSelectionChange)
      document.removeEventListener('keyup', onSelectionChange)
      document.removeEventListener('click', onSelectionChange)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('scroll', onSelectionChange, true)
      window.removeEventListener('resize', onSelectionChange)
      activeTarget?.removeAttribute('data-christmas-caret-hidden')
    }
  }, [])

  return position ? (
    <span
      className="christmas-text-cursor pointer-events-none fixed z-[100]"
      style={{ left: position.left, top: position.top, height: position.height }}
      aria-hidden="true"
    />
  ) : null
}

type ActiveView =
  | 'dashboard'
  | 'installment-overview'
  | 'cashier-reports'
  | 'report'
  | 'in-house-accounts'
  | 'in-house-active-accounts'
  | 'in-house-closed-accounts'
  | 'in-house-blacklisted-accounts'
  | 'finance-accounts'
  | 'calendar'

type PaymentOrigin = 'records' | 'active' | 'closed' | 'blacklisted' | 'cashier-history'
type PaymentRoute = {
  accountId: string
  initialTab: 'schedule' | 'ledger'
  initialPaymentId?: string
  openRecordPayment: boolean
  origin: PaymentOrigin
}

function googleSyncProgressKey(progress: Pick<GoogleSyncProgress, 'branch' | 'sheet'>): string {
  return `${progress.branch}:${progress.sheet}`
}

function paymentOriginView(origin: PaymentOrigin): ActiveView {
  if (origin === 'cashier-history') return 'cashier-reports'
  return `in-house-${origin === 'records' ? 'accounts' : `${origin}-accounts`}` as ActiveView
}

function paymentBackLabel(origin: PaymentOrigin): string {
  if (origin === 'cashier-history') return 'Back to Activity History'
  if (origin === 'active') return 'Back to Active Accounts'
  if (origin === 'closed') return 'Back to Closed Accounts'
  if (origin === 'blacklisted') return 'Back to Blacklisted Accounts'
  return 'Back to Records'
}

function activeViewLabel(view: ActiveView): string {
  if (view === 'cashier-reports') return 'Cashier reports'
  if (view === 'report') return 'Report'
  if (view === 'installment-overview') return 'Installments overview'
  if (view === 'in-house-accounts') return 'In-house records'
  if (view === 'in-house-active-accounts') return 'Active accounts'
  if (view === 'in-house-closed-accounts') return 'Closed accounts'
  if (view === 'in-house-blacklisted-accounts') return 'Blacklisted accounts'
  if (view === 'finance-accounts') return 'Finance accounts'
  if (view === 'calendar') return 'Calendar'
  return 'Dashboard'
}

function readPaymentRoute(): PaymentRoute | undefined {
  const [path, search = ''] = window.location.hash.slice(1).split('?')
  const match = path.match(/^\/installments\/in-house\/accounts\/(.*)\/payments$/)
  if (!match) return undefined
  let accountId = ''
  try {
    accountId = decodeURIComponent(match[1])
  } catch {
    return undefined
  }
  const parameters = new URLSearchParams(search)
  const origin = parameters.get('from')
  return {
    accountId,
    initialTab: parameters.get('tab') === 'ledger' ? 'ledger' : 'schedule',
    initialPaymentId: parameters.get('payment') || undefined,
    openRecordPayment: parameters.get('action') === 'record',
    origin:
      origin === 'records' ||
      origin === 'closed' ||
      origin === 'blacklisted' ||
      origin === 'cashier-history'
        ? origin
        : 'active'
  }
}

function Workspace({
  isDark,
  onToggleTheme,
  hidePesoSign,
  onHidePesoSignChange,
  onLogout,
  onBranchChange,
  selectedBranch,
  isAdmin,
  userId,
  cashierName,
  initialSyncFailures
}: {
  isDark: boolean
  onToggleTheme: () => void
  hidePesoSign: boolean
  onHidePesoSignChange: (value: boolean) => void
  onLogout: () => void
  onBranchChange: (branch: LoginBranch) => void
  selectedBranch: LoginBranch
  isAdmin: boolean
  userId: string
  cashierName: string
  initialSyncFailures: GoogleSyncProgress[]
}): React.JSX.Element {
  const { notify } = useNotifications()
  const initialPaymentRoute = readPaymentRoute()
  const [branchRefreshKey, setBranchRefreshKey] = useState(0)
  const [activeView, setActiveView] = useState<ActiveView>(
    initialPaymentRoute
      ? paymentOriginView(initialPaymentRoute.origin)
      : isAdmin
        ? 'dashboard'
        : 'cashier-reports'
  )
  const [paymentRoute, setPaymentRoute] = useState<PaymentRoute | undefined>(initialPaymentRoute)
  const [installmentFilter, setInstallmentFilter] = useState<{
    branch?: 'Goa' | 'Tinambac' | 'Tigaon' | 'Lagonoy'
    search?: string
    paymentStatus?: 'overdue'
    financeAccountId?: string
    returnToHistory?: boolean
  }>({})
  const [cashierReportInitialTab, setCashierReportInitialTab] = useState<
    ('Expenses' | 'Income' | 'Payment' | 'Activity') | undefined
  >(initialPaymentRoute?.origin === 'cashier-history' ? 'Activity' : undefined)
  const [selectedCashierReportDate, setSelectedCashierReportDate] = useState<string>()
  const [reportAttentionBranch, setReportAttentionBranch] = useState<LoginBranch>()
  const [attentionReportId, setAttentionReportId] = useState<string>()
  const [openAttentionDateDialog, setOpenAttentionDateDialog] = useState(false)
  const enableReportAttention = useCallback(
    () => setReportAttentionBranch(selectedBranch),
    [selectedBranch]
  )
  const clearAttentionReport = useCallback(() => setAttentionReportId(undefined), [])
  const showAttentionDateDialog = useCallback(() => setOpenAttentionDateDialog(true), [])
  const [navigationCounts, setNavigationCounts] = useState<{
    overdue?: number
    installmentAttention?: InstallmentAttentionSummary
    unpaidFinance?: number
  }>({})
  const [attentionRefreshKey, setAttentionRefreshKey] = useState(0)
  const [syncFailures, setSyncFailures] = useState(initialSyncFailures)
  const [retryingBranch, setRetryingBranch] = useState<string>()

  useEffect(
    () =>
      window.api.googleSync.onProgress((progress) => {
        const key = googleSyncProgressKey(progress)
        if (progress.phase === 'failed') {
          setSyncFailures((current) => [
            ...current.filter((item) => googleSyncProgressKey(item) !== key),
            progress
          ])
          return
        }
        if (progress.phase === 'completed')
          setSyncFailures((current) =>
            current.filter((item) => googleSyncProgressKey(item) !== key)
          )
      }),
    []
  )

  const retryDownload = useCallback(
    async (branch: GoogleSyncProgress['branch']): Promise<void> => {
      if (retryingBranch) return
      setRetryingBranch(branch)
      try {
        await window.api.googleSync.sync({ branch })
        setSyncFailures((current) => current.filter((item) => item.branch !== branch))
        notify({
          id: BRANCH_DOWNLOAD_NOTIFICATION_ID,
          type: 'success',
          title: 'Branch data downloaded.',
          description: `${branch} data is up to date.`
        })
      } catch {
        setSyncFailures((current) => [
          ...current.filter((item) => item.branch !== branch),
          {
            branch,
            sheet: 'Branch download',
            phase: 'failed',
            completed: 0,
            total: 1,
            message: 'Could not retry this branch download.'
          }
        ])
      } finally {
        setRetryingBranch(undefined)
      }
    },
    [notify, retryingBranch]
  )

  useEffect(() => {
    if (!syncFailures.length) return
    notify({
      id: BRANCH_DOWNLOAD_NOTIFICATION_ID,
      type: 'error',
      title: 'Some branch data could not be downloaded.',
      description: `${syncFailures.map((failure) => `${failure.branch}: ${failure.sheet}`).join(', ')}. Cached data remains available.`,
      action: {
        label: retryingBranch ? 'Retrying…' : 'Retry download',
        onClick: () => {
          if (!retryingBranch) void retryDownload(syncFailures[0].branch)
        }
      },
      duration: retryingBranch ? Infinity : undefined
    })
  }, [notify, retryDownload, retryingBranch, syncFailures])

  useEffect(() => {
    const refreshAttention = (): void => setAttentionRefreshKey((value) => value + 1)
    window.addEventListener('installments:changed', refreshAttention)
    return () => window.removeEventListener('installments:changed', refreshAttention)
  }, [])

  useEffect(() => {
    let cancelled = false
    const loadNavigationCounts = async (): Promise<void> => {
      try {
        const [installmentAttention, financeAccounts] = await Promise.all([
          window.api.installments.getAttentionSummary({
            ...(selectedBranch === 'All Branch' ? {} : { branch: selectedBranch })
          }),
          window.api.financeAccounts.list({ search: '', includeVoided: false })
        ])
        if (cancelled) return
        setNavigationCounts({
          overdue: installmentAttention.overdueCount,
          installmentAttention,
          unpaidFinance: financeAccounts.rows.filter(
            (account) =>
              (selectedBranch === 'All Branch' || account.branch === selectedBranch) &&
              !account.paidDate?.trim()
          ).length
        })
      } catch {
        // Keep the last successful counts visible when data is unavailable.
      }
    }
    void loadNavigationCounts()
    return () => {
      cancelled = true
    }
  }, [activeView, attentionRefreshKey, selectedBranch])

  useEffect(() => {
    const syncRoute = (): void => {
      const route = readPaymentRoute()
      setPaymentRoute(route)
      if (route) setActiveView(paymentOriginView(route.origin))
    }
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])

  useEffect(
    () =>
      window.api.auth.onAccountSyncCompleted((count) => {
        if (count < 0) {
          notify({
            type: 'error',
            title: 'Accounts could not be downloaded.',
            description: 'Check the Google Drive folder sharing settings and restart the app.'
          })
          return
        }
        notify({
          type: 'success',
          title: 'Accounts downloaded successfully.',
          description: `${count} account${count === 1 ? '' : 's'} synchronized from the configured source.`
        })
      }),
    [notify]
  )

  const openPaymentWorkspace = (
    accountId: string,
    initialTab: PaymentRoute['initialTab'],
    origin: PaymentOrigin,
    initialPaymentId?: string,
    openRecordPayment = false
  ): void => {
    const payment = initialPaymentId ? `&payment=${encodeURIComponent(initialPaymentId)}` : ''
    const action = openRecordPayment ? '&action=record' : ''
    window.location.hash = `/installments/in-house/accounts/${encodeURIComponent(accountId)}/payments?tab=${initialTab}&from=${origin}${payment}${action}`
  }

  const closePaymentWorkspace = (): void => {
    window.location.hash = ''
    setPaymentRoute(undefined)
    if (paymentRoute?.origin === 'cashier-history') setCashierReportInitialTab('Activity')
    setActiveView(paymentOriginView(paymentRoute?.origin ?? 'active'))
  }

  const selectView = useCallback(
    (view: ActiveView): void => {
      if (paymentRoute) window.location.hash = ''
      setPaymentRoute(undefined)
      setCashierReportInitialTab(undefined)
      setActiveView(view)
    },
    [paymentRoute]
  )

  useEffect(
    () =>
      window.windowControls?.onWorkspaceRequested((workspace) => {
        const destinations = {
          dashboard: 'dashboard',
          'cashier-reports': 'cashier-reports',
          'in-house-accounts': 'in-house-active-accounts',
          'finance-accounts': 'finance-accounts'
        } satisfies Record<AppWorkspace, ActiveView>
        selectView(destinations[workspace])
      }),
    [selectView]
  )

  return (
    <SidebarProvider defaultOpen={false} className="h-full min-h-0 overflow-hidden bg-workspace">
      <SidebarLeft
        isDark={isDark}
        activeView={activeView}
        cashierName={cashierName}
        selectedBranch={selectedBranch}
        onDashboard={isAdmin ? () => selectView('dashboard') : undefined}
        onCashierReports={() => selectView('cashier-reports')}
        onReport={() => selectView('report')}
        onAllAccounts={() => selectView('in-house-accounts')}
        onActiveAccounts={() => selectView('in-house-active-accounts')}
        onClosedAccounts={() => selectView('in-house-closed-accounts')}
        onBlacklistedAccounts={() => selectView('in-house-blacklisted-accounts')}
        onFinanceAccounts={() => selectView('finance-accounts')}
        onCalendar={isAdmin ? () => selectView('calendar') : undefined}
        overdueCount={navigationCounts.overdue}
        unpaidFinanceCount={navigationCounts.unpaidFinance}
        onToggleTheme={onToggleTheme}
        hidePesoSign={hidePesoSign}
        onHidePesoSignChange={onHidePesoSignChange}
        onLogout={onLogout}
        onBranchChange={onBranchChange}
        isAdmin={isAdmin}
      />
      <SidebarInset key={branchRefreshKey} className="flex min-h-0 flex-col overflow-hidden">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-workspace-subtle px-3 pr-24">
          <SidebarTrigger className="window-no-drag relative z-50" />
          <h1 className="min-w-0 truncate font-heading text-lg font-semibold text-foreground">
            {activeViewLabel(activeView)}
          </h1>
          <div className="ml-auto mr-1">
            <NotificationCenter />
          </div>
        </div>
        {isAdmin && (
          <AdminBranchRefresh onRefreshed={() => setBranchRefreshKey((key) => key + 1)} />
        )}
        {activeView === 'cashier-reports' ? (
          <CashierReportsContent
            key="cashier-reports"
            selectedBranch={selectedBranch}
            cashierName={cashierName}
            isAdmin={isAdmin}
            initialTab={cashierReportInitialTab}
            selectedBusinessDate={selectedCashierReportDate}
            onSelectedBusinessDateChange={setSelectedCashierReportDate}
            attentionReportId={attentionReportId}
            onAttentionReportOpened={clearAttentionReport}
            onAttentionReportLoaded={showAttentionDateDialog}
            openAttentionDateDialog={openAttentionDateDialog}
            onAttentionDateDialogOpenChange={setOpenAttentionDateDialog}
            onOpenCollection={(accountId) => openPaymentWorkspace(accountId, 'ledger', 'active')}
            onOpenHistoryPayment={(accountId, paymentId) =>
              openPaymentWorkspace(accountId, 'ledger', 'cashier-history', paymentId)
            }
            onOpenFinance={(financeAccountId, returnToHistory) => {
              setInstallmentFilter({ financeAccountId, returnToHistory })
              selectView('finance-accounts')
            }}
            installmentAttention={navigationCounts.installmentAttention}
            onViewOverdueInstallments={() => {
              setInstallmentFilter({
                branch: selectedBranch === 'All Branch' ? undefined : selectedBranch,
                paymentStatus: 'overdue'
              })
              selectView('in-house-active-accounts')
            }}
            onViewInstallmentAccounts={() => {
              setInstallmentFilter({
                branch: selectedBranch === 'All Branch' ? undefined : selectedBranch
              })
              selectView('in-house-active-accounts')
            }}
            onOpenInstallmentAccount={(accountId) =>
              openPaymentWorkspace(accountId, 'schedule', 'active')
            }
          />
        ) : activeView === 'report' ? (
          <CashierReportsContent
            key="report"
            reportPage
            selectedBranch={selectedBranch}
            cashierName={cashierName}
            isAdmin={isAdmin}
            selectedBusinessDate={selectedCashierReportDate}
            onSelectedBusinessDateChange={setSelectedCashierReportDate}
          />
        ) : activeView === 'installment-overview' ? (
          <InstallmentOverviewContent
            onOpenInHouse={(branch, search) => {
              setInstallmentFilter({ branch, search })
              selectView('in-house-active-accounts')
            }}
            onOpenFinance={(branch, search) => {
              setInstallmentFilter({ branch, search })
              selectView('finance-accounts')
            }}
          />
        ) : activeView === 'in-house-active-accounts' ? (
          <InHouseActiveAccountsContent
            userId={userId}
            initialBranch={installmentFilter.branch}
            initialSearch={installmentFilter.search}
            initialPaymentStatus={installmentFilter.paymentStatus}
            ownBranch={isAdmin || selectedBranch === 'All Branch' ? undefined : selectedBranch}
            onOpenPaymentWorkspace={openPaymentWorkspace}
          />
        ) : activeView === 'in-house-closed-accounts' ? (
          <AccountRecordsWorkspace
            view="closed"
            userId={userId}
            ownBranch={isAdmin || selectedBranch === 'All Branch' ? undefined : selectedBranch}
            onOpenPaymentWorkspace={openPaymentWorkspace}
          />
        ) : activeView === 'in-house-blacklisted-accounts' ? (
          <AccountRecordsWorkspace
            view="blacklisted"
            userId={userId}
            ownBranch={isAdmin || selectedBranch === 'All Branch' ? undefined : selectedBranch}
            showAllBranches
            onOpenPaymentWorkspace={openPaymentWorkspace}
          />
        ) : activeView === 'in-house-accounts' ? (
          <InHouseAccountsContent
            userId={userId}
            ownBranch={isAdmin || selectedBranch === 'All Branch' ? undefined : selectedBranch}
            showAllBranches
            onOpenPaymentWorkspace={openPaymentWorkspace}
          />
        ) : activeView === 'finance-accounts' ? (
          <FinanceAccountsContent
            selectedBranch={selectedBranch}
            initialSearch={installmentFilter.search}
            initialEditId={installmentFilter.financeAccountId}
            onReturnToHistory={
              installmentFilter.returnToHistory
                ? () => {
                    setInstallmentFilter({})
                    selectView('cashier-reports')
                    setCashierReportInitialTab('Activity')
                  }
                : undefined
            }
          />
        ) : activeView === 'calendar' ? (
          <CalendarWorkspace cashierName={cashierName} selectedBranch={selectedBranch} />
        ) : (
          <DashboardContent
            selectedBranch={selectedBranch}
            onOpenCashierReports={() => selectView('cashier-reports')}
            onOpenInHouse={() => selectView('in-house-active-accounts')}
            onOpenFinance={() => selectView('finance-accounts')}
            onOpenPaymentWorkspace={(accountId) =>
              openPaymentWorkspace(accountId, 'schedule', 'active')
            }
          />
        )}
        {paymentRoute && (
          <InstallmentPaymentWorkspace
            accountId={paymentRoute.accountId}
            userId={userId}
            initialTab={paymentRoute.initialTab}
            initialPaymentId={paymentRoute.initialPaymentId}
            openRecordPayment={paymentRoute.openRecordPayment}
            backLabel={paymentBackLabel(paymentRoute.origin)}
            onBack={closePaymentWorkspace}
            ownBranch={isAdmin ? undefined : selectedBranch}
          />
        )}
      </SidebarInset>
      {!isAdmin && (
        <InstallmentAttentionAlertDialog
          branch={selectedBranch}
          onSettled={enableReportAttention}
        />
      )}
      <ReportAttentionAlertDialog
        branch={selectedBranch}
        enabled={!isAdmin && reportAttentionBranch === selectedBranch}
        onNext={(reportId) => {
          setAttentionReportId(reportId)
          setActiveView('cashier-reports')
        }}
      />
    </SidebarProvider>
  )
}

function MainApp(): React.JSX.Element {
  const [restoringSession, setRestoringSession] = useState(true)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [showReindeer, setShowReindeer] = useState(false)
  const [logoutError, setLogoutError] = useState<string>()
  const [authenticatedUser, setAuthenticatedUser] = useState<AuthenticatedUser>()
  const [isDark, setIsDark] = useState(() => {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark'
  })
  const [hidePesoSign, setHidePesoSign] = useState(
    () => localStorage.getItem(PESO_SIGN_HIDDEN_STORAGE_KEY) === 'true'
  )
  const [selectedBranch, setSelectedBranch] = useState<LoginBranch>('Lagonoy')
  const [isMaximized, setIsMaximized] = useState(false)
  const [syncFailures, setSyncFailures] = useState<GoogleSyncProgress[]>([])
  const [receivedPaymentReceipts, setReceivedPaymentReceipts] = useState<
    CrossBranchPaymentReceipt[]
  >([])

  useEffect(() => {
    let active = true
    void window.api.auth
      .currentSession()
      .then((user) => {
        if (!active || !user) return
        setSelectedBranch(user.role === 'ADMIN' ? 'All Branch' : user.branch)
        setAuthenticatedUser(user)
        setIsLoggedIn(true)
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setRestoringSession(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const documentElement = document.documentElement
    let timeout: number
    const updateSeason = (): void => {
      const now = new Date()
      documentElement.toggleAttribute('data-december-season', now.getMonth() === 11)
      window.clearTimeout(timeout)
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timeout = window.setTimeout(updateSeason, midnight.getTime() - now.getTime())
      if (restoringSession || !isLoggedIn || now.getMonth() !== 11) {
        setShowReindeer(false)
        return
      }
      if (document.hidden || !document.hasFocus()) return
      const today = now.toDateString()
      try {
        if (localStorage.getItem(REINDEER_DATE_KEY) === today) return
        localStorage.setItem(REINDEER_DATE_KEY, today)
      } catch {
        return
      }
      setShowReindeer(Math.random() < REINDEER_DAILY_CHANCE)
    }
    updateSeason()
    window.addEventListener('focus', updateSeason)
    document.addEventListener('visibilitychange', updateSeason)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('focus', updateSeason)
      document.removeEventListener('visibilitychange', updateSeason)
    }
  }, [restoringSession, isLoggedIn])

  useEffect(
    () =>
      window.api.googleSync.onPaymentReceived((receipt) =>
        setReceivedPaymentReceipts((current) =>
          current.some((item) => item.eventId === receipt.eventId) ? current : [...current, receipt]
        )
      ),
    []
  )

  useEffect(() => {
    const controls = window.windowControls
    if (!controls) return
    const documentElement = document.documentElement
    const syncMaximized = (value: boolean): void => {
      setIsMaximized(value)
      documentElement.classList.toggle('window-maximized', value)
    }

    documentElement.classList.add('custom-window-chrome')
    void controls.isMaximized().then(syncMaximized)
    const unsubscribe = controls.onMaximizedChange(syncMaximized)
    return () => {
      unsubscribe()
      documentElement.classList.remove('custom-window-chrome', 'window-maximized')
    }
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
    localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light')
    loadThemeFonts()
  }, [isDark])

  const toggleTheme = (): void => setIsDark((current) => !current)
  const changePesoSignVisibility = (hidden: boolean): void => {
    setPesoSignHidden(hidden)
    setHidePesoSign(hidden)
  }
  const logout = useCallback(async (): Promise<void> => {
    setLogoutError(undefined)
    try {
      await window.api.auth.logout()
    } catch {
      setLogoutError('Could not sign out or disable automatic sign-in. Try again.')
      return
    }
    window.location.hash = ''
    setAuthenticatedUser(undefined)
    setIsLoggedIn(false)
    setReceivedPaymentReceipts([])
  }, [])

  const toggleMaximize = async (): Promise<void> => {
    const controls = window.windowControls
    if (!controls) return
    await controls.toggleMaximize()
    const value = await controls.isMaximized()
    setIsMaximized(value)
    document.documentElement.classList.toggle('window-maximized', value)
  }

  return (
    <NotificationProvider>
      <div className="app-window-surface relative flex h-full min-h-0 w-full flex-col bg-background text-foreground">
        <ChristmasTextCursor />
        {showReindeer && isLoggedIn && (
          <Dialog
            onOpenChange={(open) => {
              if (!open) setShowReindeer(false)
            }}
          >
            <div className="christmas-reindeer-preview pointer-events-none fixed inset-0 z-40 overflow-hidden">
              {[60, 120, 180, 240, 300, 360].map((lag, index) => (
                <span
                  aria-hidden="true"
                  key={lag}
                  className="christmas-reindeer-snow absolute bottom-5 left-5 text-muted-foreground"
                  style={{
                    animationDelay: `calc(1.25s + ${lag}ms)`,
                    fontSize: `${0.75 - index * 0.065}rem`,
                    filter: `opacity(${0.85 - index * 0.11})`
                  }}
                >
                  {index % 2 === 0 ? '\u2744' : '\u00b7'}
                </span>
              ))}
              <DialogTrigger
                onAnimationEnd={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    ['reindeer-cross', 'christmas-reindeer-rest'].includes(event.animationName)
                  )
                    setShowReindeer(false)
                }}
                aria-label="Catch the reindeer"
                className="christmas-reindeer pointer-events-auto absolute bottom-3 left-3 flex w-fit cursor-pointer flex-col items-center gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground">
                  catch me
                </span>
                <ChristmasReindeer />
              </DialogTrigger>
            </div>
            <DialogContent className="items-center justify-items-center gap-6 pt-12 pb-8 sm:max-w-xs">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] text-muted-foreground motion-reduce:hidden"
              >
                {[8, 67, 34, 88, 19, 55, 77, 42].map((left, index) => (
                  <span
                    key={left}
                    className="christmas-gift-snowflake absolute text-xs"
                    style={{
                      left: `${left}%`,
                      animationDelay: `${250 + index * 160}ms`,
                      animationDuration: `${2.4 + (index % 3) * 0.4}s`
                    }}
                  >
                    {'\u2744'}
                  </span>
                ))}
              </div>
              <div aria-hidden="true" className="relative mt-4 h-14 w-16">
                <div className="absolute inset-x-1 bottom-0 h-10 overflow-hidden rounded-b-md bg-primary">
                  <span className="mx-auto block h-full w-2 bg-primary-foreground" />
                </div>
                <div className="christmas-gift-lid absolute inset-x-0 top-2 h-3 rounded-sm bg-primary ring-1 ring-background">
                  <span className="mx-auto block h-full w-2 bg-primary-foreground" />
                  <span className="absolute bottom-full right-1/2 h-3 w-5 rotate-12 rounded-full border-2 border-primary" />
                  <span className="absolute bottom-full left-1/2 h-3 w-5 -rotate-12 rounded-full border-2 border-primary" />
                </div>
              </div>
              <DialogHeader>
                <DialogTitle className="christmas-gift-greeting">Merry Christmas!</DialogTitle>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        )}
        {logoutError && (
          <p
            role="alert"
            className="absolute inset-x-8 top-10 z-50 rounded-md border border-destructive bg-background p-3 text-sm text-destructive"
          >
            {logoutError}
          </p>
        )}
        <div
          aria-label="Window drag area"
          className="window-drag-region absolute inset-x-0 top-0 z-40 h-8"
          onDoubleClick={() => void toggleMaximize()}
        />
        {window.windowControls ? (
          <div className="window-no-drag absolute top-1 right-1 z-50 flex gap-1 p-1">
            <button
              aria-label="Minimize window"
              className="grid size-6 place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => void window.windowControls?.minimize()}
              type="button"
            >
              <Minus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            </button>
            <button
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
              className="grid size-6 place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => void toggleMaximize()}
              type="button"
            >
              {isMaximized ? (
                <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              ) : (
                <Square aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              )}
            </button>
            <button
              aria-label="Close window"
              className="grid size-6 place-items-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => void window.windowControls?.close()}
              type="button"
            >
              <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          <Toaster theme={isDark ? 'dark' : 'light'} />
          <UpdateNotifications />
          {restoringSession ? (
            <main className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Opening workspace…
            </main>
          ) : isLoggedIn && authenticatedUser ? (
            <ActiveReportProvider user={authenticatedUser}>
              <div className="h-full w-full">
                <Workspace
                  key={hidePesoSign ? 'peso-hidden' : 'peso-visible'}
                  isDark={isDark}
                  onToggleTheme={toggleTheme}
                  hidePesoSign={hidePesoSign}
                  onHidePesoSignChange={changePesoSignVisibility}
                  onLogout={() => void logout()}
                  onBranchChange={(branch) =>
                    void window.api.auth.switchBranch({ branch }).then((user) => {
                      setAuthenticatedUser(user)
                      setSelectedBranch(user.role === 'ADMIN' ? 'All Branch' : user.branch)
                    })
                  }
                  selectedBranch={selectedBranch}
                  isAdmin={authenticatedUser.role === 'ADMIN'}
                  userId={authenticatedUser.id}
                  cashierName={authenticatedUser.displayName}
                  initialSyncFailures={syncFailures}
                />
              </div>
            </ActiveReportProvider>
          ) : (
            <main className="relative flex h-full w-full items-center justify-center bg-background px-6 py-8">
              <div
                className="login-snowfall pointer-events-none absolute inset-0 overflow-hidden"
                aria-hidden="true"
              >
                {Array.from({ length: 18 }, (_, index) => (
                  <Snowflake
                    key={index}
                    className="login-snowflake absolute -top-6"
                    style={{
                      left: `${(index * 37) % 100}%`,
                      width: `${0.5 + (index % 3) * 0.25}rem`,
                      height: `${0.5 + (index % 3) * 0.25}rem`,
                      animationDelay: `${-index * 1.7}s`,
                      animationDuration: `${12 + (index % 5) * 2}s`
                    }}
                  />
                ))}
              </div>
              <LoginForm
                onSuccess={(user, failures) => {
                  setSelectedBranch(user.role === 'ADMIN' ? 'All Branch' : user.branch)
                  setAuthenticatedUser(user)
                  setSyncFailures(failures)
                  setIsLoggedIn(true)
                }}
              />
            </main>
          )}
        </div>
        <CrossBranchPaymentReceivedDialog
          receipt={isLoggedIn ? receivedPaymentReceipts[0] : undefined}
          onDismiss={() => setReceivedPaymentReceipts((current) => current.slice(1))}
        />
      </div>
    </NotificationProvider>
  )
}

export default function App(): React.JSX.Element {
  return window.location.hash === '#desktop-widget' ? <DesktopDashboardWidget /> : <MainApp />
}
