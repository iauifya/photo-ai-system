<script setup lang="ts">
defineProps<{
  currentPage: number
  totalPages: number
  totalPhotos: number
  pageSize: number
  loading: boolean
}>()
const emit = defineEmits<{ changePage: [page: number] }>()
function selectPage(event: Event) {
  emit('changePage', Number((event.target as HTMLSelectElement).value))
}
</script>

<template>
  <nav class="gallery-pagination" aria-label="照片分頁" :aria-busy="loading">
    <p class="page-summary" aria-live="polite">共 {{ totalPhotos }} 張照片，每頁 {{ pageSize }} 張</p>
    <div class="page-controls">
      <button type="button" :disabled="loading || currentPage <= 1 || !totalPhotos" @click="emit('changePage', currentPage - 1)">上一頁</button>
      <label class="page-picker">
        <span class="visually-hidden">跳至頁碼</span>
        <select :value="currentPage" :disabled="loading || !totalPhotos" @change="selectPage">
          <option v-for="page in totalPages" :key="page" :value="page">第 {{ page }} 頁</option>
        </select>
        <span>／共 {{ totalPages }} 頁</span>
      </label>
      <button type="button" :disabled="loading || currentPage >= totalPages || !totalPhotos" @click="emit('changePage', currentPage + 1)">下一頁</button>
    </div>
  </nav>
</template>

<style scoped>
.gallery-pagination { padding: 0 0 2rem; text-align: center; }
.page-summary { color: var(--ink-muted); font-size: .9rem; }
.page-controls { display: flex; align-items: center; justify-content: center; gap: .75rem; flex-wrap: wrap; }
.page-picker { display: flex; align-items: center; gap: .5rem; }
.page-controls button, .page-picker select { min-height: 2.75rem; padding: .5rem .8rem; border: 1px solid var(--line-strong); border-radius: .5rem; background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
.page-controls button:disabled, .page-picker select:disabled { opacity: .5; cursor: default; }
</style>
