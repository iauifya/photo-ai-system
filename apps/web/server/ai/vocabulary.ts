export const vocabulary = {
  scene: [['portrait','人像'],['street','街拍'],['landscape','風景'],['city','城市'],['architecture','建築'],['indoor','室內'],['nature','自然'],['night','夜景'],['event','活動'],['wedding','婚禮'],['travel','旅行'],['still_life','靜物']],
  subject: [['person','人物'],['group','群體'],['animal','動物'],['plant','植物'],['food','食物'],['building','建築物'],['vehicle','車輛'],['water','水面'],['sky','天空'],['mountain','山岳'],['ocean','海洋'],['product','商品']],
  tone: [['warm','暖色'],['cool','冷色'],['neutral','中性'],['bright','明亮'],['dark','暗調'],['high_contrast','高對比'],['low_contrast','低對比'],['vivid','鮮豔'],['desaturated','低彩度'],['pastel','粉彩'],['black_and_white','黑白'],['backlit','逆光']],
  mood: [['calm','平靜'],['joyful','歡樂'],['romantic','浪漫'],['melancholic','憂鬱'],['mysterious','神秘'],['lonely','孤寂'],['energetic','活力'],['cozy','溫馨'],['solemn','莊嚴'],['tense','緊張'],['dreamy','夢幻'],['nostalgic','懷舊']],
  composition: [['rule_of_thirds','三分法'],['centered','中央構圖'],['symmetry','對稱'],['leading_lines','引導線'],['framing','框景'],['negative_space','留白'],['diagonal','對角線'],['repetition','重複圖樣'],['layered','層次'],['close_up','特寫'],['wide_angle','廣角'],['shallow_depth_of_field','淺景深']],
  style: [['documentary','紀實'],['cinematic','電影感'],['minimalist','極簡'],['vintage','復古'],['black_and_white','黑白'],['fresh','清新'],['japanese','日系'],['street','街頭'],['commercial','商業'],['editorial','編輯感'],['fine_art','藝術'],['silhouette','剪影']]
} as const

export type TagCategory = keyof typeof vocabulary
export const tagCategories = Object.keys(vocabulary) as TagCategory[]
export const standardTags = new Map<string, { category: TagCategory; label: string }>(
  tagCategories.flatMap((category) => vocabulary[category].map(([id, label]) => [`${category}.${id}`, { category, label }] as const))
)

export const vocabularyPrompt = tagCategories.map((category) =>
  `${category}: ${vocabulary[category].map(([id, label]) => `${category}.${id}=${label}`).join('、')}`
).join('\n')
