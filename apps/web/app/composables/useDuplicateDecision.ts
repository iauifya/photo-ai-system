import { onScopeDispose, shallowRef } from 'vue'

export interface DuplicatePhoto { id: string; version: number; filename: string; bytes: number; createdAt: string }
export interface DuplicatePrompt { filename: string; bytes: number; matches: DuplicatePhoto[] }
export interface ReplacementChoice { photo_id: string; expected_version: number }

export function useDuplicateDecision() {
  const duplicatePrompt = shallowRef<DuplicatePrompt | null>(null)
  let resolveDecision: ((choice: ReplacementChoice | null) => void) | undefined
  function decideDuplicate(choice: ReplacementChoice | null) {
    duplicatePrompt.value = null
    resolveDecision?.(choice)
    resolveDecision = undefined
  }
  function requestDuplicateDecision(prompt: DuplicatePrompt) {
    duplicatePrompt.value = prompt
    return new Promise<ReplacementChoice | null>((resolve) => { resolveDecision = resolve })
  }
  onScopeDispose(() => decideDuplicate(null))
  return { duplicatePrompt, requestDuplicateDecision, decideDuplicate }
}
