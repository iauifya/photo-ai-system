<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import TagChip from './TagChip.vue'
import type { GalleryPhoto } from '~/types/gallery'

const props = defineProps<{
  photo: GalleryPhoto
  selected: boolean
  reviewError: string
  reviewing: boolean
}>()

const emit = defineEmits<{
  toggleSelected: [photoId: string]
  reviewTags: [tags: readonly { id: string; version: number }[], action: 'accept' | 'reject']
}>()

const statusLabel = computed(() => ({
  stored: '已保存／尚未分析',
  analyzing: 'AI 分析中',
  pending: '待確認',
  confirmed: '已確認',
  rejected: '標籤已全部拒絕',
  partial: '部分完成',
  failed: '需要重試'
})[props.photo.status])
const sortedTags = computed(() => [...props.photo.tags].filter(tag => tag.reviewStatus !== 'rejected')
  .sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1) || a.id.localeCompare(b.id)))
const candidates = computed(() => sortedTags.value.filter(tag => tag.reviewStatus === 'candidate'))
const needsTagReview = computed(() => props.photo.status !== 'analyzing' && candidates.value.length > 0)
const dialog = shallowRef<HTMLDialogElement | null>(null)
const confirmingInDialog = shallowRef(false)
function confirmRemaining() {
  confirmingInDialog.value = true
  emit('reviewTags', candidates.value, 'accept')
}
watch(() => props.reviewing, (busy) => {
  if (busy || !confirmingInDialog.value) return
  confirmingInDialog.value = false
  if (!props.reviewError && !candidates.value.length) dialog.value?.close()
})
const imageFailed = shallowRef(false)
const imageAttempt = shallowRef(0)
const imageUrl = computed(() => imageAttempt.value && props.photo.previewUrl
  ? `${props.photo.previewUrl}${props.photo.previewUrl.includes('?') ? '&' : '?'}retry=${imageAttempt.value}` : props.photo.previewUrl)
function retryImage() { imageFailed.value = false; imageAttempt.value++ }
</script>

<template>
  <article class="photo-card" :class="{ 'photo-card--selected': selected, 'photo-card--needs-review': needsTagReview }">
    <div class="photo-visual" :class="`photo-visual--${photo.cover}`">
      <img v-if="photo.previewUrl && !imageFailed" class="photo-preview" :src="imageUrl" :alt="photo.fileName" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed = true" />
      <span v-else class="photo-grain" aria-hidden="true"></span>
      <input type="checkbox" class="selection-toggle" :checked="selected" :aria-label="`選取 ${photo.fileName}`" @change="emit('toggleSelected', photo.id)" />
      <span class="status-chip" :class="`status-chip--${photo.status}`">{{ needsTagReview && photo.status !== 'failed' ? '標籤待確認' : statusLabel }}</span>
    </div>
    <div class="photo-details">
      <p v-if="imageFailed" role="status">照片暫時無法顯示。<button type="button" @click="retryImage">重試讀取</button></p>
      <p class="photo-date">{{ photo.capturedAt }}</p>
      <p v-if="photo.hasGps" class="photo-date">EXIF GPS 已擷取，地點名稱未解析</p>
      <h3 class="photo-name">{{ photo.fileName }}</h3>
      <ul v-if="sortedTags.length" class="tag-list" aria-label="分數最高的標籤">
        <TagChip v-for="tag in sortedTags.slice(0, 3)" :key="tag.id" :tag="tag" :busy="reviewing" />
        <li><button type="button" class="more-tags" aria-haspopup="dialog" :aria-label="`查看全部 ${sortedTags.length} 個標籤`" @click="dialog?.showModal()">…</button></li>
      </ul>
      <p v-else class="empty-tags">尚未取得可用的標籤。</p>
      <button v-if="candidates.length && sortedTags.length <= 3" class="confirm-tags" type="button" :disabled="reviewing" @click="emit('reviewTags', candidates, 'accept')">確認剩餘標籤（{{ candidates.length }}）</button>
      <dialog :id="`photo-tags-${photo.id}`" ref="dialog" class="tag-dialog" :aria-label="`${photo.fileName} 的全部標籤`">
        <header><h3>{{ photo.fileName }} 的全部標籤</h3><button type="button" autofocus @click="dialog?.close()">關閉</button></header>
        <p>按 × 拒絕標籤，再一次確認剩餘的候選標籤。</p>
        <ul class="tag-list">
          <TagChip v-for="tag in sortedTags" :key="tag.id" :tag="tag" :busy="reviewing" detailed @reject="emit('reviewTags', [tag], 'reject')" />
        </ul>
        <p v-if="!sortedTags.length">沒有剩餘標籤。</p>
        <p v-if="reviewError" role="alert">{{ reviewError }}</p>
        <button v-if="candidates.length" class="confirm-tags" type="button" :disabled="reviewing" @click="confirmRemaining">{{ confirmingInDialog ? '儲存中…' : `確認剩餘標籤（${candidates.length}）` }}</button>
      </dialog>
    </div>
  </article>
</template>

<style scoped>
.photo-card { overflow: hidden; border: 1px solid var(--line); border-radius: .9rem; background: var(--surface); transition: border-color .18s ease, transform .18s ease; }
.photo-card--selected { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 20%, transparent); transform: translateY(-2px); }
.photo-card--needs-review { outline: 2px solid var(--dusk); border-color: var(--dusk); }
.photo-card--needs-review .status-chip { background: var(--dusk); color: white; }
.photo-visual { position: relative; min-height: 11.5rem; overflow: hidden; background: var(--dusk); }
.photo-visual--harbor { background: linear-gradient(145deg, var(--ice-blue) 0 33%, var(--denim) 34% 54%, var(--dusk) 55% 100%); }
.photo-visual--forest { background: linear-gradient(145deg, var(--ice-blue) 0 28%, var(--denim) 29% 61%, var(--dusk) 62% 100%); }
.photo-visual--studio { background: linear-gradient(145deg, var(--ice-blue) 0 34%, var(--denim) 35% 63%, var(--dusk) 64% 100%); }
.photo-visual--market { background: linear-gradient(145deg, var(--ice-blue) 0 30%, var(--denim) 31% 58%, var(--dusk) 59% 100%); }
.photo-visual--upload { background: linear-gradient(145deg, var(--ice-blue) 0 35%, var(--denim) 36% 62%, var(--dusk) 63% 100%); }
.photo-grain { position: absolute; inset: 0; background-image: radial-gradient(circle at 25% 25%, rgba(255,255,255,.3) 0 1px, transparent 1.4px), linear-gradient(130deg, transparent 0 42%, rgba(255,255,255,.14) 43% 46%, transparent 47%); background-size: 7px 7px, auto; opacity: .42; mix-blend-mode: soft-light; }
.photo-preview { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.selection-toggle { position: absolute; top: .7rem; left: .7rem; width: 1.65rem; height: 1.65rem; margin: 0; cursor: pointer; accent-color: var(--dusk); }
.status-chip { position: absolute; right: .7rem; bottom: .7rem; padding: .35rem .55rem; border-radius: .4rem; background: var(--surface-tint); color: var(--ink); font-size: .75rem; font-weight: 750; }
.status-chip--pending, .status-chip--analyzing { color: var(--accent-deep); }.status-chip--confirmed { color: var(--ink); }.status-chip--partial { color: var(--accent-deep); }.status-chip--failed { color: var(--ink); }
.photo-details { padding: 1rem; }.photo-date { margin: 0; color: var(--ink-muted); font-size: .78rem; }.photo-name { overflow: hidden; margin: .35rem 0 .8rem; font-size: .98rem; text-overflow: ellipsis; white-space: nowrap; }
.tag-list { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; margin: 0; padding: 0; list-style: none; }
.more-tags, .confirm-tags, .tag-dialog button { border: 1px solid var(--line); border-radius: .4rem; background: var(--surface); color: var(--ink); padding: .3rem .55rem; cursor: pointer; }
.confirm-tags, .tag-dialog .confirm-tags { margin-top: .75rem; border-color: var(--dusk); background: var(--dusk); color: white; }
.empty-tags { margin: 0; color: var(--ink-muted); font-size: .82rem; }
.tag-dialog { width: min(30rem, 88vw); max-height: 80vh; overflow: auto; box-sizing: border-box; padding: 1.25rem; border: 1px solid var(--line); border-radius: .9rem; color: var(--ink); background: var(--surface); }
.tag-dialog::backdrop { background: color-mix(in srgb, var(--dusk) 55%, transparent); }
.tag-dialog header { display: flex; justify-content: space-between; align-items: start; gap: 1rem; }
.tag-dialog h3 { margin: 0; overflow-wrap: anywhere; }
.tag-dialog header button { flex-shrink: 0; }
</style>
