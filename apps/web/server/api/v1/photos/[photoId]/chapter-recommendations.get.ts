import {eventHandler,getRouterParam,getQuery, setHeader} from 'h3'
import {requireCurrentUser} from '../../../../auth/current-user'
import {collectionId} from '../../../../repositories/collection-input'
import {latestRecommendation} from '../../../../repositories/recommendations'
import {getDatabasePool} from '../../../../utils/db'
import {normalizeApiContractError} from '../../../../utils/api-error'

export default eventHandler(async event=>{
  try {
    const user=await requireCurrentUser(event)
    const photo=collectionId(getRouterParam(event,'photoId'))
    const album=collectionId(getQuery(event).album_id)
    setHeader(event,'Cache-Control','private, no-store')
    return {data:await latestRecommendation(getDatabasePool(),user.id,photo,album)}
  } catch(error){return normalizeApiContractError(event,error)}
})
