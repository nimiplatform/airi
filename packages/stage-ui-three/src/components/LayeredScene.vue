<script setup lang="ts">
import type { LayeredGltf } from '../composables/layered-gltf'

import { useTemplateRef, watch } from 'vue'

const props = defineProps<{
  model: LayeredGltf
  listeningEvent?: string
  paused?: boolean
}>()

const state = defineModel<'pending' | 'loading' | 'mounted'>('state', { default: 'pending' })
const container = useTemplateRef('container')
let press: { x: number, y: number } | undefined

function pressCharacter(event: PointerEvent) {
  if (event.button === 0)
    press = { x: event.screenX, y: event.screenY }
}

function releaseCharacter(event: PointerEvent) {
  const origin = press
  press = undefined
  // Moving the desktop character must not trigger a preview.
  if (origin && !props.paused && Math.hypot(event.screenX - origin.x, event.screenY - origin.y) <= 4)
    props.model.play()
}

watch([container, () => props.model], ([host, model], _, cleanup) => {
  if (!host)
    return
  state.value = 'loading'
  press = undefined
  const canvas = model.canvas
  canvas.classList.add('block', 'size-full')
  host.replaceChildren(canvas)
  canvas.addEventListener('pointerdown', pressCharacter)
  canvas.addEventListener('pointerup', releaseCharacter)

  const resize = () => {
    if (!host.clientWidth || !host.clientHeight) {
      model.pause()
      return
    }
    model.resize(host.clientWidth, host.clientHeight, Math.min(window.devicePixelRatio, 2))
    if (props.paused)
      model.pause()
    else
      model.resume()
    state.value = 'mounted'
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()
  cleanup(() => {
    observer.disconnect()
    model.pause()
    canvas.removeEventListener('pointerdown', pressCharacter)
    canvas.removeEventListener('pointerup', releaseCharacter)
    canvas.remove()
  })
}, { flush: 'post' })

watch(() => props.listeningEvent, (event) => {
  if (!event)
    props.model.stop()
  else if (!props.paused && state.value === 'mounted')
    props.model.play()
})

watch(() => props.paused, (paused) => {
  if (paused) {
    press = undefined
    props.model.pause()
  }
  else if (container.value?.clientWidth && container.value.clientHeight) {
    props.model.resume()
  }
})

defineExpose({
  canvasElement: () => props.model.canvas,
  captureFrame: () => new Promise<Blob | null>(resolve => props.model.canvas.toBlob(resolve)),
})
</script>

<template>
  <div ref="container" class="size-full" />
</template>
