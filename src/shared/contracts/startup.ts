import { z } from '../zod'
import { loginRequestSchema } from './auth'

export const startupSettingsSchema = z.object({
  launchAtLogin: z.boolean(),
  autoLogin: z.boolean(),
  showDashboard: z.boolean(),
  credentials: loginRequestSchema.optional()
})

export type StartupSettings = {
  supported: boolean
  launchAtLogin: boolean
  autoLogin: boolean
  showDashboard: boolean
}

export const startupIpcChannels = {
  get: 'startup:get',
  set: 'startup:set'
} as const

export type StartupApi = {
  startup: {
    get(): Promise<StartupSettings>
    set(request: z.infer<typeof startupSettingsSchema>): Promise<StartupSettings>
  }
}
