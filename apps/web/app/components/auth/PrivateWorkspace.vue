<script setup lang="ts">
import { SignInButton, SignUpButton, UserButton, useAuth } from '@clerk/vue'

const { isLoaded, isSignedIn, userId } = useAuth()
</script>

<template>
  <p v-if="!isLoaded" class="auth-loading" role="status">正在確認登入狀態…</p>

  <main v-else-if="!isSignedIn" class="sign-in-page">
    <div class="sign-in-content">
      <p class="app-name">Photo AI System</p>
      <h1 class="sign-in-title">回到你的<br>私人照片工作區。</h1>
      <p class="sign-in-description">登入後整理照片、檢視 AI 建議，保留你自己的判斷。</p>
      <div class="sign-in-actions">
        <SignInButton mode="modal" force-redirect-url="/">
          <button type="button" class="sign-in-button">登入工作區</button>
        </SignInButton>
        <SignUpButton mode="modal" force-redirect-url="/">
          <button type="button" class="sign-up-button">建立帳號</button>
        </SignUpButton>
      </div>
      <p class="sign-in-note">使用 Email 驗證碼或 Google 帳號登入。</p>
    </div>
  </main>

  <template v-else :key="userId ?? ''">
    <nav class="account-bar" aria-label="帳號管理">
      <span class="account-label">Photo AI System / 私人工作區</span>
      <UserButton />
    </nav>
    <slot />
  </template>
</template>

<style scoped>
.auth-loading { margin: 4rem 1rem; color: var(--ink-muted); text-align: center; }
.sign-in-page { display: grid; align-items: center; min-height: 100svh; width: min(100% - 3rem, 76rem); margin: 0 auto; padding: 4rem 0; }
.sign-in-content { max-width: 42rem; border-left: .3rem solid var(--accent); padding-left: clamp(1.25rem, 4vw, 3rem); }
.app-name { margin: 0 0 2rem; color: var(--accent-deep); font-weight: 700; }
.sign-in-title { margin: 0; font-size: clamp(2.25rem, 6vw, 4.5rem); letter-spacing: -.055em; line-height: 1.18; }
.sign-in-description { max-width: 30rem; margin: 1.5rem 0 2rem; color: var(--ink-muted); line-height: 1.8; }
.sign-in-actions { display: flex; flex-wrap: wrap; gap: .75rem; }
.sign-in-button, .sign-up-button { min-height: 2.9rem; padding: .7rem 1.35rem; border-radius: .4rem; cursor: pointer; font-weight: 650; }
.sign-in-button { color: white; background: var(--accent-deep); border: 1px solid var(--accent-deep); }
.sign-up-button { color: var(--accent-deep); background: var(--surface); border: 1px solid var(--line-strong); }
.sign-in-note { margin: 1.25rem 0 0; color: var(--ink-muted); font-size: .85rem; line-height: 1.7; }
.account-bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; width: min(100% - 2rem, 76rem); margin: 0 auto; padding: 1rem 0; border-bottom: 1px solid var(--line); }
.account-label { color: var(--accent-deep); font-size: .85rem; font-weight: 650; }
</style>
