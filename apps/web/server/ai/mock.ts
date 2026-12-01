import { AI_MOCK_MODEL } from './config'
import { validateTags } from './tags'

/** Exercises the real queue and review flow; these fixed labels never describe image content. */
export function analyzeMockPhoto(input: { photoId: string; analysisVersionId: string }) {
  const tags = validateTags({
    schemaVersion: '1', photoId: input.photoId, analysisVersion: input.analysisVersionId,
    tags: [
      { category: 'scene', text: '風景', standardTagId: 'scene.landscape', confidence: 0.9 },
      { category: 'tone', text: '暖色', standardTagId: 'tone.warm', confidence: 0.7 },
      { category: 'mood', text: '測試氛圍', standardTagId: null, confidence: 0.5 }
    ]
  }, input.photoId, input.analysisVersionId)
  return {
    tags, responseModel: AI_MOCK_MODEL, providerRequestId: null,
    inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0,
    estimatedCostUsd: 0, actualCostUsd: 0
  }
}
