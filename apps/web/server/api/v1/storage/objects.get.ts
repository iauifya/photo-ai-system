import { eventHandler, getQuery, sendStream, setHeader } from 'h3'
import { requireCurrentUser } from '../../../auth/current-user'
import type { LocalDiskStorage } from '../../../storage/object-storage'
import { getObjectStorage } from '../../../storage'
import { ApiContractError } from '../../../utils/api-contract'
import { normalizeApiContractError } from '../../../utils/api-error'
import { getDatabasePool } from '../../../utils/db'

export default eventHandler(async (event) => {
  try {
    const storage = getObjectStorage()
    if (storage.kind !== 'local') {
      throw new ApiContractError(404, { error_code: 'not_found', message: '本機物件讀取端點目前未啟用。', retryable: false })
    }

    const localStorage = storage as LocalDiskStorage
    const currentUser = await requireCurrentUser(event)
    const query = getQuery(event)
    const objectKey = typeof query.key === 'string' ? query.key : ''
    const scope = query.scope === 'photo' || query.scope === 'export' ? query.scope : undefined
    const expiresAt = typeof query.expires_at === 'string' ? query.expires_at : ''
    const token = typeof query.token === 'string' ? query.token : ''
    if (!objectKey || !scope || !localStorage.verifyReadAuthorization({ objectKey, scope, expiresAt, token })) {
      throw new ApiContractError(401, { error_code: 'unauthorized', message: '本機物件讀取網址已失效。', retryable: false })
    }

    const pool = getDatabasePool()
    const ownership = scope === 'photo'
      ? await pool.query(
          `SELECT 1 FROM photos WHERE user_id = $1 AND original_object_key = $2 AND status = 'active' LIMIT 1`,
          [currentUser.id, objectKey]
        )
      : await pool.query(
          `SELECT 1 FROM export_jobs WHERE user_id = $1 AND object_key = $2 AND expires_at > now() LIMIT 1`,
          [currentUser.id, objectKey]
        )
    if (!ownership.rowCount) {
      throw new ApiContractError(404, { error_code: 'not_found', message: '找不到此私人檔案。', retryable: false })
    }

    const storedObject = await localStorage.openObject({ objectKey })
    setHeader(event, 'Content-Type', storedObject.contentType)
    setHeader(event, 'Content-Length', storedObject.bytes)
    setHeader(event, 'Cache-Control', 'private, no-store')
    setHeader(event, 'X-Content-Type-Options', 'nosniff')
    return sendStream(event, storedObject.stream)
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
