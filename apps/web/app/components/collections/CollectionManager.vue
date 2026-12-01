<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import type { Album, CollectionCommand, CollectionItem, DeletePreview } from '../../../shared/collections'
import CollectionEditor from './CollectionEditor.vue'
import CollectionList from './CollectionList.vue'

const details = shallowRef<HTMLDetailsElement | null>(null)
function showManager() {
  if (details.value) { details.value.open = true; details.value.scrollIntoView({ block: 'center' }) }
}
defineExpose({ showManager })
const albums = shallowRef<Album[]>([])
const selectedId = shallowRef('')
const selected = computed(() => albums.value.find(a=>a.id===selectedId.value))
type Target = { album:string|null; item?:CollectionItem }
const editor = shallowRef<Target|null>(null)
const deletion = shallowRef<{album:string|null;item:CollectionItem;preview:DeletePreview}|null>(null)
const busy = shallowRef(false)
const loaded = shallowRef(false)
const error = shallowRef('')
const notice = shallowRef('')
const locked = computed(()=>busy.value || !!editor.value || !!deletion.value)
const emit = defineEmits<{changed:[]}>()

async function refresh(prefer=selectedId.value) {
  const result=await $fetch<{data:Album[]}>('/api/v1/albums')
  albums.value=result.data
  selectedId.value=result.data.find(a=>a.id===prefer)?.id ?? result.data[0]?.id ?? ''
  loaded.value=true
}
async function reload() {
  if (busy.value) return
  busy.value=true
  error.value=''
  notice.value=''
  editor.value=null
  deletion.value=null
  try { await refresh() } catch {error.value='無法讀取攝影集，請重試。'}
  finally {busy.value=false}
}
function start(album:string|null,item?:CollectionItem) {
  error.value=''
  notice.value=''
  editor.value={album,item}
}
async function run(album:string|null, command:CollectionCommand, item?:CollectionItem) {
  if (busy.value) return
  busy.value=true
  error.value=''
  notice.value=''
  try {
    const url=album ? `/api/v1/albums/${album}/chapters` : '/api/v1/albums'
    const {data}=await $fetch<{data:{id:string;preview?:DeletePreview}}>(url,{method:'POST',body:command})
    if (command.action==='preview' && item && data.preview) {
      deletion.value={album,item,preview:data.preview}
      return
    }
    editor.value=null
    deletion.value=null
    notice.value=command.action==='delete' ? '已刪除。' : '已儲存。'
    emit('changed')
    try {await refresh(!album && command.action==='create' ? data.id : selectedId.value)}
    catch {error.value='變更已保存，請重新載入清單。'}
  } catch (e) {
    const err=e as {statusCode?:number;data?:{data?:{message?:string}}}
    error.value=err.data?.data?.message ?? '無法完成操作，請重新載入後再試。'
    if (err.statusCode===409 || err.statusCode===404) deletion.value=null
  } finally {busy.value=false}
}
function save(name:string,description:string) {
  if (!editor.value) return
  const {album,item}=editor.value
  void run(album,item ? {action:'edit',id:item.id,version:item.version,name,description} : {action:'create',name,description})
}
function move(album:string|null,item:CollectionItem,neighbor:CollectionItem,direction:'up'|'down') {
  void run(album,{action:'move',id:item.id,version:item.version,neighbor:neighbor.id,neighborVersion:neighbor.version,direction})
}
function preview(album:string|null,item:CollectionItem) {
  void run(album,{action:'preview',id:item.id,version:item.version},item)
}
function confirmDelete() {
  if (!deletion.value) return
  const {item,album,preview}=deletion.value
  void run(album,{action:'delete',id:item.id,version:item.version,token:preview.token})
}
function opened(event:Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !loaded.value) void reload()
}
</script>
<template>
  <details ref="details" class="collections" @toggle="opened">
    <summary>攝影集與章節</summary>
    <div v-if="loaded" class="columns">
      <CollectionList title="攝影集" :items="albums" :selected="selectedId" :busy="locked"
        @select="selectedId=$event" @add="start(null)" @edit="start(null,$event)" @remove="preview(null,$event)"
        @move="(a,b,d)=>move(null,a,b,d)" />
      <CollectionList v-if="selected" :key="selected.id" title="章節" :items="selected.chapters" :busy="locked"
        @add="start(selectedId)" @edit="start(selectedId,$event)" @remove="preview(selectedId,$event)"
        @move="(a,b,d)=>move(selectedId,a,b,d)" />
    </div>
    <CollectionEditor v-if="editor" :label="editor.album ? '章節' : '攝影集'" :item="editor.item" :busy="busy" @save="save" @cancel="editor=null" />
    <section v-if="deletion" class="confirm" aria-label="確認刪除">
      <strong>確定刪除「{{ deletion.item.name }}」？</strong>
      <p>將移除 {{ deletion.preview.chapterCount }} 個章節、{{ deletion.preview.linkCount }} 筆照片關聯及 {{ deletion.preview.recommendationCount }} 筆推薦。原始照片保留在圖庫中。</p>
      <button type="button" :disabled="busy" @click="confirmDelete">確認刪除</button>
      <button type="button" :disabled="busy" @click="deletion=null">取消</button>
    </section>
    <p v-if="busy || notice" role="status">{{ busy ? '處理中…' : notice }}</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="reload">重新載入</button></p>
  </details>
</template>
<style scoped>
.collections{margin:1rem 0;padding:1rem;border:1px solid var(--line);border-radius:.8rem;background:var(--surface)}
summary{font-weight:700;cursor:pointer}.columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1.5rem}
.confirm{margin:.8rem 0;padding:1rem;background:var(--surface-tint)}.collections :deep(button){font:inherit;border:1px solid var(--line-strong);border-radius:.4rem;padding:.3rem .65rem;cursor:pointer}.collections :deep(button:disabled){opacity:.5;cursor:default}
</style>
