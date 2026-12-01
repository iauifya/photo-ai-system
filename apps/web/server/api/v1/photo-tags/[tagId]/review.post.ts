import { eventHandler, getRouterParam, readBody } from 'h3'
import { requireCurrentUser } from '../../../../auth/current-user'
import { getDatabasePool } from '../../../../utils/db'
import { normalizeApiContractError } from '../../../../utils/api-error'
import { requireExpectedVersion, validationError } from '../../../../utils/api-contract'
import { reviewCandidateTag } from '../../../../repositories/review-tag'

export default eventHandler(async (event) => {
  try {
    const user = await requireCurrentUser(event)
    const tagId = getRouterParam(event, 'tagId')
    if (!tagId || !/^[0-9a-f-]{36}$/i.test(tagId)) throw validationError('標籤 ID 無效。')
    const body = await readBody<{ action?: unknown; expected_version?: unknown }>(event)
    if (body?.action !== 'accept' && body?.action !== 'reject') throw validationError('請選擇接受或拒絕。')
    const version = requireExpectedVersion(body.expected_version)
    const photoId = await reviewCandidateTag(getDatabasePool(), {
      userId: user.id, tagId, version, action: body.action
    })
    return { data: { photo_id: photoId, action: body.action } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
