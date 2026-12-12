import * as React from 'react'

import type { StartupSettings } from '@/../../shared/contracts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useNotifications } from '@/hooks/use-notifications'

export function AdminStartupSettings(): React.JSX.Element {
  const [saved, setSaved] = React.useState<StartupSettings>()
  const [draft, setDraft] = React.useState<StartupSettings>()
  const [username, setUsername] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const { notify } = useNotifications()

  const messageFrom = (cause: unknown): string => {
    if (cause instanceof Error && cause.message) return cause.message
    if (cause && typeof cause === 'object' && 'message' in cause) {
      const message = cause.message
      if (typeof message === 'string' && message) return message
    }
    return 'Startup settings could not be saved.'
  }

  React.useEffect(() => {
    void window.api.startup
      .get()
      .then((settings) => {
        setSaved(settings)
        setDraft(settings)
      })
      .catch(() => setError('Windows startup settings could not be loaded.'))
  }, [])

  const needsCredentials = Boolean(draft?.autoLogin && !saved?.autoLogin)
  const changed = Boolean(
    draft &&
    saved &&
    (draft.launchAtLogin !== saved.launchAtLogin ||
      draft.autoLogin !== saved.autoLogin ||
      draft.showDashboard !== saved.showDashboard)
  )

  const save = async (): Promise<void> => {
    if (!draft || saving) return
    if (needsCredentials && (!username.trim() || !password)) {
      setError('Enter your administrator username and password to enable automatic sign-in.')
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      const result = await window.api.startup.set({
        launchAtLogin: draft.launchAtLogin,
        autoLogin: draft.autoLogin,
        showDashboard: draft.showDashboard,
        credentials: needsCredentials ? { username, password } : undefined
      })
      setSaved(result)
      setDraft(result)
      setUsername('')
      setPassword('')
      notify({ type: 'success', title: 'Windows startup settings saved.' })
    } catch (cause) {
      setError(messageFrom(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="max-w-xl space-y-4">
      <div>
        <h3 className="text-sm font-medium">Windows startup</h3>
        <p className="text-sm text-muted-foreground">
          Choose what happens when you sign in to Windows on this computer.
        </p>
      </div>
      {!draft ? (
        <p className="text-sm text-muted-foreground">{error ?? 'Loading startup settings…'}</p>
      ) : (
        <FieldGroup>
          <Field orientation="horizontal" className="rounded-md border p-3">
            <Checkbox
              id="startup-launch"
              checked={draft.launchAtLogin}
              disabled={!draft.supported || saving}
              onCheckedChange={(checked) => {
                const enabled = checked === true
                setDraft({
                  ...draft,
                  launchAtLogin: enabled,
                  autoLogin: enabled && draft.autoLogin,
                  showDashboard: enabled && draft.showDashboard
                })
              }}
              aria-label="Launch at Windows sign-in"
            />
            <FieldContent>
              <FieldLabel htmlFor="startup-launch">Launch at Windows sign-in</FieldLabel>
              <FieldDescription>
                Open Cashiers Report when this Windows account starts.
              </FieldDescription>
            </FieldContent>
          </Field>
          <Field orientation="horizontal" className="rounded-md border p-3">
            <Checkbox
              id="startup-auto-login"
              checked={draft.autoLogin}
              disabled={!draft.supported || !draft.launchAtLogin || saving}
              onCheckedChange={(checked) => {
                const enabled = checked === true
                setDraft({
                  ...draft,
                  autoLogin: enabled,
                  showDashboard: enabled && draft.showDashboard
                })
              }}
              aria-label="Sign in automatically"
            />
            <FieldContent>
              <FieldLabel htmlFor="startup-auto-login">Sign in automatically</FieldLabel>
              <FieldDescription>
                Encrypts this admin account's credentials for the Windows user. Anyone signed in to
                this Windows account can open the dashboard. Signing out disables automatic sign-in.
              </FieldDescription>
            </FieldContent>
          </Field>
          {needsCredentials && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="startup-username">Admin username</FieldLabel>
                <Input
                  id="startup-username"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={saving}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="startup-password">Admin password</FieldLabel>
                <Input
                  id="startup-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={saving}
                />
              </Field>
            </div>
          )}
          <Field orientation="horizontal" className="rounded-md border p-3">
            <Checkbox
              id="startup-show-dashboard"
              checked={draft.showDashboard}
              disabled={!draft.supported || !draft.autoLogin || saving}
              onCheckedChange={(checked) => setDraft({ ...draft, showDashboard: checked === true })}
              aria-label="Show dashboard at Windows startup"
            />
            <FieldContent>
              <FieldLabel htmlFor="startup-show-dashboard">
                Show dashboard at Windows startup
              </FieldLabel>
              <FieldDescription>
                Open the desktop dashboard widget and keep the full workspace in the tray.
              </FieldDescription>
            </FieldContent>
          </Field>
          {!draft.supported && (
            <p className="text-xs text-muted-foreground">Available on Windows.</p>
          )}
          {error && <FieldError role="status">{error}</FieldError>}
          <div>
            <Button
              type="button"
              size="sm"
              onClick={() => void save()}
              disabled={!changed || saving || !draft.supported}
            >
              {saving ? 'Saving…' : 'Save startup settings'}
            </Button>
          </div>
        </FieldGroup>
      )}
    </section>
  )
}
