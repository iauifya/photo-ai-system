import { afterEach, describe, expect, it } from 'vitest'
import { R2ObjectStorage, readR2Config } from '../../server/storage/r2-object-storage'

const r2EnvironmentNames = [
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_UPLOAD_URL_TTL_SECONDS',
  'R2_PHOTO_READ_URL_TTL_SECONDS',
  'R2_EXPORT_READ_URL_TTL_SECONDS'
] as const
const originalEnvironment = Object.fromEntries(r2EnvironmentNames.map((name) => [name, process.env[name]]))

afterEach(() => {
  for (const name of r2EnvironmentNames) {
    const value = originalEnvironment[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

describe('R2 ObjectStorage adapter', () => {
  it('signs one content-type-restricted private upload without contacting R2', async () => {
    process.env.R2_ENDPOINT = 'https://example-account.r2.cloudflarestorage.com'
    process.env.R2_ACCESS_KEY_ID = 'test-access-key'
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key'
    process.env.R2_BUCKET = 'photo-ai-test'
    process.env.R2_UPLOAD_URL_TTL_SECONDS = '900'

    const storage = new R2ObjectStorage(readR2Config())
    const signed = await storage.authorizeUpload({
      objectKey: 'users/internal-user/originals/upload-item.jpg',
      contentType: 'image/jpeg'
    })

    expect(signed.requiredHeaders).toEqual({ 'content-type': 'image/jpeg' })
    expect(new URL(signed.url).searchParams.get('X-Amz-Expires')).toBe('900')
    expect(signed.url).toContain('users/internal-user/originals/upload-item.jpg')
  })
})
