import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { ObjectStorage, SignedObjectUrl } from './object-storage'

interface R2Config {
  endpoint: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  uploadTtlSeconds: number
  photoReadTtlSeconds: number
  exportReadTtlSeconds: number
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is not configured.`)
  return value
}

function ttlFromEnvironment(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 604_800) {
    throw new Error(`${name} must be an integer between 1 and 604800.`)
  }
  return value
}

export function readR2Config(): R2Config {
  const endpoint = requiredEnvironment('R2_ENDPOINT')
  if (!/^https:\/\//.test(endpoint)) throw new Error('R2_ENDPOINT must use HTTPS.')

  return {
    endpoint,
    accessKeyId: requiredEnvironment('R2_ACCESS_KEY_ID'),
    secretAccessKey: requiredEnvironment('R2_SECRET_ACCESS_KEY'),
    bucket: requiredEnvironment('R2_BUCKET'),
    uploadTtlSeconds: ttlFromEnvironment('R2_UPLOAD_URL_TTL_SECONDS', 900),
    photoReadTtlSeconds: ttlFromEnvironment('R2_PHOTO_READ_URL_TTL_SECONDS', 300),
    exportReadTtlSeconds: ttlFromEnvironment('R2_EXPORT_READ_URL_TTL_SECONDS', 600)
  }
}

function signedResponse(url: string, ttlSeconds: number, requiredHeaders?: Record<string, string>): SignedObjectUrl {
  return {
    url,
    expiresAt: new Date(Date.now() + ttlSeconds * 1_000).toISOString(),
    ...(requiredHeaders ? { requiredHeaders } : {})
  }
}

export class R2ObjectStorage implements ObjectStorage {
  readonly kind = 'r2' as const
  private readonly client: S3Client

  constructor(private readonly config: R2Config) {
    this.client = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey
      }
    })
  }

  async authorizeUpload(input: {
    objectKey: string
    contentType: 'image/jpeg' | 'image/png' | 'image/webp'
    uploadUrl?: string
    expectedVersion?: number
  }): Promise<SignedObjectUrl> {
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey, ContentType: input.contentType }),
      { expiresIn: this.config.uploadTtlSeconds }
    )
    return signedResponse(url, this.config.uploadTtlSeconds, { 'content-type': input.contentType })
  }

  async authorizePhotoRead(input: { objectKey: string }): Promise<SignedObjectUrl> {
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey }), {
      expiresIn: this.config.photoReadTtlSeconds
    })
    return signedResponse(url, this.config.photoReadTtlSeconds)
  }

  async authorizeExportRead(input: { objectKey: string }): Promise<SignedObjectUrl> {
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey }), {
      expiresIn: this.config.exportReadTtlSeconds
    })
    return signedResponse(url, this.config.exportReadTtlSeconds)
  }

  async inspectUploadedObject(input: { objectKey: string }): Promise<{ bytes: number; contentType: string }> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey }))
    if (!result.ContentLength || !result.ContentType) throw new Error('R2 object is missing upload metadata.')
    return { bytes: result.ContentLength, contentType: result.ContentType }
  }

  async deleteObject(input: { objectKey: string }): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey }))
  }

  async readImage(input: { objectKey: string }): Promise<Buffer> {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey }), { abortSignal: AbortSignal.timeout(30_000) })
    if (!response.Body) throw new Error('missing_object')
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      bytes += chunk.length
      if (bytes > 52_428_800) throw new Error('file_too_large')
      chunks.push(Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }

  async writeDerivative(input: { objectKey: string; body: Buffer }): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey, Body: input.body, ContentType: 'image/webp' }), { abortSignal: AbortSignal.timeout(30_000) })
  }
  async writeVerified(input: { objectKey: string; body: Buffer; contentType: 'image/jpeg' | 'image/png' | 'image/webp' }): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.config.bucket, Key: input.objectKey, Body: input.body, ContentType: input.contentType }), { abortSignal: AbortSignal.timeout(30_000) })
  }
}

let defaultR2Storage: R2ObjectStorage | undefined

export function getR2ObjectStorage(): R2ObjectStorage {
  defaultR2Storage ??= new R2ObjectStorage(readR2Config())
  return defaultR2Storage
}
