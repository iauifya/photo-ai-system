import { actualAnalysisCost, AI_DETAIL, AI_MAX_OUTPUT_TOKENS, AI_MODEL, estimateAnalysisCost, requireAiConfig } from './config'
import { chapterPrompt, chapterSchema, validateChapters, type Context } from './chapters'
import { AiResultError, PHOTO_TAG_PROMPT, PHOTO_TAG_SCHEMA, validateTags } from './tags'

export class AiServiceError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly retryAfterSeconds = 0) { super(message) }
}

interface RawResponse {
  id?: string; model?: string; status?: string; incomplete_details?: { reason?: string } | null
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>
  usage?: {
    input_tokens?: number; output_tokens?: number
    input_tokens_details?: { cached_tokens?: number }
    output_tokens_details?: { reasoning_tokens?: number }
  }
}

function retryAfterSeconds(value: string | null): number {
  if (!value) return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, Math.min(seconds, 3600))
  const date = Date.parse(value)
  return Number.isNaN(date) ? 0 : Math.max(0, Math.min(Math.ceil((date - Date.now()) / 1000), 3600))
}

export async function analyzePhoto(input: { image: Buffer; photoId: string; analysisVersionId: string }) {
  const prompt = `${PHOTO_TAG_PROMPT}\n輸出 photoId=${input.photoId}、analysisVersion=${input.analysisVersionId}、schemaVersion=1。`
  const { value: tags, ...usage } = await requestImage(input.image, prompt, 'photo_tags_v1', PHOTO_TAG_SCHEMA,
    raw => validateTags(raw, input.photoId, input.analysisVersionId))
  return { tags, ...usage }
}

export async function recommendChapters(image:Buffer, context:Context) {
  const {value: recommendations,...usage} = await requestImage(image, chapterPrompt(context), 'chapter_choices_v1', chapterSchema,
    raw => validateChapters(raw, context))
  return {recommendations,...usage}
}

async function requestImage<T>(image:Buffer, prompt:string, name:string, schema:object, validate:(raw:unknown)=>T) {
  const config = requireAiConfig()
  const estimate = estimateAnalysisCost(prompt)
  if (!estimate.allowed) throw new AiServiceError(
    estimate.inputTokens > 10000 ? 'input_budget_exceeded' : 'cost_limit_exceeded', false
  )
  let response: Response
  try {
    response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(175_000),
      body: JSON.stringify({
        model: AI_MODEL, store: false, truncation: 'disabled', max_output_tokens: AI_MAX_OUTPUT_TOKENS,
        reasoning: { effort: 'low' }, tool_choice: 'none',
        text: { format: { type: 'json_schema', name, strict: true, schema } },
        input: [{ role: 'user', content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: `data:image/webp;base64,${image.toString('base64')}`, detail: AI_DETAIL }
        ] }]
      })
    })
  } catch { throw new AiServiceError('provider_unavailable', true) }
  if (!response.ok) {
    if (response.status === 429 || response.status >= 500) throw new AiServiceError('provider_unavailable', true, retryAfterSeconds(response.headers.get('retry-after')))
    throw new AiServiceError(response.status === 401 || response.status === 403 ? 'provider_auth_failed' : 'provider_rejected', false)
  }
  let data: RawResponse
  try { data = await response.json() as RawResponse }
  catch { throw new AiServiceError('provider_invalid_response', true) }
  if (data.status === 'incomplete') throw new AiServiceError(data.incomplete_details?.reason === 'max_output_tokens' ? 'output_budget_exceeded' : 'provider_incomplete', true)
  if (data.status !== 'completed' || !data.model || !data.usage) throw new AiServiceError('provider_invalid_response', true)
  const contents = data.output?.flatMap((item) => item.type === 'message' ? item.content ?? [] : []) ?? []
  if (contents.some((item) => item.type === 'refusal')) throw new AiServiceError('provider_refusal', false)
  const output = contents.filter((item) => item.type === 'output_text').map((item) => item.text ?? '').join('')
  if (!output || output.length > 50_000) throw new AiServiceError('provider_invalid_response', true)
  let value: T
  try { value = validate(JSON.parse(output)) }
  catch (error) { throw new AiServiceError(error instanceof AiResultError ? error.message : 'invalid_result', true) }
  const inputTokens = data.usage.input_tokens
  const outputTokens = data.usage.output_tokens
  const cachedInputTokens = data.usage.input_tokens_details?.cached_tokens ?? 0
  const reasoningTokens = data.usage.output_tokens_details?.reasoning_tokens ?? 0
  if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(outputTokens)
    || !Number.isSafeInteger(cachedInputTokens) || !Number.isSafeInteger(reasoningTokens)
    || inputTokens! < 0 || outputTokens! < 0 || cachedInputTokens > inputTokens! || reasoningTokens > outputTokens!) {
    throw new AiServiceError('provider_invalid_usage', true)
  }
  return {
    value, responseModel: data.model, providerRequestId: response.headers.get('x-request-id') ?? data.id ?? null,
    inputTokens: inputTokens!, outputTokens: outputTokens!, cachedInputTokens, reasoningTokens,
    estimatedCostUsd: estimate.estimatedCostUsd,
    actualCostUsd: actualAnalysisCost(inputTokens!, cachedInputTokens, outputTokens!)
  }
}
