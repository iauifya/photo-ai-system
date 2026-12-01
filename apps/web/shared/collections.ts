export type CollectionKind = 'album' | 'chapter'
export interface CollectionItem {
  id: string
  name: string
  description: string
  version: number
}
export interface Album extends CollectionItem {
  chapters: CollectionItem[]
}
export interface DeletePreview {
  chapterCount: number
  linkCount: number
  recommendationCount: number
  token: string
}
export type CollectionCommand =
  | { action: 'create'; name: string; description: string }
  | { action: 'edit'; id: string; version: number; name: string; description: string }
  | { action: 'move'; id: string; version: number; neighbor: string; neighborVersion: number; direction: 'up' | 'down' }
  | { action: 'preview'; id: string; version: number }
  | { action: 'delete'; id: string; version: number; token: string }
