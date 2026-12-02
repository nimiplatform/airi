import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'

import { expect, it } from 'vitest'

import { godotStageEnvironment, pipeProcessLog } from './process'

it('keeps desktop and engine paths and omits parent credentials', () => {
  expect(godotStageEnvironment({
    Path: 'engine-path',
    DOTNET_ROOT: 'dotnet',
    NIMI_APP_HOST_PROFILE_DIR: 'private',
    EXTERNAL_API_KEY: 'private',
    APPLE_APP_SPECIFIC_PASSWORD: 'private',
  }, true)).toEqual({ Path: 'engine-path', DOTNET_ROOT: 'dotnet', AIRI_GODOT_STAGE_DEV_MODE: '0' })
})

it('decodes Chinese console output split across native pipe writes', async () => {
  const stream = new PassThrough()
  const messages: string[] = []
  pipeProcessLog(stream, message => messages.push(message))
  const closed = once(stream, 'end')
  const data = Buffer.from('舞台已就绪\r\n窗边听雨', 'utf8')
  for (const byte of data)
    stream.write(Buffer.from([byte]))
  stream.end()
  await closed
  expect(messages).toEqual(['舞台已就绪', '窗边听雨'])
})
