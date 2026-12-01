import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_MAX_ESTIMATED_COST_USD, aiConfigured, aiMode, estimateAnalysisCost } from '../../server/ai/config'
import { analyzePhoto } from '../../server/ai/openai'
import { analyzeMockPhoto } from '../../server/ai/mock'
import { AiResultError, validateTags } from '../../server/ai/tags'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('consent and cost guarded AI adapter', () => {
  it('enables local mock only in non-production local storage and never with paid mode', () => {
    vi.stubEnv('LOCAL_AI_MOCK_ENABLED', 'true')
    vi.stubEnv('OPENAI_ANALYSIS_ENABLED', 'false')
    vi.stubEnv('OBJECT_STORAGE_DRIVER', 'local')
    vi.stubEnv('NODE_ENV', 'development')
    expect(aiMode()).toBe('mock')
    vi.stubEnv('NODE_ENV', 'production')
    expect(aiMode()).toBeNull()
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('OBJECT_STORAGE_DRIVER', 'r2')
    expect(aiMode()).toBeNull()
    vi.stubEnv('OBJECT_STORAGE_DRIVER', 'local')
    vi.stubEnv('OPENAI_ANALYSIS_ENABLED', 'true')
    expect(aiMode()).toBeNull()
  })

  it('returns explicit fixed test tags without any network request or cost', () => {
    const fetchMock = vi.fn(() => { throw new Error('network_called') })
    vi.stubGlobal('fetch', fetchMock)
    const result = analyzeMockPhoto({ photoId: 'photo-1', analysisVersionId: 'version-1' })
    expect(result.responseModel).toBe('local-mock-v1')
    expect(result.actualCostUsd).toBe(0)
    expect(result.tags.map((tag) => tag.text)).toEqual(['風景', '暖色', '測試氛圍'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('requires an explicit enable flag, key and allowlisted model', () => {
    vi.stubEnv('OPENAI_ANALYSIS_ENABLED', 'true')
    vi.stubEnv('OPENAI_API_KEY', 'test-only')
    vi.stubEnv('OPENAI_MODEL', 'gpt-5.6-luna')
    expect(aiConfigured()).toBe(true)
    vi.stubEnv('OPENAI_MODEL', 'another-model')
    expect(aiConfigured()).toBe(false)
  })

  it('stops before a request when its conservative estimate exceeds limits', () => {
    expect(estimateAnalysisCost('攝影標籤').estimatedCostUsd).toBeLessThan(AI_MAX_ESTIMATED_COST_USD)
    expect(estimateAnalysisCost('x'.repeat(5000)).allowed).toBe(false)
  })

  it('validates photo and analysis IDs, canonical tags and confidence', () => {
    const valid = { schemaVersion: '1', photoId: 'photo-1', analysisVersion: 'analysis-1',
      tags: [{ category: 'scene', text: '風景', standardTagId: 'scene.landscape', confidence: 0.9 }] }
    expect(validateTags(valid, 'photo-1', 'analysis-1')[0]).toMatchObject({ text: '風景', standardTagId: 'scene.landscape' })
    expect(() => validateTags(valid, 'photo-2', 'analysis-1')).toThrow(AiResultError)
    expect(() => validateTags({ ...valid, tags: [{ ...valid.tags[0], confidence: 1.2 }] }, 'photo-1', 'analysis-1')).toThrow(AiResultError)
    expect(() => validateTags({ ...valid, tags: [{ ...valid.tags[0], standardTagId: 'tone.warm' }] }, 'photo-1', 'analysis-1')).toThrow(AiResultError)
  })

  it('sends only a derivative with the fixed safe request settings', async () => {
    vi.stubEnv('OPENAI_ANALYSIS_ENABLED', 'true')
    vi.stubEnv('OPENAI_API_KEY', 'test-only')
    vi.stubEnv('OPENAI_MODEL', 'gpt-5.6-luna')
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'resp-test', model: 'gpt-5.6-luna', status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        schemaVersion: '1', photoId: 'photo-1', analysisVersion: 'analysis-1',
        tags: [{ category: 'scene', text: '風景', standardTagId: 'scene.landscape', confidence: 0.9 }]
      }) }] }],
      usage: { input_tokens: 1200, output_tokens: 80, input_tokens_details: { cached_tokens: 100 },
        output_tokens_details: { reasoning_tokens: 20 } }
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await analyzePhoto({ image: Buffer.from('RIFF....WEBP'), photoId: 'photo-1', analysisVersionId: 'analysis-1' })
    expect(result.tags[0]?.standardTagId).toBe('scene.landscape')
    expect(result.actualCostUsd).toBeGreaterThan(0)
    const request = JSON.parse(fetchMock.mock.calls[0]![1].body as string)
    expect(request).toMatchObject({ model: 'gpt-5.6-luna', store: false, truncation: 'disabled', max_output_tokens: 2000,
      reasoning: { effort: 'low' }, text: { format: { type: 'json_schema', strict: true } } })
    expect(request.input[0].content[1]).toMatchObject({ type: 'input_image', detail: 'high' })
    expect(request.input[0].content[1].image_url).toMatch(/^data:image\/webp;base64,/)
  })
})
