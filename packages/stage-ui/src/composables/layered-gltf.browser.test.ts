import { prepareLayeredGltf } from '@proj-airi/stage-ui-three/composables/layered-gltf'
import { expect, it, vi } from 'vitest'

import { partnerSpeechMouth } from '../libs/audio/partner-speech'

// Each target moves the top vertex of a textured triangle along a different axis.
async function artwork(options: {
  externalImage?: boolean
  staticMotion?: boolean
  name?: string
  targets?: string[]
  emptySecond?: boolean
  short?: boolean
} = {}) {
  const pair = options.targets?.length === 2
  const duration = options.short ? 0.05 : 1
  const texture = document.createElement('canvas')
  texture.width = texture.height = 2
  texture.getContext('2d')!.fillRect(0, 0, 2, 2)
  const image = await new Promise<Blob>(resolve => texture.toBlob(value => resolve(value!)))
  const arrays = [
    new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
    new Float32Array([0, 0, 1, 0, 0.5, 1]),
    new Float32Array([0, 0, 0, 0, 0, 0, 0.8, 0, 0]),
    new Float32Array([0, duration * 0.5, duration]),
    new Float32Array(pair ? [0.7, 0, 0.7, 0, 0, 1] : [0, options.staticMotion ? 0 : 1, 0]),
    new Float32Array([0, 0, 0, 0, 0, 0, 0, options.emptySecond ? 0 : -0.5, 0]),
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
    meshes: [{
      weights: pair ? [0, 1] : [0],
      extras: { targetNames: options.targets },
      primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, targets: pair ? [{ POSITION: 2 }, { POSITION: 5 }] : [{ POSITION: 2 }], material: 0 }],
    }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [options.externalImage ? { uri: 'layer.png' } : { bufferView: 6, mimeType: 'image/png' }],
    animations: [{
      name: options.name ?? 'Listening',
      channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: 3, output: 4 }],
    }],
    accessors: [
      { type: 'VEC3', count: 3, min: [-1, -1, 0], max: [1, 1, 0] },
      { type: 'VEC2', count: 3 },
      { type: 'VEC3', count: 3, min: [0, 0, 0], max: [0.8, 0, 0] },
      { type: 'SCALAR', count: 3, min: [0], max: [duration] },
      { type: 'SCALAR', count: pair ? 6 : 3 },
      { type: 'VEC3', count: 3, min: [0, options.emptySecond ? 0 : -0.5, 0], max: [0, 0, 0] },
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

it('keeps the authored mouth until speech starts and returns it to the current pose on interruption', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'mouthClose'] }))
  try {
    const pixels = () => stage.canvas.toDataURL()
    const rest = pixels()
    let level = 0.5
    const release = stage.followSpeech(() => level)
    expect(release).toBeDefined()
    await vi.waitFor(() => expect(pixels() !== rest).toBe(true))
    const half = pixels()
    level = 1
    await vi.waitFor(() => expect(pixels() !== half && pixels() !== rest).toBe(true))
    level = 0
    await vi.waitFor(() => expect(pixels() === rest).toBe(true))
    release!()
    stage.play()
    await vi.waitFor(() => expect(pixels() !== rest).toBe(true))
    const pose = pixels()
    const interrupt = stage.followSpeech(() => 0)
    await vi.waitFor(() => expect(pixels() === rest).toBe(true))
    interrupt!()
    expect(pixels() === pose).toBe(true)
    stage.stop()
    expect(pixels() === rest).toBe(true)
  }
  finally {
    stage.dispose()
  }
})

it('keeps speaking when Listening ends and ignores a late stop from the previous voice', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen'], short: true }))
  try {
    const pixels = () => stage.canvas.toDataURL()
    const rest = pixels()
    const end = stage.followSpeech(() => 0)
    const read = vi.fn(() => 0.7)
    const finish = stage.followSpeech(read)
    stage.play()
    end!()
    await vi.waitFor(() => expect(pixels() !== rest).toBe(true))
    const talking = pixels()
    await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(5), { timeout: 3000 })
    expect(pixels() === talking).toBe(true)
    finish!()
    expect(pixels() === rest).toBe(true)
  }
  finally {
    stage.dispose()
  }
})

it.each([
  { targets: ['movement'] },
  { targets: ['mouthClose'] },
  { targets: ['jawOpen', 'jawOpen'] },
  { targets: ['movement', 'jawOpen'], emptySecond: true },
  { targets: ['jawOpen', 'mouthClose'], emptySecond: true },
])('keeps the original clip for missing or unusable mouth geometry $targets', async (options) => {
  const stage = await prepareLayeredGltf(await artwork(options))
  try {
    expect(stage.followSpeech(() => 1)).toBeUndefined()
    const before = stage.canvas.toDataURL()
    stage.play()
    await vi.waitFor(() => expect(stage.canvas.toDataURL() !== before).toBe(true))
  }
  finally {
    stage.dispose()
  }
})

it('follows only the playing source at the audio output position, including an internal pause', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'mouthClose'] }))
  const context = new AudioContext()
  try {
    await context.resume()
    const sampleRate = context.sampleRate
    const audio = new AudioBuffer({ length: sampleRate * 3, sampleRate, numberOfChannels: 2 })
    audio.getChannelData(1).fill(0.25, 0, sampleRate)
    audio.getChannelData(0).fill(0.25, sampleRate * 2)
    const sink = context.createGain()
    sink.gain.value = 0
    sink.connect(context.destination)
    const source = context.createBufferSource()
    source.buffer = audio
    source.connect(sink)
    const before = stage.canvas.toDataURL()
    const startedAtSeconds = context.currentTime
    const read = partnerSpeechMouth(context, audio, startedAtSeconds)
    source.start(startedAtSeconds)
    const release = stage.followSpeech(read)
    source.onended = () => release!()
    const visible = () => stage.canvas.toDataURL() !== before
    await vi.waitFor(() => expect(visible()).toBe(true), { timeout: 2000 })
    await vi.waitFor(() => expect(visible()).toBe(false), { timeout: 2000 })
    await vi.waitFor(() => expect(visible()).toBe(true), { timeout: 2000 })
    await vi.waitFor(() => expect(visible()).toBe(false), { timeout: 2000 })
    await vi.waitFor(() => expect(read()).toBe(0))
  }
  finally {
    stage.dispose()
    await context.close()
  }
})

it('clears the closed lip line before the jaw moves on a quiet syllable', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'mouthClose'] }))
  try {
    const canvas = stage.canvas
    const gl = canvas.getContext('webgl2')!
    const tip = () => {
      const line = new Uint8Array(canvas.width * 4)
      for (let y = canvas.height - 1; y >= 0; y--) {
        gl.readPixels(0, y, canvas.width, 1, gl.RGBA, gl.UNSIGNED_BYTE, line)
        const first = line.findIndex((alpha, i) => i % 4 === 3 && alpha > 120)
        if (first >= 0) {
          const last = line.findLastIndex((alpha, i) => i % 4 === 3 && alpha > 120)
          return { x: (first + last - 6) / 8, y }
        }
      }
      throw new Error('Missing mouth')
    }
    const closed = tip()
    let opening = 0.05
    stage.followSpeech(() => opening)
    stage.resize(192, 256, 1)
    const quiet = tip()
    expect(quiet.y).toBeGreaterThan(closed.y)
    expect(Math.abs(quiet.x - closed.x)).toBeLessThan(1)
    opening = 0.15
    stage.resize(192, 256, 1)
    const speaking = tip()
    expect(speaking.x).toBeGreaterThan(quiet.x + 5)
    expect(speaking.y).toBeGreaterThan(quiet.y)
  }
  finally {
    stage.dispose()
  }
})
