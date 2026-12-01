<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useGalleryWorkspace } from '~/composables/useGalleryWorkspace'
import GalleryToolbar from './GalleryToolbar.vue'
import PhotoGrid from './PhotoGrid.vue'
import UploadPanel from './UploadPanel.vue'
import DuplicateUploadPrompt from './DuplicateUploadPrompt.vue'
import GalleryPagination from './GalleryPagination.vue'
import AiAnalysisPanel from './AiAnalysisPanel.vue'
import RecommendationDialog from '../collections/RecommendationDialog.vue'
import CollectionManager from '../collections/CollectionManager.vue'

const {
  query,
  filters,
  hasFilters,
  clearFilters,
  visiblePhotos,
  selectedIds,
  selectedCount,
  pendingCount,
  confirmedCount,
  latestIssues,
  uploading,
  reviewing,
  reviewError,
  reviewTag,
  processingJobs,
  processingError,
  retryJobs,
  duplicatePrompt,
  decideDuplicate,
  loading,
  loadError,
  currentPage,
  totalPages,
  totalPhotos,
  pageSize,
  retryPhotos,
  goToPage,
  toggleSelection,
  clearSelection,
  refreshAfterReview,
  addFiles
} = useGalleryWorkspace()

const analysis = shallowRef<InstanceType<typeof AiAnalysisPanel> | null>(null)
const collections = shallowRef<InstanceType<typeof CollectionManager> | null>(null)
const recommendationPhotoId = shallowRef('')
function reviewSelectedTags(photoId = selectedPhoto.value?.id) {
  const dialog = document.getElementById(`photo-tags-${photoId}`)
  if (dialog instanceof HTMLDialogElement) dialog.showModal()
}
const recommendationMode=shallowRef<'openai'|'mock'|null>(null)
const recommendationPermitted=shallowRef(false)
const selectedPhoto=computed(()=>selectedIds.value.size===1 ? visiblePhotos.value.find(p=>selectedIds.value.has(p.id)) : undefined)
const selectedPhotos = computed(() => visiblePhotos.value.filter(photo => selectedIds.value.has(photo.id)))
const pendingReview = computed(() => selectedPhotos.value.filter(photo =>
  photo.status !== 'analyzing' && photo.tags.some(tag => tag.reviewStatus === 'candidate')
))
const analyzingCount = computed(() => selectedPhotos.value.filter(photo => photo.status === 'analyzing').length)
const analysisIds = computed(() => new Set(selectedPhotos.value
  .filter(photo => photo.status !== 'analyzing' && !pendingReview.value.includes(photo))
  .map(photo => photo.id)))
const primaryAction = computed(() => {
  if (pendingReview.value.length) return 'review'
  if (selectedPhoto.value?.status === 'confirmed') return 'recommend'
  if (analysisIds.value.size) return 'analyze'
  return selectedPhoto.value ? 'recommend' : 'clear'
})
const uploadFeedback = computed(() => latestIssues.value.map((issue) => `${issue.fileName}：${issue.reason}`))
</script>

<template>
  <main class="workspace" :class="{ selecting: selectedCount }">
    <header class="workspace-header">
      <div>
        <p class="workspace-context">私人工作區 / 我的照片</p>
        <h1 class="workspace-title">把判斷留給你，讓整理先走一步。</h1>
        <p class="workspace-intro">上傳的照片會保存在私人圖庫，重新整理後仍可繼續查看。AI 分析需由你同意並選取照片後才會開始。</p>
      </div>
      <dl class="review-ledger" aria-label="已載入照片的整理狀態">
        <div><dt>待確認</dt><dd>{{ pendingCount }}</dd></div>
        <div><dt>已確認</dt><dd>{{ confirmedCount }}</dd></div>
        <div><dt>已選取</dt><dd>{{ selectedCount }}</dd></div>
      </dl>
    </header>

    <UploadPanel :disabled="uploading" @files-selected="addFiles" />
    <DuplicateUploadPrompt v-if="duplicatePrompt" :prompt="duplicatePrompt" @decide="decideDuplicate" />
    <section v-if="uploading || uploadFeedback.length || processingJobs.length || processingError" aria-label="圖片背景處理狀態" class="upload-feedback">
      <h2>圖片處理狀態</h2>
      <p v-if="uploading && !duplicatePrompt" role="status">正在檢查並保存照片…</p>
      <p v-if="processingError" role="alert">{{ processingError }} <button type="button" @click="retryJobs">重試</button></p>
      <ul v-if="uploadFeedback.length">
        <li v-for="(issue, index) in uploadFeedback" :key="index">{{ issue }}</li>
      </ul>
      <ul v-if="processingJobs.length">
        <li v-for="job in processingJobs" :key="job.id">
          {{ job.filename }}：{{ job.state === 'completed' ? '已完成' : job.state === 'rejected' ? '圖片驗證失敗' : job.state === 'failed' ? '處理失敗，請稍後重試' : '處理中' }}
          <span v-if="job.error_code">（{{ job.error_code }}）</span>
        </li>
      </ul>
    </section>
    <AiAnalysisPanel ref="analysis" :selected-ids="analysisIds" @updated="refreshAfterReview" @availability="(mode,permitted)=>{recommendationMode=mode;recommendationPermitted=permitted}" />
    <CollectionManager ref="collections" @changed="(filters.album_id || filters.chapter_id) && retryPhotos()" />
    <GalleryToolbar v-model:query="query" v-model:filters="filters" :has-filters="hasFilters" @clear="clearFilters" :visible-count="visiblePhotos.length" :selected-count="selectedCount" :pending-count="pendingCount" />
    <p v-if="reviewError" role="alert">{{ reviewError }}</p>
    <p v-if="loading" role="status">正在讀取私人圖庫…</p>
    <p v-if="loadError" role="alert">{{ loadError }} <button type="button" :disabled="loading" @click="retryPhotos">重新載入</button></p>
    <p v-if="!loading && !loadError && !visiblePhotos.length && !hasFilters" role="status">私人圖庫尚無照片，請選取照片開始上傳。</p>
    <PhotoGrid v-else-if="visiblePhotos.length || (!loading && !loadError)" :photos="visiblePhotos" :selected-ids="selectedIds" :reviewing="reviewing" @toggle-selected="toggleSelection" :review-error="reviewError" @review-tags="reviewTag" />
    <GalleryPagination :current-page="currentPage" :total-pages="totalPages" :total-photos="totalPhotos" :page-size="pageSize" :loading="loading" @change-page="goToPage" />
    <section v-if="selectedCount" class="selection-bar" aria-label="已選照片操作">
      <strong aria-live="polite">已選 {{ selectedCount }} 張</strong>
      <button v-if="pendingReview.length" :class="{ primary: primaryAction === 'review' }" type="button" @click="reviewSelectedTags(pendingReview[0]?.id)">待確認（{{ pendingReview.length }} 張）・檢視標籤</button>
      <span v-if="analyzingCount" role="status">分析中（{{ analyzingCount }} 張）</span>
      <button v-if="analysisIds.size" :class="{ primary: primaryAction === 'analyze' }" type="button" :disabled="analysisIds.size > 20" @click="analysis?.open('analysis')">{{ recommendationMode === 'mock' ? '模擬分析標籤' : analysisIds.size === 1 && selectedCount === 1 ? '分析標籤' : `分析這 ${analysisIds.size} 張照片的標籤` }}</button>
      <button v-if="selectedPhoto" :class="{ primary: primaryAction === 'recommend' }" type="button" @click="recommendationPhotoId = selectedPhoto.id">推薦章節</button>
      <button :class="{ primary: primaryAction === 'clear' }" type="button" @click="clearSelection">取消選取</button>
      <small v-if="selectedCount > 1">章節推薦一次限選 1 張</small>
    </section>
    <RecommendationDialog v-if="selectedPhoto && selectedPhoto.id === recommendationPhotoId"
      :photo="selectedPhoto" :mode="recommendationMode" :permitted="recommendationPermitted"
      @close="recommendationPhotoId = ''" @settings="analysis?.open('settings')" @analyze="analysis?.open('analysis')"
      @review="reviewSelectedTags" @manage="recommendationPhotoId = ''; collections?.showManager()"
      @assigned="(filters.album_id || filters.chapter_id) && refreshAfterReview()" />
  </main>
</template>

<style scoped>
.workspace { width: min(100% - 2rem, 76rem); margin: 0 auto; padding: clamp(1.25rem, 4vw, 3.5rem) 0; }.workspace-header { display: flex; justify-content: space-between; gap: 2rem; padding-bottom: 2rem; }.workspace-context { margin: 0 0 .65rem; color: var(--accent-deep); font-size: .85rem; font-weight: 750; letter-spacing: .025em; }.workspace-title { max-width: 15ch; margin: 0; font-size: clamp(2.05rem, 5vw, 4rem); letter-spacing: -.065em; line-height: .98; }.workspace-intro { max-width: 37rem; margin: 1rem 0 0; color: var(--ink-muted); line-height: 1.7; }.review-ledger { display: grid; grid-template-columns: repeat(3, minmax(4.5rem, 1fr)); align-self: end; margin: 0; border-left: 1px solid var(--line); }.review-ledger div { padding: .15rem 1rem; border-right: 1px solid var(--line); }.review-ledger dt { color: var(--ink-muted); font-size: .76rem; }.review-ledger dd { margin: .3rem 0 0; color: var(--accent-deep); font-size: 1.55rem; font-weight: 750; }.upload-feedback { margin: .75rem 0 0; padding: .75rem .9rem; border-left: 3px solid var(--denim); background: color-mix(in srgb, var(--highlight) 48%, var(--ice-blue)); color: var(--ink); line-height: 1.55; } @media (max-width: 50rem) { .workspace-header { flex-direction: column; }.review-ledger { align-self: stretch; }.review-ledger div { padding-left: .75rem; padding-right: .75rem; } }
.workspace.selecting { padding-bottom: calc(12rem + env(safe-area-inset-bottom)); }
.selection-bar { position: fixed; z-index: 5; bottom: max(.75rem, env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); width: max-content; max-width: calc(100% - 1.5rem); box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .5rem; padding: .7rem 1rem; border: 1px solid var(--line-strong); border-radius: .8rem; background: var(--surface); box-shadow: 0 .25rem 1.25rem #45507333; }
.selection-bar button { padding: .5rem .75rem; border: 1px solid var(--line); border-radius: .5rem; background: var(--surface-tint); color: var(--ink); cursor: pointer; }
.selection-bar button.primary { background: var(--dusk); color: white; }
</style>
