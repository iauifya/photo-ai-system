<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import type { Album } from '../../../shared/collections'
import type { GalleryFilters } from '~/composables/usePersistedGallery'

defineProps<{
  hasFilters: boolean
  visibleCount: number
  selectedCount: number
  pendingCount: number
}>()

const query = defineModel<string>('query', { default: '' })
const filters = defineModel<GalleryFilters>('filters', { required: true })
const emit = defineEmits<{ clear: [] }>()
function setFilter(key: Exclude<keyof GalleryFilters, 'tags'>, event: Event) {
  const control = event.target as HTMLInputElement | HTMLSelectElement
  filters.value = { ...filters.value, [key]: control.value, ...(key === 'album_id' ? { chapter_id: '' } : {}) }
}
const choices = [
  { key: 'review_status', label: '確認狀態', options: [['pending','尚無審核結果'],['candidate','待確認'],['confirmed','已確認'],['rejected','已拒絕']] },
  { key: 'analysis_status', label: '分析狀態', options: [['not_requested','已保存／尚未分析'],['queued','排隊中'],['processing','分析中'],['completed','已完成'],['failed','失敗'],['blocked','已停止']] }
] as const
const albums = shallowRef<Album[]>([])
const tagOptions = shallowRef<string[]>([])
const loadingOptions = shallowRef(false)
const optionError = shallowRef('')
const tagSearch = shallowRef('')
const tagsOpen = shallowRef(false)
const chapters = computed(() => albums.value.find(album => album.id === filters.value.album_id)?.chapters ?? [])
const matchingTags = computed(() => tagOptions.value.filter(tag => tag.toLocaleLowerCase().includes(tagSearch.value.trim().toLocaleLowerCase())))
async function loadOptions() {
  if (loadingOptions.value) return
  loadingOptions.value = true
  optionError.value = ''
  try {
    const options = await $fetch<{ tags: string[]; albums: Album[] }>('/api/v1/gallery-filter-options')
    tagOptions.value = options.tags
    albums.value = options.albums
  } catch { optionError.value = '無法讀取篩選選項。' }
  finally { loadingOptions.value = false }
}
function toggleTag(tag: string) {
  const tags = filters.value.tags.includes(tag) ? filters.value.tags.filter(value => value !== tag) : [...filters.value.tags, tag]
  filters.value = { ...filters.value, tags }
}
function closeTags() {
  tagsOpen.value = false
  tagSearch.value = ''
}
function onFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) closeTags()
}
function onToggle(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) void loadOptions()
  else closeTags()
}
</script>

<template>
  <section class="toolbar" aria-label="圖庫篩選工具">
    <div class="toolbar-search">
      <label class="field-label" for="gallery-search">搜尋檔名或標籤</label>
      <input id="gallery-search" v-model="query" class="search-input" type="search" maxlength="120" placeholder="例如：風景 暖色" />
    </div>

    <button v-if="hasFilters" type="button" class="clear-filters" @click="emit('clear')">清除全部條件</button>
    <details class="advanced" @toggle="onToggle">
      <summary>組合篩選</summary>
      <p v-if="optionError" role="alert">{{ optionError }} <button type="button" @click="loadOptions">重試</button></p>
      <div class="filter-fields">
        <div class="tag-picker" @focusout="onFocusOut" @keydown.esc="closeTags">
          <label>照片標籤（符合任一個）
            <input v-model="tagSearch" type="search" class="search-input" placeholder="搜尋或選擇標籤" autocomplete="off"
              @focus="tagsOpen = true" @click="tagsOpen = true" @input="tagsOpen = true" @keydown.down.prevent="tagsOpen = true" />
          </label>
          <div v-if="tagsOpen" class="tag-menu" role="group" aria-label="可選標籤">
            <label v-for="tag in matchingTags" :key="tag"><input type="checkbox" :checked="filters.tags.includes(tag)" @change="toggleTag(tag)" />{{ tag }}</label>
            <span v-if="!matchingTags.length">{{ loadingOptions ? '載入中…' : '沒有符合的標籤' }}</span>
          </div>
          <div v-if="filters.tags.length" class="chosen-tags">
            <button v-for="tag in filters.tags" :key="tag" type="button" :aria-label="`移除篩選標籤 ${tag}`" @click="toggleTag(tag)">{{ tag }} ×</button>
          </div>
        </div>
        <label v-for="field in choices" :key="field.key">
          {{ field.label }}
          <select class="status-select" :value="filters[field.key]" @change="setFilter(field.key, $event)">
            <option value="">全部</option>
            <option v-for="[value, label] in field.options" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label>拍攝日期
          <input type="date" class="search-input" :value="filters.captured" @input="setFilter('captured', $event)" />
        </label>
        <label>攝影集名稱
          <select class="status-select" :value="filters.album_id" @change="setFilter('album_id', $event)">
            <option value="">全部攝影集</option>
            <option v-for="album in albums" :key="album.id" :value="album.id">{{ album.name }}</option>
          </select>
        </label>
        <label>章節名稱
          <select class="status-select" :value="filters.chapter_id" :disabled="!chapters.length" @change="setFilter('chapter_id', $event)">
            <option value="">{{ !filters.album_id ? '請先選擇攝影集' : chapters.length ? '全部章節' : '尚無章節' }}</option>
            <option v-for="chapter in chapters" :key="chapter.id" :value="chapter.id">{{ chapter.name }}</option>
          </select>
        </label>
      </div>
    </details>
    <p class="toolbar-summary">
      本頁顯示 {{ visibleCount }} 張
      <span v-if="selectedCount">，已選 {{ selectedCount }} 張</span>
      <span v-if="pendingCount">，其中 {{ pendingCount }} 張待確認</span>
    </p>
  </section>
</template>

<style scoped>
.toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1rem 1.5rem; align-items: end; padding: 1.25rem 0; border-bottom: 1px solid var(--line); }
.toolbar-search { min-width: 0; }
.advanced { grid-column: 1 / -1; }
.advanced summary, .clear-filters { cursor: pointer; }
.clear-filters { padding: .65rem 1rem; border: 1px solid var(--line-strong); border-radius: .65rem; background: var(--surface); color: var(--accent-deep); font: inherit; }
.filter-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: .85rem; margin-top: .8rem; }
.filter-fields label { display: grid; gap: .3rem; font-size: .85rem; }
.field-label { display: block; margin-bottom: .45rem; color: var(--ink-muted); font-size: .82rem; font-weight: 650; }
.search-input, .status-select { width: 100%; min-height: 2.8rem; border: 1px solid var(--line-strong); border-radius: .65rem; background: var(--surface); color: var(--ink); font: inherit; }
.search-input { padding: 0 .9rem; }
.status-select { padding: 0 .75rem; }
.tag-picker { position: relative; align-self: start; }
.tag-menu { position: absolute; z-index: 4; width: 100%; max-height: 15rem; overflow: auto; padding: .4rem; border: 1px solid var(--line-strong); border-radius: .55rem; background: var(--surface); }
.tag-menu label { display: flex; align-items: center; padding: .35rem; cursor: pointer; }
.chosen-tags { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .35rem; }
.chosen-tags button { border: 1px solid var(--line); border-radius: .4rem; background: var(--surface-tint); color: var(--ink); cursor: pointer; }
.toolbar-summary { grid-column: 1 / -1; margin: 0; color: var(--ink-muted); font-size: .9rem; }
@media (max-width: 42rem) { .toolbar { grid-template-columns: 1fr; }  }
</style>
