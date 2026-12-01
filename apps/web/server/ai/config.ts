export const AI_POLICY_VERSION = 'photo-ai-api-v2'
export const AI_SCHEMA_VERSION = 'photo-tags-v1'
export const AI_PROMPT_VERSION = 'photo-tags-v1'
export const AI_VOCABULARY_VERSION = 'v1'
export const AI_PRICE_VERSION = 'gpt-5.6-luna-2026-11-19'
export const AI_MODEL = 'gpt-5.6-luna'
export const AI_MOCK_MODEL = 'local-mock-v1'
export const AI_MOCK_POLICY_VERSION = 'local-mock-v1'
export const AI_DETAIL = 'high'
export const AI_MAX_OUTPUT_TOKENS = 2000
export const AI_MAX_INPUT_TOKENS = 10000
export const AI_MAX_ESTIMATED_COST_USD = 0.005

export function aiConfigured(): boolean {
  return process.env.OPENAI_ANALYSIS_ENABLED === 'true'
    && Boolean(process.env.OPENAI_API_KEY?.trim())
    && process.env.OPENAI_MODEL === AI_MODEL
    && (process.env.OPENAI_DETAIL ?? AI_DETAIL) === AI_DETAIL
}

export type AiMode = 'openai' | 'mock'

export function aiMode(): AiMode | null {
  // A conflicting configuration fails closed, so a test job cannot become a paid request.
  if (process.env.LOCAL_AI_MOCK_ENABLED === 'true' && process.env.OPENAI_ANALYSIS_ENABLED === 'true') return null
  if (process.env.LOCAL_AI_MOCK_ENABLED === 'true'
    && process.env.NODE_ENV !== 'production'
    && (process.env.OBJECT_STORAGE_DRIVER?.trim().toLowerCase() || 'local') === 'local') return 'mock'
  return aiConfigured() ? 'openai' : null
}

export function requireAiConfig() {
  if (!aiConfigured()) throw new Error('ai_not_configured')
  return { apiKey: process.env.OPENAI_API_KEY!.trim(), model: AI_MODEL, detail: AI_DETAIL }
}

// Conservative upper bound: the derivative is at most 2,500 image patches, and
// this model charges 1.2 tokens per patch. Estimate all output at the full cap.
export function estimateAnalysisCost(prompt: string) {
  const imageTokens = 3000
  const inputTokens = imageTokens + prompt.length * 2 + 200
  const estimatedCostUsd = (inputTokens * 0.20 + AI_MAX_OUTPUT_TOKENS * 1.20) / 1_000_000
  return { inputTokens, estimatedCostUsd, allowed: inputTokens <= AI_MAX_INPUT_TOKENS && estimatedCostUsd <= AI_MAX_ESTIMATED_COST_USD }
}

export function actualAnalysisCost(inputTokens: number, cachedInputTokens: number, outputTokens: number) {
  return ((inputTokens - cachedInputTokens) * 0.20 + cachedInputTokens * 0.02 + outputTokens * 1.20) / 1_000_000
}
