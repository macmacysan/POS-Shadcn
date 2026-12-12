import { ipcMain } from 'electron'
import { startupIpcChannels, startupSettingsSchema } from '../../shared/contracts'
import { toIpcError } from '../database/errors'
import { StartupSettingsService } from '../services/startup-settings-service'

export function registerStartupIpc(service: StartupSettingsService): void {
  ipcMain.handle(startupIpcChannels.get, () => {
    try {
      return service.get()
    } catch (error) {
      const payload = toIpcError(error)
      throw Object.assign(new Error(payload.message), payload)
    }
  })
  ipcMain.handle(startupIpcChannels.set, (_event, input: unknown) => {
    try {
      return service.set(startupSettingsSchema.parse(input))
    } catch (error) {
      const payload = toIpcError(error)
      throw Object.assign(new Error(payload.message), payload)
    }
  })
}
