<script setup lang="ts">
import GalleryWorkspace from '~/components/gallery/GalleryWorkspace.vue'
import PrivateWorkspace from '~/components/auth/PrivateWorkspace.vue'

const { public: { authConfigured } } = useRuntimeConfig()
</script>

<template>
  <PrivateWorkspace v-if="authConfigured">
    <GalleryWorkspace />
  </PrivateWorkspace>
  <main v-else class="setup-notice">
    <h1>私人工作區尚未開放</h1>
    <p>登入服務尚未完成設定，請稍後再試。</p>
  </main>
</template>

<style scoped>
.setup-notice { width: min(100% - 2rem, 40rem); margin: 5rem auto; }
.setup-notice p { color: var(--ink-muted); }
</style>
