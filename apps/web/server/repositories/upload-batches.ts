import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { ApiContractError, validationError } from '../utils/api-contract'
import { newOriginalObjectKey, type ObjectContentType } from '../storage/object-storage'

const acceptedMediaTypes = new Set<Extract<ObjectContentType, `image/${string}`>>(['image/jpeg', 'image/png', 'image/webp'])

export interface UploadItemDeclaration {
  clientItemId: string
  originalFilename: string
  mediaType: Extract<ObjectContentType, `image/${string}`>
  bytes: number
}

export interface CreateUploadBatchInput {
  items: UploadItemDeclaration[]
}

export interface CreatedUploadBatch {
  id: string
  status: 'draft'
  declaredItemCount: number
  declaredTotalBytes: number
  items: Array<UploadItemDeclaration & { id: string; objectKey: string; version: number }>
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

export function requestHash(input: unknown): string {
  return createHash('sha256').update(stableStringify(input)).digest('hex')
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError('請求內容必須是 JSON 物件。')
  return value as Record<string, unknown>
}

export function parseCreateUploadBatchInput(value: unknown): CreateUploadBatchInput {
  const body = readRecord(value)
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) {
    throw validationError('items 必須包含 1 到 100 個檔案。')
  }

  const clientItemIds = new Set<string>()
  const items = body.items.map((rawItem) => {
    const item = readRecord(rawItem)
    const clientItemId = item.client_item_id
    const originalFilename = item.original_filename
    const mediaType = item.media_type
    const bytes = item.bytes

    if (typeof clientItemId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(clientItemId) || clientItemIds.has(clientItemId)) {
      throw validationError('每個 client_item_id 必須唯一且格式正確。')
    }
    clientItemIds.add(clientItemId)
    if (typeof originalFilename !== 'string' || !originalFilename.trim() || originalFilename.length > 512) {
      throw validationError('original_filename 必須介於 1 到 512 個字元。')
    }
    if (typeof mediaType !== 'string' || !acceptedMediaTypes.has(mediaType as Extract<ObjectContentType, `image/${string}`>)) {
      throw validationError('media_type 僅接受 JPEG、PNG 或 WebP。')
    }
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1 || bytes > 52_428_800) {
      throw validationError('每個檔案的 bytes 必須介於 1 byte 與 50 MB。')
    }

    return {
      clientItemId,
      originalFilename: originalFilename.trim(),
      mediaType: mediaType as Extract<ObjectContentType, `image/${string}`>,
      bytes
    }
  })

  const totalBytes = items.reduce((total, item) => total + item.bytes, 0)
  if (totalBytes > 2_147_483_648) throw validationError('此批次總大小不可超過 2 GB。')
  return { items }
}

export async function createUploadBatch(
  pool: Pool,
  userId: string,
  idempotencyKey: string,
  input: CreateUploadBatchInput
): Promise<CreatedUploadBatch> {
  const client = await pool.connect()
  const hash = requestHash(input)

  try {
    await client.query('BEGIN')
    const existing = await client.query<{ request_hash: string; status: string; response_body: CreatedUploadBatch | null }>(
      `
        SELECT request_hash, status, response_body
        FROM idempotency_records
        WHERE user_id = $1 AND operation = 'create_upload_batch' AND idempotency_key = $2
        FOR UPDATE
      `,
      [userId, idempotencyKey]
    )
    const record = existing.rows[0]
    if (record) {
      if (record.request_hash !== hash) {
        throw new ApiContractError(409, { error_code: 'conflict', message: '此 Idempotency-Key 已用於不同內容。', retryable: false })
      }
      if (record.status === 'completed' && record.response_body) {
        await client.query('COMMIT')
        return record.response_body
      }
      throw new ApiContractError(409, { error_code: 'conflict', message: '相同命令仍在處理中，請稍後重試。', retryable: true })
    }

    await client.query(
      `
        INSERT INTO idempotency_records (user_id, operation, idempotency_key, request_hash, expires_at)
        VALUES ($1, 'create_upload_batch', $2, $3, now() + interval '24 hours')
      `,
      [userId, idempotencyKey, hash]
    )

    const declaredTotalBytes = input.items.reduce((total, item) => total + item.bytes, 0)
    const batchResult = await client.query<{ id: string }>(
      `
        INSERT INTO upload_batches (user_id, declared_item_count, declared_total_bytes)
        VALUES ($1, $2, $3)
        RETURNING id
      `,
      [userId, input.items.length, declaredTotalBytes]
    )
    const batchId = batchResult.rows[0]?.id
    if (!batchId) throw new Error('Upload batch was not created.')

    const items: CreatedUploadBatch['items'] = []
    for (const item of input.items) {
      const itemIdResult = await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')
      const itemId = itemIdResult.rows[0]?.id
      if (!itemId) throw new Error('Upload item ID was not created.')
      const objectKey = newOriginalObjectKey(userId, itemId, item.mediaType)
      await client.query(
        `
          INSERT INTO upload_items (
            id, user_id, batch_id, client_item_id, original_filename,
            declared_media_type, declared_bytes, object_key
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [itemId, userId, batchId, item.clientItemId, item.originalFilename, item.mediaType, item.bytes, objectKey]
      )
      items.push({ ...item, id: itemId, objectKey, version: 1 })
    }

    const response: CreatedUploadBatch = {
      id: batchId,
      status: 'draft',
      declaredItemCount: input.items.length,
      declaredTotalBytes,
      items
    }
    await client.query(
      `
        UPDATE idempotency_records
        SET status = 'completed', resource_id = $3, response_status = 201, response_body = $4::jsonb
        WHERE user_id = $1 AND operation = 'create_upload_batch' AND idempotency_key = $2
      `,
      [userId, idempotencyKey, batchId, JSON.stringify(response)]
    )
    await client.query('COMMIT')
    return response
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
