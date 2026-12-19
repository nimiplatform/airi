import type { LayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'

import type { DesktopStage, PartnerModel } from './use-nimi-display'

import { errorMessageFrom } from '@moeru/std'
import { prepareLayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'
import { storeToRefs } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { useNimiPartnersStore } from '../stores/nimi-partners'
import { useNimiDisplay } from './use-nimi-display'

export type NimiPartnerStage = NonNullable<ReturnType<typeof useNimiPartnerStage>['value']>

/** An active desktop handoff takes precedence over the partner selected inside AIRI. */
export function useNimiPartnerStage(desktop?: DesktopStage) {
  const display = desktop ? useNimiDisplay(desktop) : undefined
  const { selected, scope, partnerMode, state } = storeToRefs(useNimiPartnersStore())
  const model = shallowRef<PartnerModel>()
  const error = shallowRef('')
  const loading = shallowRef(false)

  watch([scope, selected, () => display?.model.value], async ([active, partner, delivered], _, cleanup) => {
    model.value = undefined
    error.value = ''
    if (delivered) {
      loading.value = false
      model.value = delivered
      return
    }
    loading.value = Boolean(active?.features.agentManagement && partner)
    if (!active?.features.agentManagement || !partner || active.signal.aborted)
      return
    let current = true
    let url: string | undefined
    let animation: string | undefined
    let layers: LayeredGltf | undefined
    cleanup(() => {
      current = false
      layers?.dispose()
      if (animation)
        URL.revokeObjectURL(animation)
      if (url)
        URL.revokeObjectURL(url)
    })
    const { agentHandle } = partner
    const presentation = active.client.agentConfigure.presentation
    try {
      const { profile } = await presentation.snapshot({ agentHandle })
      if (!current || active.signal.aborted || !profile?.avatarAssetRef || !profile.contentFormat)
        return
      if (profile.contentFormat !== 'vrm' && profile.contentFormat !== 'live2d' && profile.contentFormat !== 'glb')
        throw new Error('AIRI supports Live2D, VRM and animated GLB partner models.')
      const asset = await presentation.readAsset({ agentHandle, assetRef: profile.avatarAssetRef })
      if (!current || active.signal.aborted)
        return
      if (asset.role !== 'avatar' || asset.contentFormat !== profile.contentFormat)
        throw new Error('The partner appearance changed.')
      // The Live2D ZIP loader selects its decoder by the local file extension.
      const body = new Uint8Array(asset.content)
      const fileName = profile.contentFormat === 'live2d' ? 'model.zip' : `model.${profile.contentFormat}`
      const file = new File([body], fileName, { type: asset.mediaType })
      if (profile.contentFormat === 'glb') {
        layers = await prepareLayeredGltf(body.buffer)
        if (!current || active.signal.aborted) {
          layers.dispose()
          return
        }
      }
      if (profile.motionAssetRef) {
        const motion = await presentation.readAsset({ agentHandle, assetRef: profile.motionAssetRef })
        if (!current || active.signal.aborted)
          return
        if (motion.role !== 'motion' || profile.contentFormat !== 'vrm')
          throw new Error('The partner motion changed.')
        animation = URL.createObjectURL(new Blob([new Uint8Array(motion.content)], { type: motion.mediaType }))
      }
      url = URL.createObjectURL(file)
      model.value = { renderer: profile.contentFormat, url, file, animation, layers, id: `nimi-model-${asset.sha256}-${profile.workRevision}` }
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
        ...(desktop && { visible: desktop.visible() }),
        listening: display?.listening.value,
        voice: display?.voice.value,
        readAloud: display?.readAloud.value,
        error: error.value,
        referencesFailed: !selected.value && state.value?.status === 'failed',
        offline: !scope.value,
        loading: loading.value || state.value?.status === 'loading-references',
      }
    : undefined)
}
