import type { Pool } from 'pg'
import { validationError } from '../utils/api-contract'

export function parseDuplicateFilename(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 512) throw validationError('檔名必須介於 1 到 512 個字元。')
  return value.trim()
}

export async function findDuplicatePhotos(pool: Pool, userId: string, filename: string) {
  const result = await pool.query<{ id: string; version: number; original_filename: string; original_bytes: string; created_at: Date }>(
    `SELECT id, version, original_filename, original_bytes::text, created_at FROM photos
     WHERE user_id = $1 AND status = 'active' AND lower(btrim(original_filename)) = lower(btrim($2))
     ORDER BY created_at DESC, id DESC`, [userId, filename]
  )
  return result.rows.map((row) => ({ id: row.id, version: row.version, filename: row.original_filename, bytes: Number(row.original_bytes), createdAt: row.created_at }))
}

export interface Replacement { photoId: string; version: number }
export function parseReplacement(value: unknown): Replacement | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object') throw validationError('覆蓋選擇格式無效。')
  const input = value as Record<string, unknown>
  if (typeof input.photo_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.photo_id)
    || typeof input.expected_version !== 'number' || !Number.isSafeInteger(input.expected_version) || input.expected_version < 1) {
    throw validationError('覆蓋選擇必須包含照片 ID 與版本。')
  }
  return { photoId: input.photo_id, version: input.expected_version }
}
