import { errorMessageFrom } from '@moeru/std'
import { storeToRefs } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { useNimiPartnersStore } from '../stores/nimi-partners'

export type NimiPartnerStage = NonNullable<ReturnType<typeof useNimiPartnerStage>['value']>

export function useNimiPartnerStage() {
  const { selected, scope, partnerMode, state } = storeToRefs(useNimiPartnersStore())
  const model = shallowRef<{ renderer: 'live2d' | 'vrm', url: string, id: string, file: File }>()
  const error = shallowRef('')
  const loading = shallowRef(false)

  watch([scope, selected], async ([active, partner], _, cleanup) => {
    model.value = undefined
    error.value = ''
    loading.value = Boolean(active?.features.agentManagement && partner)
    if (!active?.features.agentManagement || !partner)
      return
    let current = true
    let url: string | undefined
    cleanup(() => {
      current = false
      if (url)
        URL.revokeObjectURL(url)
    })
    const { agentHandle } = partner
    const presentation = active.client.agentConfigure.presentation
    try {
      const { profile } = await presentation.snapshot({ agentHandle })
      if (!current || active.signal.aborted || !profile?.avatarAssetRef || !profile.backendKind)
        return
      if (profile.backendKind !== 'vrm' && profile.backendKind !== 'live2d')
        throw new Error('AIRI supports Live2D and VRM partner models.')
      const asset = await presentation.readAsset({ agentHandle, assetRef: profile.avatarAssetRef })
      if (!current || active.signal.aborted)
        return
      if (asset.role !== 'avatar' || asset.backendKind !== profile.backendKind)
        throw new Error('The partner appearance changed.')
      // The Live2D ZIP loader selects its decoder by the local file extension.
      const file = new File([new Uint8Array(asset.content)], profile.backendKind === 'live2d' ? 'model.zip' : 'model.vrm', { type: asset.mediaType })
      url = URL.createObjectURL(file)
      model.value = { renderer: profile.backendKind, url, file, id: `nimi-model-${asset.sha256}` }
    }
    catch (cause) {
      if (current && !active.signal.aborted)
        error.value = errorMessageFrom(cause) ?? String(cause)
    }
    finally {
      if (current)
        loading.value = false
    }
  }, { immediate: true, flush: 'sync' })

  return computed(() => partnerMode.value
    ? {
        partner: selected.value,
        model: model.value,
        error: error.value,
        referencesFailed: !selected.value && state.value?.status === 'failed',
        offline: !scope.value,
        loading: loading.value || state.value?.status === 'loading-references',
      }
    : undefined)
}
