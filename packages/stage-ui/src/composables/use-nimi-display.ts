import type { NimiAppScope } from '@nimiplatform/app-shell'
import type { NimiDisplayDelivery as Delivery, NimiDisplayReceive, NimiLocalAppEmbodimentClient } from '@nimiplatform/sdk/app'
import type { LayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'

import { errorMessageFrom } from '@moeru/std'
import { extractNimiErrorFields } from '@nimiplatform/kit/core/sdk-contract'
import { isLocalAppConversationAccessDenied } from '@nimiplatform/kit/features/chat/headless'
import { prepareLayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'
import { storeToRefs } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { useNimiPartnersStore } from '../stores/nimi-partners'

type Receiver = Pick<NimiLocalAppEmbodimentClient, 'snapshot' | 'subscribe' | 'receive'>
type Visibility = Extract<NimiDisplayReceive['action'], 'visible' | 'hidden' | 'muted'>

function canReceiveDisplay(client: NimiAppScope['client']['embodiment']): client is Receiver {
  return 'receive' in client && typeof client.receive === 'function'
}

/** Only the desktop stage owns the display. Secondary chat windows follow its partner binding. */
export interface DesktopStage {
  /** The native window advances this value on hide, minimize, screen lock or suspend. */
  hideRevision: () => number
  /** Only a stage that the user hid can return an action to hide it again after release. */
  recall: (revision: number) => Promise<void | (() => Promise<void>)>
  visible: () => boolean
  mounted: () => boolean
  muted: () => boolean
  report: (message: string) => void
}

/** Each buffer belongs to one grant and one work revision. Stop on a replaced grant, even when the body bytes match. */
async function readDisplayMaterial(client: Receiver, display: Delivery, part: 'body' | 'motion' | 'voice', signal: AbortSignal) {
  let data: Uint8Array<ArrayBuffer> | undefined
  let offset = 0
  for (;;) {
    signal.throwIfAborted()
    const response = await client.receive({
      action: 'read',
      displayId: display.displayId,
      material: part,
      offset,
      ...(part === 'voice' ? { voiceId: display.voiceId } : undefined),
    })
    signal.throwIfAborted()
    if (response.displayId !== display.displayId || response.revision !== display.revision || response.state !== display.state
      || (part === 'voice' && response.voiceId !== display.voiceId)
      || !response.data.length || (data && data.length !== response.total)) {
      throw new Error('The partner material changed during delivery.')
    }
    data ??= new Uint8Array(response.total)
    data.set(response.data, offset)
    offset += response.data.length
    if (offset === data.length)
      return data
  }
}

/** One stage owns the local URLs and the optional pre-rendered layer canvas. */
export interface PartnerModel {
  renderer: 'vrm' | 'live2d' | 'glb'
  layers?: LayeredGltf
  url: string
  id: string
  file: File
  animation?: string
}

function dispose(model: PartnerModel | undefined) {
  if (!model)
    return
  model.layers?.dispose()
  URL.revokeObjectURL(model.url)
  if (model.animation)
    URL.revokeObjectURL(model.animation)
}

function canPlay(display: Delivery) {
  return display.state === 'active' && display.canPlay && display.autoplay && !display.quiet && !!display.voiceId
}

function failureDetails(error: unknown) {
  const detail = extractNimiErrorFields(error)
  const reasonCode = (detail.reasonCode || detail.code || '').toUpperCase().replaceAll('-', '_')
  return {
    denied: isLocalAppConversationAccessDenied({ reasonCode }),
    retryable: detail.retryable === true,
    uncertain: detail.interruption?.resubmitDisposition === 'outcome-uncertain',
  }
}

/**
 * Home asks for preparation before it replaces a visible partner. Only activation
 * changes the selection. Revocation stops reads and playback before the release.
 */
export function useNimiDisplay(desktop: DesktopStage) {
  const partners = useNimiPartnersStore()
  const { scope, binding, state } = storeToRefs(partners)
  const model = shallowRef<PartnerModel>()
  const listening = shallowRef('')
  // The menu describes the partner preference even when this window is muted or no reply has audio.
  const preference = shallowRef<{ binding: string, display: Delivery }>()
  const readAloud = computed(() => {
    const current = preference.value
    if (!current || binding.value !== current.binding || partners.selected?.agentHandle !== current.display.agentHandle || !desktop.mounted())
      return
    if (current.display.quiet)
      return 'quiet'
    if (current.display.autoplay === false)
      return 'off'
    if (current.display.autoplay)
      return 'on'
  })
  const voice = shallowRef<{ report: (error: unknown) => void, signal: AbortSignal, read: () => Promise<Uint8Array<ArrayBuffer>>, current: () => Promise<boolean> }>()

  watch(scope, (session, _, cleanup) => {
    if (!session || session.signal.aborted || !canReceiveDisplay(session.client.embodiment))
      return
    const receiver = session.client.embodiment
    const conversation = session.client.conversation
    const lifetime = new AbortController()
    const { signal } = lifetime
    let active: Delivery | undefined
    let mountedBinding = ''
    let restoreHidden: (() => Promise<void>) | undefined
    let audio: AbortController | undefined
    let appearance: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    let visibility: Visibility | undefined
    let reportingVisibility = false
    let pendingPause: Exclude<Visibility, 'visible'> | undefined
    let playbackRevision = 0
    const consumed = new Set<string>()
    const pendingStops = new Map<string, number>()

    let lastIssue = ''
    function report(cause: unknown) {
      const message = errorMessageFrom(cause) ?? String(cause)
      if (!signal.aborted && message !== lastIssue) {
        lastIssue = message
        desktop.report(message)
      }
    }

    function silence() {
      audio?.abort()
      voice.value = undefined
    }

    function replaceModel(next?: PartnerModel) {
      silence()
      appearance?.abort()
      active = undefined
      preference.value = undefined
      listening.value = ''
      visibility = undefined
      reportingVisibility = false
      pendingPause = undefined
      consumed.clear()
      dispose(model.value)
      model.value = next
    }

    // Local playback has ended. Only the old grant can acknowledge that stop.
    // Losing its receipt must leave a replacement window available.
    async function confirmStop(displayId: string, attempts = 0) {
      if (signal.aborted)
        return
      try {
        const receipt = await receiver.receive({ action: 'release', displayId })
        if (receipt.state === 'released' && receipt.displayId === displayId)
          return
      }
      catch (error) {
        const failure = failureDetails(error)
        if (!signal.aborted && attempts < 3 && failure.retryable && !failure.denied) {
          pendingStops.set(displayId, attempts + 1)
          return
        }
      }
      report(new Error('Nimi could not confirm that AIRI stopped playback. Automatic speech may stay paused.'))
    }

    function release() {
      const displayId = active?.displayId
      restoreHidden = undefined
      if (binding.value === mountedBinding)
        binding.value = ''
      replaceModel()
      mountedBinding = ''
      if (displayId)
        void confirmStop(displayId)
    }

    async function recallStage(beforePoll: number) {
      // A hide during the poll, material read or activation supersedes that request.
      if (beforePoll !== desktop.hideRevision())
        return
      const restore = await desktop.recall(beforePoll)
      if (restore && beforePoll === desktop.hideRevision() && !signal.aborted && binding.value === mountedBinding)
        restoreHidden = restore
    }

    async function observe(display: Delivery) {
      const controller = new AbortController()
      appearance = controller
      const { agentHandle, conversationAnchorId } = display
      const snapshot = await receiver.snapshot({ agentHandle, conversationAnchorId })
      if (controller.signal.aborted)
        return
      let sequence = BigInt(snapshot.sequence)
      const events = await receiver.subscribe({ agentHandle, conversationAnchorId, afterSequence: snapshot.sequence })
      if (controller.signal.aborted)
        return events.cancel()
      controller.signal.addEventListener('abort', () => void events.cancel().catch(report), { once: true })
      for await (const event of events) {
        if (controller.signal.aborted)
          return
        if (BigInt(event.sequence) <= sequence)
          continue
        sequence = BigInt(event.sequence)
        if (event.kind === 'activity' && event.payload.name === 'listening' && desktop.visible() && desktop.mounted())
          listening.value = event.sequence
      }
    }

    async function prepare(request: Delivery, beforePoll: number) {
      const { displayId } = request
      let cleanup: 'reject' | 'release' | 'mounted' = request.state === 'active' ? 'release' : 'reject'
      let layers: LayeredGltf | undefined
      try {
        const format = request.format
        if (format !== 'vrm' && format !== 'glb')
          throw new Error('AIRI needs a VRM or animated GLB body.')
        if (format === 'glb' && request.hasMotion)
          throw new Error('A layered GLB must contain its own Listening motion.')
        if (!state.value?.references.some(item => item.agentHandle === request.agentHandle))
          await partners.refresh()
        const target = state.value?.references.find(item => item.agentHandle === request.agentHandle)
        if (!target)
          throw new Error('The requested partner is unavailable.')
        const body = await readDisplayMaterial(receiver, request, 'body', signal)
        const motion = request.hasMotion ? await readDisplayMaterial(receiver, request, 'motion', signal) : undefined
        if (format === 'glb') {
          layers = await prepareLayeredGltf(body.buffer)
          signal.throwIfAborted()
        }
        const opened = await conversation.open({ agentHandle: target.agentHandle })
        signal.throwIfAborted()
        if (opened.conversationAnchorId !== request.conversationAnchorId)
          throw new Error('The partner conversation changed.')
        let next = request
        if (request.state === 'prepare') {
          try {
            next = await receiver.receive({ action: 'activate', displayId })
          }
          catch (error) {
            signal.throwIfAborted()
            const failure = failureDetails(error)
            if (failure.denied || (!failure.uncertain && !failure.retryable))
              throw error
            // A poll can return a newer pending request. Only this grant may
            // resume, and an uncertain activation must never be submitted twice.
            silence()
            cleanup = 'release'
            next = await receiver.receive({ action: 'poll', displayId })
            if (next.state === 'prepare' && next.displayId === displayId)
              cleanup = 'reject'
          }
        }
        signal.throwIfAborted()
        if (next.state !== 'active' || next.displayId !== displayId)
          throw new Error('The display request expired.')
        cleanup = 'release'
        if (next.revision !== request.revision || next.format !== format || next.hasMotion !== request.hasMotion || next.agentHandle !== request.agentHandle || next.conversationAnchorId !== request.conversationAnchorId)
          throw new Error('The partner or the selected work changed.')
        const old = active
        const file = new File([body], format === 'glb' ? 'model.glb' : 'model.vrm', { type: 'model/gltf-binary' })
        replaceModel({
          renderer: format,
          layers,
          id: `nimi-${displayId}-${next.revision}`,
          file,
          url: URL.createObjectURL(file),
          animation: motion ? URL.createObjectURL(new Blob([motion], { type: 'model/gltf-binary' })) : undefined,
        })
        layers = undefined
        active = next
        cleanup = 'mounted'
        mountedBinding = target.agentBinding
        preference.value = { binding: mountedBinding, display: next }
        if (next.voiceId)
          consumed.add(next.voiceId)
        // VueUse pauses storage writes until the next tick after a change.
        // Publishing an empty selection first leaves other windows on that empty value.
        binding.value = mountedBinding
        if (old && old.displayId !== displayId)
          void confirmStop(old.displayId)
        signal.throwIfAborted()
        // Restoring the active grant after a reconnect keeps the window as the user left it.
        if (request.state === 'prepare' || request.recall)
          await recallStage(beforePoll)
        if ((motion || format === 'glb') && !signal.aborted)
          void observe(next).catch(report)
      }
      catch (cause) {
        if (signal.aborted)
          return
        if (cleanup === 'mounted') {
          release()
        }
        else if (cleanup === 'release') {
          silence()
          void confirmStop(displayId)
        }
        else {
          await receiver.receive({ action: 'reject', displayId }).catch(report)
        }
        report(cause)
      }
      finally {
        layers?.dispose()
      }
    }

    function stageVisibility(): Visibility {
      if (!desktop.visible() || !desktop.mounted())
        return 'hidden'
      return desktop.muted() ? 'muted' : 'visible'
    }

    function audible() {
      return !pendingPause && stageVisibility() === 'visible' && binding.value === mountedBinding
    }
    function playback(display: Delivery) {
      if (!audible() || !canPlay(display) || active?.voiceId !== display.voiceId)
        silence()
      active = display
      preference.value = { binding: mountedBinding, display }
      const { voiceId, displayId, voiceTurnRef } = display
      if (!voiceId || consumed.has(voiceId))
        return
      consumed.add(voiceId)
      if (!audible() || !canPlay(display))
        return
      const controller = new AbortController()
      audio = controller
      voice.value = {
        report,
        signal: controller.signal,
        read: () => readDisplayMaterial(receiver, display, 'voice', controller.signal),
        current: async () => {
          const current = await receiver.receive({ action: 'poll', displayId })
          return audible() && canPlay(current) && !controller.signal.aborted && current.displayId === displayId
            && current.voiceTurnRef === voiceTurnRef && current.voiceId === voiceId
        },
      }
    }

    async function updateVisibility() {
      if (!active)
        return
      const action = stageVisibility()
      if (action === 'hidden')
        listening.value = ''
      if (action !== 'visible') {
        silence()
        // Runtime clears the previous voice on a mute or hide report.
        // A quick restore must wait for that receipt, even after an error.
        if (visibility !== action)
          pendingPause = action
      }
      if (reportingVisibility)
        return

      const { displayId } = active
      const current = () => !signal.aborted && active?.displayId === displayId && binding.value === mountedBinding
      reportingVisibility = true
      try {
        // Only one report can run per display. The stage can mount or hide
        // again while Runtime confirms the previous state.
        while (current()) {
          const next = pendingPause ?? stageVisibility()
          if (visibility === next)
            return
          visibility = undefined
          const receipt = await receiver.receive({ action: next, displayId })
          if (!current())
            return
          if (receipt.state !== 'active' || receipt.displayId !== displayId)
            throw new Error('The display request expired.')
          visibility = next
          if (pendingPause === next) {
            pendingPause = undefined
            playbackRevision++
          }
        }
      }
      catch (error) {
        if (current())
          throw error
      }
      finally {
        if (active?.displayId === displayId)
          reportingVisibility = false
      }
    }

    async function poll() {
      if (signal.aborted)
        return
      for (const [displayId, attempts] of [...pendingStops]) {
        pendingStops.delete(displayId)
        void confirmStop(displayId, attempts)
      }
      try {
        const revision = playbackRevision
        const beforePoll = desktop.hideRevision()
        const response = await receiver.receive({ action: 'poll', displayId: active?.displayId })
        signal.throwIfAborted()
        if (response.state === 'prepare' || (response.state === 'active' && !active)) {
          await prepare(response, beforePoll)
        }
        else if (active && (response.state !== 'active' || response.displayId !== active.displayId || response.agentHandle !== active.agentHandle || binding.value !== mountedBinding)) {
          const hide = response.state === 'released' && response.displayId === active.displayId
            && binding.value === mountedBinding && desktop.visible()
            ? restoreHidden
            : undefined
          release()
          if (hide)
            await hide().catch(report)
        }
        else if (active) {
          // A late poll can still carry the voice that Runtime just cleared.
          if (revision === playbackRevision)
            playback(response)
          if (response.recall && desktop.mounted() && beforePoll === desktop.hideRevision()) {
            const current = () => !signal.aborted && binding.value === mountedBinding && partners.selected?.agentHandle === response.agentHandle
            if (!current())
              return
            const previous = visibility
            try {
              await recallStage(beforePoll)
            }
            catch (error) {
              if (current())
                report(error)
              return
            }
            if (!current())
              return
            // The visibility watcher can report a restored window before the
            // desktop call returns. A window that stayed visible still needs a receipt.
            if (beforePoll === desktop.hideRevision() && visibility === previous)
              visibility = undefined
          }
        }
        await updateVisibility()
        lastIssue = ''
      }
      catch (cause) {
        if (signal.aborted)
          return
        report(cause)
        release()
      }
      finally {
        if (!signal.aborted)
          timer = setTimeout(poll, 500)
      }
    }
    const stopWatching = watch([desktop.visible, desktop.hideRevision, desktop.mounted, desktop.muted], ([visible, revision], [, previous]) => {
      if (!visible) {
        restoreHidden = undefined
        // A device lock can leave a hidden window unchanged. A fresh receipt cancels the pending recall in Runtime.
        if (revision !== previous && visibility === 'hidden')
          visibility = undefined
      }
      void updateVisibility().catch(report)
    }, { flush: 'sync' })
    function stop() {
      stopWatching()
      lifetime.abort()
      clearTimeout(timer)
      replaceModel()
    }
    session.signal.addEventListener('abort', stop, { once: true })
    cleanup(() => {
      session.signal.removeEventListener('abort', stop)
      stop()
    })
    void poll()
  }, { immediate: true, flush: 'sync' })

  return { model, listening, voice, readAloud }
}
