import { eventHandler, getRouterParam, readBody } from 'h3'
import { requireCurrentUser } from '../../../../../../auth/current-user'
import { authorizeUploadItem } from '../../../../../../repositories/upload-items'
import { correlationIdFor, normalizeApiContractError } from '../../../../../../utils/api-error'
import { requireExpectedVersion, validationError } from '../../../../../../utils/api-contract'
import { getDatabasePool } from '../../../../../../utils/db'
import { getObjectStorage } from '../../../../../../storage'

export default eventHandler(async (event) => {
  try {
    const batchId = getRouterParam(event, 'batchId')
    const itemId = getRouterParam(event, 'itemId')
    if (!batchId || !itemId) throw validationError('上傳批次或項目 ID 缺失。')

    const body = await readBody<Record<string, unknown>>(event)
    const currentUser = await requireCurrentUser(event)
    const item = await authorizeUploadItem(
      getDatabasePool(),
      currentUser.id,
      batchId,
      itemId,
      requireExpectedVersion(body.expected_version)
    )
    const storage = getObjectStorage()
    const signedUpload = await storage.authorizeUpload({
      objectKey: item.objectKey,
      contentType: item.mediaType,
      uploadUrl: `/api/v1/upload-batches/${batchId}/items/${itemId}/file`,
      expectedVersion: item.version
    })

    return {
      data: {
        upload_url: signedUpload.url,
        expires_at: signedUpload.expiresAt,
        required_headers: signedUpload.requiredHeaders,
        version: item.version,
        storage_mode: storage.kind
      },
      meta: { correlation_id: correlationIdFor(event) }
    }
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
