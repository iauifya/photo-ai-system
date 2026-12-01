import type { Pool } from 'pg'
import { ApiContractError, type PhotoListQuery, validationError } from '../utils/api-contract'

interface PhotoCursor {
  createdAt: string
  id: string
}

interface PhotoRow {
  id: string
  original_filename: string
  original_media_type: string
  original_bytes: number
  captured_at: Date | string | null
  captured_at_local: string | null
  has_gps: boolean
  tags?: Array<{ id: string; category: string; label: string; confidence: number | null; reviewStatus: string; version: number; isMock: boolean }>
  analysis_status: string
  review_status: string
  version: number
  created_at: Date | string
}

export interface PhotoListItem {
  id: string
  originalFilename: string
  originalMediaType: string
  originalBytes: number
  capturedAt: string | null
  capturedAtLocal: string | null
  hasGps: boolean
  tags: Array<{ id: string; category: string; label: string; confidence: number | null; reviewStatus: string; version: number; isMock: boolean }>
  analysisStatus: string
  reviewStatus: string
  version: number
}

export interface PhotoListPage {
  items: PhotoListItem[]
  nextCursor: string | null
  page?: number
  total?: number
  totalPages?: number
}

function decodeCursor(cursor: string): PhotoCursor {
  try {
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<PhotoCursor>
    if (typeof decoded.createdAt !== 'string' || Number.isNaN(Date.parse(decoded.createdAt)) || typeof decoded.id !== 'string') {
      throw new Error('invalid cursor')
    }
    return { createdAt: decoded.createdAt, id: decoded.id }
  } catch {
    throw validationError('cursor 無法對應既有排序。')
  }
}

function encodeCursor(cursor: PhotoCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

function asIsoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function toPhotoListItem(row: PhotoRow): PhotoListItem {
  return {
    id: row.id, originalFilename: row.original_filename,
    originalMediaType: row.original_media_type, originalBytes: Number(row.original_bytes),
    capturedAt: row.captured_at ? asIsoDate(row.captured_at) : null,
    capturedAtLocal: row.captured_at_local,
    hasGps: row.has_gps,
    tags: row.tags ?? [],
    analysisStatus: row.analysis_status, reviewStatus: row.review_status, version: row.version
  }
}

/** Every predicate starts with the server-resolved user ID and excludes deleting photos. */
export async function listPhotosForUser(pool: Pool, userId: string, query: PhotoListQuery): Promise<PhotoListPage> {
  const tagsSelect = `COALESCE((SELECT json_agg(json_build_object(
    'id',candidate.id,'category',candidate.category,'label',candidate.label,
    'confidence',candidate.confidence,'reviewStatus',candidate.review_status,
    'version',candidate.version,'isMock',candidate.is_mock) ORDER BY candidate.created_at)
    FROM (
      SELECT pt.id,t.category,t.name AS label,pt.confidence,pt.review_status,pt.version,pt.created_at,
        COALESCE(av.model_id='local-mock-v1',false) AS is_mock
      FROM public.photo_tags pt JOIN tags t ON t.id=pt.tag_id
      LEFT JOIN analysis_versions av ON av.id=pt.analysis_version_id AND av.user_id=pt.user_id
      WHERE pt.photo_id=photos.id AND pt.user_id=$1 AND pt.is_active
      UNION ALL
      SELECT s.id,s.category,s.text AS label,s.confidence,s.review_status,s.version,s.created_at,
        COALESCE(av.model_id='local-mock-v1',false) AS is_mock
      FROM public.ai_tag_suggestions s JOIN analysis_versions av ON av.id=s.analysis_version_id AND av.user_id=s.user_id
      WHERE s.photo_id=photos.id AND s.user_id=$1 AND s.is_active
    ) candidate), '[]'::json) AS tags`
  const values: unknown[] = [userId]
  const predicates = ["user_id = $1", "status = 'active'"]

  // Treat %, _ and the escape character as literal input.
  function contains(text: string) {
    values.push('%' + text.replace(/[!%_]/g, '!$&') + '%')
    return `ILIKE $${values.length} ESCAPE '!'`
  }
  function hasTag(column: 'label' | 'category', comparison: string) {
    const field = column === 'label' ? ['t.name', 's.text'] : ['t.category', 's.category']
    return `(EXISTS (SELECT 1 FROM public.photo_tags pt JOIN tags t ON t.id=pt.tag_id
      WHERE pt.photo_id=photos.id AND pt.user_id=$1 AND pt.is_active
        AND (t.owner_user_id IS NULL OR t.owner_user_id=$1) AND ${field[0]} ${comparison})
      OR EXISTS (SELECT 1 FROM public.ai_tag_suggestions s WHERE s.photo_id=photos.id
        AND s.user_id=$1 AND s.is_active AND ${field[1]} ${comparison}))`
  }
  for (const term of query.q?.split(/\s+/).filter(Boolean) ?? []) {
    const match = contains(term)
    predicates.push(`(original_filename ${match} OR ${hasTag('label', match)})`)
  }
  if (query.tagNames?.length) {
    values.push(query.tagNames)
    predicates.push(hasTag('label', `= ANY($${values.length}::text[])`))
  }
  if (query.tagCategory) {
    values.push(query.tagCategory)
    predicates.push(hasTag('category', `= $${values.length}`))
  }
  if (query.location) {
    predicates.push(`EXISTS (SELECT 1 FROM locations l WHERE l.photo_id=photos.id AND l.user_id=$1
      AND l.is_active AND l.display_name ${contains(query.location)})`)
  }
  if (query.albumId || query.chapterId || query.album || query.chapter) {
    const collection = ['cp.photo_id=photos.id', 'cp.user_id=$1']
    if (query.albumId) collection.push(`a.id = $${values.push(query.albumId)}::uuid`)
    if (query.chapterId) collection.push(`c.id = $${values.push(query.chapterId)}::uuid`)
    if (query.album) collection.push(`a.name ${contains(query.album)}`)
    if (query.chapter) collection.push(`c.name ${contains(query.chapter)}`)
    predicates.push(`EXISTS (SELECT 1 FROM chapter_photos cp
      JOIN chapters c ON c.id=cp.chapter_id AND c.user_id=cp.user_id
      JOIN albums a ON a.id=c.album_id AND a.user_id=c.user_id
      WHERE ${collection.join(' AND ')})`)
  }
  if (query.analysisStatus) {
    values.push(query.analysisStatus)
    predicates.push(`analysis_status = $${values.length}`)
  }
  if (query.reviewStatus) {
    values.push(query.reviewStatus)
    predicates.push(`review_status = $${values.length}`)
  }
  const captureDate = "COALESCE((captured_at AT TIME ZONE 'UTC')::date, left(captured_at_local,10)::date)"
  if (query.capturedFrom) {
    values.push(query.capturedFrom)
    predicates.push(`${captureDate} >= $${values.length}::date`)
  }
  if (query.capturedTo) {
    values.push(query.capturedTo)
    predicates.push(`${captureDate} <= $${values.length}::date`)
  }
  if (query.page !== undefined) {
    values.push(query.limit, query.page)
    const limitParam = `$${values.length - 1}`
    const pageParam = `$${values.length}`
    // Count, clamp and fetch from one database snapshot, including empty/out-of-range pages.
    const result = await pool.query<{ total: number; page: number; items: PhotoRow[] }>(
      `WITH filtered AS (
        SELECT id, original_filename, original_media_type, original_bytes, captured_at, captured_at_local,
          EXISTS (SELECT 1 FROM locations l WHERE l.photo_id=photos.id AND l.user_id=$1 AND l.is_active AND l.source='exif') AS has_gps,
          ${tagsSelect},
          analysis_status, review_status, version, created_at
        FROM public.photos WHERE ${predicates.join(' AND ')}
      ), totals AS (SELECT count(*)::integer AS total FROM filtered),
      page_info AS (
        SELECT total, greatest(1, least(${pageParam}::integer, ceil(total::numeric / ${limitParam}::integer)::integer)) AS page FROM totals
      )
      SELECT total, page, COALESCE((SELECT json_agg(p) FROM (
        SELECT * FROM filtered ORDER BY created_at DESC, id DESC
        LIMIT ${limitParam}::integer OFFSET ((page_info.page - 1) * ${limitParam}::integer)
      ) p), '[]'::json) AS items FROM page_info`, values
    )
    const row = result.rows[0]!
    return { items: row.items.map(toPhotoListItem), nextCursor: null, page: row.page,
      total: row.total, totalPages: Math.max(1, Math.ceil(row.total / query.limit)) }
  }
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor)
    values.push(cursor.createdAt, cursor.id)
    predicates.push(`(created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`)
  }

  values.push(query.limit + 1)
  const result = await pool.query<PhotoRow>(
    `
      SELECT id, original_filename, original_media_type, original_bytes, captured_at, captured_at_local,
        EXISTS (SELECT 1 FROM locations l WHERE l.photo_id=photos.id AND l.user_id=$1 AND l.is_active AND l.source='exif') AS has_gps,
        ${tagsSelect},
        analysis_status, review_status, version,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
      FROM public.photos
      WHERE ${predicates.join(' AND ')}
      ORDER BY photos.created_at DESC, id DESC
      LIMIT $${values.length}
    `,
    values
  )

  const visibleRows = result.rows.slice(0, query.limit)
  const items = visibleRows.map(toPhotoListItem)
  const lastRow = visibleRows.at(-1)

  return {
    items,
    nextCursor: result.rows.length > query.limit && lastRow
      ? encodeCursor({ createdAt: String(lastRow.created_at), id: lastRow.id })
      : null
  }
}

export async function photoObjectKeyForUser(pool: Pool, userId: string, photoId: string): Promise<string> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(photoId)) {
    throw validationError('照片 ID 格式無效。')
  }
  const result = await pool.query<{ original_object_key: string }>(
    "SELECT original_object_key FROM public.photos WHERE id = $1 AND user_id = $2 AND status = 'active'",
    [photoId, userId]
  )
  const row = result.rows[0]
  if (!row) throw new ApiContractError(404, { error_code: 'not_found', message: '找不到此照片。', retryable: false })
  return row.original_object_key
}
