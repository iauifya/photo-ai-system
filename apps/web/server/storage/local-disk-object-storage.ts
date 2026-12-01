import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { LocalDiskStorage, SignedObjectUrl } from './object-storage'

const maxUploadBytes = 50 * 1024 * 1024
const uploadTtlSeconds = 15 * 60
const readTtlSeconds = 5 * 60

type ImageContentType = 'image/jpeg' | 'image/png' | 'image/webp'

export class LocalObjectValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalObjectValidationError'
  }
}

function isImageContentType(value: string): value is ImageContentType {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp'
}

function contentTypeFromObjectKey(objectKey: string): ImageContentType | 'application/json' | 'text/csv' {
  const extension = objectKey.slice(objectKey.lastIndexOf('.') + 1).toLowerCase()
  if (extension === 'jpg') return 'image/jpeg'
  if (extension === 'png') return 'image/png'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'json') return 'application/json'
  if (extension === 'csv') return 'text/csv'
  throw new Error('Local object has an unsupported file extension.')
}

function hasImageSignature(body: Buffer, contentType: ImageContentType): boolean {
  if (contentType === 'image/jpeg') return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff
  if (contentType === 'image/png') return body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return body.length >= 12 && body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP'
}

function response(url: string, expiresAt: Date, requiredHeaders?: Record<string, string>): SignedObjectUrl {
  return {
    url,
    expiresAt: expiresAt.toISOString(),
    ...(requiredHeaders ? { requiredHeaders } : {})
  }
}

export class LocalDiskObjectStorage implements LocalDiskStorage {
  readonly kind = 'local' as const
  private readonly rootDirectory: string
  private readonly authorizationSecret = randomBytes(32)

  constructor(rootDirectory = process.env.LOCAL_STORAGE_DIR?.trim() || '.data/uploads') {
    this.rootDirectory = resolve(process.cwd(), rootDirectory)
  }

  async authorizeUpload(input: {
    objectKey: string
    contentType: ImageContentType
    uploadUrl?: string
    expectedVersion?: number
  }): Promise<SignedObjectUrl> {
    if (!input.uploadUrl?.startsWith('/api/') || input.uploadUrl.startsWith('//')) {
      throw new Error('A same-origin local upload route is required.')
    }
    if (!Number.isInteger(input.expectedVersion) || !input.expectedVersion) {
      throw new Error('An upload item version is required for local storage.')
    }

    const expiresAtSeconds = Math.floor(Date.now() / 1_000) + uploadTtlSeconds
    const token = this.createToken('upload', input.objectKey, input.contentType, expiresAtSeconds)
    const query = new URLSearchParams({ expires_at: String(expiresAtSeconds), token })
    return response(`${input.uploadUrl}?${query.toString()}`, new Date(expiresAtSeconds * 1_000), {
      'content-type': input.contentType,
      'x-photo-upload-version': String(input.expectedVersion)
    })
  }

  async authorizePhotoRead(input: { objectKey: string }): Promise<SignedObjectUrl> {
    return this.authorizeRead(input.objectKey, 'photo')
  }

  async authorizeExportRead(input: { objectKey: string }): Promise<SignedObjectUrl> {
    return this.authorizeRead(input.objectKey, 'export')
  }

  verifyUploadAuthorization(input: { objectKey: string; contentType: string; expiresAt: string; token: string }): boolean {
    if (!isImageContentType(input.contentType) || !this.isValidExpiry(input.expiresAt)) return false
    return this.matchesToken(input.token, this.createToken('upload', input.objectKey, input.contentType, Number(input.expiresAt)))
  }

  verifyReadAuthorization(input: { objectKey: string; scope: 'photo' | 'export'; expiresAt: string; token: string }): boolean {
    if (!this.isValidExpiry(input.expiresAt)) return false
    return this.matchesToken(input.token, this.createToken(`read:${input.scope}`, input.objectKey, '', Number(input.expiresAt)))
  }

  async writeUploadedObject(input: { objectKey: string; contentType: string; body: Buffer }): Promise<void> {
    if (!isImageContentType(input.contentType) || !hasImageSignature(input.body, input.contentType)) {
      throw new LocalObjectValidationError('照片內容與 JPEG、PNG 或 WebP 格式不符。')
    }
    if (input.body.length < 1 || input.body.length > maxUploadBytes) {
      throw new LocalObjectValidationError('照片不可超過 50 MB。')
    }

    const objectPath = this.resolveObjectPath(input.objectKey)
    await mkdir(dirname(objectPath), { recursive: true, mode: 0o700 })
    await writeFile(objectPath, input.body, { mode: 0o600 })
  }

  async inspectUploadedObject(input: { objectKey: string }): Promise<{ bytes: number; contentType: string }> {
    const [fileInfo, body] = await Promise.all([
      stat(this.resolveObjectPath(input.objectKey)),
      readFile(this.resolveObjectPath(input.objectKey))
    ])
    const contentType = contentTypeFromObjectKey(input.objectKey)
    if (!isImageContentType(contentType) || !hasImageSignature(body, contentType)) {
      throw new Error('Stored local object failed image signature validation.')
    }
    return { bytes: fileInfo.size, contentType }
  }

  async openObject(input: { objectKey: string }): Promise<{ stream: Readable; bytes: number; contentType: string }> {
    const objectPath = this.resolveObjectPath(input.objectKey)
    const fileInfo = await stat(objectPath)
    return {
      stream: createReadStream(objectPath),
      bytes: fileInfo.size,
      contentType: contentTypeFromObjectKey(input.objectKey)
    }
  }

  async deleteObject(input: { objectKey: string }): Promise<void> {
    await rm(this.resolveObjectPath(input.objectKey), { force: true })
  }

  async readImage(input: { objectKey: string }): Promise<Buffer> {
    const path = this.resolveObjectPath(input.objectKey)
    if ((await stat(path)).size > maxUploadBytes) throw new LocalObjectValidationError('file_too_large')
    return readFile(path)
  }

  async writeDerivative(input: { objectKey: string; body: Buffer }): Promise<void> {
    await this.writeUploadedObject({ ...input, contentType: 'image/webp' })
  }

  async writeVerified(input: { objectKey: string; body: Buffer; contentType: ImageContentType }): Promise<void> {
    await this.writeUploadedObject(input)
  }

  private async authorizeRead(objectKey: string, scope: 'photo' | 'export'): Promise<SignedObjectUrl> {
    const expiresAtSeconds = Math.floor(Date.now() / 1_000) + readTtlSeconds
    const token = this.createToken(`read:${scope}`, objectKey, '', expiresAtSeconds)
    const query = new URLSearchParams({ key: objectKey, scope, expires_at: String(expiresAtSeconds), token })
    return response(`/api/v1/storage/objects?${query.toString()}`, new Date(expiresAtSeconds * 1_000))
  }

  private createToken(scope: string, objectKey: string, contentType: string, expiresAtSeconds: number): string {
    return createHmac('sha256', this.authorizationSecret)
      .update(`${scope}\0${objectKey}\0${contentType}\0${expiresAtSeconds}`)
      .digest('base64url')
  }

  private matchesToken(suppliedToken: string, expectedToken: string): boolean {
    const supplied = Buffer.from(suppliedToken)
    const expected = Buffer.from(expectedToken)
    return supplied.length === expected.length && timingSafeEqual(supplied, expected)
  }

  private isValidExpiry(value: string): boolean {
    const expiresAtSeconds = Number(value)
    return Number.isSafeInteger(expiresAtSeconds)
      && expiresAtSeconds > Math.floor(Date.now() / 1_000)
      && expiresAtSeconds <= Math.floor(Date.now() / 1_000) + uploadTtlSeconds
  }

  private resolveObjectPath(objectKey: string): string {
    if (!objectKey || objectKey.includes('\\') || objectKey.includes('\0') || objectKey.startsWith('/')) {
      throw new Error('Invalid local object key.')
    }
    const segments = objectKey.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('Invalid local object key.')

    const objectPath = resolve(this.rootDirectory, ...segments)
    const relativePath = relative(this.rootDirectory, objectPath)
    if (!relativePath || relativePath.startsWith(`..${sep}`) || relativePath === '..' || isAbsolute(relativePath)) {
      throw new Error('Local object key is outside the storage directory.')
    }
    return objectPath
  }
}
