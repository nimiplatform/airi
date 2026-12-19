import type { WatchSource } from 'vue'

import type { ControlsMenuAction, ControlsMenuRequest, ControlsMenuSpeech } from '../../shared/eventa'

import { NIMI_PARTNER_BINDING_KEY } from '@proj-airi/stage-ui/stores/nimi-partners'
import { useEventListener } from '@vueuse/core'
import { ref, shallowRef, watch } from 'vue'

/** The menu stays mounted until its exit animation ends. Only then can the main window act on the choice. */
export function useControlsMenu(activeCard: WatchSource<string>, reportClosed: (action: ControlsMenuAction | undefined) => void) {
  const open = ref(false)
  const request = shallowRef<ControlsMenuRequest>()
  let action: ControlsMenuAction | undefined

  function show(next: ControlsMenuRequest) {
    request.value = next
    action = undefined
    open.value = true
  }

  function chooseAction(next: ControlsMenuAction) {
    if (open.value)
      action = next
  }

  function updateSpeech(speech: ControlsMenuSpeech) {
    // A late update cannot reopen the menu or change a later visit with the same display name.
    const current = request.value
    if (open.value && current?.speech?.menuId === speech.menuId)
      request.value = { ...current, speech }
  }

  function invalidate() {
    action = undefined
    open.value = false
  }

  // A selection can change during the exit animation. Two partners can share a name.
  watch(activeCard, invalidate, { flush: 'sync' })
  useEventListener(window, 'storage', ({ key, storageArea }) => {
    if (storageArea === localStorage && (key === NIMI_PARTNER_BINDING_KEY || key === null))
      invalidate()
  })

  function finishMenu() {
    if (open.value || !request.value)
      return
    request.value = undefined
    reportClosed(action)
  }

  return { open, request, show, updateSpeech, chooseAction, finishMenu }
}
