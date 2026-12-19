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
  it('refreshes the reason for silence only in the open menu without replacing a pending action', async () => {
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const report = vi.fn()
    const menu = scope.run(() => useControlsMenu(ref('default'), report))!
    await nextTick()
    menu.show({ ...request, speech: { menuId: 'first', readAloud: 'quiet' } })
    menu.show({ ...request, speech: { menuId: 'second', readAloud: 'on' } })
    menu.updateSpeech({ menuId: 'first', readAloud: 'quiet' })
    expect(menu.request.value?.speech?.readAloud).toBe('on')
    menu.chooseAction('center-main-window')
    menu.updateSpeech({ menuId: 'second', readAloud: 'off' })
    expect(menu.request.value?.speech?.readAloud).toBe('off')
    menu.updateSpeech({ menuId: 'second', readAloud: undefined })
    expect(menu.request.value?.speech?.readAloud).toBeUndefined()
    menu.open.value = false
    menu.updateSpeech({ menuId: 'second', readAloud: 'quiet' })
    expect(menu.open.value).toBe(false)
    expect(menu.request.value?.speech?.readAloud).toBeUndefined()
    menu.finishMenu()
    expect(report).toHaveBeenCalledExactlyOnceWith('center-main-window')

    menu.show({ ...request, partnerName: null })
    menu.updateSpeech({ menuId: 'second', readAloud: 'quiet' })
    expect(menu.request.value?.speech).toBeUndefined()
  })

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
