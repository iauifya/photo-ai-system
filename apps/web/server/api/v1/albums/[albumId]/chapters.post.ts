import { eventHandler, getRouterParam, readBody } from 'h3'
import { requireCurrentUser } from '../../../../auth/current-user'
import { collectionId, parseCommand } from '../../../../repositories/collection-input'
import { changeCollection } from '../../../../repositories/collections'
import { getDatabasePool } from '../../../../utils/db'
import { normalizeApiContractError } from '../../../../utils/api-error'

export default eventHandler(async event => {
  try {
    const user = await requireCurrentUser(event)
    const command = parseCommand(await readBody(event))
    return {data: await changeCollection(getDatabasePool(),user.id,collectionId(getRouterParam(event,'albumId')),command)}
  } catch (error) { return normalizeApiContractError(event,error) }
})
