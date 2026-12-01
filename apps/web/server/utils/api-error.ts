import { randomUUID } from 'node:crypto'
import { createError, getHeader, setHeader } from 'h3'
import { ApiContractError, type ApiErrorCode } from './api-contract'

export function correlationIdFor(event: Parameters<typeof getHeader>[0]): string {
  const supplied = getHeader(event, 'x-correlation-id')
  const correlationId = supplied && /^[0-9a-f-]{36}$/i.test(supplied) ? supplied : randomUUID()
  setHeader(event, 'x-correlation-id', correlationId)
  return correlationId
}

export function apiError(
  event: Parameters<typeof getHeader>[0],
  statusCode: number,
  errorCode: ApiErrorCode,
  message: string,
  retryable = false
): never {
  const error = new ApiContractError(statusCode, {
    error_code: errorCode,
    message,
    retryable,
    correlation_id: correlationIdFor(event)
  })

  throw createError({
    statusCode: error.statusCode,
    statusMessage: error.message,
    data: error.body
  })
}

export function normalizeApiContractError(event: Parameters<typeof getHeader>[0], error: unknown): never {
  if (error instanceof ApiContractError) {
    return apiError(event, error.statusCode, error.body.error_code, error.body.message, error.body.retryable)
  }
  throw error
}
