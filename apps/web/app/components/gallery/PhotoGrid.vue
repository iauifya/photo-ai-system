<script setup lang="ts">
import type { GalleryPhoto } from '~/types/gallery'
import PhotoCard from './PhotoCard.vue'

defineProps<{
  photos: readonly GalleryPhoto[]
  selectedIds: ReadonlySet<string>
  reviewError: string
  reviewing: boolean
}>()

const emit = defineEmits<{
  toggleSelected: [photoId: string]
  reviewTags: [tags: readonly { id: string; version: number }[], action: 'accept' | 'reject']
}>()
</script>

<template>
  <section class="photo-grid" aria-label="照片圖庫">
    <PhotoCard
      v-for="photo in photos"
      :key="photo.id"
      :photo="photo"
      :selected="selectedIds.has(photo.id)"
      :reviewing="reviewing"
      :review-error="reviewError"
      @toggle-selected="emit('toggleSelected', $event)"
      @review-tags="(tags, action) => emit('reviewTags', tags, action)"
    />
    <p v-if="!photos.length" class="empty-state">找不到符合目前條件的照片。請清除篩選，或換個關鍵字。</p>
  </section>
</template>

<style scoped>
.photo-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(13.5rem, 1fr)); gap: 1rem; padding: 1.25rem 0 2rem; }.empty-state { grid-column: 1 / -1; margin: 1rem 0; padding: 2rem; border: 1px dashed var(--line-strong); border-radius: .8rem; color: var(--ink-muted); text-align: center; }
</style>
