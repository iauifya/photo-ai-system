import { tagCategories, type TagCategory } from '../ai/vocabulary'
import { randomUUID } from 'node:crypto'

export type ApiErrorCode =
  | 'validation'
  | 'unauthorized'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'retryable_dependency'
  | 'dependency_unavailable'
  | 'internal'

export interface ApiErrorBody {
  error_code: ApiErrorCode
  message: string
  retryable: boolean
  correlation_id: string
}

export class ApiContractError extends Error {
  readonly statusCode: number
  readonly body: ApiErrorBody

  constructor(statusCode: number, body: Omit<ApiErrorBody, 'correlation_id'> & { correlation_id?: string }) {
    super(body.message)
    this.name = 'ApiContractError'
    this.statusCode = statusCode
    this.body = {
      ...body,
      correlation_id: body.correlation_id ?? randomUUID()
    }
  }
}

export type PhotoAnalysisStatus = 'not_requested' | 'queued' | 'processing' | 'completed' | 'failed' | 'blocked'
export type PhotoReviewStatus = 'pending' | 'candidate' | 'confirmed' | 'rejected'

export interface PhotoListQuery {
  limit: number
  page?: number
  cursor?: string
  q?: string
  analysisStatus?: PhotoAnalysisStatus
  reviewStatus?: PhotoReviewStatus
  tagNames?: string[]
  albumId?: string
  chapterId?: string
  tagCategory?: TagCategory
  location?: string
  album?: string
  chapter?: string
  capturedFrom?: string
  capturedTo?: string
}

const analysisStatuses = new Set<PhotoAnalysisStatus>(['not_requested', 'queued', 'processing', 'completed', 'failed', 'blocked'])
const reviewStatuses = new Set<PhotoReviewStatus>(['pending', 'candidate', 'confirmed', 'rejected'])
const idempotencyKeyPattern = /^[A-Za-z0-9._:-]{8,128}$/

function readSingle(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') {
    throw validationError(`${field} 必須是單一文字值。`)
  }
  return value
}

function parseOptionalDate(value: unknown, field: string): string | undefined {
  const date = readSingle(value, field)
  if (!date) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))) {
    throw validationError(`${field} 必須是 YYYY-MM-DD 日期。`)
  }
  if (new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw validationError(`「${field}」日期不存在。`)
  return date
}

export function validationError(message: string): ApiContractError {
  return new ApiContractError(400, { error_code: 'validation', message, retryable: false })
}

export function parsePhotoListQuery(input: Record<string, unknown>): PhotoListQuery {
  const rawLimit = readSingle(input.limit, 'limit')
  const limit = rawLimit === undefined ? 20 : Number(rawLimit)

  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw validationError('limit 必須是 1 到 100 的整數。')
  }

  const q = readSingle(input.q, 'q')?.trim()
  if (q && q.length > 120) throw validationError('q 最多 120 個字元。')

  const cursor = readSingle(input.cursor, 'cursor')
  const rawPage = readSingle(input.page, 'page')
  const page = rawPage === undefined ? undefined : Number(rawPage)
  if (page !== undefined && (!/^[1-9]\d*$/.test(rawPage!) || !Number.isSafeInteger(page) || page > 1_000_000)) {
    throw validationError('page 必須是 1 到 1000000 的整數。')
  }
  if (page !== undefined && cursor) throw validationError('page 與 cursor 不可同時使用。')
  if (cursor && !/^[A-Za-z0-9_-]{8,512}$/.test(cursor)) {
    throw validationError('cursor 格式無效。')
  }

  const analysisStatus = readSingle(input.analysis_status, 'analysis_status')
  if (analysisStatus && !analysisStatuses.has(analysisStatus as PhotoAnalysisStatus)) {
    throw validationError('analysis_status 不在允許範圍。')
  }

  const reviewStatus = readSingle(input.review_status, 'review_status')
  if (reviewStatus && !reviewStatuses.has(reviewStatus as PhotoReviewStatus)) {
    throw validationError('review_status 不在允許範圍。')
  }

  const category = readSingle(input.tag_category, 'tag_category')
  if (category && !tagCategories.includes(category as TagCategory)) throw validationError('標籤類別無效。')
  function nameFilter(field: string) {
    const name = readSingle(input[field], field)?.trim()
    if (name && name.length > 160) throw validationError(`${field} 最多 160 個字元。`)
    return name
  }
  const rawTags = input.tag === undefined ? [] : Array.isArray(input.tag) ? input.tag : [input.tag]
  const tagNames = rawTags.map(tag => {
    if (typeof tag !== 'string' || !tag.trim() || tag.length > 160) throw validationError('標籤名稱無效。')
    return tag
  })
  function collectionId(field: string) {
    const id = readSingle(input[field], field)
    if (id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw validationError('攝影集或章節識別碼無效。')
    return id
  }
  const albumId = collectionId('album_id')
  const chapterId = collectionId('chapter_id')
  if (chapterId && !albumId) throw validationError('請先選擇攝影集。')
  const location = nameFilter('location')
  const album = nameFilter('album')
  const chapter = nameFilter('chapter')
  const capturedFrom = parseOptionalDate(input.captured_from, 'captured_from')
  const capturedTo = parseOptionalDate(input.captured_to, 'captured_to')
  if (capturedFrom && capturedTo && capturedFrom > capturedTo) {
    throw validationError('captured_from 不可晚於 captured_to。')
  }

  return {
    limit,
    ...(page !== undefined ? { page } : {}),
    ...(cursor ? { cursor } : {}),
    ...(q ? { q } : {}),
    ...(analysisStatus ? { analysisStatus: analysisStatus as PhotoAnalysisStatus } : {}),
    ...(reviewStatus ? { reviewStatus: reviewStatus as PhotoReviewStatus } : {}),
    ...(tagNames.length ? { tagNames: [...new Set(tagNames)] } : {}),
    ...(albumId ? { albumId } : {}),
    ...(chapterId ? { chapterId } : {}),
    ...(category ? { tagCategory: category as TagCategory } : {}),
    ...(location ? { location } : {}),
    ...(album ? { album } : {}),
    ...(chapter ? { chapter } : {}),
    ...(capturedFrom ? { capturedFrom } : {}),
    ...(capturedTo ? { capturedTo } : {})
  }
}

export function requireIdempotencyKey(value: unknown): string {
  const key = readSingle(value, 'Idempotency-Key')
  if (!key || !idempotencyKeyPattern.test(key)) {
    throw validationError('Idempotency-Key 必須為 8 到 128 字元的安全識別碼。')
  }
  return key
}

export function requireExpectedVersion(value: unknown): number {
  const version = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^[1-9]\d*$/.test(value)
      ? Number(value)
      : Number.NaN
  if (!Number.isSafeInteger(version) || version < 1) {
    throw validationError('expected_version 必須是大於 0 的整數。')
  }
  return version
}
