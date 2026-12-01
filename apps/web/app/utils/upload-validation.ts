import type { UploadValidationResult } from '~/types/gallery'

export const MAX_FILES_PER_BATCH = 100
export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024

const supportedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

export interface FileSelectionItem {
  name: string
  size: number
  type: string
}

export function validateUploadSelection<T extends FileSelectionItem>(
  files: readonly T[]
): UploadValidationResult<T> {
  if (files.length > MAX_FILES_PER_BATCH) {
    return {
      accepted: [],
      issues: [{ fileName: '這個批次', reason: `一次最多可選取 ${MAX_FILES_PER_BATCH} 張照片。` }]
    }
  }

  return files.reduce<UploadValidationResult<T>>(
    (result, file) => {
      if (!supportedMimeTypes.has(file.type)) {
        result.issues.push({ fileName: file.name, reason: '僅支援 JPEG、PNG 或 WebP。' })
      } else if (file.size > MAX_FILE_SIZE_BYTES) {
        result.issues.push({ fileName: file.name, reason: '單一檔案不可超過 50 MB。' })
      } else if (file.size === 0) {
        result.issues.push({ fileName: file.name, reason: '檔案是空的，請重新選取。' })
      } else {
        result.accepted.push(file)
      }

      return result
    },
    { accepted: [], issues: [] }
  )
}
