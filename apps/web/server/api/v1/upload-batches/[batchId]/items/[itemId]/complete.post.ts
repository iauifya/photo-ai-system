import { eventHandler, getRouterParam, readBody } from 'h3'
import { requireCurrentUser } from '../../../../../../auth/current-user'
import { enqueueImageJob } from '../../../../../../repositories/image-jobs'
import { parseReplacement } from '../../../../../../repositories/duplicate-photos'
import { getObjectStorage } from '../../../../../../storage'
import { correlationIdFor, normalizeApiContractError } from '../../../../../../utils/api-error'
import { requireExpectedVersion, validationError } from '../../../../../../utils/api-contract'
import { getDatabasePool } from '../../../../../../utils/db'

export default eventHandler(async (event) => {
  try {
    const batchId = getRouterParam(event, 'batchId')
    const itemId = getRouterParam(event, 'itemId')
    if (!batchId || !itemId) throw validationError('上傳批次或項目 ID 缺失。')

    const body = await readBody<Record<string, unknown>>(event)
    const currentUser = await requireCurrentUser(event)
    const objectKeyResult = await getDatabasePool().query<{ object_key: string }>(
      `SELECT object_key FROM upload_items WHERE id = $1 AND batch_id = $2 AND user_id = $3 AND status = 'authorized' AND version = $4`,
      [itemId, batchId, currentUser.id, requireExpectedVersion(body.expected_version)]
    )
    const objectKey = objectKeyResult.rows[0]?.object_key
    if (!objectKey) throw validationError('上傳項目狀態已變更，請重新整理後再試。')

    const uploadedObject = await getObjectStorage().inspectUploadedObject({ objectKey })
    if (uploadedObject.bytes > 52_428_800) throw validationError('照片不可超過 50 MB。')
    const job = await enqueueImageJob(getDatabasePool(), {
      userId: currentUser.id,
      batchId,
      itemId,
      expectedVersion: requireExpectedVersion(body.expected_version),
      replacement: parseReplacement(body.replacement)
    })

    return { data: { id: job.id, status: job.state }, meta: { correlation_id: correlationIdFor(event) } }
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
