import type { AnimationAction, AnimationClip, BufferAttribute, Group, InterleavedBufferAttribute } from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

import { VRMUtils } from '@pixiv/three-vrm'
import { AnimationMixer, Box3, InterpolateLinear, LoopOnce, MathUtils, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'

import { useVRMLoader } from './vrm/loader'

/**
 * The desktop grant covers a single binary file. Check the glTF resource
 * table before the shared loader can resolve images or buffers by URL.
 */
function requireEmbeddedResources(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  if (bytes.byteLength < 28 || view.getUint32(0, true) !== 0x46546C67
    || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength
    || view.getUint32(16, true) !== 0x4E4F534A) {
    throw new Error('Expected a binary glTF 2.0 file.')
  }
  const size = view.getUint32(12, true)
  const end = 20 + size
  if (end + 8 > bytes.byteLength || view.getUint32(end, true) !== bytes.byteLength - end - 8
    || view.getUint32(end + 4, true) !== 0x004E4942) {
    throw new Error('Incomplete GLB payload.')
  }
  const json = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(new Uint8Array(bytes, 20, size)))
  if (json.asset?.version !== '2.0' || json.extensions?.VRM || json.extensions?.VRMC_vrm
    || json.buffers?.length !== 1 || json.buffers[0].uri != null
    || !Array.isArray(json.images) || !json.images.length
    || json.images.some((image: { uri?: string, mimeType?: string, bufferView?: number }) =>
      image.uri != null || !Number.isInteger(image.bufferView) || (image.mimeType !== 'image/png' && image.mimeType !== 'image/jpeg'))) {
    throw new Error('A layered GLB must include its own PNG or JPEG textures.')
  }
}

// Some loops end one sample before the first pose. Extend only the player
// copy, and only when every channel can continue at the pace of its endpoints.
function closeIdle(clip: AnimationClip, gaps: Set<string>, stepSeconds: number) {
  if (!gaps.size)
    return clip
  if (stepSeconds > Math.fround(0.1) || stepSeconds > clip.duration / 4)
    return
  const end = Math.fround(clip.duration + stepSeconds)
  if (!(end > clip.duration) || !Number.isFinite(end))
    return
  const loop = clip.clone()
  for (const track of loop.tracks) {
    if (!gaps.has(track.name))
      continue
    const { times, values } = track
    const stride = track.getValueSize()
    const last = values.length - stride
    for (let i = 0; i < stride; i++) {
      const firstRate = (values[i + stride] - values[i]) / times[1]
      const lastRate = (values[last + i] - values[last - stride + i]) / (clip.duration - times.at(-2)!)
      const rate = (values[i] - values[last + i]) / stepSeconds
      if (rate < Math.min(0, firstRate, lastRate) || rate > Math.max(0, firstRate, lastRate))
        return
    }
    track.times = new Float32Array(times.length + 1)
    track.times.set(times)
    track.times[times.length] = end
    track.values = new Float32Array(values.length + stride)
    track.values.set(values)
    track.values.set(values.subarray(0, stride), values.length)
  }
  loop.duration = end
  return loop
}

function movesLayer(layer: Mesh, channel: number) {
  const materials = Array.isArray(layer.material) ? layer.material : [layer.material]
  if (!materials.some(material => material.visible && (!material.transparent || material.opacity > 0)))
    return false
  const { geometry } = layer
  const delta = geometry.morphAttributes.position?.[channel]
  if (!delta || delta === geometry.attributes.position)
    return false
  const indices = geometry.index
  for (let i = 0; i < (indices?.count ?? delta.count); i++) {
    const vertex = indices ? indices.getX(i) : i
    if (delta.getX(vertex) || delta.getY(vertex))
      return true
  }
  return false
}

// The loader dictionary keeps only the last occurrence of a repeated name.
function targetNames({ parser }: GLTF, mesh: Mesh): unknown[] | undefined {
  const slot = parser.associations.get(mesh)?.meshes
  if (slot == null)
    return
  const names: unknown = parser.json.meshes[slot].extras?.targetNames
  return Array.isArray(names) ? names : undefined
}

// An external file can use the name Idle for another performance.
// A loop must leave the speech controls at their original weights.
function idleClip(gltf: GLTF, layers: Map<string, Mesh>) {
  const matches = gltf.animations.filter(clip => clip.name === 'Idle')
  const idle = matches[0]
  if (matches.length !== 1 || !idle?.validate() || !Number.isFinite(idle.duration) || idle.duration <= 0)
    return

  const seen = new Set<string>()
  const gaps = new Set<string>()
  let stepSeconds = Infinity
  let fadeIn = false
  let moves = false
  for (const track of idle.tracks) {
    const layer = layers.get(track.name)
    const rest = layer?.morphTargetInfluences
    if (!rest || !layer.geometry.morphTargetsRelative || seen.has(track.name) || track.getInterpolation() !== InterpolateLinear
      || track.getValueSize() !== rest.length || track.times[0] !== 0
      || !track.times.every((time, index) => Number.isFinite(time) && (!index || time > track.times[index - 1]))) {
      return
    }
    seen.add(track.name)
    const names = targetNames(gltf, layer)
    const { times, values } = track
    for (let channel = 0; channel < rest.length; channel++) {
      // The file stores rest weights in JSON and the action samples as Float32.
      const neutral = Math.fround(rest[channel])
      const first = values[channel]
      const speech = names?.[channel] === 'jawOpen' || names?.[channel] === 'mouthClose'
      let changed = false
      for (let i = channel; i < values.length; i += rest.length) {
        if (!Number.isFinite(values[i]) || (speech && values[i] !== neutral))
          return
        changed ||= values[i] !== first
      }
      fadeIn ||= first !== neutral
      moves ||= changed && movesLayer(layer, channel)
      if (first !== values[values.length - rest.length + channel]) {
        if (times.at(-1) !== idle.duration)
          return
        gaps.add(track.name)
        stepSeconds = Math.min(stepSeconds, times[1], idle.duration - times.at(-2)!)
      }
    }
  }
  if (!moves)
    return
  const clip = closeIdle(idle, gaps, stepSeconds)
  if (clip)
    return { clip, fadeIn }
}

// A rest pose can crop a raised sleeve. The full shape library can also
// shrink the character when the clip uses only part of a large movement.
function motionBounds(body: Group, layers: Map<string, Mesh>, clips: AnimationClip[]) {
  const bounds = new Box3().setFromObject(body, true)
  const point = new Vector3()
  const pose = new Box3()
  const zero = new Vector3()
  function extent(attribute: BufferAttribute | InterleavedBufferAttribute) {
    const box = new Box3()
    for (let i = 0; i < attribute.count; i++)
      box.expandByPoint(point.fromBufferAttribute(attribute, i))
    return box
  }

  for (const track of clips.flatMap(clip => clip.tracks)) {
    const layer = layers.get(track.name)
    const shapes = layer?.geometry.morphAttributes.position
    if (!layer || !shapes?.length || !layer.geometry.morphTargetsRelative || track.getValueSize() !== shapes.length)
      continue
    const base = extent(layer.geometry.attributes.position)
    const shifts = shapes.map(extent)
    const names = layer.morphTargetDictionary
    // Linear weights reach their extremes at keys. Add the displacements
    // to the body once, even when several shapes move a layer together.
    for (let key = 0; key < track.values.length; key += shifts.length) {
      pose.copy(base)
      for (let i = 0; i < shifts.length; i++) {
        const delta = shifts[i]
        let weight = track.values[key + i]
        if (i === names?.jawOpen || i === names?.mouthClose) {
          // Speech can use the full jaw range at any point in the clip.
          delta.expandByPoint(zero)
          weight = Math.max(1, weight)
        }
        if (weight) {
          pose.min.addScaledVector(weight > 0 ? delta.min : delta.max, weight)
          pose.max.addScaledVector(weight > 0 ? delta.max : delta.min, weight)
        }
      }
      bounds.union(pose.applyMatrix4(layer.matrixWorld))
    }
  }
  return bounds
}

function performanceClips(gltf: GLTF) {
  const body = gltf.scene
  const candidates = gltf.animations.filter(clip => clip.name === 'Listening')
  const clip = candidates[0]
  if (candidates.length !== 1 || !clip || !clip.validate() || !Number.isFinite(clip.duration) || clip.duration <= 0)
    throw new Error('The GLB needs one playable Listening animation.')

  const layers = new Map<string, Mesh>()
  body.traverseVisible((mesh) => {
    if (!(mesh instanceof Mesh))
      return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!mesh.geometry.attributes.uv || materials.some(material => !material.map?.image))
      throw new Error('A GLB layer is missing a texture or UV mapping.')
    if (mesh.geometry.morphAttributes.position?.length)
      layers.set(`${mesh.name || mesh.uuid}.morphTargetInfluences`, mesh)
  })
  if (!clip.tracks.some(track => layers.has(track.name) && track.times.length > 1
    && track.values.some((sample, index) => sample !== track.values[index % track.getValueSize()]))) {
    throw new Error('Listening does not animate a visible layer.')
  }
  const idle = idleClip(gltf, layers)
  return { listening: clip, idle, bounds: motionBounds(body, layers, idle ? [clip, idle.clip] : [clip]) }
}

interface MouthTarget {
  weights: number[]
  index: number
  close: boolean
  authored: number
}

// The loader keeps the last duplicate name and can substitute the base positions for a missing target.
function mouthTargets(gltf: GLTF): MouthTarget[] {
  const targets: MouthTarget[] = []
  let usable = true
  gltf.scene.traverseVisible((mesh) => {
    if (!(mesh instanceof Mesh) || !usable)
      return
    const names = targetNames(gltf, mesh)
    if (!names)
      return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!materials.some(material => material.visible && (!material.transparent || material.opacity > 0)))
      return
    const geometry = mesh.geometry
    const weights = mesh.morphTargetInfluences
    for (const key of ['jawOpen', 'mouthClose']) {
      const index = names.indexOf(key)
      if (index < 0)
        continue
      const delta = geometry.morphAttributes.position?.[index]
      const base = geometry.attributes.position
      if (!weights || weights.length !== names.length || index !== names.lastIndexOf(key)
        || !geometry.morphTargetsRelative || !delta || delta === base || delta.count !== base.count || delta.itemSize !== 3) {
        usable = false
        return
      }
      const vertices = geometry.index
      let moves = false
      for (let i = 0; i < (vertices?.count ?? base.count); i++) {
        const vertex = vertices ? vertices.getX(i) : i
        const x = delta.getX(vertex)
        const y = delta.getY(vertex)
        if (!Number.isFinite(x + y + delta.getZ(vertex)))
          throw new Error('The GLB mouth has invalid vertex positions.')
        if (x || y)
          moves = true
      }
      if (!moves) {
        usable = false
        return
      }
      targets.push({ weights, index, close: key === 'mouthClose', authored: 0 })
    }
  })
  return usable && targets.some(target => !target.close) ? targets : []
}

/**
 * A prepared stage owns the decoded meshes, the drawing buffer and its animation
 * clock until the partner selection releases them. Only the mounted scene can play.
 */
export class LayeredGltf {
  private readonly camera = new OrthographicCamera()
  private readonly scene = new Scene()
  private readonly renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  private readonly size: Vector3
  private readonly action: AnimationAction
  private readonly idle?: AnimationAction
  private readonly fadeIdle: boolean
  private state: 'ready' | 'paused' | 'disposed' = 'ready'
  private readonly hasClosedLips: boolean
  private previousFrameMs?: number
  private frame?: number
  private speech?: () => number

  constructor(body: Group, clips: ReturnType<typeof performanceClips>, private readonly mouth: MouthTarget[]) {
    this.hasClosedLips = mouth.some(target => target.close)
    const { bounds } = clips
    this.size = bounds.getSize(new Vector3())
    const camera = this.camera
    bounds.getCenter(camera.position)
    camera.position.z += this.size.z + 1
    camera.near = 0.01
    camera.far = this.size.z * 2 + 2
    this.scene.add(body)
    const mixer = new AnimationMixer(body)
    this.action = mixer.clipAction(clips.listening).setLoop(LoopOnce, 1)
    this.fadeIdle = Boolean(clips.idle?.fadeIn)
    if (clips.idle)
      this.idle = mixer.clipAction(clips.idle.clip)
  }

  get canvas() {
    return this.renderer.domElement
  }

  resize(width: number, height: number, scale: number) {
    if (!width || !height || this.state === 'disposed')
      return
    this.renderer.setPixelRatio(scale)
    this.renderer.setSize(width, height, false)
    // Leave room around the animated silhouette.
    const halfHeight = Math.max(this.size.y, this.size.x * height / width) * 0.54
    this.camera.top = halfHeight
    this.camera.bottom = -halfHeight
    this.camera.right = halfHeight * width / height
    this.camera.left = -this.camera.right
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  play() {
    if (this.state !== 'ready')
      return
    this.action.reset().play()
    if (this.idle?.isRunning()) {
      // Hold the current pose during the transition. A new blink cannot
      // start across the first authored movement.
      this.idle.paused = true
      // Three starts a new fade at full weight, even during the first fade.
      this.idle.setEffectiveWeight(this.idle.getEffectiveWeight())
      // Three stores fade times as Float32. Restart the mixer clock after
      // a long session without moving the paused pose or the clip clock.
      this.action.getMixer().time = 0
      this.action.crossFadeFrom(this.idle, Math.min(0.1, this.action.getClip().duration / 4))
    }
    else {
      this.idle?.stop()
    }
    this.previousFrameMs = undefined
    this.schedule()
  }

  private beginIdle() {
    this.previousFrameMs = undefined
    const idle = this.idle
    if (!idle)
      return
    idle.reset().setEffectiveWeight(1).play()
    if (this.fadeIdle) {
      idle.getMixer().time = 0
      idle.fadeIn(Math.min(0.1, idle.getClip().duration / 4))
      idle.getMixer().update(0)
    }
  }

  /** The stage starts the loop only after the first visible resize. */
  resume() {
    if (this.state === 'disposed')
      return
    this.state = 'ready'
    if (this.idle && !this.action.isRunning() && !this.idle.isRunning()) {
      this.beginIdle()
      this.schedule()
    }
  }

  followSpeech(read: () => number) {
    if (!this.mouth.length || this.state !== 'ready')
      return
    this.speech = read
    this.schedule()
    return () => {
      if (this.speech !== read)
        return
      this.speech = undefined
      this.draw()
    }
  }

  private draw() {
    if (!this.speech) {
      this.renderer.render(this.scene, this.camera)
      return
    }
    // A quiet frame still belongs to this voice. The mixer owns the weights between draws.
    const opening = MathUtils.clamp(this.speech(), 0, 1)
    // Fold the painted lip line early so it cannot cross an opening mouth.
    const closed = 1 - MathUtils.smoothstep(opening, 0, 0.1)
    const jaw = this.hasClosedLips ? opening * MathUtils.smoothstep(opening, 0.07, 0.09) : opening
    for (const target of this.mouth) {
      target.authored = target.weights[target.index]
      target.weights[target.index] = target.close ? closed : jaw
    }
    try {
      this.renderer.render(this.scene, this.camera)
    }
    finally {
      for (const target of this.mouth)
        target.weights[target.index] = target.authored
    }
  }

  private schedule() {
    if (this.frame !== undefined)
      return
    this.frame = requestAnimationFrame((frameMs) => {
      this.frame = undefined
      const listening = this.action.isRunning()
      if (listening || this.idle?.isRunning()) {
        const deltaSeconds = (frameMs - (this.previousFrameMs ?? frameMs)) / 1000
        this.previousFrameMs = frameMs
        this.action.getMixer().update(deltaSeconds)
        if (listening && !this.action.isRunning())
          this.returnToRest()
      }
      this.draw()
      if (this.speech || this.action.isRunning() || this.idle?.isRunning())
        this.schedule()
    })
  }

  private returnToRest() {
    // The player can still own the mouth after Listening ends.
    this.action.getMixer().stopAllAction()
    this.beginIdle()
  }

  /** Interrupt the gesture while the stage stays visible. */
  stop() {
    if (!this.action.isRunning())
      return
    this.returnToRest()
    this.draw()
  }

  /** Hidden and detached stages keep no frame or voice callback. */
  pause() {
    if (this.state !== 'ready')
      return
    this.state = 'paused'
    if (this.frame !== undefined)
      cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.speech = undefined
    this.action.getMixer().stopAllAction()
    this.draw()
  }

  dispose() {
    if (this.state === 'disposed')
      return
    this.pause()
    this.state = 'disposed'
    this.action.getMixer().uncacheRoot(this.action.getRoot())
    this.canvas.remove()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    VRMUtils.deepDispose(this.scene)
  }
}

/** Decode and draw before replacing the current partner. No native window or network URL is opened here. */
export async function prepareLayeredGltf(bytes: ArrayBuffer) {
  requireEmbeddedResources(bytes)
  const gltf = await useVRMLoader().parseAsync(bytes, '')
  let stage: LayeredGltf | undefined
  try {
    stage = new LayeredGltf(gltf.scene, performanceClips(gltf), mouthTargets(gltf))
    stage.resize(192, 256, 1)
    const gl = stage.canvas.getContext('webgl2')
    if (!gl)
      throw new Error('The GLB renderer requires WebGL 2.')
    const rgba = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    if (!rgba.some((value, index) => index % 4 === 3 && value > 20))
      throw new Error('The GLB has no visible artwork.')
    return stage
  }
  catch (cause) {
    if (stage)
      stage.dispose()
    else
      VRMUtils.deepDispose(gltf.scene)
    throw cause
  }
}
