import { eventHandler, getHeader, readBody, setResponseStatus } from 'h3'
import { requireCurrentUser } from '../../../auth/current-user'
import { createUploadBatch, parseCreateUploadBatchInput } from '../../../repositories/upload-batches'
import { correlationIdFor, normalizeApiContractError } from '../../../utils/api-error'
import { requireIdempotencyKey } from '../../../utils/api-contract'
import { getDatabasePool } from '../../../utils/db'

export default eventHandler(async (event) => {
  try {
    const currentUser = await requireCurrentUser(event)
    const idempotencyKey = requireIdempotencyKey(getHeader(event, 'idempotency-key'))
    const input = parseCreateUploadBatchInput(await readBody(event))
    const batch = await createUploadBatch(getDatabasePool(), currentUser.id, idempotencyKey, input)

    setResponseStatus(event, 201)
    return {
      data: {
        id: batch.id,
        status: batch.status,
        declared_item_count: batch.declaredItemCount,
        declared_total_bytes: batch.declaredTotalBytes,
        items: batch.items.map((item) => ({
          id: item.id,
          client_item_id: item.clientItemId,
          status: 'pending',
          version: item.version
        }))
      },
      meta: { correlation_id: correlationIdFor(event) }
    }
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
