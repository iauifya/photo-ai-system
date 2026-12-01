import sharp from 'sharp'
import exifr from 'exifr'

export class ImageValidationError extends Error {}
export interface ImageMetadata {
  width: number; height: number; capturedAt: string | null; capturedAtLocal: string | null
  latitude: number | null; longitude: number | null; warning: string | null
}
export function parseExifDate(value: unknown, offset: unknown) {
  if (typeof value !== 'string' || !/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return { capturedAt: null, capturedAtLocal: null }
  const local = value.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T')
  const date = new Date(`${local}Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 19) !== local) return { capturedAt: null, capturedAtLocal: null }
  const validOffset = typeof offset === 'string' && /^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(offset)
  return { capturedAt: validOffset ? new Date(`${local}${offset}`).toISOString() : null, capturedAtLocal: local }
}
export async function processImage(body: Buffer, filename: string, mime: string) {
  if (!body.length) throw new ImageValidationError('empty_file')
  if (body.length > 52_428_800) throw new ImageValidationError('file_too_large')
  const format = body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff ? 'jpeg'
    : body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'png'
      : body.toString('ascii',0,4) === 'RIFF' && body.toString('ascii',8,12) === 'WEBP' ? 'webp' : null
  if (!format) throw new ImageValidationError('corrupt_or_undecodable')
  if (mime !== `image/${format}`) throw new ImageValidationError('mime_mismatch')
  const extension = filename.split('.').at(-1)?.toLowerCase()
  if (!(format === 'jpeg' ? ['jpg','jpeg'].includes(extension ?? '') : extension === format)) throw new ImageValidationError('extension_mismatch')
  sharp.cache(false)
  sharp.concurrency(1)
  let raw: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
  try { raw = await sharp(body, { limitInputPixels: 64_000_000, failOn: 'warning' }).metadata() }
  catch { throw new ImageValidationError('corrupt_or_undecodable') }
  if (!raw.width || !raw.height || raw.width > 16000 || raw.height > 16000 || raw.width * raw.height > 64_000_000) throw new ImageValidationError('pixel_limit')
  if (raw.format !== format || (raw.pages ?? 1) !== 1) throw new ImageValidationError('unsupported_image')
  let decoded
  try {
    decoded = await sharp(body, { limitInputPixels: 64_000_000, failOn: 'warning' }).timeout({ seconds: 150 }).rotate().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  } catch { throw new ImageValidationError('corrupt_or_undecodable') }
  const { width, height, channels } = decoded.info
  const scale = Math.min(1, 2048 / Math.max(width, height), Math.sqrt(2_500_000 / (width * height)))
  const preview = await sharp(decoded.data, { raw: { width, height, channels } })
    .resize(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)))
    .webp({ quality: 85 }).toBuffer()
  if (preview.length > 8 * 1024 * 1024) throw new ImageValidationError('derivative_too_large')
  const metadata: ImageMetadata = { width, height, capturedAt: null, capturedAtLocal: null, latitude: null, longitude: null, warning: null }
  try {
    const exif = await exifr.parse(body, { pick: ['DateTimeOriginal','OffsetTimeOriginal'], reviveValues: false })
    Object.assign(metadata, parseExifDate(exif?.DateTimeOriginal, exif?.OffsetTimeOriginal))
    const gps = await exifr.gps(body)
    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude) && Math.abs(gps.latitude) <= 90 && Math.abs(gps.longitude) <= 180) {
      metadata.latitude = gps.latitude; metadata.longitude = gps.longitude
    }
  } catch { metadata.warning = 'exif_unreadable' }
  return { preview, metadata }
}
