import type { Readable } from 'node:stream'

export type ObjectContentType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/json' | 'text/csv'

export interface SignedObjectUrl {
  url: string
  expiresAt: string
  requiredHeaders?: Record<string, string>
}

export interface ObjectStorage {
  readonly kind: 'local' | 'r2'
  authorizeUpload(input: {
    objectKey: string
    contentType: Extract<ObjectContentType, `image/${string}`>
    uploadUrl?: string
    expectedVersion?: number
  }): Promise<SignedObjectUrl>
  authorizePhotoRead(input: { objectKey: string }): Promise<SignedObjectUrl>
  authorizeExportRead(input: { objectKey: string }): Promise<SignedObjectUrl>
  inspectUploadedObject(input: { objectKey: string }): Promise<{ bytes: number; contentType: string }>
  deleteObject(input: { objectKey: string }): Promise<void>
  readImage(input: { objectKey: string }): Promise<Buffer>
  writeDerivative(input: { objectKey: string; body: Buffer }): Promise<void>
  writeVerified(input: { objectKey: string; body: Buffer; contentType: Extract<ObjectContentType, `image/${string}`> }): Promise<void>
}

export interface LocalDiskStorage extends ObjectStorage {
  readonly kind: 'local'
  verifyUploadAuthorization(input: { objectKey: string; contentType: string; expiresAt: string; token: string }): boolean
  verifyReadAuthorization(input: { objectKey: string; scope: 'photo' | 'export'; expiresAt: string; token: string }): boolean
  writeUploadedObject(input: { objectKey: string; contentType: string; body: Buffer }): Promise<void>
  openObject(input: { objectKey: string }): Promise<{ stream: Readable; bytes: number; contentType: string }>
}

const extensionByMediaType: Record<Extract<ObjectContentType, `image/${string}`>, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
}

/** Uses internal IDs only; untrusted filenames never become part of an R2 object key. */
export function newOriginalObjectKey(userId: string, uploadItemId: string, mediaType: Extract<ObjectContentType, `image/${string}`>): string {
  const extension = extensionByMediaType[mediaType]
  return `users/${userId}/originals/${uploadItemId}.${extension}`
}
