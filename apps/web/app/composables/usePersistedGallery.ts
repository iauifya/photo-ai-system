import { computed, onMounted, onScopeDispose, readonly, ref, shallowRef, watch } from 'vue'
import type { GalleryPhoto } from '~/types/gallery'

function emptyFilters() {
  return { analysis_status: '', review_status: '', tags: [] as string[], captured: '', album_id: '', chapter_id: '' }
}
export type GalleryFilters = ReturnType<typeof emptyFilters>

interface PhotoListItem {
  version: number
  id: string
  originalFilename: string
  capturedAt: string | null
  capturedAtLocal: string | null
  hasGps: boolean
  analysisStatus: string
  reviewStatus: string
  tags: Array<{ id: string; version: number; category: string; label: string; confidence: number | null; reviewStatus: string; isMock: boolean }>
}

export function usePersistedGallery() {
  const photos = ref<GalleryPhoto[]>([])
  const query = shallowRef('')
  const filters = shallowRef(emptyFilters())
  const hasFilters = computed(() => Boolean(query.value.trim()) || Object.values(filters.value).some(value => value.length > 0))
  function clearFilters() {
    query.value = ''
    filters.value = emptyFilters()
  }
  const loading = shallowRef(true)
  const loadError = shallowRef('')
  const currentPage = shallowRef(1)
  const totalPages = shallowRef(1)
  const totalPhotos = shallowRef(0)
  const pageSize = 20
  let controller: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  async function loadPhotos(page = currentPage.value, keepPhotos = false) {
    clearTimeout(timer)
    controller?.abort()
    const request = new AbortController()
    controller = request
    loading.value = true
    loadError.value = ''
    currentPage.value = page
    if (!keepPhotos) photos.value = []
    try {
      const response = await $fetch<{ data: { items: PhotoListItem[]; page: number; total: number; total_pages: number } }>('/api/v1/photos', {
        signal: request.signal,
        query: {
          limit: pageSize,
          page,
          q: query.value.trim() || undefined,
          tag: filters.value.tags,
          captured_from: filters.value.captured || undefined,
          captured_to: filters.value.captured || undefined,
          album_id: filters.value.album_id || undefined,
          chapter_id: filters.value.chapter_id || undefined,
          analysis_status: filters.value.analysis_status || undefined,
          review_status: filters.value.review_status || undefined
        }
      })
      if (request.signal.aborted) return
      const items: GalleryPhoto[] = response.data.items.map((photo) => ({
        id: photo.id,
        fileName: photo.originalFilename,
        capturedAt: photo.capturedAt
          ? new Intl.DateTimeFormat('zh-Hant-TW', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(photo.capturedAt))
          : photo.capturedAtLocal ? `${photo.capturedAtLocal.replace('T', ' ')}（時區未標示）` : '拍攝時間未設定',
        hasGps: photo.hasGps,
        status: photo.analysisStatus === 'queued' || photo.analysisStatus === 'processing' ? 'analyzing'
          : photo.analysisStatus === 'failed' || photo.analysisStatus === 'blocked' ? 'failed'
            : photo.reviewStatus === 'rejected' ? 'rejected'
            : photo.reviewStatus === 'confirmed' ? 'confirmed'
              : photo.analysisStatus === 'not_requested' ? 'stored' : 'pending',
        cover: 'upload',
        previewUrl: `/api/v1/photos/${encodeURIComponent(photo.id)}/content?version=${photo.version}`,
        tags: (photo.tags ?? []).filter((tag) => ['scene','subject','tone','mood','composition','style'].includes(tag.category)).map((tag) => ({
          id: tag.id, version: tag.version,
          category: ({ scene: '場景', subject: '主體', tone: '色調', mood: '情緒', composition: '構圖', style: '風格' } as const)[tag.category as 'scene' | 'subject' | 'tone' | 'mood' | 'composition' | 'style'],
          label: tag.label, confidence: tag.confidence, isMock: tag.isMock,
          reviewStatus: tag.reviewStatus as 'candidate' | 'confirmed' | 'rejected'
        }))
      }))
      photos.value = items
      currentPage.value = response.data.page
      totalPages.value = response.data.total_pages
      totalPhotos.value = response.data.total
    } catch {
      if (!request.signal.aborted) loadError.value = '無法讀取私人圖庫，請稍後重試；已保存的照片不受影響。'
    } finally {
      if (controller === request) loading.value = false
    }
  }

  watch([query, filters], () => {
    controller?.abort()
    controller = undefined
    clearTimeout(timer)
    photos.value = []
    currentPage.value = 1
    totalPages.value = 1
    totalPhotos.value = 0
    loading.value = true
    loadError.value = ''
    timer = setTimeout(() => { void loadPhotos() }, 300)
  })
  onMounted(() => { void loadPhotos() })
  onScopeDispose(() => { clearTimeout(timer); controller?.abort() })

  return {
    photos: readonly(photos), query, filters, hasFilters, clearFilters,
    loading: readonly(loading), loadError: readonly(loadError),
    currentPage: readonly(currentPage), totalPages: readonly(totalPages), totalPhotos: readonly(totalPhotos), pageSize,
    refreshPhotos: () => loadPhotos(1),
    refreshAfterReview: () => loadPhotos(currentPage.value, true),
    retryPhotos: () => loadPhotos(),
    goToPage: (page: number) => {
      if (!loading.value && Number.isInteger(page) && page >= 1 && page <= totalPages.value) return loadPhotos(page)
    }
  }
}
