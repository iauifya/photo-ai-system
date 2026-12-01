import type { GalleryPhoto } from '~/types/gallery'

export const mockGallery: GalleryPhoto[] = [
  {
    id: 'photo-harbor-01',
    fileName: 'harbor-morning-014.jpg',
    capturedAt: '2026-09-28',
    status: 'pending',
    cover: 'harbor',
    tags: [
      { id: 'demo-1', version: 1, reviewStatus: 'candidate', category: '場景', label: '港邊', confidence: 0.92, isMock: false },
      { id: 'demo-2', version: 1, reviewStatus: 'candidate', category: '色調', label: '霧藍', confidence: 0.81, isMock: false },
      { id: 'demo-3', version: 1, reviewStatus: 'candidate', category: '構圖', label: '留白', confidence: 0.76, isMock: false }
    ]
  },
  {
    id: 'photo-forest-02',
    fileName: 'ridge-walk-008.webp',
    capturedAt: '2026-09-27',
    status: 'confirmed',
    cover: 'forest',
    tags: [
      { id: 'demo-4', version: 1, reviewStatus: 'confirmed', category: '場景', label: '山徑', confidence: 0.95, isMock: false },
      { id: 'demo-5', version: 1, reviewStatus: 'confirmed', category: '情緒', label: '安靜', confidence: 0.84, isMock: false },
      { id: 'demo-6', version: 1, reviewStatus: 'confirmed', category: '風格', label: '紀實', confidence: 0.78, isMock: false }
    ]
  },
  {
    id: 'photo-studio-03',
    fileName: 'still-life-amber-022.png',
    capturedAt: '2026-09-26',
    status: 'partial',
    cover: 'studio',
    tags: [
      { id: 'demo-7', version: 1, reviewStatus: 'candidate', category: '主體', label: '玻璃器皿', confidence: 0.88, isMock: false },
      { id: 'demo-8', version: 1, reviewStatus: 'candidate', category: '色調', label: '琥珀', confidence: 0.8, isMock: false }
    ]
  },
  {
    id: 'photo-market-04',
    fileName: 'night-market-031.jpg',
    capturedAt: '2026-09-25',
    status: 'failed',
    cover: 'market',
    tags: []
  }
]
