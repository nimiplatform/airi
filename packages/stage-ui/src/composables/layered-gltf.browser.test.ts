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
  shift?: number
  travel?: number
  idle?: 'breathing' | 'speech' | 'offset' | 'step' | 'duplicate'
  loop?: [seconds: number, breath: number][]
} = {}) {
  const pair = options.targets?.length === 2
  const duration = options.short ? 0.05 : 1
  const shift = options.shift ?? 0.8
  const loop = options.loop ?? [[0, 1], [duration / 2, 0], [duration, options.idle === 'offset' ? 0.5 : 1]]
  const texture = document.createElement('canvas')
  texture.width = texture.height = 2
  texture.getContext('2d')!.fillRect(0, 0, 2, 2)
  const image = await new Promise<Blob>(resolve => texture.toBlob(value => resolve(value!)))
  const arrays = [
    new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
    new Float32Array([0, 0, 1, 0, 0.5, 1]),
    new Float32Array([0, 0, 0, 0, 0, 0, shift, 0, 0]),
    new Float32Array([0, duration * 0.5, duration]),
    new Float32Array(pair ? [0.7, 0, 0.7, 0, 0, 1] : [0, options.staticMotion ? 0 : options.travel ?? 1, 0]),
    new Float32Array([0, 0, 0, 0, 0, 0, 0, options.emptySecond ? 0 : -0.5, 0]),
    new Float32Array(loop.flatMap(([, breath], index) => [index === 1 && options.idle === 'speech' ? 1 : 0, breath])),
    new Float32Array(loop.map(([time]) => time)),
    new Uint8Array(await image.arrayBuffer()),
  ]
  let length = 0
  const bufferViews = arrays.map(({ byteLength }) => {
    const byteOffset = length
    length += byteLength
    return { buffer: 0, byteOffset, byteLength }
  })
  const idle = {
    name: 'Idle',
    channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
    samplers: [{ input: 7, output: 6, interpolation: options.idle === 'step' ? 'STEP' : 'LINEAR' }],
  }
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
    images: [options.externalImage ? { uri: 'layer.png' } : { bufferView: 8, mimeType: 'image/png' }],
    animations: [{
      name: options.name ?? 'Listening',
      channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
      samplers: [{ input: 3, output: 4 }],
    }, ...options.idle || options.loop ? [idle] : [], ...options.idle === 'duplicate' ? [idle] : []],
    accessors: [
      { type: 'VEC3', count: 3, min: [-1, -1, 0], max: [1, 1, 0] },
      { type: 'VEC2', count: 3 },
      { type: 'VEC3', count: 3, min: [0, 0, 0], max: [shift, 0, 0] },
      { type: 'SCALAR', count: 3, min: [0], max: [duration] },
      { type: 'SCALAR', count: pair ? 6 : 3 },
      { type: 'VEC3', count: 3, min: [0, options.emptySecond ? 0 : -0.5, 0], max: [0, 0, 0] },
      { type: 'SCALAR', count: loop.length * 2 },
      { type: 'SCALAR', count: loop.length, min: [0], max: [loop.at(-1)![0]] },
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

// The two target axes give us independent mouth and breathing measurements in the rendered frame.
function tip(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2')!
  const rgba = new Uint8Array(canvas.width * canvas.height * 4)
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  for (let y = canvas.height - 1; y >= 0; y--) {
    const row = rgba.subarray(y * canvas.width * 4, (y + 1) * canvas.width * 4)
    const first = row.findIndex((alpha, i) => i % 4 === 3 && alpha > 120)
    if (first >= 0) {
      const last = row.findLastIndex((alpha, i) => i % 4 === 3 && alpha > 120)
      return { x: (first + last - 6) / 8, y }
    }
  }
  throw new Error('Missing triangle')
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

it('loops only on a visible stage, listens once and breathes again after an interruption or a natural finish', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'breath'], idle: 'breathing' }))
  const at = () => tip(stage.canvas)
  const rest = at()
  const lifted = () => vi.waitFor(() => expect(at().y).toBeGreaterThan(rest.y + 12), { timeout: 2000 })
  const listening = () => vi.waitFor(() => expect(at().x).toBeGreaterThan(rest.x + 15))
  try {
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(at()).toEqual(rest)
    stage.resume()
    await lifted()
    // An antialiased tip can cover one or two pixels in the top scanline.
    expect(Math.abs(at().x - rest.x)).toBeLessThanOrEqual(0.5)
    await vi.waitFor(() => expect(at().y).toBeLessThan(rest.y + 6), { timeout: 2000 })
    await lifted()
    stage.play()
    await listening()
    stage.stop()
    expect(at()).toEqual(rest)
    await lifted()
    stage.play()
    await listening()
    await vi.waitFor(() => expect(Math.abs(at().x - rest.x)).toBeLessThan(1), { timeout: 2000 })
    await lifted()
    stage.pause()
    expect(at()).toEqual(rest)
    stage.play()
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(at()).toEqual(rest)
    stage.resume()
    await lifted()
    expect(Math.abs(at().x - rest.x)).toBeLessThanOrEqual(0.5)
  }
  finally {
    stage.dispose()
  }
})

it.each([0.5, 0.5625])('resumes a non-neutral idle that ends at %s and yields to Listening', async (end) => {
  const stage = await prepareLayeredGltf(await artwork({
    targets: ['jawOpen', 'breath'],
    loop: [[0, 0.5], [0.0625, 0.375], [0.4375, 0.625], [0.5, end]],
  }))
  try {
    const rest = tip(stage.canvas)
    stage.resume()
    expect(tip(stage.canvas)).toEqual(rest)
    await vi.waitFor(() => expect(tip(stage.canvas).y).toBeGreaterThan(rest.y + 10))
    await new Promise(resolve => setTimeout(resolve, 600))
    expect(tip(stage.canvas).y).toBeGreaterThan(rest.y + 10)
    stage.play()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 15))
    stage.stop()
    expect(tip(stage.canvas)).toEqual(rest)
    await vi.waitFor(() => expect(tip(stage.canvas).y).toBeGreaterThan(rest.y + 10))
    stage.pause()
    expect(tip(stage.canvas)).toEqual(rest)
  }
  finally {
    stage.dispose()
  }
})

it.each([
  ['wrong direction', 0.0625, 0.5, 0.625, 0.25, 0.5625],
  ['too fast', 0.0625, 0.5, 0.4375, 0.875, 0.75],
  ['sparse samples', 0.125, 1, 0.375, 0.625, 0.5625],
  ['over one quarter', 0.0625, 0.1875, 0.375, 0.625, 0.5625],
  ['static offset', 0.0625, 0.5, 0.5, 0.5, 0.5],
] as const)('skips Idle with %s', async (_, step, duration, second, penultimate, end) => {
  const stage = await prepareLayeredGltf(await artwork({
    targets: ['jawOpen', 'breath'],
    loop: [[0, 0.5], [step, second], [duration - step, penultimate], [duration, end]],
  }))
  try {
    const rest = tip(stage.canvas)
    stage.resume()
    await new Promise(resolve => setTimeout(resolve, 250))
    expect(tip(stage.canvas)).toEqual(rest)
  }
  finally {
    stage.dispose()
  }
})

it('protects both speech channels when the file repeats a target name', async () => {
  const stage = await prepareLayeredGltf(await artwork({
    targets: ['jawOpen', 'jawOpen'],
    idle: 'speech',
    loop: [[0, 1], [0.5, 1], [1, 1]],
  }))
  try {
    const rest = tip(stage.canvas)
    stage.resume()
    await new Promise(resolve => setTimeout(resolve, 250))
    expect(tip(stage.canvas)).toEqual(rest)
    expect(stage.followSpeech(() => 1)).toBeUndefined()
    stage.play()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 15))
  }
  finally {
    stage.dispose()
  }
})

it('keeps a gesture wider than the rest pose inside the camera frame', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['turn', 'rise'], shift: 1.7 }))
  try {
    const rest = tip(stage.canvas)
    stage.play()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 20))
    expect(tip(stage.canvas).x).toBeLessThan(stage.canvas.width - 2)
    expect(tip(stage.canvas).y).toBeGreaterThan(rest.y)
  }
  finally {
    stage.dispose()
  }
})

it('frames the actual motion when the clip uses only part of a large shape', async () => {
  const stage = await prepareLayeredGltf(await artwork({ shift: 24, travel: 0.025 }))
  try {
    const rest = tip(stage.canvas)
    expect(rest.y).toBeGreaterThan(180)
    stage.play()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 12))
  }
  finally {
    stage.dispose()
  }
})

it('mixes speech with breathing and releases the old voice when the stage pauses', async () => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'breath'], idle: 'breathing' }))
  const rest = tip(stage.canvas)
  try {
    const read = vi.fn(() => 0.8)
    stage.resume()
    const release = stage.followSpeech(read)
    await vi.waitFor(() => expect(tip(stage.canvas).y).toBeGreaterThan(rest.y + 12))
    expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 15)
    stage.pause()
    const calls = read.mock.calls.length
    stage.resume()
    await vi.waitFor(() => expect(tip(stage.canvas).y).toBeGreaterThan(rest.y + 12))
    expect(read).toHaveBeenCalledTimes(calls)
    expect(Math.abs(tip(stage.canvas).x - rest.x)).toBeLessThanOrEqual(0.5)
    const finish = stage.followSpeech(() => 0.75)
    release!()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 15))
    finish!()
    expect(Math.abs(tip(stage.canvas).x - rest.x)).toBeLessThanOrEqual(0.5)
  }
  finally {
    stage.dispose()
  }
})

it.each(['offset', 'step', 'duplicate', 'speech'] as const)('leaves an unrelated Idle clip alone (%s) and plays Listening', async (idle) => {
  const stage = await prepareLayeredGltf(await artwork({ targets: ['jawOpen', 'breath'], idle }))
  try {
    const rest = tip(stage.canvas)
    stage.resume()
    await new Promise(resolve => setTimeout(resolve, 650))
    expect(tip(stage.canvas)).toEqual(rest)
    stage.play()
    await vi.waitFor(() => expect(tip(stage.canvas).x).toBeGreaterThan(rest.x + 15))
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
    const closed = tip(canvas)
    let opening = 0.05
    stage.followSpeech(() => opening)
    stage.resize(192, 256, 1)
    const quiet = tip(canvas)
    expect(quiet.y).toBeGreaterThan(closed.y)
    expect(Math.abs(quiet.x - closed.x)).toBeLessThan(1)
    opening = 0.15
    stage.resize(192, 256, 1)
    const speaking = tip(canvas)
    expect(speaking.x).toBeGreaterThan(quiet.x + 5)
    expect(speaking.y).toBeGreaterThan(quiet.y)
  }
  finally {
    stage.dispose()
  }
})
