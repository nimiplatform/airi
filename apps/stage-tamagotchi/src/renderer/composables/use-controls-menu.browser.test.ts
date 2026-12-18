import type { ControlsMenuRequest } from '../../shared/eventa'

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useControlsMenu } from './use-controls-menu'

const request: ControlsMenuRequest = {
  anchor: { x: 0, y: 0, width: 20, height: 20 },
  side: 'left',
  align: 'end',
  signingIn: false,
  partnerName: 'West',
}

describe('controls menu selection', () => {
  it.each(['partner change', 'character change', 'release'])('discards an old choice after a %s', async (change) => {
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const report = vi.fn()
    const card = ref('default')
    const menu = scope.run(() => useControlsMenu(card, report))!
    await nextTick()
    menu.show(request)
    menu.chooseAction({ type: 'switch-character', characterId: 'north' })
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', storageArea: localStorage }))
    expect(menu.open.value).toBe(true)
    if (change === 'character change') {
      card.value = 'north'
    }
    else {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'airi/nimi/selected-partner',
        storageArea: localStorage,
        oldValue: 'first',
        newValue: change === 'release' ? '' : 'second',
      }))
    }
    expect(menu.open.value).toBe(false)
    expect(report).not.toHaveBeenCalled()
    menu.chooseAction('open-hearing')
    menu.finishMenu()
    expect(report).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(menu.request.value).toBeUndefined()

    menu.show({ ...request, partnerName: null })
    menu.chooseAction('open-hearing')
    menu.open.value = false
    menu.finishMenu()
    expect(report).toHaveBeenLastCalledWith('open-hearing')
  })
})
