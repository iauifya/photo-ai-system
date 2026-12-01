import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { processImage, parseExifDate } from '../../server/processing/image'
import { decode } from '../../worker/decode'

describe('authoritative image validation', () => {
  it('decodes a valid image and emits a bounded metadata-free WebP', async () => {
    const image = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#224466' } }).jpeg().toBuffer()
    const result = await processImage(image, 'sample.JPG', 'image/jpeg')
    expect(result.metadata).toMatchObject({ width: 120, height: 80, latitude: null, longitude: null })
    const preview = await sharp(result.preview).metadata()
    expect(preview).toMatchObject({ format: 'webp', width: 120, height: 80 })
    expect(preview.exif).toBeUndefined()
  })

  it('rejects malformed, mismatched or truncated input', async () => {
    const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).jpeg().toBuffer()
    await expect(processImage(Buffer.alloc(0), 'x.jpg', 'image/jpeg')).rejects.toThrow('empty_file')
    await expect(processImage(image, 'x.jpg', 'image/png')).rejects.toThrow('mime_mismatch')
    await expect(processImage(image, 'x.png', 'image/jpeg')).rejects.toThrow('extension_mismatch')
    await expect(processImage(image.subarray(0, 20), 'x.jpg', 'image/jpeg')).rejects.toThrow('corrupt_or_undecodable')
  })

  it('keeps EXIF local time without inventing a timezone', () => {
    expect(parseExifDate('2025:11:16 09:30:00', undefined)).toEqual({ capturedAt: null, capturedAtLocal: '2025-11-16T09:30:00' })
    expect(parseExifDate('2025:11:16 09:30:00', '+08:00')).toEqual({ capturedAt: '2025-11-16T01:30:00.000Z', capturedAtLocal: '2025-11-16T09:30:00' })
    expect(parseExifDate('2025:02:30 09:30:00', '+08:00')).toEqual({ capturedAt: null, capturedAtLocal: null })
  })

  it('waits for a large preview to cross the child process channel', async () => {
    const pixels = Buffer.alloc(1024 * 1024 * 3)
    let seed = 123456789
    for (let index = 0; index < pixels.length; index++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
      pixels[index] = seed & 255
    }
    const image = await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 3 } }).jpeg({ quality: 90 }).toBuffer()
    const result = await decode(image, 'large.jpg', 'image/jpeg')
    expect(result.preview.length).toBeGreaterThan(64 * 1024)
    expect(result.metadata).toMatchObject({ width: 1024, height: 1024 })
  }, 20_000)
})
