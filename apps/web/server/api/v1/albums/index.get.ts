import { eventHandler, setHeader } from 'h3'
import { requireCurrentUser } from '../../../auth/current-user'
import { listAlbums } from '../../../repositories/collections'
import { getDatabasePool } from '../../../utils/db'
import { normalizeApiContractError } from '../../../utils/api-error'

export default eventHandler(async event => {
  try {
    const user = await requireCurrentUser(event)
    setHeader(event,'Cache-Control','private, no-store')
    return {data: await listAlbums(getDatabasePool(),user.id)}
  } catch (error) { return normalizeApiContractError(event,error) }
})
