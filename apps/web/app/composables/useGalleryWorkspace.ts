import { computed, onMounted, onScopeDispose, readonly, ref, shallowRef, watch } from 'vue'
import { useDuplicateDecision, type DuplicatePhoto, type ReplacementChoice } from './useDuplicateDecision'
import { usePersistedGallery } from './usePersistedGallery'
import type { UploadValidationIssue } from '~/types/gallery'
import { validateUploadSelection } from '~/utils/upload-validation'

function responseStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || !error) return undefined
  const candidate = error as { status?: unknown; statusCode?: unknown }
  const status = candidate.statusCode ?? candidate.status
  return typeof status === 'number' ? status : undefined
}

function responseMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || !error) return undefined
  const data = (error as { data?: unknown }).data
  if (typeof data !== 'object' || !data) return undefined
  const envelope = data as { data?: unknown }
  const contractError = (envelope.data && typeof envelope.data === 'object' ? envelope.data : data) as { error_code?: unknown; message?: unknown }
  const codes = new Set(['validation', 'unauthorized', 'not_found', 'conflict', 'rate_limited', 'retryable_dependency', 'dependency_unavailable', 'internal'])
  return typeof contractError.error_code === 'string'
    && codes.has(contractError.error_code)
    && typeof contractError.message === 'string'
    && contractError.message.length <= 240
    ? contractError.message
    : undefined
}

export function useGalleryWorkspace() {
  const gallery = usePersistedGallery()
  const { photos } = gallery
  const selectedIds = ref<Set<string>>(new Set())
  const latestIssues = ref<UploadValidationIssue[]>([])
  const uploading = shallowRef(false)
  const reviewing = shallowRef(false)
  const reviewError = shallowRef('')
  const processingJobs = ref<Array<{ id: string; filename: string; state: string; error_code: string | null }>>([])
  const processingError = shallowRef('')
  let jobTimer: ReturnType<typeof setTimeout> | undefined
  let activeJobIds = new Set<string>()
  let uploadGeneration = 0
  const pendingStates = new Set(['queued', 'dispatched', 'processing'])
  function scheduleJobRefresh() {
    if (disposed || jobTimer) return
    jobTimer = setTimeout(() => { jobTimer = undefined; void loadJobs() }, 4000)
  }
  async function loadJobs(resumePending = false) {
    clearTimeout(jobTimer)
    jobTimer = undefined
    if (disposed) return
    const generation = uploadGeneration
    try {
      const ids = [...activeJobIds]
      const response = await $fetch<{ data: { items: typeof processingJobs.value } }>('/api/v1/image-jobs', {
        query: ids.length ? { ids: ids.join(',') } : undefined
      })
      if (disposed || generation !== uploadGeneration) return
      if (resumePending && !activeJobIds.size) {
        activeJobIds = new Set(response.data.items.filter((job) => pendingStates.has(job.state)).map((job) => job.id))
      }
      processingError.value = ''
      const currentJobs = response.data.items.filter((job) => activeJobIds.has(job.id))
      const completed = currentJobs.filter((job) => job.state === 'completed')
      if (completed.length) {
        for (const job of completed) activeJobIds.delete(job.id)
        await gallery.refreshPhotos()
        if (disposed || generation !== uploadGeneration) return
      }
      processingJobs.value = currentJobs.filter((job) => job.state !== 'completed')
      if (processingJobs.value.some((job) => pendingStates.has(job.state))) scheduleJobRefresh()
    } catch {
      if (disposed || generation !== uploadGeneration) return
      if (activeJobIds.size || uploading.value) processingError.value = '無法讀取背景處理狀態，請重新整理頁面。'
    }
  }
  onMounted(() => { void loadJobs(true) })
  const { duplicatePrompt, requestDuplicateDecision, decideDuplicate } = useDuplicateDecision()
  let disposed = false
  onScopeDispose(() => { disposed = true; clearTimeout(jobTimer) })

  const visiblePhotos = photos
  watch(photos, (items) => {
    const ids = new Set(items.map((photo) => photo.id))
    selectedIds.value = new Set([...selectedIds.value].filter((id) => ids.has(id)))
  })

  const selectedCount = computed(() => selectedIds.value.size)
  const pendingCount = computed(() => photos.value.filter((photo) => photo.status === 'pending').length)
  const confirmedCount = computed(() => photos.value.filter((photo) => photo.status === 'confirmed').length)

  function toggleSelection(photoId: string) {
    const nextSelection = new Set(selectedIds.value)

    if (nextSelection.has(photoId)) {
      nextSelection.delete(photoId)
    } else {
      nextSelection.add(photoId)
    }

    selectedIds.value = nextSelection
  }

  async function reviewTag(tags: readonly { id: string; version: number }[], action: 'accept' | 'reject') {
    if (reviewing.value) return
    reviewing.value = true
    reviewError.value = ''
    try {
      for (const tag of tags) {
        await $fetch(`/api/v1/photo-tags/${encodeURIComponent(tag.id)}/review`, {
          method: 'POST', body: { action, expected_version: tag.version }
        })
      }
    } catch (error) {
      reviewError.value = responseMessage(error) ?? '無法儲存標籤審核，請稍後重試。'
    } finally {
      await gallery.refreshAfterReview()
      reviewing.value = false
    }
  }

  async function addFiles(files: File[]) {
    if (uploading.value) return
    uploadGeneration++
    clearTimeout(jobTimer)
    jobTimer = undefined
    activeJobIds.clear()
    processingJobs.value = []
    processingError.value = ''
    const result = validateUploadSelection(files)
    latestIssues.value = result.issues
    if (!result.accepted.length) return
    uploading.value = true

    try {
      const clientItems = result.accepted.map((file) => ({
        file,
        clientItemId: crypto.randomUUID()
      }))
      const batchResponse = await $fetch<{ data: { id: string; items: Array<{ id: string; client_item_id: string; version: number }> } }>(
        '/api/v1/upload-batches',
        {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID() },
          body: {
            items: clientItems.map(({ file, clientItemId }) => ({
              client_item_id: clientItemId,
              original_filename: file.name,
              media_type: file.type,
              bytes: file.size
            }))
          }
        }
      )

      let uploadedCount = 0
      for (const item of batchResponse.data.items) {
        if (disposed) break
        const selected = clientItems.find(({ clientItemId }) => clientItemId === item.client_item_id)
        if (!selected) continue
        let uploadStage = '檢查同檔名照片'
        try {
          const duplicates = await $fetch<{ data: { items: DuplicatePhoto[] } }>('/api/v1/photos/duplicates', {
            method: 'POST', body: { filename: selected.file.name }
          })
          if (disposed) break
          let replacement: ReplacementChoice | undefined
          if (duplicates.data.items.length) {
            const choice = await requestDuplicateDecision({ filename: selected.file.name, bytes: selected.file.size, matches: duplicates.data.items })
            if (disposed) break
            if (!choice) continue
            replacement = choice
          }
          uploadStage = '取得上傳授權'
          const authorization = await $fetch<{ data: { upload_url: string; required_headers: Record<string, string>; version: number } }>(
            `/api/v1/upload-batches/${batchResponse.data.id}/items/${item.id}/authorize`,
            { method: 'POST', body: { expected_version: item.version } }
          )
          uploadStage = '傳送照片'
          const upload = await fetch(authorization.data.upload_url, {
            method: 'PUT',
            headers: authorization.data.required_headers,
            body: selected.file
          })
          if (!upload.ok) throw { statusCode: upload.status }

          uploadStage = '確認照片已儲存'
          const completedUpload = await $fetch<{ data: { id: string; status: string } }>(`/api/v1/upload-batches/${batchResponse.data.id}/items/${item.id}/complete`, {
            method: 'POST',
            body: { expected_version: authorization.data.version, ...(replacement ? { replacement } : {}) }
          })
          uploadedCount++
          if (completedUpload.data.status === 'completed') {
            await gallery.refreshPhotos()
          } else {
            activeJobIds.add(completedUpload.data.id)
            processingJobs.value = [...processingJobs.value, {
              id: completedUpload.data.id,
              filename: selected.file.name,
              state: completedUpload.data.status,
              error_code: null
            }]
            scheduleJobRefresh()
          }
        } catch (error) {
          const status = responseStatus(error)
          const message = responseMessage(error)
          latestIssues.value = [...latestIssues.value, {
            fileName: selected.file.name,
            reason: `${uploadStage}失敗${status ? `（HTTP ${status}）` : ''}${message ? `：${message}` : ''}。`
          }]
        }
      }
      if (uploadedCount) await loadJobs()
    } catch (error) {
      const status = responseStatus(error)
      const message = responseMessage(error)
      latestIssues.value = [...latestIssues.value, {
        fileName: '上傳批次',
        reason: `建立失敗${status ? `（HTTP ${status}）` : ''}${message ? `：${message}` : ''}。`
      }]
    } finally {
      uploading.value = false
    }
  }

  return {
    processingJobs: readonly(processingJobs), processingError: readonly(processingError), retryJobs: () => loadJobs(),
    duplicatePrompt,
    decideDuplicate,
    ...gallery,
    uploading: readonly(uploading),
    reviewing: readonly(reviewing), reviewError: readonly(reviewError), reviewTag,
    photos: readonly(photos),
    visiblePhotos,
    selectedIds: readonly(selectedIds),
    selectedCount,
    pendingCount,
    confirmedCount,
    latestIssues: readonly(latestIssues),
    clearSelection: () => { selectedIds.value = new Set() },
    toggleSelection,
    addFiles
  }
}
