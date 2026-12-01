import {eventHandler,getRouterParam,readBody, getHeader} from 'h3'
import {requireCurrentUser} from '../../../../auth/current-user'
import {collectionId} from '../../../../repositories/collection-input'
import {enqueueRecommendation} from '../../../../repositories/recommendations'
import {getDatabasePool} from '../../../../utils/db'
import {requireIdempotencyKey} from '../../../../utils/api-contract'
import {normalizeApiContractError} from '../../../../utils/api-error'

export default eventHandler(async event=>{
  try {
    const user=await requireCurrentUser(event)
    const photo=collectionId(getRouterParam(event,'photoId'))
    const album=collectionId((await readBody(event))?.album_id)
    const key=requireIdempotencyKey(getHeader(event,'Idempotency-Key'))
    return {data:{id:await enqueueRecommendation(getDatabasePool(),user.id,photo,album,'chapter/'+key)}}
  } catch(error){return normalizeApiContractError(event,error)}
})
