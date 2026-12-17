import type { AnimationAction, AnimationClip, Group } from 'three'

import { VRMUtils } from '@pixiv/three-vrm'
import { AnimationMixer, Box3, LoopOnce, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'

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
  private previousFrameMs?: number

  constructor(body: Group, clip: AnimationClip) {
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
    this.renderer.render(this.scene, this.camera)
  }

  play() {
    this.action.reset().play()
    this.previousFrameMs = undefined
    this.renderer.setAnimationLoop((frameMs) => {
      const deltaSeconds = (frameMs - (this.previousFrameMs ?? frameMs)) / 1000
      this.previousFrameMs = frameMs
      this.action.getMixer().update(deltaSeconds)
      this.renderer.render(this.scene, this.camera)
      if (!this.action.isRunning())
        this.stop()
    })
  }

  stop() {
    this.renderer.setAnimationLoop(null)
    this.action.stop()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.renderer.setAnimationLoop(null)
    this.action.stop()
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
    stage = new LayeredGltf(gltf.scene, clip)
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
