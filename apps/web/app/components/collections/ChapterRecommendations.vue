<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import type {Album} from '../../../shared/collections'
const props=defineProps<{album:Album; photo?:{id:string;fileName:string}; mode:'openai'|'mock'|null; permitted:boolean; hasConfirmed:boolean}>()
const emit=defineEmits<{assigned:[]}>()
interface Candidate {id:string;name:string;rank:number;reason:string;confidence:number;status:string;version:number}
interface Job {state:string;error_code:string|null;mock:boolean;stale:boolean;candidates:Candidate[]}
const job=ref<Job|null>(null)
const busy=ref(false)
const loading=ref(false)
const error=ref('')
const reload=ref(0)
const scope=computed(()=>props.photo ? `/api/v1/photos/${props.photo.id}/chapter-recommendations` : '')
const pending=computed(()=>job.value && ['queued','dispatched','processing'].includes(job.value.state))
watch([scope,()=>props.album,reload],([url,album],_,cleanup)=>{
  const controller=new AbortController()
  let timer:ReturnType<typeof setTimeout>
  cleanup(()=>{controller.abort();clearTimeout(timer)})
  job.value=null
  error.value=''
  loading.value=!!url
  if(!url) return
  async function poll() {
    try {
      const res=await $fetch<{data:Job|null}>(url,{query:{album_id:album.id},signal:controller.signal})
      if(controller.signal.aborted) return
      job.value=res.data
      if(pending.value) timer=setTimeout(poll,3000)
    } catch { if(!controller.signal.aborted) error.value='無法讀取推薦，請重新載入。' }
    finally {if(!controller.signal.aborted) loading.value=false}
  }
  void poll()
},{immediate:true})
async function submit(candidate?:Candidate,action?:'accept'|'reject') {
  if(busy.value || !scope.value) return
  const url=scope.value, album=props.album.id
  busy.value=true
  error.value=''
  try {
    if(candidate && action){
      await $fetch(`/api/v1/chapter-recommendations/${candidate.id}`,{method:'PATCH',body:{action,expected_version:candidate.version}})
      if(action==='accept') emit('assigned')
    } else {
      await $fetch(url,{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:{album_id:album}})
    }
    if(url===scope.value && album===props.album.id) reload.value++
  } catch(e) {
    if(url===scope.value && album===props.album.id) error.value=(e as {data?:{data?:{message?:string}}}).data?.data?.message ?? '無法完成章節推薦操作，請重新載入。'
  } finally {busy.value=false}
}
</script>
<template>
  <section class="recommend" aria-label="章節推薦">
    <h3>章節推薦</h3>
    <p v-if="!photo">在圖庫勾選一張照片，即可查看或產生「{{ album.name }}」的推薦。</p>
    <template v-else>
      <p>{{ photo.fileName }} → {{ album.name }}</p>
      <p v-if="!album.chapters.length">請先新增章節。</p>
      <p v-else-if="!permitted">請先確認 AI 資料處理設定。</p>
      <template v-else-if="hasConfirmed">
        <p v-if="mode==='openai'">將傳送照片衍生檔、已確認標籤與本攝影集的章節名稱和敘事描述至 OpenAI。每次推薦會另外計費。</p>
        <button type="button" :disabled="busy || loading || !!pending" @click="submit()">{{ mode==='mock' ? '產生模擬章節推薦' : '開始推薦' }}</button>
      </template>
      <p v-if="loading || pending" role="status">{{ pending ? '正在產生章節推薦…' : '正在讀取推薦…' }}</p>
      <p v-else-if="job?.stale" role="status">照片或章節已變更，請重新產生推薦。</p>
      <p v-else-if="job && ['failed','blocked'].includes(job.state)" role="status">推薦未完成（{{ job.error_code }}），請確認設定後重試。</p>
      <p v-else-if="job?.state==='completed' && !job.candidates.length" role="status">這次分析沒有合適的章節。</p>
      <ol v-if="job?.candidates.length">
        <li v-for="c in job.candidates" :key="c.id">
          <strong>{{ c.name }}</strong> · {{ job.mock ? '模擬' : 'AI' }} · 信心分數 {{ c.confidence.toFixed(2) }}
          <p>{{ c.reason }}</p>
          <span>{{ c.status==='candidate' ? '待確認' : c.status==='accepted' ? '已加入章節' : '已拒絕' }}</span>
          <template v-if="c.status==='candidate' && !job.stale">
            <button type="button" :disabled="busy" @click="submit(c,'accept')">接受並加入章節</button>
            <button type="button" :disabled="busy" @click="submit(c,'reject')">拒絕</button>
          </template>
        </li>
      </ol>
      <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="reload++">重新載入</button></p>
    </template>
  </section>
</template>
<style scoped>
.recommend{border-top:1px solid var(--line);margin-top:1rem}.recommend li{margin:.6rem 0;overflow-wrap:anywhere}.recommend li p{margin:.3rem 0}.recommend button{margin-right:.4rem}
</style>
