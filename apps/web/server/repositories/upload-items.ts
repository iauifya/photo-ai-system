import type { Pool } from 'pg'
import { ApiContractError } from '../utils/api-contract'
import type { Replacement } from './duplicate-photos'
import type { ImageMetadata } from '../processing/image'

export interface UploadItemForAuthorization {
  objectKey: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
  version: number
}

export async function authorizeUploadItem(
  pool: Pool,
  userId: string,
  batchId: string,
  itemId: string,
  expectedVersion: number
): Promise<UploadItemForAuthorization> {
  const result = await pool.query<{
    object_key: string
    declared_media_type: UploadItemForAuthorization['mediaType']
    status: 'pending' | 'authorized' | 'uploaded' | 'validating' | 'accepted' | 'rejected' | 'failed'
    version: number
  }>(
    `
      SELECT object_key, declared_media_type, status, version
      FROM upload_items
      WHERE id = $1 AND batch_id = $2 AND user_id = $3
    `,
    [itemId, batchId, userId]
  )
  const item = result.rows[0]
  if (!item) throw new ApiContractError(404, { error_code: 'not_found', message: '找不到可授權的上傳項目。', retryable: false })
  if (item.version !== expectedVersion) {
    throw new ApiContractError(409, { error_code: 'conflict', message: '上傳項目已被其他操作更新，請重新取得狀態。', retryable: false })
  }
  if (item.status !== 'pending' && item.status !== 'authorized') {
    throw new ApiContractError(409, { error_code: 'conflict', message: '目前狀態不可取得新的上傳授權。', retryable: false })
  }

  if (item.status === 'pending') {
    const update = await pool.query<{ version: number }>(
      `
        UPDATE upload_items
        SET status = 'authorized'
        WHERE id = $1 AND user_id = $2 AND version = $3 AND status = 'pending'
        RETURNING version
      `,
      [itemId, userId, expectedVersion]
    )
    const updated = update.rows[0]
    if (!updated) throw new ApiContractError(409, { error_code: 'conflict', message: '上傳項目已被其他操作更新，請重新取得狀態。', retryable: false })
    return { objectKey: item.object_key, mediaType: item.declared_media_type, version: updated.version }
  }

  return { objectKey: item.object_key, mediaType: item.declared_media_type, version: item.version }
}

export async function completeUploadItem(
  pool: Pool,
  input: { userId: string; batchId: string; itemId: string; expectedVersion: number; actualBytes: number; actualContentType: string; replacement?: Replacement; verifiedObjectKey?: string; previewObjectKey?: string; metadata?: ImageMetadata }
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Serialize completion for one owner so parallel uploads cannot bypass the duplicate check.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.userId])
    const update = await client.query<{
      original_filename: string
      declared_media_type: UploadItemForAuthorization['mediaType']
      declared_bytes: string
      object_key: string
    }>(
      `UPDATE upload_items SET status = 'uploaded'
       WHERE id = $1 AND batch_id = $2 AND user_id = $3 AND status = 'authorized' AND version = $4
         AND declared_bytes = $5 AND declared_media_type = $6
       RETURNING original_filename, declared_media_type, declared_bytes::text, object_key`,
      [input.itemId, input.batchId, input.userId, input.expectedVersion, input.actualBytes, input.actualContentType]
    )
    const item = update.rows[0]
    if (!item) {
      const completed = await client.query("SELECT 1 FROM upload_items WHERE id=$1 AND user_id=$2 AND status='uploaded'", [input.itemId, input.userId])
      if (completed.rows[0]) { await client.query('COMMIT'); return }
      throw new ApiContractError(409, { error_code: 'conflict', message: '上傳狀態已變更，請重新整理後再試。', retryable: false })
    }
    const photoObjectKey = input.verifiedObjectKey ?? item.object_key

    const existing = await client.query<{ id: string; version: number; analysis_status: string }>(
      `SELECT id, version, analysis_status FROM photos WHERE user_id = $1 AND status = 'active'
       AND lower(btrim(original_filename)) = lower(btrim($2)) FOR UPDATE`,
      [input.userId, item.original_filename]
    )
    const replacement = input.replacement
    if (replacement) {
      const target = existing.rows.find((photo) => photo.id === replacement.photoId)
      if (!target || target.version !== replacement.version) {
        throw new ApiContractError(409, { error_code: 'conflict', message: '原照片已變更，請重新選取檔案並確認覆蓋對象。', retryable: false })
      }
      if (target.analysis_status === 'queued' || target.analysis_status === 'processing') {
        throw new ApiContractError(409, { error_code: 'conflict', message: '原照片正在分析，請完成後再覆蓋。', retryable: false })
      }
      await client.query(
        `UPDATE photos SET upload_item_id = $3, original_filename = $4, original_media_type = $5,
         original_bytes = $6, original_object_key = $7, preview_object_key = $8, captured_at = $9,
         captured_at_local = $10, pixel_width = $11, pixel_height = $12, exif_warning = $13,
         analysis_status = 'not_requested', review_status = 'pending'
         WHERE id = $1 AND user_id = $2`,
        [target.id, input.userId, input.itemId, item.original_filename, item.declared_media_type, item.declared_bytes, photoObjectKey,
          input.previewObjectKey ?? null, input.metadata?.capturedAt ?? null, input.metadata?.capturedAtLocal ?? null,
          input.metadata?.width ?? null, input.metadata?.height ?? null, input.metadata?.warning ?? null]
      )
      // Preserve human decisions; only deactivate generated, unconfirmed data for the old image.
      await client.query("UPDATE photo_tags SET is_active = false WHERE photo_id = $1 AND user_id = $2 AND source = 'ai' AND review_status <> 'confirmed' AND is_active", [target.id, input.userId])
      await client.query("UPDATE locations SET is_active = false WHERE photo_id = $1 AND user_id = $2 AND source <> 'manual' AND is_active", [target.id, input.userId])
      await client.query("UPDATE chapter_recommendations SET status = 'rejected' WHERE photo_id = $1 AND user_id = $2 AND status = 'candidate'", [target.id, input.userId])
    } else {
      if (existing.rows.length) throw new ApiContractError(409, { error_code: 'conflict', message: '已有同檔名照片，請重新選取檔案並決定覆蓋或保留。', retryable: false })
      await client.query(
      `INSERT INTO photos (user_id, upload_item_id, original_filename, original_media_type, original_bytes, original_object_key,
       preview_object_key, captured_at, captured_at_local, pixel_width, pixel_height, exif_warning)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (upload_item_id) DO NOTHING`,
      [input.userId, input.itemId, item.original_filename, item.declared_media_type, item.declared_bytes, photoObjectKey,
        input.previewObjectKey ?? null, input.metadata?.capturedAt ?? null, input.metadata?.capturedAtLocal ?? null,
        input.metadata?.width ?? null, input.metadata?.height ?? null, input.metadata?.warning ?? null]
    )
      const photoIdResult = await client.query<{ id: string }>('SELECT id FROM photos WHERE upload_item_id = $1 AND user_id = $2', [input.itemId, input.userId])
      if (!photoIdResult.rows[0]) throw new Error('completed_photo_missing')
    }
    if (input.metadata?.latitude !== null && input.metadata?.latitude !== undefined && input.metadata.longitude !== null) {
      const photo = await client.query<{ id: string }>('SELECT id FROM photos WHERE upload_item_id=$1 AND user_id=$2', [input.itemId, input.userId])
      if (photo.rows[0]) await client.query(
        `INSERT INTO locations (user_id, photo_id, latitude, longitude, source, display_name)
         VALUES ($1,$2,$3,$4,'exif','地點名稱未解析')
         ON CONFLICT (photo_id) WHERE is_active DO NOTHING`,
        [input.userId, photo.rows[0].id, input.metadata.latitude, input.metadata.longitude]
      )
    }
    await client.query("UPDATE upload_batches SET status = 'processing' WHERE id = $1 AND user_id = $2", [input.batchId, input.userId])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
