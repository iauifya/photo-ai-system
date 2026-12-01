import { AI_SCHEMA_VERSION } from './config'
import { standardTags, tagCategories, vocabularyPrompt, type TagCategory } from './vocabulary'

export const PHOTO_TAG_PROMPT = `請依照片可見內容，提供最多 12 個繁體中文攝影整理標籤。只描述場景、主體、色調、情緒、構圖與風格；不要猜測地點、人物姓名、身分、種族、宗教、健康或其他敏感屬性。無法判斷的類別可省略。標準詞彙及 ID：\n${vocabularyPrompt}\n若有合適標準詞，填入 standardTagId；否則填 null，保持簡短。confidence 僅供候選排序，不代表機率。`

export const PHOTO_TAG_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    analysisVersion: { type: 'string' },
    photoId: { type: 'string' },
    tags: { type: 'array', items: { type: 'object', additionalProperties: false,
      properties: {
        category: { type: 'string', enum: tagCategories },
        text: { type: 'string' },
        standardTagId: { type: ['string', 'null'] },
        confidence: { type: 'number' }
      }, required: ['category', 'text', 'standardTagId', 'confidence'] } }
  }, required: ['schemaVersion', 'analysisVersion', 'photoId', 'tags']
} as const

export interface ValidatedTag {
  category: TagCategory; text: string; standardTagId: string | null; confidence: number
}

export class AiResultError extends Error {}

export function validateTags(raw: unknown, photoId: string, analysisVersionId: string): ValidatedTag[] {
  if (!raw || typeof raw !== 'object') throw new AiResultError('invalid_result')
  const result = raw as Record<string, unknown>
  if (result.schemaVersion !== '1' || result.photoId !== photoId || result.analysisVersion !== analysisVersionId
    || !Array.isArray(result.tags) || result.tags.length > 12) throw new AiResultError('invalid_result')
  const seen = new Set<string>()
  return result.tags.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new AiResultError('invalid_tag')
    const tag = entry as Record<string, unknown>
    const category = tag.category
    const text = typeof tag.text === 'string' ? tag.text.normalize('NFKC').trim() : ''
    const confidence = tag.confidence
    if (typeof category !== 'string' || !tagCategories.includes(category as TagCategory)
      || text.length < 1 || text.length > 60 || typeof confidence !== 'number'
      || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new AiResultError('invalid_tag')
    const standardTagId = tag.standardTagId
    if (standardTagId !== null && typeof standardTagId !== 'string') throw new AiResultError('invalid_tag')
    const standardId = standardTagId as string | null
    if (standardId !== null && standardTags.get(standardId)?.category !== category) throw new AiResultError('invalid_tag')
    const canonicalText = standardId ? standardTags.get(standardId)!.label : text
    if (!standardId && /(姓名|身分證|種族|宗教|病患|疾病|地址|住址|位於|拍攝於)/u.test(text)) throw new AiResultError('unsafe_tag')
    const key = `${category}:${canonicalText.toLocaleLowerCase('en')}`
    if (seen.has(key)) throw new AiResultError('duplicate_tag')
    seen.add(key)
    return { category: category as TagCategory, text: canonicalText, standardTagId: standardId, confidence }
  })
}

export function schemaVersion() { return AI_SCHEMA_VERSION }
