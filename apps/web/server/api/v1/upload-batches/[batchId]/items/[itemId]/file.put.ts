import { eventHandler, getHeader, getQuery, getRouterParam, readRawBody, setResponseStatus } from 'h3'
import { requireCurrentUser } from '../../../../../../auth/current-user'
import { LocalObjectValidationError } from '../../../../../../storage/local-disk-object-storage'
import type { LocalDiskStorage } from '../../../../../../storage/object-storage'
import { getObjectStorage } from '../../../../../../storage'
import { ApiContractError, requireExpectedVersion, validationError } from '../../../../../../utils/api-contract'
import { correlationIdFor, normalizeApiContractError } from '../../../../../../utils/api-error'
import { getDatabasePool } from '../../../../../../utils/db'

const maxUploadBytes = 50 * 1024 * 1024

export default eventHandler(async (event) => {
  try {
    const batchId = getRouterParam(event, 'batchId')
    const itemId = getRouterParam(event, 'itemId')
    if (!batchId || !itemId) throw validationError('上傳批次或項目 ID 缺失。')

    const storage = getObjectStorage()
    if (storage.kind !== 'local') {
      throw new ApiContractError(404, { error_code: 'not_found', message: '本機上傳端點目前未啟用。', retryable: false })
    }
    const localStorage = storage as LocalDiskStorage
    const currentUser = await requireCurrentUser(event)
    const query = getQuery(event)
    const expiresAt = typeof query.expires_at === 'string' ? query.expires_at : ''
    const token = typeof query.token === 'string' ? query.token : ''
    const expectedVersion = requireExpectedVersion(getHeader(event, 'x-photo-upload-version'))

    const itemResult = await getDatabasePool().query<{
      object_key: string
      declared_media_type: 'image/jpeg' | 'image/png' | 'image/webp'
      declared_bytes: string
    }>(
      `SELECT object_key, declared_media_type, declared_bytes::text
       FROM upload_items
       WHERE id = $1 AND batch_id = $2 AND user_id = $3 AND status = 'authorized' AND version = $4
         AND NOT EXISTS (SELECT 1 FROM image_jobs WHERE item_id = upload_items.id)`,
      [itemId, batchId, currentUser.id, expectedVersion]
    )
    const item = itemResult.rows[0]
    if (!item) throw new ApiContractError(409, { error_code: 'conflict', message: '上傳項目狀態已變更，請重新取得授權。', retryable: false })
    if (!localStorage.verifyUploadAuthorization({ objectKey: item.object_key, contentType: item.declared_media_type, expiresAt, token })) {
      throw new ApiContractError(401, { error_code: 'unauthorized', message: '本機上傳授權已失效，請重新取得授權。', retryable: false })
    }

    const contentType = getHeader(event, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    if (contentType !== item.declared_media_type) throw validationError('照片格式與上傳項目不符。')

    const rawLength = getHeader(event, 'content-length')
    if (!rawLength || !/^\d+$/.test(rawLength)) throw validationError('本機上傳需要明確的檔案大小。')
    const contentLength = Number(rawLength)
    const declaredBytes = Number(item.declared_bytes)
    if (contentLength < 1 || contentLength > maxUploadBytes) {
      throw new ApiContractError(413, { error_code: 'validation', message: '照片不可超過 50 MB。', retryable: false })
    }
    if (contentLength !== declaredBytes) throw validationError('實際檔案大小與上傳項目不符。')

    const rawBody = await readRawBody(event, false)
    const body = Buffer.isBuffer(rawBody) ? rawBody : rawBody ? Buffer.from(rawBody) : Buffer.alloc(0)
    if (body.byteLength !== declaredBytes || body.byteLength > maxUploadBytes) {
      throw validationError('接收到的照片大小與上傳項目不符。')
    }

    try {
      await localStorage.writeUploadedObject({ objectKey: item.object_key, contentType: item.declared_media_type, body })
    } catch (error) {
      if (error instanceof LocalObjectValidationError) throw validationError(error.message)
      throw error
    }
    setResponseStatus(event, 201)
    return { data: { status: 'stored' }, meta: { correlation_id: correlationIdFor(event) } }
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
