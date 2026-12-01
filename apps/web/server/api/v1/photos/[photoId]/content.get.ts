import { eventHandler, getRouterParam, sendRedirect, setHeader } from 'h3'
import { requireCurrentUser } from '../../../../auth/current-user'
import { photoObjectKeyForUser } from '../../../../repositories/photos'
import { getObjectStorage } from '../../../../storage'
import { normalizeApiContractError } from '../../../../utils/api-error'
import { getDatabasePool } from '../../../../utils/db'

export default eventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  setHeader(event, 'Referrer-Policy', 'no-referrer')
  try {
    const user = await requireCurrentUser(event)
    const objectKey = await photoObjectKeyForUser(getDatabasePool(), user.id, getRouterParam(event, 'photoId') ?? '')
    const authorization = await getObjectStorage().authorizePhotoRead({ objectKey })
    return sendRedirect(event, authorization.url, 302)
  } catch (error) {
    return normalizeApiContractError(event, error)
  }
})
