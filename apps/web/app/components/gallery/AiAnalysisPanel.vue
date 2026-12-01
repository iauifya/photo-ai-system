<script setup lang="ts">
import { computed, watch, onMounted, onScopeDispose, shallowRef } from 'vue'

const props = defineProps<{ selectedIds: ReadonlySet<string> }>()
const emit = defineEmits<{ updated: []; availability:[mode:'openai'|'mock'|null, permitted:boolean] }>()
const selectedCount = computed(() => props.selectedIds.size)
const mode = shallowRef<'openai' | 'mock' | null>(null)
const configured = computed(() => mode.value !== null)
const consented = shallowRef(false)
const policyVersion = shallowRef('')
watch([mode,consented],([m,c])=>emit('availability',m,m==='mock' || (m==='openai' && c)))
const dialog = shallowRef<HTMLDialogElement | null>(null)
const disclosure = '分析會傳送你選取照片的去除 EXIF 衍生檔；另行要求章節推薦時，也會傳送已確認標籤與所選攝影集的章節名稱、敘事描述。OpenAI API 輸入與輸出預設不作模型訓練；濫用監控資料可能保留最多 30 天，法律或安全例外可能更久。每張預估費用設有 US$0.005 上限；每次重試可能另計費。'
const infoTip = shallowRef<HTMLElement | null>(null)
function showInfo(event: Event) {
  const tip = infoTip.value
  if (!tip || tip.matches(':popover-open')) return
  const anchor = (event.currentTarget as HTMLElement).getBoundingClientRect()
  tip.showPopover()
  const box = tip.getBoundingClientRect()
  tip.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - box.width - 8))}px`
  tip.style.top = `${anchor.bottom + box.height + 8 <= innerHeight ? anchor.bottom : Math.max(8, anchor.top - box.height)}px`
}
function hideInfo() { infoTip.value?.hidePopover() }
const intent = shallowRef<'analysis' | 'settings'>('settings')
async function open(action: 'analysis' | 'settings') {
  hideInfo()
  intent.value = action
  acknowledged.value = false
  dialog.value?.showModal()
  if (loading.value) await initialLoad
  if (dialog.value?.open && action === 'analysis' && (mode.value === 'mock' || consented.value)) await analyzeSelected()
}
defineExpose({ open })
const acknowledged = shallowRef(false)
const loading = shallowRef(true)
const busy = shallowRef(false)
const message = shallowRef('')
const error = shallowRef('')
const jobs = shallowRef<Array<{ id: string; photo_id: string; state: string; error_code: string | null }>>([])
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let batch = 0
const pollError = shallowRef('')
const stateLabels: Record<string, string> = {
  queued: '排隊中，等待背景工作程式接手',
  dispatched: '已派送，等待開始分析',
  processing: '正在分析照片',
  completed: '標籤已產生，請檢視候選標籤',
  failed: '標籤產生失敗',
  blocked: '已停止處理'
}

const stopReasons: Record<string, string> = {
  photo_changed: '照片版本已變更或照片已移除',
  consent_withdrawn: '目前沒有有效的資料處理同意',
  mode_changed: 'AI 服務模式已變更',
  photo_or_consent_changed: '儲存結果時未能確認照片版本或資料處理同意'
}

async function loadConsent() {
  try {
    const response = await $fetch<{ data: { mode: 'openai' | 'mock' | null; consented: boolean; policy_version: string } }>('/api/v1/ai-consent')
    if (disposed) return
    mode.value = response.data.mode
    consented.value = response.data.consented
    policyVersion.value = response.data.policy_version
  } catch { if (!disposed) error.value = '無法讀取 AI 分析設定，請重新整理頁面。' }
  finally { loading.value = false }
}

async function changeConsent(action: 'accept' | 'withdraw') {
  busy.value = true
  error.value = ''
  try {
    const response = await $fetch<{ data: { consented: boolean } }>('/api/v1/ai-consent', {
      method: 'POST', body: { action, policy_version: policyVersion.value }
    })
    consented.value = response.data.consented
    acknowledged.value = false
    message.value = action === 'withdraw' ? '已撤回同意，之後不會建立新的 AI 分析工作。' : '已記錄同意。'
  } catch { error.value = '無法儲存 AI 資料處理選擇，請稍後重試。' }
  finally { busy.value = false }
  if (action === 'accept' && consented.value && intent.value === 'analysis' && dialog.value?.open) await analyzeSelected()
}

async function pollJobs() {
  const currentBatch = batch
  clearTimeout(timer)
  if (disposed || !jobs.value.length) return
  try {
    const ids = jobs.value.map((job) => job.id).join(',')
    const response = await $fetch<{ data: { jobs: typeof jobs.value } }>('/api/v1/analysis-jobs', { query: { ids } })
    if (disposed || currentBatch !== batch) return
    pollError.value = ''
    const previous = new Map(jobs.value.map((job) => [job.id, job.state]))
    jobs.value = response.data.jobs
    if (jobs.value.some((job) => ['completed','failed','blocked'].includes(job.state) && previous.get(job.id) !== job.state)) emit('updated')
    if (jobs.value.some((job) => ['queued','dispatched','processing'].includes(job.state))) {
      timer = setTimeout(() => { void pollJobs() }, 4000)
    }
  } catch {
    if (disposed || currentBatch !== batch) return
    pollError.value = '暫時無法讀取進度，稍後會自動更新。'
    timer = setTimeout(() => { void pollJobs() }, 8000)
  }
}

async function analyzeSelected() {
  if (!configured.value || (mode.value === 'openai' && !consented.value) || !selectedCount.value || selectedCount.value > 20 || busy.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  batch++
  clearTimeout(timer)
  pollError.value = ''
  jobs.value = []
  try {
    const response = await $fetch<{ data: { jobs: typeof jobs.value } }>('/api/v1/analysis-jobs', {
      method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { photo_ids: [...props.selectedIds] }
    })
    jobs.value = response.data.jobs.map((job) => ({ ...job, state: 'queued', error_code: null }))
    message.value = `已建立 ${jobs.value.length} 張照片的${mode.value === 'mock' ? '模擬標籤' : ' AI 分析'}工作。`
    emit('updated')
    await pollJobs()
  } catch (err) {
    error.value = (err as { data?: { data?: { message?: string } } })?.data?.data?.message ?? '無法建立 AI 分析工作，請稍後重試。'
  }
  finally { busy.value = false }
}

let initialLoad: Promise<void> | undefined
onMounted(() => { initialLoad = loadConsent() })
onScopeDispose(() => { disposed = true; clearTimeout(timer) })
</script>

<template>
  <button type="button" class="settings-link" @click="open('settings')">{{ jobs.length ? 'AI 分析進度與設定' : 'AI 資料處理設定' }}</button>
  <dialog @close="hideInfo" ref="dialog" class="ai-panel" aria-label="AI 資料處理與分析">
    <button class="close" type="button" autofocus @click="dialog?.close()">關閉</button>
    <div class="panel-title"><h2>{{ mode === 'mock' ? '模擬標籤測試' : 'AI 標籤分析' }}</h2>
      <button v-if="configured" class="info-toggle" type="button" aria-label="資料處理與費用說明" aria-describedby="analysis-info" @pointerenter="showInfo" @pointerleave="hideInfo" @focus="showInfo" @blur="hideInfo" @click="showInfo" @keydown.esc.stop.prevent="hideInfo">ⓘ</button>
      <div ref="infoTip" id="analysis-info" popover="manual" role="tooltip" class="info-tip">
        {{ mode === 'mock' ? '本機模擬使用固定測試標籤，不會傳送照片或呼叫外部 AI。' : disclosure }}
      </div>
    </div>
    <p v-if="loading">正在讀取 AI 設定…</p>
    <p v-else-if="!configured">AI 分析尚未開放；照片仍可上傳與瀏覽。</p>
    <template v-else>

      <template v-if="mode === 'openai' && !consented">
        <p>{{ disclosure }}</p>
        <label class="consent-check"><input v-model="acknowledged" type="checkbox" />我已閱讀並同意目前版本的 AI 資料處理說明</label>
        <button type="button" :disabled="!acknowledged || busy" @click="changeConsent('accept')">{{ intent === 'analysis' ? '同意並分析標籤' : '同意 AI 資料處理' }}</button>
      </template>
      <template v-else>
        <button v-if="mode === 'openai'" type="button" :disabled="busy" @click="changeConsent('withdraw')">撤回同意</button>
      </template>
      <p v-if="selectedCount > 20" role="alert">一次最多處理 20 張照片。</p>
      <p v-if="message" role="status">{{ message }}</p>
      <ul v-if="jobs.length" aria-label="本次 AI 分析工作">
        <li v-for="job in jobs" :key="job.id">{{ job.state === 'queued' && job.error_code ? '等待重試' : stateLabels[job.state] }}<span v-if="job.error_code">（{{ stopReasons[job.error_code] ?? job.error_code }}）</span></li>
      </ul>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="pollError" role="status">{{ pollError }}</p>
  </dialog>
</template>

<style scoped>
.settings-link { color: var(--ink); background: transparent; border: 0; text-decoration: underline; cursor: pointer; }
.close { float: right; }
.ai-panel::backdrop { background: #26304c77; }
.ai-panel { width: min(32rem, 90vw); max-height: 80vh; color: var(--ink); padding: 1rem 1.2rem; border: 1px solid var(--line); border-radius: .8rem; background: var(--surface); }
.ai-panel h2 { margin: 0 0 .5rem; font-size: 1.15rem; }
.ai-panel p { max-width: 65rem; line-height: 1.6; }
.ai-panel button { min-height: 2.5rem; margin: .5rem .5rem .5rem 0; padding: .4rem .8rem; border: 1px solid var(--line-strong); border-radius: .5rem; background: var(--surface-tint); color: var(--ink); font: inherit; cursor: pointer; }
.info-tip { position: fixed; inset: auto; margin: 0; width: min(22rem, calc(100vw - 1rem)); max-height: 45vh; overflow: auto; box-sizing: border-box; padding: .65rem .85rem; border: 1px solid var(--line-strong); border-radius: .55rem; background: var(--surface); color: var(--ink); font-size: .85rem; line-height: 1.55; box-shadow: 0 .2rem 1rem #45507333; }
.panel-title { display: flex; align-items: center; gap: .4rem; }
.panel-title h2 { margin: 0; }
.ai-panel .info-toggle { margin: 0; min-height: 2rem; min-width: 2rem; padding: 0; border: 0; background: transparent; font-size: 1.2rem; }
.ai-panel button:disabled { cursor: not-allowed; opacity: .55; }
.consent-check { display: flex; align-items: flex-start; gap: .5rem; }
</style>
