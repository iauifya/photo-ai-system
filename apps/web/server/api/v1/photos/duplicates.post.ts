import { eventHandler, readBody, setHeader } from 'h3'
import { requireCurrentUser } from '../../../auth/current-user'
import { findDuplicatePhotos, parseDuplicateFilename } from '../../../repositories/duplicate-photos'
import { getDatabasePool } from '../../../utils/db'
import { normalizeApiContractError } from '../../../utils/api-error'

export default eventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  try {
    const user = await requireCurrentUser(event)
    const body = await readBody(event)
    const filename = parseDuplicateFilename(body?.filename)
    return { data: { items: await findDuplicatePhotos(getDatabasePool(), user.id, filename) } }
  } catch (error) { return normalizeApiContractError(event, error) }
})
