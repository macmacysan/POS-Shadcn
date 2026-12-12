import { z } from '../zod'

export const appWorkspaceValues = [
  'dashboard',
  'cashier-reports',
  'in-house-accounts',
  'finance-accounts'
] as const
export const appWorkspaceSchema = z.enum(appWorkspaceValues)
export type AppWorkspace = z.infer<typeof appWorkspaceSchema>

export const windowIpcChannels = {
  minimize: 'window:minimize',
  toggleMaximize: 'window:toggle-maximize',
  close: 'window:close',
  isMaximized: 'window:is-maximized',
  showSystemMenu: 'window:show-system-menu',
  maximizedChanged: 'window:maximized-changed',
  openWorkspace: 'window:open-workspace',
  workspaceRequested: 'window:workspace-requested'
} as const

export type WindowControlsApi = {
  minimize: () => Promise<void>
  toggleMaximize: () => Promise<void>
  close: () => Promise<void>
  isMaximized: () => Promise<boolean>
  showSystemMenu: () => Promise<void>
  openWorkspace: (workspace: AppWorkspace) => Promise<void>
  onWorkspaceRequested: (listener: (workspace: AppWorkspace) => void) => () => void
  onMaximizedChange: (listener: (isMaximized: boolean) => void) => () => void
}
