<script setup lang="ts">
import type { CollectionItem } from '../../../shared/collections'
defineProps<{ title:string; items:CollectionItem[]; selected?:string; busy:boolean }>()
const emit=defineEmits<{
  add:[]; edit:[item:CollectionItem]; remove:[item:CollectionItem]; select:[id:string]
  move:[item:CollectionItem, neighbor:CollectionItem, direction:'up'|'down']
}>()
</script>
<template>
  <section>
    <header><h3>{{ title }}</h3><button type="button" :disabled="busy" @click="emit('add')">新增{{ title }}</button></header>
    <p v-if="!items.length">尚無{{ title }}。</p>
    <ol v-else>
      <li v-for="(item,i) in items" :key="item.id">
        <button v-if="selected !== undefined" type="button" :disabled="busy" :aria-pressed="selected === item.id" @click="emit('select',item.id)">{{ item.name }}</button>
        <strong v-else>{{ item.name }}</strong>
        <p v-if="item.description">{{ item.description }}</p>
        <div class="actions">
          <button type="button" :disabled="busy" :aria-label="'編輯'+item.name" @click="emit('edit',item)">編輯</button>
          <button type="button" :disabled="busy || !i" :aria-label="'上移'+item.name" @click="i && emit('move',item,items[i-1]!, 'up')">上移</button>
          <button type="button" :disabled="busy || i+1===items.length" :aria-label="'下移'+item.name" @click="items[i+1] && emit('move',item,items[i+1]!, 'down')">下移</button>
          <button type="button" :disabled="busy" :aria-label="'刪除'+item.name" @click="emit('remove',item)">刪除</button>
        </div>
      </li>
    </ol>
  </section>
</template>
<style scoped>
header,.actions {display:flex;align-items:center;gap:.5rem;flex-wrap:wrap} header{justify-content:space-between}
ol{padding-inline-start:1.7rem}li{padding:.5rem;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
p{white-space:pre-wrap}.actions{margin-top:.45rem}button[aria-pressed=true]{background:var(--accent-deep);color:white}
</style>
