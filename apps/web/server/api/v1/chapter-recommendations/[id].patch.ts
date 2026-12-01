import {eventHandler,getRouterParam,readBody} from 'h3'
import {requireCurrentUser} from '../../../auth/current-user'
import {collectionId} from '../../../repositories/collection-input'
import {reviewRecommendation} from '../../../repositories/recommendations'
import {requireExpectedVersion,validationError} from '../../../utils/api-contract'
import {getDatabasePool} from '../../../utils/db'
import {normalizeApiContractError} from '../../../utils/api-error'

export default eventHandler(async event=>{
  try {
    const user=await requireCurrentUser(event)
    const id=collectionId(getRouterParam(event,'id'))
    const body=await readBody(event)
    if(body?.action!=='accept' && body?.action!=='reject') throw validationError('請選擇接受或拒絕。')
    return {data:await reviewRecommendation(getDatabasePool(),user.id,id,requireExpectedVersion(body.expected_version),body.action)}
  } catch(error){return normalizeApiContractError(event,error)}
})
