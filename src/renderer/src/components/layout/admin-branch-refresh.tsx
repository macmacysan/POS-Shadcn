import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { BranchSnapshotStatus } from '@/../../shared/contracts'

export function AdminBranchRefresh({
  onRefreshed
}: {
  onRefreshed: () => void
}): React.JSX.Element {
  const [branches, setBranches] = useState<BranchSnapshotStatus[]>([])
  const [progress, setProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  useEffect(() => {
    void window.api.googleSync
      .status()
      .then(setBranches)
      .catch(() => setError('Branch freshness could not be loaded. Retry refresh.'))
    return window.api.googleSync.onProgress((event) =>
      setProgress(`${event.branch}: ${event.phase}`)
    )
  }, [])
  const refresh = async (): Promise<void> => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      setBranches(await window.api.googleSync.refreshAll())
      onRefreshed()
    } catch {
      setError('Refresh failed. Retry to check all branches.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <section
      className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
      aria-label="Branch synchronization"
      aria-busy={busy}
    >
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void refresh()}>
        {busy ? 'Refreshing branches-' : 'Refresh all branches'}
      </Button>
      <div className="text-xs text-muted-foreground" role="status">
        {busy
          ? progress
          : branches
              .map(
                (branch) =>
                  `${branch.branch}: ${branch.state}${branch.lastSuccessfulRefresh ? ` - ${new Date(branch.lastSuccessfulRefresh).toLocaleString()}` : ' - never refreshed'}`
              )
              .join(' | ')}
        {error && <span className="text-destructive">{error}</span>}
      </div>
    </section>
  )
}
