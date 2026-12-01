<script setup lang="ts">
import { onMounted, onBeforeUnmount, shallowRef, useTemplateRef } from 'vue'
import type { DuplicatePrompt, ReplacementChoice } from '~/composables/useDuplicateDecision'

const props = defineProps<{ prompt: DuplicatePrompt }>()
const emit = defineEmits<{ decide: [choice: ReplacementChoice | null] }>()
const targetId = shallowRef(props.prompt.matches[0]?.id ?? '')
const keepButton = useTemplateRef<HTMLButtonElement>('keepButton')
let previousFocus: HTMLElement | null = null
onMounted(() => { previousFocus = document.activeElement as HTMLElement; keepButton.value?.focus() })
onBeforeUnmount(() => previousFocus?.focus())
function replace() {
  const target = props.prompt.matches.find((photo) => photo.id === targetId.value)
  if (target) emit('decide', { photo_id: target.id, expected_version: target.version })
}
function size(bytes: number) { return `${(bytes / 1024 / 1024).toFixed(2)} MB` }
function date(value: string) { return new Date(value).toLocaleString('zh-Hant-TW') }
</script>

<template>
  <section class="duplicate-prompt" aria-labelledby="duplicate-title" @keydown.esc="emit('decide', null)">
    <h2 id="duplicate-title">已有同檔名照片</h2>
    <p>準備上傳：{{ prompt.filename }}（{{ size(prompt.bytes) }}）。檔名相同不代表照片內容相同。</p>
    <fieldset>
      <legend>若選擇覆蓋，請指定要替換的原照片</legend>
      <label v-for="photo in prompt.matches" :key="photo.id" class="duplicate-option">
        <input v-model="targetId" type="radio" name="replacement-photo" :value="photo.id" />
        {{ photo.filename }} · {{ size(photo.bytes) }} · 上傳於 {{ date(photo.createdAt) }}
      </label>
    </fieldset>
    <p>保留原檔會略過這次上傳。覆蓋會在新檔保存成功後替換所選照片；人工標籤及章節關聯會保留，分析與拍攝資料需重新取得。</p>
    <div class="duplicate-actions">
      <button ref="keepButton" type="button" @click="emit('decide', null)">保留原檔，略過上傳</button>
      <button type="button" :disabled="!targetId" @click="replace">覆蓋所選原檔</button>
    </div>
  </section>
</template>

<style scoped>
.duplicate-prompt { margin: 1rem 0; padding: 1.25rem; border: 2px solid var(--accent-deep); border-radius: .8rem; background: var(--surface); line-height: 1.6; }
.duplicate-prompt h2 { margin-top: 0; font-size: 1.2rem; }
.duplicate-option { display: block; padding: .5rem 0; overflow-wrap: anywhere; }
.duplicate-actions { display: flex; gap: .75rem; flex-wrap: wrap; }
.duplicate-actions button { padding: .7rem 1rem; cursor: pointer; border: 1px solid var(--line-strong); border-radius: .5rem; }
</style>
