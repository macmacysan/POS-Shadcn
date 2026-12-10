import { z } from '../zod'
import type { InstallmentListResult } from './installments'
import { paymentMethodNameSchema } from './catalog-options'

export const googleSyncBranchValues = ['Goa', 'Tinambac', 'Tigaon', 'Lagonoy'] as const
export const googleSyncRequestSchema = z.object({ branch: z.enum(googleSyncBranchValues) })
export const googleSyncResponseSchema = z.object({
  branch: z.enum(googleSyncBranchValues),
  imported: z.number().int().nonnegative(),
  duplicates: z.number().int().nonnegative(),
  conflicts: z.number().int().nonnegative(),
  invalid: z.number().int().nonnegative(),
  missingTabs: z.array(z.string())
})
export const googleSyncProgressPhaseValues = [
  'downloading',
  'validating',
  'uploading',
  'uploaded',
  'retrying',
  'importing',
  'completed',
  'failed'
] as const
export const googleSyncProgressSchema = z.object({
  branch: z.enum(googleSyncBranchValues),
  sheet: z.string().min(1).max(31),
  phase: z.enum(googleSyncProgressPhaseValues),
  completed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  rowCount: z.number().int().nonnegative().optional(),
  message: z.string().min(1).max(300).optional()
})
export type GoogleSyncBranch = z.infer<typeof googleSyncRequestSchema>['branch']
export type GoogleSyncResponse = z.infer<typeof googleSyncResponseSchema>
export type GoogleSyncProgress = z.infer<typeof googleSyncProgressSchema>
export const crossBranchPaymentReceiptSchema = z.object({
  eventId: z.string().min(1).max(100),
  ownerBranch: z.enum(googleSyncBranchValues),
  collectingBranch: z.enum(googleSyncBranchValues),
  accountId: z.string().min(1).max(100),
  accountName: z.string().max(200),
  contractId: z.string().min(1).max(100),
  contractNumber: z.string().max(100),
  scheduleNumber: z.number().int().positive().optional(),
  scheduledDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountCentavos: z.number().int().positive(),
  penaltyCentavos: z.number().int().nonnegative(),
  paymentMethod: paymentMethodNameSchema,
  referenceNumber: z.string().max(100).optional(),
  remarks: z.string().max(1000).optional(),
  cashierName: z.string().max(200).optional(),
  state: z.enum(['APPLIED', 'REVIEW']),
  message: z.string().max(300).optional()
})
export type CrossBranchPaymentReceipt = z.infer<typeof crossBranchPaymentReceiptSchema>
export type BranchSnapshotStatus = {
  branch: GoogleSyncBranch
  state: 'current' | 'stale' | 'unavailable'
  lastSuccessfulRefresh: string | null
}

export const googleSyncIpcChannels = {
  status: 'google-sync:status',
  refreshAll: 'google-sync:refresh-all',
  sync: 'google-sync:branch',
  progress: 'google-sync:progress',
  paymentReceived: 'google-sync:payment-received',
  records: 'google-sync:records',
  blacklisted: 'google-sync:blacklisted'
} as const
export type GoogleSyncApi = {
  googleSync: {
    status(): Promise<BranchSnapshotStatus[]>
    refreshAll(): Promise<BranchSnapshotStatus[]>
    sync(request: { branch: GoogleSyncBranch }): Promise<GoogleSyncResponse>
    onProgress(listener: (progress: GoogleSyncProgress) => void): () => void
    onPaymentReceived(listener: (receipt: CrossBranchPaymentReceipt) => void): () => void
    records(): Promise<InstallmentListResult>
    blacklisted(): Promise<InstallmentListResult>
  }
}

const publishCellSchema = z.union([z.string().max(20_000), z.number().finite(), z.null()])
const publishRowSchema = z.record(z.string().max(100), publishCellSchema)
const publishTabSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9 _-]{1,31}$/),
  rows: z.array(publishRowSchema).max(10_000)
})
export const googlePublishRequestSchema = z.object({
  branch: z.enum(googleSyncBranchValues),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tabs: z.array(publishTabSchema).min(1).max(12)
})
export const googlePublishResponseSchema = z.object({
  branch: z.enum(googleSyncBranchValues),
  businessDate: z.string(),
  updatedRows: z.number().int().nonnegative(),
  appendedRows: z.number().int().nonnegative()
})
export type GooglePublishRequest = z.infer<typeof googlePublishRequestSchema>
export type GooglePublishResponse = z.infer<typeof googlePublishResponseSchema>
export const googlePublishIpcChannels = { publish: 'google-sync:publish' } as const
