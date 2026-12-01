<script setup lang="ts">
import type { PhotoTag } from '~/types/gallery'

defineProps<{ tag: PhotoTag; busy: boolean; detailed?: boolean }>()
defineEmits<{ reject: [] }>()
</script>

<template>
  <li class="tag-chip" :class="{ 'tag-chip--detailed': detailed }">
    {{ tag.label }} <small v-if="tag.isMock">模擬</small>
    <small v-if="detailed && tag.confidence !== null">分數 {{ tag.confidence.toFixed(2) }}</small>
    <small v-if="detailed">{{ tag.reviewStatus === 'confirmed' ? '已確認' : '待確認' }}</small>
    <button v-if="detailed" type="button" :disabled="busy" :aria-label="`拒絕 ${tag.label} 標籤`" @click="$emit('reject')">×</button>
  </li>
</template>

<style scoped>
.tag-chip { position: relative; padding: .35rem .55rem; border-radius: .45rem; background: var(--surface-tint); color: var(--ink); font-size: .82rem; overflow-wrap: anywhere; }
.tag-chip--detailed { padding-right: 1.4rem; }
.tag-chip small { color: var(--ink-muted); }
.tag-chip button { position: absolute; top: -.3rem; right: -.25rem; width: 1.5rem; height: 1.5rem; display: grid; place-items: center; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: var(--surface); color: var(--ink); cursor: pointer; }
.tag-chip button:disabled { opacity: .55; cursor: wait; }
</style>
