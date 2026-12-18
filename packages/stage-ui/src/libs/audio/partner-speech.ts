import { levelOf } from '@proj-airi/pipelines-audio'

// This source plays one decoded reply at its original rate. Sample only that buffer at the device output position.
export function partnerSpeechMouth(context: AudioContext, buffer: AudioBuffer, startedAtSeconds: number) {
  const halfWindow = Math.round(buffer.sampleRate * 0.02)
  const channels = Array.from({ length: buffer.numberOfChannels }, () => new Float32Array(2 * halfWindow))
  return () => {
    if (context.state !== 'running')
      return 0
    const atSeconds = context.getOutputTimestamp().contextTime
    if (atSeconds == null)
      return 0
    const sample = Math.floor((atSeconds - startedAtSeconds) * buffer.sampleRate)
    if (sample < 0 || sample >= buffer.length)
      return 0

    const offset = Math.max(0, sample - halfWindow)
    for (const [index, channel] of channels.entries()) {
      if (offset + channel.length > buffer.length)
        channel.fill(0)
      buffer.copyFromChannel(channel, index, offset)
    }
    // Map the quiet floor at −45 dBFS to closed and −15 dBFS to fully open.
    return Math.max(0, Math.min(1, (levelOf(channels) - 0.25) * 2))
  }
}
