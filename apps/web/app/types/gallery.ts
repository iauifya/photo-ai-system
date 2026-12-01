export type AnalysisStatus = 'stored' | 'analyzing' | 'pending' | 'confirmed' | 'rejected' | 'partial' | 'failed'

export type TagCategory = '場景' | '主體' | '色調' | '情緒' | '構圖' | '風格'

export interface PhotoTag {
  id: string
  version: number
  reviewStatus: 'candidate' | 'confirmed' | 'rejected'
  category: TagCategory
  label: string
  confidence: number | null
  isMock: boolean
}

export interface GalleryPhoto {
  id: string
  fileName: string
  capturedAt: string
  status: AnalysisStatus
  tags: readonly PhotoTag[]
  cover: 'harbor' | 'forest' | 'studio' | 'market' | 'upload'
  previewUrl?: string
  hasGps?: boolean
}

export interface UploadValidationIssue {
  fileName: string
  reason: string
}

export interface UploadValidationResult<T> {
  accepted: T[]
  issues: UploadValidationIssue[]
}
