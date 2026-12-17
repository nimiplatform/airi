import { prepareLayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'
import { expect, it, vi } from 'vitest'

// This file has one textured triangle. A single morph target shifts its top
// vertex while the first and last keys keep the original silhouette.
async function artwork(options: { externalImage?: boolean, staticMotion?: boolean, name?: string } = {}) {
  const texture = document.createElement('canvas')
  texture.width = texture.height = 2
  texture.getContext('2d')!.fillRect(0, 0, 2, 2)
  const image = await new Promise<Blob>(resolve => texture.toBlob(value => resolve(value!)))
  const arrays = [
    new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
    new Float32Array([0, 0, 1, 0, 0.5, 1]),
    new Float32Array([0, 0, 0, 0, 0, 0, 0.8, 0, 0]),
    new Float32Array([0, 0.5, 1]),
    new Float32Array([0, options.staticMotion ? 0 : 1, 0]),
    new Uint8Array(await image.arrayBuffer()),
  ]
  let length = 0
  const bufferViews = arrays.map(({ byteLength }) => {
    const byteOffset = length
    length += byteLength
    return { buffer: 0, byteOffset, byteLength }
  })
  const json = new TextEncoder().encode(JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'layer', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, targets: [{ POSITION: 2 }], material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [options.externalImage ? { uri: 'layer.png' } : { bufferView: 5, mimeType: 'image/png' }],
    animations: [{
      name: options.name ?? 'Listening',
      channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: 3, output: 4 }],
    }],
    accessors: [
      { type: 'VEC3', count: 3, min: [-1, -1, 0], max: [1, 1, 0] },
      { type: 'VEC2', count: 3 },
      { type: 'VEC3', count: 3, min: [0, 0, 0], max: [0.8, 0, 0] },
      { type: 'SCALAR', count: 3, min: [0], max: [1] },
      { type: 'SCALAR', count: 3 },
    ].map((accessor, bufferView) => ({ ...accessor, bufferView, componentType: 5126 })),
    buffers: [{ byteLength: length }],
    bufferViews,
  }))
  const header = Math.ceil(json.length / 4) * 4
  const binary = Math.ceil(length / 4) * 4
  const bytes = new ArrayBuffer(28 + header + binary)
  new Uint32Array(bytes, 0, 5).set([0x46546C67, 2, bytes.byteLength, header, 0x4E4F534A])
  new Uint8Array(bytes, 20, header).fill(32).set(json)
  new Uint32Array(bytes, 20 + header, 2).set([binary, 0x004E4942])
  arrays.forEach((array, index) => new Uint8Array(bytes, 28 + header + bufferViews[index].byteOffset).set(new Uint8Array(array.buffer)))
  return bytes
}

it('draws the animated geometry and returns to its original silhouette after interruption', async () => {
  const stage = await prepareLayeredGltf(await artwork())
  try {
    const before = stage.canvas.toDataURL()
    stage.play()
    await vi.waitFor(() => expect(stage.canvas.toDataURL() !== before).toBe(true))
    stage.stop()
    expect(stage.canvas.toDataURL() === before).toBe(true)
  }
  finally {
    stage.dispose()
  }
})

it('rejects missing motion, constant weights and external textures before showing the work', async () => {
  await expect(prepareLayeredGltf(await artwork({ externalImage: true }))).rejects.toThrow('own PNG or JPEG')
  await expect(prepareLayeredGltf(await artwork({ name: 'Idle' }))).rejects.toThrow('Listening')
  await expect(prepareLayeredGltf(await artwork({ staticMotion: true }))).rejects.toThrow('visible layer')
})
