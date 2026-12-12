import { ElectronAPI } from '@electron-toolkit/preload'
import type {
  AuthApi,
  StartupApi,
  CatalogOptionsApi,
  DashboardApi,
  DailyReportsApi,
  ExpensesApi,
  EntryHistoryApi,
  FinanceAccountsApi,
  GeocodingApi,
  InstallmentsApi,
  InstallmentRulesApi,
  PdfExportApi,
  ProductCatalogApi,
  GoogleSyncApi,
  BackupsApi,
  UserProfilesApi,
  UpdaterApi,
  WindowControlsApi
} from '../shared/contracts'

declare global {
  interface Window {
    electron: ElectronAPI
    api: ExpensesApi &
      EntryHistoryApi &
      InstallmentsApi &
      InstallmentRulesApi &
      FinanceAccountsApi &
      AuthApi &
      StartupApi &
      CatalogOptionsApi &
      DashboardApi &
      DailyReportsApi &
      GeocodingApi &
      PdfExportApi &
      ProductCatalogApi &
      GoogleSyncApi &
      BackupsApi &
      UserProfilesApi &
      UpdaterApi
    windowControls?: WindowControlsApi
  }
}
