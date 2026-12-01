<script setup lang="ts">
defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{
  filesSelected: [files: File[]]
}>()

function onFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  emit('filesSelected', Array.from(input.files ?? []))
  input.value = ''
}
</script>

<template>
  <section class="upload-panel" aria-labelledby="upload-title">
    <div>
      <p class="panel-kicker">下一批素材</p>
      <h2 id="upload-title" class="panel-title">把尚未整理的照片放進來</h2>
      <p class="panel-copy">一次最多 100 張 JPEG、PNG 或 WebP，每張不超過 50 MB；本機開發時檔案保存在私有資料夾，不會公開成網址。</p>
    </div>
    <label class="upload-action" for="file-picker">
      {{ disabled ? '上傳中…' : '選取照片' }}
      <input id="file-picker" class="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" multiple :disabled="disabled" @change="onFilesSelected" />
    </label>
  </section>
</template>

<style scoped>
.upload-panel { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; padding: 1.35rem; border: 1px solid var(--line-strong); border-radius: 1rem; background: linear-gradient(115deg, var(--surface) 0%, var(--surface-tint) 100%); }
.panel-kicker { margin: 0 0 .3rem; color: var(--accent-deep); font-size: .78rem; font-weight: 750; letter-spacing: .04em; }
.panel-title { margin: 0; font-size: clamp(1.15rem, 2vw, 1.45rem); letter-spacing: -.025em; }
.panel-copy { max-width: 38rem; margin: .45rem 0 0; color: var(--ink-muted); line-height: 1.55; }
.upload-action { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; min-height: 2.9rem; padding: 0 1.05rem; border-radius: .65rem; background: var(--ink); color: var(--paper); cursor: pointer; font-weight: 700; }
.upload-action:hover { background: var(--accent-deep); }
@media (max-width: 42rem) { .upload-panel { align-items: flex-start; flex-direction: column; } }
</style>
