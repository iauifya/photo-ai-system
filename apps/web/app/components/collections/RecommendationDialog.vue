<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import type { Album } from '../../../shared/collections'
import type { GalleryPhoto } from '~/types/gallery'
import ChapterRecommendations from './ChapterRecommendations.vue'

const props = defineProps<{ photo: GalleryPhoto; mode: 'openai' | 'mock' | null; permitted: boolean }>()
const emit = defineEmits<{ close: []; analyze: []; review: []; settings: []; manage: []; assigned: [] }>()
const dialog = shallowRef<HTMLDialogElement | null>(null)
const albums = shallowRef<Album[]>([])
const albumId = shallowRef('')
const album = computed(() => albums.value.find(item => item.id === albumId.value))
const confirmed = computed(() => props.photo.tags.some(tag => tag.reviewStatus === 'confirmed'))
const candidates = computed(() => props.photo.tags.some(tag => tag.reviewStatus === 'candidate'))
const loading = shallowRef(true)
const error = shallowRef('')
async function loadAlbums() {
  loading.value = true
  error.value = ''
  try { albums.value = (await $fetch<{ data: Album[] }>('/api/v1/albums')).data }
  catch { error.value = '無法讀取攝影集。' }
  finally { loading.value = false }
}
onMounted(() => { dialog.value?.showModal(); void loadAlbums() })
</script>

<template>
  <dialog ref="dialog" aria-label="推薦章節" @close="emit('close')">
    <header><h2>推薦章節</h2><button autofocus @click="dialog?.close()">關閉</button></header>
    <p>{{ photo.fileName }}</p>
    <p v-if="loading" role="status">正在讀取攝影集…</p>
    <p v-else-if="error" role="alert">{{ error }} <button @click="loadAlbums">重試</button></p>
    <label v-else-if="albums.length">目標攝影集
      <select v-model="albumId"><option value="">請選擇攝影集</option><option v-for="item in albums" :key="item.id" :value="item.id">{{ item.name }}</option></select>
    </label>
    <button v-if="!loading && !error && (!albums.length || (album && !album.chapters.length))" @click="emit('manage')">管理攝影集與章節</button>
    <template v-if="!confirmed">
      <p>開始推薦前，請先確認這張照片的標籤。</p>
      <button v-if="candidates" @click="emit('review')">檢視候選標籤</button>
      <button v-else @click="emit('analyze')">分析標籤</button>
    </template>
    <button v-if="!permitted" @click="emit('settings')">AI 資料處理設定</button>
    <ChapterRecommendations v-if="album" :key="album.id" :album="album" :photo="photo" :mode="mode" :permitted="permitted" :has-confirmed="confirmed" @assigned="emit('assigned')" />
  </dialog>
</template>

<style scoped>
dialog { width: min(30rem, 90vw); max-height: 80vh; overflow: auto; padding: 1.25rem; border: 1px solid var(--line); border-radius: .8rem; background: var(--surface); color: var(--ink); }
dialog::backdrop { background: #26304c77; }
header { display: flex; align-items: center; justify-content: space-between; }
h2 { margin: 0; }
button, select, :deep(button) { border: 1px solid var(--line-strong); border-radius: .4rem; padding: .45rem .7rem; background: var(--surface-tint); color: var(--ink); cursor: pointer; }
</style>
