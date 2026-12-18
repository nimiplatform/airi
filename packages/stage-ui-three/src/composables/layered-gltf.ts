import type { AnimationAction, AnimationClip, Group } from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

import { VRMUtils } from '@pixiv/three-vrm'
import { AnimationMixer, Box3, LoopOnce, MathUtils, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'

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

function listeningClip(body: Group, clips: AnimationClip[]) {
  const candidates = clips.filter(clip => clip.name === 'Listening')
  const clip = candidates[0]
  if (candidates.length !== 1 || !clip || !clip.validate() || !Number.isFinite(clip.duration) || clip.duration <= 0)
    throw new Error('The GLB needs one playable Listening animation.')

  const tracks = new Set<string>()
  body.traverseVisible((mesh) => {
    if (!(mesh instanceof Mesh))
      return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!mesh.geometry.attributes.uv || materials.some(material => !material.map?.image))
      throw new Error('A GLB layer is missing a texture or UV mapping.')
    if (mesh.geometry.morphAttributes.position?.length)
      tracks.add(`${mesh.name || mesh.uuid}.morphTargetInfluences`)
  })
  if (!clip.tracks.some(track => tracks.has(track.name) && track.times.length > 1
    && track.values.some((sample, index) => sample !== track.values[index % track.getValueSize()]))) {
    throw new Error('Listening does not animate a visible layer.')
  }
  return clip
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
    const slot = gltf.parser.associations.get(mesh)?.meshes
    if (slot == null)
      return
    const names: unknown = gltf.parser.json.meshes[slot].extras?.targetNames
    if (!Array.isArray(names))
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
  private readonly hasClosedLips: boolean
  private previousFrameMs?: number
  private frame?: number
  private speech?: () => number

  constructor(body: Group, clip: AnimationClip, private readonly mouth: MouthTarget[]) {
    this.hasClosedLips = mouth.some(target => target.close)
    const bounds = new Box3().setFromObject(body, true)
    this.size = bounds.getSize(new Vector3())
    const camera = this.camera
    bounds.getCenter(camera.position)
    camera.position.z += this.size.z + 1
    camera.near = 0.01
    camera.far = this.size.z * 2 + 2
    this.scene.add(body)
    this.action = new AnimationMixer(body).clipAction(clip).setLoop(LoopOnce, 1)
  }

  get canvas() {
    return this.renderer.domElement
  }

  resize(width: number, height: number, scale: number) {
    if (!width || !height)
      return
    this.renderer.setPixelRatio(scale)
    this.renderer.setSize(width, height, false)
    // Fit the neutral silhouette with room on each edge for the sleeve motion.
    const halfHeight = Math.max(this.size.y, this.size.x * height / width) * 0.54
    this.camera.top = halfHeight
    this.camera.bottom = -halfHeight
    this.camera.right = halfHeight * width / height
    this.camera.left = -this.camera.right
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  play() {
    this.action.reset().play()
    this.previousFrameMs = undefined
    this.schedule()
  }

  followSpeech(read: () => number) {
    if (!this.mouth.length)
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
      if (this.action.isRunning()) {
        const deltaSeconds = (frameMs - (this.previousFrameMs ?? frameMs)) / 1000
        this.previousFrameMs = frameMs
        this.action.getMixer().update(deltaSeconds)
        if (!this.action.isRunning())
          this.action.stop()
      }
      this.draw()
      if (this.speech || this.action.isRunning())
        this.schedule()
    })
  }

  private reset() {
    if (this.frame !== undefined)
      cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.speech = undefined
    this.action.stop()
  }

  stop() {
    this.reset()
    this.draw()
  }

  dispose() {
    this.reset()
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
    const clip = listeningClip(gltf.scene, gltf.animations)
    stage = new LayeredGltf(gltf.scene, clip, mouthTargets(gltf))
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
