<script setup lang="ts">
import { ref } from 'vue'
import type { CollectionItem } from '../../../shared/collections'
const props=defineProps<{ label:string; item?:CollectionItem; busy:boolean }>()
const emit=defineEmits<{ save:[name:string,description:string]; cancel:[] }>()
const name=ref(props.item?.name ?? '')
const description=ref(props.item?.description ?? '')
</script>
<template>
  <form @submit.prevent="emit('save', name.trim(), description.trim())">
    <fieldset :disabled="busy">
      <legend>{{ item ? '編輯' : '新增' }}{{ label }}</legend>
      <label>{{ label }}名稱<input v-model="name" required maxlength="160" /></label>
      <label>{{ label==='章節' ? '敘事描述' : '攝影集描述' }}<textarea v-model="description" maxlength="2000" rows="3" /></label>
      <button type="submit" :disabled="!name.trim()">儲存</button>
      <button type="button" @click="emit('cancel')">取消</button>
    </fieldset>
  </form>
</template>
<style scoped>
fieldset{margin-top:.8rem;border:1px solid var(--line);border-radius:.6rem}label{display:grid;gap:.3rem;margin-bottom:.75rem}input,textarea{font:inherit;padding:.45rem;color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:.35rem}
</style>
